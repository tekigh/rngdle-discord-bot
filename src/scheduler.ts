/**
 * Runs every minute (Cron Trigger "* * * * *"). Cheap path, which is almost every run:
 *   1 KV read + 1 GitHub request answered 304 (If-None-Match) → done, no KV write.
 * Only when the data changed or a daily job is due: config.json, maybe the latest commit time, Discord messages,
 * and one KV write if the state changed.
 */
import { sendMessage, type MessageBody } from './discord';
import { summaryImageReply } from './images';
import { settings, type Env } from './env';
import { pickSeason, type SeasonView } from './format';
import { gameDayOf, minutesToReset, warsawClock, warsawDue } from './gameday';
import { getFile, lastCommitMs, parseJson } from './github';
import { newRollsMessage, noDataReminder, noDataSummary, rankMap, reminderMessage, seasonEndMessage, summaryMessage } from './notify';
import type { LeagueConfig, LeagueData } from './scoring';
import { rolledToday } from './poll';
import { loadState, playerMap, saveState, sha1, type BotState } from './state';

const prevDay = (d: string): string => new Date(Date.parse(d + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);

/** `summary`: send as the league image (the text msg is its fallback). */
interface Outgoing { id: string; msg: MessageBody; summary?: string }

export interface RunReport { fetched: boolean; changed: boolean; sent: string[]; wrote: boolean }

export async function runScheduled(env: Env, nowMs: number): Promise<RunReport> {
  const s = settings(env);
  const { state: st, raw } = await loadState(env);
  const report: RunReport = { fetched: false, changed: false, sent: [], wrote: false };

  const today = gameDayOf(nowMs, s.resetUtcMin);
  const pl = warsawClock(nowMs);
  const minsLeft = minutesToReset(nowMs, s.resetUtcMin);
  const reminderDue = warsawDue(nowMs, s.reminderMin).due && st.reminded !== pl.date;
  const fallbackDue = minsLeft <= s.fallbackMin && st.summarized !== today;
  const bootstrap = st.hash == null;
  const needFull = reminderDue || fallbackDue || bootstrap;

  // 1. data/league.json (conditional request unless a daily job needs the content anyway)
  const file = await getFile(env.GITHUB_TOKEN, s, s.dataPath, needFull ? undefined : st.etag || undefined);
  report.fetched = true;
  if (file.status === 304 || file.text == null) return report;
  const hash = await sha1(file.text);
  const changed = hash !== st.hash;
  report.changed = changed;
  st.etag = file.etag;
  if (!changed && !needFull) {
    report.wrote = await saveState(env, st, raw); // only the ETag may differ
    return report;
  }

  // 2. config.json + scoring
  const league = parseJson(file.text, s.dataPath) as LeagueData;
  const cfgFile = await getFile(env.GITHUB_TOKEN, s, s.configPath);
  const config = parseJson(cfgFile.text, s.configPath) as LeagueConfig;
  const v = pickSeason(config, league) as SeasonView;
  const { X, model } = v;
  const n = X.days.length;
  const latestId = n ? `${X.season}:${n - 1}` : null;
  const out: Outgoing[] = [];

  // game day of the latest league day: from the time of the commit that created it (fallback: now)
  if (latestId && !st.gamedays[latestId]) {
    const commit = await lastCommitMs(env.GITHUB_TOKEN, s, s.dataPath).catch(() => null);
    st.gamedays[latestId] = gameDayOf(commit ?? nowMs, s.resetUtcMin);
    if (bootstrap) st.updatedAt = commit ?? nowMs;
  }
  if (changed && !bootstrap) st.updatedAt = nowMs;
  if (bootstrap && st.updatedAt == null) st.updatedAt = (await lastCommitMs(env.GITHUB_TOKEN, s, s.dataPath).catch(() => null)) ?? nowMs;
  const latestGD = latestId ? st.gamedays[latestId] : null;
  const recent = latestGD != null && latestGD >= prevDay(today);

  // 3. new rolls on the latest day (each player announced once per league day)
  const rows = n ? model.perDay[n - 1] : [];
  const rolledKeys = rows.filter((r) => !r.missed).map((r) => r.key);
  if (!bootstrap && changed && latestId && recent) {
    const seen = new Set(st.day && st.day.id === latestId ? st.day.keys : []);
    const fresh = rows.filter((r) => !r.missed && !seen.has(r.key));
    if (fresh.length) {
      out.push({ id: `roll:${latestId}:${fresh.map((r) => r.key).join(',')}`, msg: newRollsMessage(v, fresh, st.season === X.season ? st.ranks : null) });
    }
  }
  st.day = latestId ? { id: latestId, keys: rolledKeys } : null;

  // 4. day summary: as soon as the day is complete; fallback shortly before the reset
  if (bootstrap) {
    if (latestGD && n && model.complete[n - 1]) st.summarized = latestGD; // don't re-announce an old day
  } else if (latestGD && n && model.complete[n - 1] && st.summarized !== latestGD && recent) {
    out.push({ id: `sum:${latestGD}`, msg: summaryMessage(v, latestGD, false), summary: latestGD });
    st.summarized = latestGD;
    if (model.ended && model.ended.day === n - 1) st.seasonAnnounced = Math.max(st.seasonAnnounced ?? 0, X.season);
  }
  if (fallbackDue && st.summarized !== today) {
    out.push(latestGD === today
      ? { id: `sum:${today}`, msg: summaryMessage(v, today, true, minsLeft), summary: today }
      : { id: `nodata-sum:${today}`, msg: noDataSummary(today, minsLeft, st.updatedAt) });
    st.summarized = today;
  }

  // 5. season end found in the archive (e.g. decided by the penalties once the next day started)
  const archived = (league.archive || []).map((a) => Number(a.season)).filter(Number.isFinite);
  if (bootstrap || st.seasonAnnounced == null) {
    st.seasonAnnounced = Math.max(0, ...archived, model.ended ? X.season : 0);
  } else {
    // Only a season the bot saw running (the one current at the last run, or later) gets an end announcement:
    // older seasons added to the archive by hand (history import) are just marked as known.
    const floor = st.season ?? X.season - 1;
    for (const season of archived.filter((x) => x > (st.seasonAnnounced ?? 0)).sort((a, b) => a - b)) {
      if (season < floor) { st.seasonAnnounced = Math.max(st.seasonAnnounced ?? 0, season); continue; }
      const av = pickSeason(config, league, season);
      if (typeof av !== 'string') out.push({ id: `end:${season}`, msg: seasonEndMessage(av) });
      st.seasonAnnounced = season;
    }
  }

  // 6. reminder at REMINDER_TIME (Polish time)
  if (reminderDue) {
    st.reminded = pl.date;
    if (latestGD !== today) out.push({ id: `nodata:${pl.date}`, msg: noDataReminder(st.updatedAt) });
    else {
      const msg = reminderMessage(v, await playerMap(env), st.updatedAt, await rolledToday(env, today));
      if (msg) out.push({ id: `rem:${pl.date}`, msg });
    }
  }

  st.season = X.season;
  st.ranks = rankMap(v);
  st.hash = hash;

  // 7. send first, save after: if Discord fails, the next run retries (the nonce stops duplicates in Discord)
  for (const o of out) {
    const nonce = { nonce: (await sha1(o.id)).slice(0, 25), enforce_nonce: true };
    if (o.summary) {
      const r = await summaryImageReply(v, o.summary, o.msg, env.QUICKCHART_KEY);
      try {
        await sendMessage(env.DISCORD_TOKEN, env.DISCORD_CHANNEL_ID, { ...r.msg, ...nonce });
      } catch (e) {
        if (!r.msg.files) throw e;
        console.warn('summary image upload failed, sending text', (e as Error).message);
        await sendMessage(env.DISCORD_TOKEN, env.DISCORD_CHANNEL_ID, { ...r.text, ...nonce });
      }
    } else {
      await sendMessage(env.DISCORD_TOKEN, env.DISCORD_CHANNEL_ID, { ...o.msg, ...nonce });
    }
    report.sent.push(o.id);
  }
  report.wrote = await saveState(env, st, raw);
  return report;
}

/** Logs never contain player names: message ids become "kind" or "kind×count" (e.g. roll×3, sum). */
export function logSafe(r: RunReport): Omit<RunReport, 'sent'> & { sent: string[] } {
  const sent = r.sent.map((id) => {
    const kind = id.split(':')[0];
    if (kind !== 'roll') return kind;
    const players = id.split(':').slice(3).join(':').split(',').filter(Boolean).length;
    return `roll×${players}`;
  });
  return { ...r, sent };
}

export type { BotState };
