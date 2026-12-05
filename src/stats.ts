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
}

/** Season-table place of every player after each day (same order as standings(): insta, points, that day's rank, roster order). */
export function tableRanksByDay(X: Ctx, model: SeasonModel): Array<Record<string, number>> {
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
    const base = { day: i, date: d.date, total: totals[i][key] ?? 0, tableRank: ranks[i][key] ?? X.roster.length, counted: i <= end };
    if (!r) return { ...base, ep: null, tierId: null, tierName: null, win: false, missed: false, pending: true, quality: 0, position: 0, daily: 0, dayRank: null };
    return {
      ...base, ep: r.ep, tierId: r.tier ? r.tier.id : null, tierName: r.tier ? r.tier.name : null, win: r.win,
      missed: r.missed, pending: false, quality: r.quality, position: r.position, daily: r.daily, dayRank: r.rank,
    };
  });
}
