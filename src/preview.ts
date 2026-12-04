/**
 * /podglad — owner-only test command: shows what a scheduled message would look like for today's data.
 * Read-only: reads GitHub and the KV state, NEVER writes KV, never pings (allowed_mentions empty, ephemeral reply).
 */
import type { MessageBody } from './discord';
import { errorEmbed, pickSeason, type SeasonView } from './format';
import { gameDayOf, minutesToReset } from './gameday';
import type { Snapshot } from './github';
import { newRollsMessage, noDataReminder, rankMap, reminderMessage, summaryMessage } from './notify';
import { normName, type LeagueData } from './scoring';
import type { BotState } from './state';
import type { DisplayStats } from './display';

export type PreviewKind = 'rolka' | 'podsumowanie' | 'przypomnienie';
export const PREVIEW_KINDS: PreviewKind[] = ['rolka', 'podsumowanie', 'przypomnienie'];

export interface PreviewInput {
  kind: string;
  snap: Snapshot;
  state: BotState | null;
  players: Map<string, string>;
  nowMs: number;
  resetUtcMin: number;
}

/** Mark as a test and make sure nobody can be pinged. */
function asTest(msg: MessageBody, note: string, stats: DisplayStats): MessageBody {
  // only the owner sees this (ephemeral): how many names the botDisplay rules replaced
  const names = `\n_Nazwy w wiadomościach: zamienione przez names: ${stats.names}, przez blockedWords: ${stats.blocked}._`;
  return {
    content: `**[TEST]** ${note}${msg.content ? `\n\n${msg.content}` : ''}`.slice(0, 1900) + names,
    embeds: (msg.embeds || []).map((e) => (e.title ? { ...e, title: `[TEST] ${e.title}` } : e)),
    allowed_mentions: { parse: [] },
  };
}

export function buildPreview(p: PreviewInput): MessageBody {
  const { snap, state } = p;
  if (!PREVIEW_KINDS.includes(p.kind as PreviewKind)) return { embeds: [errorEmbed(`Nieznany typ podglądu: ${p.kind}`)] };
  const v = pickSeason(snap.config, snap.league) as SeasonView;
  const n = v.X.days.length;
  const today = gameDayOf(p.nowMs, p.resetUtcMin);
  const latestGD = n ? state?.gamedays[`${v.X.season}:${n - 1}`] ?? v.X.days[n - 1].date : null;
  const isToday = latestGD === today;
  const updatedAt = state?.updatedAt ?? null;

  if (p.kind === 'rolka') {
    const rows = n ? v.model.perDay[n - 1].filter((r) => !r.missed) : [];
    if (!rows.length) return asTest({}, 'Ostatni dzień nie ma jeszcze żadnego rolla, więc nie ma czego pokazać.', v.display);
    // the most recently added roll of a roster player (last such key in the day's rolls), as it would have been announced
    const rolls = snap.league.days![snap.league.days!.length - 1].rolls || {};
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const lastRaw = Object.keys(rolls).reverse().find((k) => byKey.has(normName(k)))!;
    const row = byKey.get(normName(lastRaw))!;
    const before: LeagueData = structuredClone(snap.league);
    const bd = before.days![before.days!.length - 1];
    bd.rolls = Object.fromEntries(Object.entries(bd.rolls || {}).filter(([k]) => k !== lastRaw));
    const prev = rankMap(pickSeason(snap.config, before) as SeasonView);
    return asTest(newRollsMessage(v, [row], prev), `Tak wyglądałoby ogłoszenie ostatniego rolla dnia ${latestGD ?? '?'}.`, v.display);
  }

  if (p.kind === 'podsumowanie') {
    if (!n) return asTest({}, 'Sezon nie ma jeszcze żadnego dnia.', v.display);
    const complete = v.model.complete[n - 1];
    const note = complete
      ? `Dzień ${latestGD} jest kompletny: tak wygląda podsumowanie wysyłane od razu.`
      : `Dzień ${latestGD} nie jest kompletny: tak wyglądałoby awaryjne podsumowanie przed resetem.`;
    return asTest(summaryMessage(v, latestGD!, !complete, complete ? undefined : minutesToReset(p.nowMs, p.resetUtcMin)), note, v.display);
  }

  // przypomnienie
  if (!isToday) return asTest(noDataReminder(updatedAt), `W danych nie ma dnia gry ${today}, więc o 20:00 poszłaby prośba o otwarcie TODAY.`, v.display);
  const msg = reminderMessage(v, p.players, updatedAt);
  if (!msg) return asTest({}, `Wszyscy już zrolowali (albo mają brak rolla): o 20:00 przypomnienie nie zostałoby wysłane.`, v.display);
  return asTest(msg, 'Tak wyglądałoby przypomnienie o 20:00 (w podglądzie pingi są wyłączone).', v.display);
}
