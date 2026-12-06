/**
 * Per-player series and season statistics for charts and /gracz. Pure functions over the scored season
 * (scoring.ts): nothing is re-scored here, every number comes from computeSeason's rows.
 */
import type { Ctx, SeasonModel } from './scoring';

export interface PlayerDay {
  /** 0-based day index */
  day: number;
  date: string;
  /** null = no roll (missed or still pending) */
  ep: number | null;
  tierId: string | null;
  tierName: string | null;
  win: boolean;
  /** no roll and penalized (skipped, or the day is over) */
  missed: boolean;
  /** no roll yet on an open day: no points yet, nothing to draw */
  pending: boolean;
  quality: number;
  position: number;
  daily: number;
  /** place in that day (null when pending) */
  dayRank: number | null;
  /** season total after this day (frozen after the day the season ended) */
  total: number;
  /** place in the season table after this day */
  tableRank: number;
  /** the day still counted for the season (not after its end) */
  counted: boolean;
  /** placeholder EP (only tier and order are real): left out of EP records */
  approx: boolean;
}

/** Season-table place of every player after each day (same order as standings(): insta, points, that day's rank, roster order). */
const ranksMemo = new WeakMap<SeasonModel, Array<Record<string, number>>>();
export function tableRanksByDay(X: Ctx, model: SeasonModel): Array<Record<string, number>> {
  // pure in (X, model) and asked for several times per command (series, stats, all-time): computed once per model
  const hit = ranksMemo.get(model);
  if (hit) return hit;
  const out = tableRanksByDayRaw(X, model);
  ranksMemo.set(model, out);
  return out;
}
function tableRanksByDayRaw(X: Ctx, model: SeasonModel): Array<Record<string, number>> {
  const totals: Record<string, number> = Object.fromEntries(X.roster.map((r) => [r.key, 0]));
  const end = model.ended ? model.ended.day : Infinity;
  const instaKey = model.ended && model.ended.type === 'insta' ? model.ended.key : null;
  return model.perDay.map((rows, i) => {
    if (i <= end) for (const r of rows) if (r.key in totals) totals[r.key] += r.daily;
    const dayRank: Record<string, number> = Object.fromEntries(rows.map((r) => [r.key, r.rank]));
    const insta = i >= end ? instaKey : null;
    const order = X.roster.slice().sort((a, b) => Number(b.key === insta) - Number(a.key === insta) ||
      totals[b.key] - totals[a.key] || (dayRank[a.key] || 99) - (dayRank[b.key] || 99) || a.order - b.order);
    return Object.fromEntries(order.map((r, idx) => [r.key, idx + 1]));
  });
}

/** Cumulative season totals of every player after each day (frozen after the season's end). */
export function totalsByDay(X: Ctx, model: SeasonModel): Array<Record<string, number>> {
  const totals: Record<string, number> = Object.fromEntries(X.roster.map((r) => [r.key, 0]));
  const end = model.ended ? model.ended.day : Infinity;
  return model.perDay.map((rows, i) => {
    if (i <= end) for (const r of rows) if (r.key in totals) totals[r.key] += r.daily;
    return { ...totals };
  });
}

export function playerSeries(X: Ctx, model: SeasonModel, key: string): PlayerDay[] {
  const ranks = tableRanksByDay(X, model);
  const totals = totalsByDay(X, model);
  const end = model.ended ? model.ended.day : Infinity;
  return X.days.map((d, i) => {
    const r = (model.perDay[i] || []).find((x) => x.key === key);
    const base = { day: i, date: d.date, total: totals[i][key] ?? 0, tableRank: ranks[i][key] ?? X.roster.length, counted: i <= end, approx: d.approx === true };
    if (!r) return { ...base, ep: null, tierId: null, tierName: null, win: false, missed: false, pending: true, quality: 0, position: 0, daily: 0, dayRank: null };
    return {
      ...base, ep: r.ep, tierId: r.tier ? r.tier.id : null, tierName: r.tier ? r.tier.name : null, win: r.win,
      missed: r.missed, pending: false, quality: r.quality, position: r.position, daily: r.daily, dayRank: r.rank,
    };
  });
}

/** Team totals after each day (frozen after the season's end). */
export function teamTotalsByDay(X: Ctx, model: SeasonModel): number[][] {
  const t = X.teams.map(() => 0);
  const end = model.ended ? model.ended.day : Infinity;
  return model.perDayTeam.map((day, i) => { if (i <= end) day.forEach((v, k) => { t[k] += v; }); return [...t]; });
}

export interface DayRef { day: number; daily: number; tierName: string | null; missed: boolean; win: boolean }

export interface PlayerStats {
  key: string;
  /** season table place and points */
  tableRank: number;
  total: number;
  /** team index and share of the team's points (team mode) */
  team: number | null;
  teamShare: number | null;
  /** days that count for the season and are decided (not pending) */
  days: number;
  rolled: number;
  missed: number;
  avgDayRank: number | null;
  wins: number;
  podiums: number;
  best: DayRef | null;
  worst: DayRef | null;
  /** longest run of days with daily points > 0, and the run going on now */
  longestPlus: number;
  currentPlus: number;
  bestRoll: { ep: number; tierName: string; day: number } | null;
  medianEP: number | null;
  /** days with placeholder EP (1-based numbers), left out of bestRoll / medianEP */
  approxDays: number[];
  qualityPts: number;
  positionPts: number;
  avgDaily: number | null;
  /** league averages over the same days: daily points, day place (rolls only) */
  leagueAvgDaily: number | null;
  leagueAvgDayRank: number | null;
  /** roll counts per tier id (tiers in order), plus missed days */
  rarity: Array<{ id: string; name: string; count: number }>;
}

const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a: number[]) => {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** All /gracz numbers for one player; only days that count for the season and are decided (no pending day). */
export function playerStats(X: Ctx, model: SeasonModel, key: string): PlayerStats {
  const series = playerSeries(X, model, key).filter((d) => d.counted && !d.pending);
  const rolled = series.filter((d) => !d.missed);
  const ranks = tableRanksByDay(X, model);
  const lastDay = model.perDay.length - 1;
  const tOf = new Map<string, number>();
  X.teams.forEach((t, i) => t.members.forEach((k) => { if (!tOf.has(k)) tOf.set(k, i); }));
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const team = teamMode && tOf.has(key) ? tOf.get(key)! : null;
  const total = model.totals[key] ?? 0;
  const ref = (d: PlayerDay): DayRef => ({ day: d.day, daily: d.daily, tierName: d.tierName, missed: d.missed, win: d.win });
  let best: PlayerDay | null = null, worst: PlayerDay | null = null;
  for (const d of series) { if (!best || d.daily > best.daily) best = d; if (!worst || d.daily < worst.daily) worst = d; }
  let run = 0, longest = 0;
  for (const d of series) { run = d.daily > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  const exact = rolled.filter((d) => !d.approx); // EP records only from real EP
  const top = exact.reduce<PlayerDay | null>((a, d) => (!a || (d.ep ?? 0) > (a.ep ?? 0) ? d : a), null);
  // league averages over the same (counted, decided) days
  const dayIdx = new Set(series.map((d) => d.day));
  const allRows = model.perDay.filter((_, i) => dayIdx.has(i)).flat();
  const rolledRows = allRows.filter((r) => !r.missed);
  return {
    key,
    tableRank: lastDay >= 0 ? ranks[lastDay][key] ?? X.roster.length : 1,
    total,
    team,
    teamShare: team != null && model.teamTotals[team] ? total / model.teamTotals[team] : null,
    days: series.length,
    rolled: rolled.length,
    missed: series.length - rolled.length,
    avgDayRank: avg(rolled.map((d) => d.dayRank!)),
    wins: rolled.filter((d) => d.dayRank === 1).length,
    podiums: rolled.filter((d) => (d.dayRank ?? 99) <= 3).length,
    best: best ? ref(best) : null,
    worst: worst ? ref(worst) : null,
    longestPlus: longest,
    currentPlus: run,
    bestRoll: top && top.ep != null ? { ep: top.ep, tierName: top.tierName || '?', day: top.day } : null,
    medianEP: median(exact.map((d) => d.ep!)),
    approxDays: rolled.filter((d) => d.approx).map((d) => d.day + 1),
    qualityPts: series.reduce((a, d) => a + d.quality, 0),
    positionPts: series.reduce((a, d) => a + d.position, 0),
    avgDaily: avg(series.map((d) => d.daily)),
    leagueAvgDaily: avg(allRows.map((r) => r.daily)),
    leagueAvgDayRank: avg(rolledRows.map((r) => r.rank)),
    rarity: X.tiers.map((t) => ({ id: t.id, name: t.name, count: rolled.filter((d) => d.tierId === t.id).length })).filter((r) => r.count > 0),
  };
}
