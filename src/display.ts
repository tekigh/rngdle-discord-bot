/**
 * Display names in the bot's messages only (config.json → optional "botDisplay"; the userscript ignores it):
 *   "botDisplay": { "names": { "<original team name or nick>": "<shown instead>" }, "blockedWords": ["<fragment>", ...] }
 * - names: exact name, case-insensitive (nicks also match ignoring "_"/spaces, like everywhere else in the league);
 * - blockedWords: any name containing a fragment (case-insensitive, also with digits for letters: 1→i, 0→o, 3→e, …)
 *   is shown as "Drużyna N" / "Gracz N" (N = position in the roster / team list), unless it has an entry in names.
 * Scoring, keys and pings (PLAYER_MAP uses original nicks) are untouched: only `name` fields and result texts change.
 * A stored result text that still contains a blocked fragment after the swaps is dropped (the bot rebuilds it from the data).
 */
import { normName, type Ctx } from './scoring';

export interface DisplayStats { names: number; blocked: number }
export interface DisplayRules { names: Map<string, string>; namesNorm: Map<string, string>; blocked: string[] }

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i' };
/** lower case, digits/symbols read as letters, then letters only — "P3n_1s" → "penis"-style matching. */
export const blockForm = (s: string): string =>
  Array.from(String(s).toLowerCase()).map((ch) => LEET[ch] ?? ch).join('').replace(/[^\p{L}]/gu, '');

let warned = false;
const warnOnce = () => { if (!warned) { warned = true; console.warn('botDisplay: niepoprawny format, działam bez zamian nazw'); } };

/** Parse config.botDisplay. Missing → null (no changes). Wrong format → warning (no content) and null. */
export function displayRules(raw: unknown): DisplayRules | null {
  if (raw == null) return null;
  const ok = typeof raw === 'object' && !Array.isArray(raw);
  const o = (ok ? raw : {}) as { names?: unknown; blockedWords?: unknown };
  const namesOk = o.names == null || (typeof o.names === 'object' && !Array.isArray(o.names) && Object.values(o.names as object).every((v) => typeof v === 'string'));
  const blockedOk = o.blockedWords == null || (Array.isArray(o.blockedWords) && o.blockedWords.every((v) => typeof v === 'string'));
  if (!ok || !namesOk || !blockedOk) { warnOnce(); return null; }
  const entries = Object.entries((o.names || {}) as Record<string, string>).filter(([, v]) => v.trim());
  return {
    names: new Map(entries.map(([k, v]) => [k.trim().toLowerCase(), v.trim()])),
    namesNorm: new Map(entries.map(([k, v]) => [normName(k), v.trim()])),
    blocked: ((o.blockedWords || []) as string[]).map(blockForm).filter(Boolean),
  };
}

type Kind = 'player' | 'team';

function shown(R: DisplayRules, name: string, kind: Kind, n: number, stats: DisplayStats): string {
  const exact = R.names.get(name.trim().toLowerCase()) ?? (kind === 'player' ? R.namesNorm.get(normName(name)) : undefined);
  if (exact != null) { stats.names++; return exact; }
  const form = blockForm(name);
  if (R.blocked.some((b) => form.includes(b))) { stats.blocked++; return kind === 'team' ? `Drużyna ${n}` : `Gracz ${n}`; }
  return name;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Copy of the context with display names (roster, teams, archived result text). */
export function applyDisplay(X: Ctx, raw: unknown): { X: Ctx; stats: DisplayStats } {
  const stats: DisplayStats = { names: 0, blocked: 0 };
  const R = displayRules(raw);
  if (!R) return { X, stats };
  const swaps: Array<[string, string]> = [];
  const roster = X.roster.map((r) => {
    const name = shown(R, r.name, 'player', r.order + 1, stats);
    if (name !== r.name) swaps.push([r.name, name]);
    return { ...r, name };
  });
  const teams = X.teams.map((t, i) => {
    const name = shown(R, t.name, 'team', i + 1, stats);
    if (name !== t.name) swaps.push([t.name, name]);
    return { ...t, name };
  });
  let result = X.result;
  if (result) for (const [from, to] of swaps.sort((a, b) => b[0].length - a[0].length)) result = result.replace(new RegExp(escRe(from), 'gi'), to);
  // a stored result that still contains a blocked fragment (e.g. a name written differently) is dropped:
  // the bot then builds the winner text from the data (resultText) with the display names
  if (result && R.blocked.some((b) => blockForm(result!).includes(b))) { stats.blocked++; result = undefined; }
  let note = X.note;
  if (note) for (const [from, to] of swaps.sort((a, b) => b[0].length - a[0].length)) note = note.replace(new RegExp(escRe(from), 'gi'), to);
  return { X: { ...X, roster, byKey: new Map(roster.map((r) => [r.key, r])), teams, result, ...(note ? { note } : {}) }, stats };
}
