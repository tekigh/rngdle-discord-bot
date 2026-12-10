/**
 * League scoring — a faithful port of the userscript's scoring (rngdle-liga.user.js, section
 * "SEASON COMPETITION", and the identical copy in the league website's index.html).
 *
 * Nothing here is "improved" on purpose. Quirks kept 1:1 because the league is scored this way:
 *  - placement points are looked up against the WHOLE roster size (`rank - roster.length - 1` for negative keys),
 *    not against the number of players who rolled;
 *  - equal EP is broken by the order of the keys in the day's `rolls` object (JSON key order), no shared places;
 *  - a "WIN" tier gives 0 quality points but the placement points still count;
 *  - the season can only end on a complete day; later days don't count for it.
 *
 * Rules are never hard-coded: they come from config.json (current season) or from the archive entry
 * (finished seasons). The only defaults are the EP tier thresholds, which the userscript itself hard-codes;
 * config.json may override them with an optional `tiers` object ({ "<tier id>": <min EP>, ... }).
 */

export type QualityValue = number | 'WIN';

export interface Rules {
  quality: Record<string, QualityValue | string>;
  placement: Record<string, number | string>;
  notRolled: { quality: number; position: 'last' | number | string };
  winPoints: number;
}

export interface Tier { id: string; name: string; min: number }

export interface ConfigTeam { name?: string; members?: string[]; /** optional, bot-only: "#rrggbb" */ color?: string }

/** config.json of the league repository (current season). */
export interface LeagueConfig {
  roster: string[];
  winPoints?: number | string;
  quality?: Rules['quality'];
  placement?: Rules['placement'];
  notRolled?: Rules['notRolled'];
  mode?: string;
  teamWinPoints?: number | string;
  teams?: ConfigTeam[];
  /** Optional, bot-only: override the EP thresholds of the tiers. */
  tiers?: Record<string, number>;
  /** Optional, bot-only: display names in messages (see display.ts). */
  botDisplay?: unknown;
  /** Optional, bot-only: user name on rngdle.com when it differs from the nick, { "<nick>": "<rngdle name>" } (roll sync). */
  rngdleNames?: Record<string, string>;
}

/** `approx: true` = the EP of this day are placeholders (only tiers and order are real): scored normally, left out of EP records. */
export interface RawDay { date?: string; rolls?: Record<string, number | string>; skipped?: string[]; approx?: boolean }

export interface ArchiveEntry {
  season: number;
  result?: string;
  days?: RawDay[];
  mode?: string;
  teams?: ConfigTeam[];
  teamWinPoints?: number;
  rules?: Rules;
  roster?: string[];
  /** Optional, bot-only: a note shown with the season's rules (e.g. a rule changed mid-season). */
  note?: string;
  /**
   * Optional, bot-only: the final table of a season known only from its results (no days / no EP).
   * In table order (first = winner). `teams` names must match the entry's `teams`; `players` may be missing
   * in a team season when only team points are known.
   */
  standings?: { players?: Array<{ name: string; points: number }>; teams?: Array<{ name: string; points: number }> };
}

/** Final table of a results-only season, by player key / team index (table order). */
export interface FinalStandings { players: Array<{ key: string; points: number }>; teams: Array<{ index: number; points: number }> }

/** Places of a final table with ties (equal points = the same place, like the league's tables: 1, 2, 3, 3, 5). */
export function placesWithTies(points: number[]): number[] {
  return points.map((p) => 1 + points.filter((q) => q > p).length);
}

/** data/league.json of the league repository. */
export interface LeagueData {
  season?: number | string;
  days?: RawDay[];
  colors?: Record<string, string>;
  prevDay?: RawDay | null;
  archive?: ArchiveEntry[];
}

export interface Day { date: string; rolls: Record<string, number>; skipped: string[]; approx?: true }
export interface Team { name: string; members: string[] }
export interface RosterEntry { name: string; key: string; order: number }

/** Everything the scoring needs, for the current season or a finished one. */
export interface Ctx {
  season: number;
  days: Day[];
  roster: RosterEntry[];
  byKey: Map<string, RosterEntry>;
  rules: Rules;
  tiers: Tier[];
  mode: 'solo' | 'teams';
  teams: Team[];
  teamWinPoints: number;
  current: boolean;
  result?: string;
  note?: string;
  /** results-only season (archive `standings`): its final table; such a season has no days */
  standings?: FinalStandings;
}

export interface Row {
  key: string;
  ep: number | null;
  rank: number;
  tier: Tier | null;
  win: boolean;
  missed: boolean;
  quality: number;
  position: number;
  daily: number;
}

export interface Ended { type: 'insta' | 'points'; key: string | null; team: number | null; day: number }

export interface SeasonModel {
  totals: Record<string, number>;
  teamTotals: number[];
  perDay: Row[][];
  perDayTeam: number[][];
  /** per day: was it complete (everybody rolled / skipped, or the day is over) */
  complete: boolean[];
  ended: Ended | null;
}

/* ── tiers (same thresholds as the userscript's TIERS) ── */
export const DEFAULT_TIERS: readonly Tier[] = [
  { id: 'trash', name: 'Trash', min: 0 },
  { id: 'terrible', name: 'Terrible', min: 2000 },
  { id: 'bad', name: 'Bad', min: 2500 },
  { id: 'common', name: 'Common', min: 3500 },
  { id: 'uncommon', name: 'Uncommon', min: 6000 },
  { id: 'rare', name: 'Rare', min: 10000 },
  { id: 'epic', name: 'Epic', min: 20000 },
  { id: 'anomaly', name: 'Anomaly', min: 30000 },
  { id: 'mythic', name: 'Mythic', min: 100000 },
  { id: 'unheard', name: 'Unheard', min: 500000 },
  { id: 'celestial', name: 'Celestial', min: 1000000 },
  { id: 'divine', name: 'Divine', min: 10000000 },
  { id: 'legendary', name: 'Legendary', min: 50000001 },
];

export function tiersFrom(override?: Record<string, number> | null): Tier[] {
  if (!override || typeof override !== 'object') return DEFAULT_TIERS.slice();
  const names = new Map(DEFAULT_TIERS.map((t) => [t.id, t.name]));
  return Object.entries(override)
    .filter(([, min]) => Number.isFinite(Number(min)))
    .map(([id, min]) => ({ id, name: names.get(id) || id.charAt(0).toUpperCase() + id.slice(1), min: Number(min) }))
    .sort((a, b) => a.min - b.min);
}

export function tierForEP(ep: number, tiers: readonly Tier[]): Tier {
  let hit = tiers[0];
  for (const t of tiers) if (ep >= t.min) hit = t;
  return hit;
}

/* ── names ── */
/** "Foo_Bar" = "FOOBAR" = "foo bar 🎲": lower case, letters and digits only (same as the userscript). */
export const normName = (s: unknown): string => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function makeRoster(names: string[]): { list: RosterEntry[]; byKey: Map<string, RosterEntry> } {
  const list = names.map((name, order) => ({ name, key: normName(name), order }));
  return { list, byKey: new Map(list.map((r) => [r.key, r])) };
}

export function normDay(d: RawDay | null | undefined): Day {
  return {
    date: String((d && d.date) || ''),
    rolls: Object.fromEntries(Object.entries((d && d.rolls) || {}).map(([k, ep]) => [normName(k), Number(ep)])),
    skipped: ((d && d.skipped) || []).map(normName),
    ...(d && d.approx === true ? { approx: true as const } : {}),
  };
}

export function rulesOf(cfg: LeagueConfig): Rules {
  return {
    quality: cfg.quality || {},
    placement: cfg.placement || {},
    notRolled: cfg.notRolled || { quality: -1, position: 'last' },
    winPoints: Number(cfg.winPoints) || 50,
  };
}

/* ── contexts ── */
export function ctxCurrent(cfg: LeagueConfig, league: LeagueData): Ctx {
  if (!cfg || !Array.isArray(cfg.roster) || !cfg.roster.length) throw new Error('config.json: brak listy "roster"');
  const R = makeRoster(cfg.roster.map(String));
  const rules = rulesOf(cfg);
  const teams = (Array.isArray(cfg.teams) ? cfg.teams : []).map((t, i) => ({
    name: String((t && t.name) || `Drużyna ${i + 1}`),
    members: ((t && t.members) || []).map(normName).filter((k) => R.byKey.has(k)),
  }));
  return {
    season: Number(league.season) || 1,
    days: (league.days || []).map(normDay),
    roster: R.list,
    byKey: R.byKey,
    rules,
    tiers: tiersFrom(cfg.tiers),
    mode: cfg.mode === 'teams' && teams.length ? 'teams' : 'solo',
    teams,
    teamWinPoints: Number(cfg.teamWinPoints) || rules.winPoints,
    current: true,
  };
}

/** A finished season, scored with the rules and roster stored in its archive entry. */
export function ctxArchive(a: ArchiveEntry, cfg: LeagueConfig): Ctx {
  const R = makeRoster(a.roster || cfg.roster || []);
  const rules = a.rules || rulesOf(cfg);
  return {
    season: a.season,
    days: (a.days || []).map(normDay),
    roster: R.list,
    byKey: R.byKey,
    rules,
    tiers: tiersFrom(cfg.tiers),
    mode: a.mode === 'teams' ? 'teams' : 'solo',
    teams: (a.teams || []).map((t, i) => ({ name: String(t.name || `Drużyna ${i + 1}`), members: (t.members || []).map(normName) })),
    teamWinPoints: a.teamWinPoints || rules.winPoints,
    current: false,
    result: a.result,
    ...(typeof a.note === 'string' && a.note ? { note: a.note } : {}),
    ...(a.standings ? { standings: normStandings(a.standings, a.teams || []) } : {}),
  };
}

function normStandings(s: NonNullable<ArchiveEntry['standings']>, teams: ConfigTeam[]): FinalStandings {
  const teamIdx = (name: string) => teams.findIndex((t) => normName(t.name || '') === normName(name));
  return {
    players: (s.players || []).map((p) => ({ key: normName(p.name), points: Number(p.points) || 0 })),
    teams: (s.teams || []).map((t) => ({ index: teamIdx(t.name), points: Number(t.points) || 0 })).filter((t) => t.index >= 0),
  };
}

/* ── scoring (pure) ── */
export function qualityFor(ep: number, X: Ctx): { tier: Tier; win: boolean; pts: number } {
  const tier = tierForEP(ep, X.tiers);
  const q = X.rules.quality[tier.id];
  return q === 'WIN' ? { tier, win: true, pts: 0 } : { tier, win: false, pts: Number(q) || 0 };
}

/** Positive keys = place from the top; negative keys = from the bottom of the ROSTER (-1 = place roster.length). */
export function placementFor(rank: number, X: Ctx): number {
  const P = X.rules.placement;
  const v = P[String(rank)] != null ? P[String(rank)] : P[String(rank - X.roster.length - 1)];
  return Number(v) || 0;
}

export const lastPlacePts = (X: Ctx): number =>
  typeof X.rules.notRolled.position === 'number' ? X.rules.notRolled.position : placementFor(X.roster.length, X);

export function teamOf(X: Ctx): Map<string, number> {
  const m = new Map<string, number>();
  X.teams.forEach((t, i) => t.members.forEach((k) => { if (!m.has(k)) m.set(k, i); }));
  return m;
}

/**
 * `final` = the day is over: everybody without a roll is penalized. Otherwise only players marked as skipped are.
 * `complete` = nothing can change any more for that day (it is over, or every player rolled / was marked skipped).
 */
export function computeDay(day: Day, final: boolean, X: Ctx): { rows: Row[]; complete: boolean } {
  const list = Object.entries(day.rolls)
    .filter(([key]) => X.byKey.has(key))
    .map(([key, ep], i) => ({ key, ep: Number(ep), i }))
    .sort((a, b) => b.ep - a.ep || a.i - b.i);
  const ranked: Row[] = list.map((e, idx) => {
    const rank = idx + 1;
    const q = qualityFor(e.ep, X);
    const position = placementFor(rank, X);
    return { key: e.key, ep: e.ep, rank, tier: q.tier, win: q.win, missed: false, quality: q.pts, position, daily: q.pts + position };
  });
  const skipped = new Set(day.skipped || []);
  const lp = lastPlacePts(X);
  const nq = X.rules.notRolled.quality;
  const missed: Row[] = X.roster
    .filter((r) => day.rolls[r.key] == null && (final || skipped.has(r.key)))
    .map((r) => ({ key: r.key, ep: null, rank: X.roster.length, tier: null, win: false, missed: true, quality: nq, position: lp, daily: nq + lp }));
  const complete = final || X.roster.every((r) => day.rolls[r.key] != null || skipped.has(r.key));
  return { rows: ranked.concat(missed), complete };
}

/** lastFinal = treat the latest day as over too (finished seasons, or when a new day has already started). */
export function computeSeason(X: Ctx, lastFinal: boolean): SeasonModel {
  const days = X.days;
  const tOf = teamOf(X);
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const totals: Record<string, number> = Object.fromEntries(X.roster.map((r) => [r.key, 0]));
  const teamTotals = X.teams.map(() => 0);
  const perDay: Row[][] = [];
  const perDayTeam: number[][] = [];
  const completeArr: boolean[] = [];
  let ended: Ended | null = null;
  days.forEach((d, i) => {
    const { rows, complete } = computeDay(d, i < days.length - 1 || !!lastFinal, X);
    const td = X.teams.map(() => 0);
    for (const r of rows) if (tOf.has(r.key)) td[tOf.get(r.key)!] += r.daily;
    perDay.push(rows);
    perDayTeam.push(td);
    completeArr.push(complete);
    if (ended) return; // days after the season ended don't count
    for (const r of rows) totals[r.key] += r.daily;
    td.forEach((v, t) => { teamTotals[t] += v; });
    if (!complete) return; // the season can only end once everybody has rolled that day
    const insta = rows.filter((r) => r.win).sort((a, b) => (b.ep as number) - (a.ep as number))[0];
    if (insta) ended = { type: 'insta', key: insta.key, team: teamMode && tOf.has(insta.key) ? tOf.get(insta.key)! : null, day: i };
    else if (teamMode) {
      const best = teamTotals.map((v, t) => ({ v, t })).sort((a, b) => b.v - a.v)[0];
      if (best && best.v >= X.teamWinPoints) ended = { type: 'points', key: null, team: best.t, day: i };
    } else {
      const top = Object.entries(totals).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= X.rules.winPoints) ended = { type: 'points', key: top[0], team: null, day: i };
    }
  });
  return { totals, teamTotals, perDay, perDayTeam, complete: completeArr, ended };
}

/* ── tables ── */
export interface Standing { key: string; name: string; order: number; total: number; insta: boolean }

/** Season table, ordered like the panel/website: insta winner, points, last day's rank, roster order. */
export function standings(X: Ctx, model: SeasonModel): Standing[] {
  const n = X.days.length;
  const lastRank: Record<string, number> = Object.fromEntries((model.perDay[n - 1] || []).map((r) => [r.key, r.rank]));
  const instaKey = model.ended && model.ended.type === 'insta' ? model.ended.key : null;
  return X.roster
    .map((r) => ({ key: r.key, name: r.name, order: r.order, total: model.totals[r.key], insta: r.key === instaKey }))
    .sort((a, b) => Number(b.insta) - Number(a.insta) || b.total - a.total ||
      (lastRank[a.key] || 99) - (lastRank[b.key] || 99) || a.order - b.order);
}

export interface TeamStanding { index: number; name: string; members: string[]; total: number; winner: boolean }

export function teamStandings(X: Ctx, model: SeasonModel): TeamStanding[] {
  const winTeam = model.ended ? model.ended.team : null;
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const order = X.teams.map((t, i) => ({ index: i, name: t.name, members: t.members.filter((k) => X.byKey.has(k)), total: model.teamTotals[i], winner: teamMode && i === winTeam }));
  if (teamMode) order.sort((a, b) => Number(b.index === winTeam) - Number(a.index === winTeam) || b.total - a.total || a.index - b.index);
  return order;
}

export const playerName = (X: Ctx, key: string): string => (X.byKey.get(key) || { name: key }).name;

export function winnerCore(X: Ctx, e: Ended, m: SeasonModel): string {
  if (e.type === 'insta') {
    const team = e.team != null && X.teams[e.team] ? ` · drużyna ${X.teams[e.team].name}` : '';
    return `👑 ${playerName(X, e.key!)} — Legendary (insta win)${team}`;
  }
  if (e.team != null) return `🏆 ${X.teams[e.team].name} (${m.teamTotals[e.team]} pkt)`;
  return `🏆 ${playerName(X, e.key!)} (${m.totals[e.key!]} pkt)`;
}

/**
 * Winner text of a finished season, built from the data (so display names apply): the end found in the days,
 * else the final table of a results-only season, else the stored `result` text (already filtered by applyDisplay),
 * else the leader of the table.
 */
export function resultText(X: Ctx, model: SeasonModel): string {
  if (model.ended) return winnerCore(X, model.ended, model);
  const st = X.standings;
  if (st && st.teams.length) {
    const top = st.teams.filter((t) => t.points === st.teams[0].points);
    return `🏆 ${top.map((t) => X.teams[t.index].name).join(' i ')} (${top[0].points} pkt)`;
  }
  if (st && st.players.length) {
    const top = st.players.filter((p) => p.points === st.players[0].points);
    return `🏆 ${top.map((p) => playerName(X, p.key)).join(' i ')} (${top[0].points} pkt)`;
  }
  if (X.result) return X.result;
  const l = X.days.length ? leader(X, model) : null;
  return l ? `🏆 ${l.name} (${l.points} pkt)` : 'zakończony';
}

/** Leader of the season that hasn't ended: { name, points, target }. */
export function leader(X: Ctx, model: SeasonModel): { name: string; points: number; target: number } | null {
  if (X.mode === 'teams' && X.teams.length) {
    const bt = X.teams.map((t, i) => ({ t, v: model.teamTotals[i] })).sort((a, b) => b.v - a.v)[0];
    return bt ? { name: bt.t.name, points: bt.v, target: X.teamWinPoints } : null;
  }
  const s = standings(X, model)[0];
  return s ? { name: s.name, points: s.total, target: X.rules.winPoints } : null;
}
