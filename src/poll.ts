/**
 * The bot's own roll sync (instead of waiting for somebody to open TODAY with the userscript):
 * every minute it asks rngdle.com's public API for the latest roll of the players who haven't rolled yet today
 * (at most MAX_PER_RUN players a run, each one every ≥ 2 minutes), and saves new rolls to data/league.json
 * the same way the userscript does. The usual announcements then follow from the changed file.
 *
 * Budget: 1 KV read, config.json (304 when unchanged), ≤ 5 small rngdle requests; GitHub read + write and
 * 1 KV write only when a new roll was found (and 1 KV write when the game day changes).
 * Logs never contain player names.
 */
import type { Env, Settings } from './env';
import { gameDayOf, minutesToReset } from './gameday';
import { getFileForWrite, loadConfigCached, parseJson, putFile } from './github';
import { applyBoard, normalizeLeague, serializeLeague } from './leaguewrite';
import { latestRoll } from './rngdle';
import { normName, type LeagueConfig, type LeagueData } from './scoring';

export const KEY_POLL = 'poll';
export const MAX_PER_RUN = 5;
/** In the last minutes before the reset the pending players are asked every minute (a roll at 23:59 isn't lost). */
const END_OF_DAY_MIN = 4;

/**
 * KV "poll": today's game day, the rolls seen on rngdle.com (key → EP), nicks rngdle doesn't know, and
 * `unsaved` when the rolls are not in data/league.json yet (the write failed: retried every minute; `error` = why).
 */
export interface PollState { day: string; found: Record<string, number>; missing?: string[]; unsaved?: boolean; error?: string }

export interface PollReport { checked: number; found: number; wrote: boolean; kv: boolean; problem?: string; saveFailed?: boolean }

/** rngdle user name of a roster player: config.json "rngdleNames" { "<nick>": "<name on rngdle>" }, else the nick as written in the roster. */
export function rngdleName(config: LeagueConfig, key: string): string {
  const map = config.rngdleNames && typeof config.rngdleNames === 'object' ? config.rngdleNames : {};
  for (const [nick, name] of Object.entries(map)) if (normName(nick) === key && typeof name === 'string' && name.trim()) return name.trim();
  const nick = (config.roster || []).map(String).find((n) => normName(n) === key);
  return nick ? nick.trim() : key;
}

/**
 * Which pending players to ask this minute: a sliding window over the list, at most MAX_PER_RUN, and at most half of
 * the list (so each player is asked about every 2 minutes, or every ⌈n/5⌉ minutes with many players).
 */
export function pickBatch(pending: string[], minute: number, endOfDay = false): string[] {
  const n = pending.length;
  if (!n) return [];
  const per = Math.min(MAX_PER_RUN, endOfDay ? n : Math.ceil(n / 2)); // last minutes of the day: every minute
  const start = (minute * per) % n;
  return Array.from({ length: per }, (_, i) => pending[(start + i) % n]);
}

export const syncEnabled = (env: Env): boolean => String(env.RNGDLE_SYNC ?? 'on').trim().toLowerCase() !== 'off';

/** Players the roll sync saw roll on game day `day` (KV "poll"); empty when it has nothing for that day. */
export async function rolledToday(env: Env, day: string): Promise<Set<string>> {
  const p = (await env.STATE.get(KEY_POLL, 'json').catch(() => null)) as PollState | null;
  return new Set(p && p.day === day ? Object.keys(p.found || {}) : []);
}

/** One line for the owner's /podglad: does the roll sync work today? Counts only. */
export async function syncStatus(env: Env, day: string): Promise<string> {
  if (!syncEnabled(env)) return 'Rolle z rngdle.com: wyłączone (RNGDLE_SYNC).';
  const p = (await env.STATE.get(KEY_POLL, 'json').catch(() => null)) as PollState | null;
  if (!p || p.day !== day) return '⚠️ Rolle z rngdle.com: dziś jeszcze nie sprawdzane.';
  const n = Object.keys(p.found || {}).length;
  const unknown = p.missing?.length ? ` Nicków nieznanych na rngdle: ${p.missing.length}.` : '';
  return (p.unsaved ? `⚠️ Rolle z rngdle.com: znalezione ${n}, ale NIE zapisane. ${p.error || ''}` : `✅ Rolle z rngdle.com: znalezione ${n}, zapisane.`) + unknown;
}

export async function pollRolls(env: Env, s: Settings, nowMs: number): Promise<PollReport> {
  const report: PollReport = { checked: 0, found: 0, wrote: false, kv: false };
  const config = await loadConfigCached(env.GITHUB_TOKEN, s);
  const roster = (config.roster || []).map((n) => normName(String(n))).filter(Boolean);
  const today = gameDayOf(nowMs, s.resetUtcMin);

  const raw = await env.STATE.get(KEY_POLL).catch(() => null);
  let saved: PollState | null = null;
  try { saved = raw ? (JSON.parse(raw) as PollState) : null; } catch { saved = null; }
  const fresh = !saved || saved.day !== today;
  const poll: PollState = fresh || !saved ? { day: today, found: {} } : { ...saved, found: { ...saved.found } };

  const missing = new Set(poll.missing || []);
  const pending = roster.filter((k) => poll.found[k] == null && !missing.has(k));
  const newly: Record<string, number> = {};
  const endOfDay = minutesToReset(nowMs, s.resetUtcMin) <= END_OF_DAY_MIN;
  for (const key of pickBatch(pending, Math.floor(nowMs / 60_000), endOfDay)) {
    let r;
    try { r = await latestRoll(rngdleName(config, key)); } catch (e) { report.problem = (e as Error).message; break; }
    report.checked++;
    if (r === 'missing') { missing.add(key); continue; }
    if (r && gameDayOf(r.at, s.resetUtcMin) === today) newly[key] = r.ep;
  }
  if (missing.size) poll.missing = [...missing];
  if (missing.size && !report.problem) report.problem = `rngdle.com nie zna ${missing.size} nicków z rosteru (dopisz je w config.json → "rngdleNames")`;

  report.found = Object.keys(newly).length;
  if (report.found) { poll.found = { ...poll.found, ...newly }; poll.unsaved = true; }
  // remembered even when the write fails (the 20:00 reminder doesn't ping them), and the write is retried every minute
  if (poll.unsaved) {
    try {
      report.wrote = await saveBoard(env, s, config, poll.found, today);
      delete poll.unsaved;
      delete poll.error;
    } catch (e) {
      report.problem = poll.error = (e as Error).message;
      report.saveFailed = true;
    }
  }
  const next = JSON.stringify(poll);
  if (next !== raw) { await env.STATE.put(KEY_POLL, next); report.kv = true; }
  return report;
}

/** Today's rolls into data/league.json (fresh file, merged like the userscript, written only on change). true = written. */
async function saveBoard(env: Env, s: Settings, config: LeagueConfig, found: Record<string, number>, today: string): Promise<boolean> {
  const board = Object.entries(found).map(([key, ep]) => ({ key, ep }));
  for (let attempt = 0; attempt < 4; attempt++) {
    const f = await getFileForWrite(env.GITHUB_TOKEN, s, s.dataPath);
    if (!f) throw new Error(`GitHub: brak pliku ${s.dataPath}`);
    const L = normalizeLeague(parseJson(f.text, s.dataPath) as LeagueData);
    if (!applyBoard(L, config, board, today)) return false; // already there (e.g. the userscript saved it first)
    if (await putFile(env.GITHUB_TOKEN, s, s.dataPath, serializeLeague(L), f.sha, `Liga: wyniki ${today} (bot)`)) return true;
  }
  throw new Error('GitHub: za dużo jednoczesnych zapisów league.json, spróbuję za minutę');
}
