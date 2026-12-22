/**
 * Bot state in Workers KV: ONE key ("state"), read once per cron run and written only when its content changed.
 * Free plan = 1000 writes/day; in practice: ~1 write per league update (new rolls) + a few daily markers.
 */
import type { DayLabel } from './commands';
import type { Env } from './env';
import { normName } from './scoring';

export const KEY_STATE = 'state';
export const KEY_PLAYERS = 'players';

export interface BotState {
  v: 1;
  /** ETag and SHA-1 of the last seen data/league.json */
  etag: string | null;
  hash: string | null;
  /** current season number at the last look */
  season: number | null;
  /** latest league day: "season:index" and the roll keys already announced for it */
  day: { id: string; keys: string[] } | null;
  /** season-table position of every player (current season) after the last update */
  ranks: Record<string, number>;
  /** game day (YYYY-MM-DD, UTC reset) the bot assigned to each league day: { "season:index": date } */
  gamedays: Record<string, string>;
  /** game day that already got its summary */
  summarized: string | null;
  /** Polish date of the last 20:00 reminder */
  reminded: string | null;
  /** last season whose end was announced */
  seasonAnnounced: number | null;
  /** ms of the last change of the data (for "data updated at …") */
  updatedAt: number | null;
}

export const blankState = (): BotState => ({
  v: 1, etag: null, hash: null, season: null, day: null, ranks: {}, gamedays: {},
  summarized: null, reminded: null, seasonAnnounced: null, updatedAt: null,
});

export async function loadState(env: Env): Promise<{ state: BotState; raw: string | null }> {
  const raw = await env.STATE.get(KEY_STATE);
  if (!raw) return { state: blankState(), raw: null };
  try { return { state: { ...blankState(), ...JSON.parse(raw) }, raw }; } catch { return { state: blankState(), raw }; }
}

const MAX_GAMEDAYS = 120;

/** Writes only if something changed. Returns true when a write happened. */
export async function saveState(env: Env, state: BotState, prevRaw: string | null): Promise<boolean> {
  const keys = Object.keys(state.gamedays);
  if (keys.length > MAX_GAMEDAYS) {
    const keep = Object.entries(state.gamedays).sort((a, b) => a[1].localeCompare(b[1])).slice(-MAX_GAMEDAYS);
    state.gamedays = Object.fromEntries(keep);
  }
  const raw = JSON.stringify(state);
  if (raw === prevRaw) return false;
  await env.STATE.put(KEY_STATE, raw);
  return true;
}

/** Game-day dates for /dzien titles (one KV read). */
export async function dayLabelFromState(env: Env): Promise<DayLabel | undefined> {
  if (!env.STATE) return undefined;
  const { state } = await loadState(env).catch(() => ({ state: blankState() }));
  const map = state.gamedays;
  return Object.keys(map).length ? (season, di) => map[`${season}:${di}`] : undefined;
}

/** rngdle nick → Discord user id, from the PLAYER_MAP secret plus the KV key "players" (keys normalized like nicks).
 *  KV adds or overrides single players, so a new one doesn't need the whole secret pasted again. */
export async function playerMap(env: Env): Promise<Map<string, string>> {
  let obj: Record<string, string> | null = null;
  try { if (env.PLAYER_MAP) obj = JSON.parse(env.PLAYER_MAP); } catch { console.warn('PLAYER_MAP: niepoprawny JSON'); }
  const extra = await env.STATE.get<Record<string, string>>(KEY_PLAYERS, 'json').catch(() => null);
  const m = new Map<string, string>();
  for (const [nick, id] of [...Object.entries(obj || {}), ...Object.entries(extra || {})]) if (/^\d{15,22}$/.test(String(id))) m.set(normName(nick), String(id));
  return m;
}

export async function sha1(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
