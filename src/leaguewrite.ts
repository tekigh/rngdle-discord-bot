/**
 * Writing data/league.json the way the userscript does (a faithful port of its normalizeLeague / recordBoard /
 * rollover / archiveCurrent / resultLabel), so the bot and the userscript can both save the same file.
 * Pure functions: a league object in, a changed league object out. Nothing here talks to the network.
 */
import {
  computeSeason, ctxCurrent, normName, playerName, rulesOf, winnerCore,
  type Ctx, type LeagueConfig, type LeagueData, type RawDay, type SeasonModel,
} from './scoring';

/** What the userscript writes to data/league.json, in its order. */
const DATA_KEYS = ['season', 'days', 'colors', 'prevDay', 'archive'] as const;

export interface BoardEntry { key: string; ep: number }

interface Day { date: string; rolls: Record<string, number>; skipped?: string[]; [k: string]: unknown }
export interface League {
  season: number;
  days: Day[];
  colors: Record<string, string>;
  prevDay: Day | null;
  archive: Array<Record<string, unknown> & { days: Day[] }>;
}

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

const normDay = (d: RawDay | null | undefined): Day => ({
  ...(d as object),
  date: String((d && d.date) || ''),
  rolls: Object.fromEntries(Object.entries((d && d.rolls) || {}).map(([k, ep]) => [normName(k), Number(ep)])),
  ...(d && d.skipped ? { skipped: d.skipped.map(normName) } : {}),
});

/** data/league.json → the userscript's in-memory shape (player names accepted, extra archive fields kept). */
export function normalizeLeague(o: LeagueData | null | undefined): League {
  const src = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
  const days = Array.isArray(src.days) ? (src.days as RawDay[]).map(normDay) : [];
  const archive = Array.isArray(src.archive)
    ? (src.archive as Array<Record<string, unknown>>).map((a) => ({ ...a, days: ((a.days as RawDay[]) || []).map(normDay) }))
    : [];
  const pd = src.prevDay as RawDay | null | undefined;
  return {
    season: Number(src.season) || 1,
    days,
    colors: src.colors && typeof src.colors === 'object' ? (src.colors as Record<string, string>) : {},
    prevDay: pd && pd.rolls ? normDay(pd) : null,
    archive,
  };
}

/** The file content, exactly like the userscript's ghPut: JSON with indent 1 and a final newline. */
export function serializeLeague(L: League): string {
  const data = Object.fromEntries(DATA_KEYS.map((k) => [k, L[k]]));
  return JSON.stringify(data, null, 1) + '\n';
}

const ctxOf = (L: League, config: LeagueConfig): Ctx => ctxCurrent(config, L as unknown as LeagueData);

function resultLabel(X: Ctx, m: SeasonModel): string {
  if (m.ended) return winnerCore(X, m.ended, m);
  if (X.mode === 'teams' && X.teams.length) {
    const best = X.teams.map((t, i) => ({ t, v: m.teamTotals[i] })).sort((a, b) => b.v - a.v)[0];
    return `zakończony ręcznie · prowadziła drużyna ${best.t.name} (${best.v} pkt)`;
  }
  const top = Object.entries(m.totals).sort((a, b) => b[1] - a[1])[0];
  return top ? `zakończony ręcznie · prowadził ${playerName(X, top[0])} (${top[1]} pkt)` : 'zakończony ręcznie';
}

function archiveCurrent(L: League, config: LeagueConfig, m: SeasonModel): void {
  const X = ctxOf(L, config);
  const cut = m.ended ? m.ended.day + 1 : L.days.length;
  const keep = L.days.slice(0, cut);
  L.archive.push({
    season: L.season, result: resultLabel(X, m), days: keep, mode: X.mode,
    teams: clone(X.teams.map((t) => ({ name: t.name, members: t.members }))),
    teamWinPoints: X.teamWinPoints, rules: clone(rulesOf(config)), roster: config.roster.map(String),
  });
  if (keep.length) L.prevDay = { rolls: { ...keep[keep.length - 1].rolls } } as Day; // like the userscript: no date
  L.season += 1;
  L.days = L.days.slice(cut); // days played after the winning day move to the new season
}

/**
 * Archive every season that has ended. Without lastFinal, a season that ended on its latest day stays
 * (its results are shown for the rest of that day). Returns true when something was archived.
 */
export function rollover(L: League, config: LeagueConfig, lastFinal: boolean): boolean {
  let did = false;
  for (let guard = 0; guard < 50; guard++) {
    const m = computeSeason(ctxOf(L, config), lastFinal);
    if (!m.ended || (!lastFinal && m.ended.day >= L.days.length - 1)) break;
    archiveCurrent(L, config, m);
    did = true;
  }
  return did;
}

/**
 * Today's rolls (`board`, every roster player with a roll today) into the league, like the userscript's recordBoard:
 * the same day when the EPs match the latest day, a new day (after archiving a season that ended) when most differ,
 * nothing when the board is an older day's. `date` = the game day (YYYY-MM-DD). Returns true when L changed.
 */
export function recordBoard(L: League, config: LeagueConfig, board: BoardEntry[], date: string): boolean {
  let changed = false;
  const rel = (day: Day): 'same' | 'diff' | 'none' => {
    const ov = board.filter((m) => day.rolls[m.key] != null);
    if (!ov.length) return 'none';
    return ov.filter((m) => day.rolls[m.key] !== m.ep).length / ov.length >= 0.5 ? 'diff' : 'same';
  };
  let last: Day | null = L.days[L.days.length - 1] ?? null;
  // Unlike the userscript, the bot knows the game day of its rolls, and its board can be a single player (who may have
  // no roll yesterday, so EPs can't tell the days apart). A stored date is never earlier than the day's game day
  // (the userscript writes the local date, ahead of UTC), so an earlier date always means that day is over.
  if (last && /^\d{4}-\d{2}-\d{2}$/.test(last.date) && last.date < date) last = null;
  else if (last && rel(last) === 'diff') {
    if ([...L.days.slice(0, -1), L.prevDay].some((d) => d && rel(d) === 'same')) return changed; // an OLDER day's board
    last = null;
  }
  if (!L.days.length && L.prevDay && rel(L.prevDay) === 'same') return changed; // still the day the last season ended on
  if (!last) {
    if (L.days.length) rollover(L, config, true); // yesterday is over: if the season ended, archive it and start the next one
    last = { date, rolls: {} };
    L.days.push(last);
    changed = true;
  }
  for (const m of board) {
    if (last.rolls[m.key] !== m.ep) { last.rolls[m.key] = m.ep; changed = true; }
    if (last.skipped && last.skipped.includes(m.key)) { last.skipped = last.skipped.filter((k) => k !== m.key); changed = true; }
  }
  return changed;
}

/** Board → league, then archive a season decided before the latest day (what the userscript does before saving). */
export function applyBoard(L: League, config: LeagueConfig, board: BoardEntry[], date: string): boolean {
  const a = recordBoard(L, config, board, date);
  const b = rollover(L, config, false);
  return a || b;
}
