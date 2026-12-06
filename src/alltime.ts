/**
 * /gracz zakres:all-time: one player across every season (archive + current). Pure functions over the scored
 * seasons; nothing is re-scored. Points are kept per season (the rules changed between seasons), never summed.
 *
 * What decides a season: solo = the player's place, teams = the team's place. "Won" and "podium" use that place
 * and count only finished seasons (archived, or the current one once it has ended).
 * Results-only seasons (archive `standings`, no days) count for the season numbers, not for the day numbers.
 */
import { pickSeason, seasonNumbers, type SeasonView } from './format';
import { placesWithTies, playerName, teamStandings, type LeagueConfig, type LeagueData } from './scoring';
import { playerSeries, playerStats, tableRanksByDay } from './stats';

export interface SeasonLine {
  season: number;
  /** the current season, still running */
  live: boolean;
  /** 'days' = scored from days, 'standings' = results only */
  source: 'days' | 'standings';
  teams: boolean;
  /** the player's own place in the season table (null: unknown, e.g. only team points known) */
  place: number | null;
  /** players in the season table */
  of: number;
  /** the player's own points (null: unknown) */
  points: number | null;
  team: string | null;
  teamPlace: number | null;
  teamPoints: number | null;
  teamsCount: number;
  won: boolean;
  podium: boolean;
}

export interface AllTimeStats {
  key: string;
  /** display name (from the latest season the player played) */
  name: string;
  seasons: SeasonLine[];
  played: number;
  finished: number;
  won: number;
  podiums: number;
  /** seasons whose day numbers are included / all seasons played */
  daySeasons: number;
  days: number;
  rolled: number;
  missed: number;
  dayFirsts: number;
  dayLasts: number;
  avgDayRank: number | null;
  bestRoll: { ep: number; tierName: string; season: number; day: number } | null;
  medianEP: number | null;
  /** longest run of days with a positive daily score (within one season) */
  bestStreak: { len: number; season: number } | null;
  approxDays: number;
}

const median = (a: number[]) => {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Every season as a SeasonView (display names applied), oldest first. */
export function allSeasons(config: LeagueConfig, league: LeagueData): SeasonView[] {
  return [...new Set(seasonNumbers(league))].sort((a, b) => a - b)
    .map((s) => pickSeason(config, league, s))
    .filter((v): v is SeasonView => typeof v !== 'string');
}

/** The player's line for one season, or null when they didn't play it. */
export function seasonLine(v: SeasonView, key: string): SeasonLine | null {
  const { X, model } = v;
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const finished = v.archived || !!model.ended;
  const teamIdx = X.teams.findIndex((t) => t.members.includes(key));
  if (X.standings) {
    const st = X.standings;
    const pi = st.players.findIndex((p) => p.key === key);
    if (pi < 0 && teamIdx < 0) return null;
    const ti = teamIdx >= 0 ? st.teams.findIndex((t) => t.index === teamIdx) : -1;
    const place = pi >= 0 ? placesWithTies(st.players.map((p) => p.points))[pi] : null;
    const teamPlace = ti >= 0 ? placesWithTies(st.teams.map((t) => t.points))[ti] : null;
    const decisive = teamMode ? teamPlace : place;
    return {
      season: X.season, live: false, source: 'standings', teams: teamMode, place, of: st.players.length,
      points: pi >= 0 ? st.players[pi].points : null,
      team: teamIdx >= 0 ? X.teams[teamIdx].name : null, teamPlace, teamPoints: ti >= 0 ? st.teams[ti].points : null, teamsCount: st.teams.length,
      won: decisive === 1, podium: decisive != null && decisive <= 3,
    };
  }
  if (!X.byKey.has(key)) return null;
  const n = X.days.length;
  const place = n ? tableRanksByDay(X, model)[n - 1][key] ?? null : null;
  const ts = teamMode ? teamStandings(X, model) : [];
  const tPos = teamIdx >= 0 ? ts.findIndex((t) => t.index === teamIdx) : -1;
  const teamPlace = tPos >= 0 ? tPos + 1 : null;
  let won = false;
  if (model.ended) won = teamMode ? model.ended.team === teamIdx : model.ended.key === key;
  else if (v.archived) won = (teamMode ? teamPlace : place) === 1; // ended by hand: the leader
  const decisive = teamMode ? teamPlace : place;
  return {
    season: X.season, live: !finished, source: 'days', teams: teamMode, place, of: X.roster.length,
    points: model.totals[key] ?? 0,
    team: teamIdx >= 0 ? X.teams[teamIdx].name : null, teamPlace, teamPoints: tPos >= 0 ? ts[tPos].total : null, teamsCount: X.teams.length,
    won: finished && won, podium: finished && decisive != null && decisive <= 3,
  };
}

export function allTimeStats(views: SeasonView[], key: string): AllTimeStats {
  const seasons: SeasonLine[] = [];
  let name = key;
  let days = 0, rolled = 0, missed = 0, dayFirsts = 0, dayLasts = 0, rankSum = 0, approxDays = 0, daySeasons = 0;
  let bestRoll: AllTimeStats['bestRoll'] = null;
  let bestStreak: AllTimeStats['bestStreak'] = null;
  const eps: number[] = [];
  for (const v of views) {
    const line = seasonLine(v, key);
    if (!line) continue;
    seasons.push(line);
    if (v.X.byKey.has(key)) name = playerName(v.X, key);
    if (line.source !== 'days' || !v.X.days.length) continue;
    daySeasons++;
    const st = playerStats(v.X, v.model, key);
    const series = playerSeries(v.X, v.model, key).filter((d) => d.counted && !d.pending);
    days += st.days; rolled += st.rolled; missed += st.missed; dayFirsts += st.wins;
    dayLasts += series.filter((d) => !d.missed && d.dayRank === v.X.roster.length).length;
    if (st.avgDayRank != null) rankSum += st.avgDayRank * st.rolled;
    approxDays += st.approxDays.length;
    if (st.bestRoll && (!bestRoll || st.bestRoll.ep > bestRoll.ep)) bestRoll = { ...st.bestRoll, season: v.X.season };
    if (st.longestPlus > 0 && (!bestStreak || st.longestPlus > bestStreak.len)) bestStreak = { len: st.longestPlus, season: v.X.season };
    for (const d of series) if (!d.missed && !d.approx && d.ep != null) eps.push(d.ep);
  }
  const done = seasons.filter((s) => !s.live);
  return {
    key, name, seasons,
    played: seasons.length, finished: done.length,
    won: done.filter((s) => s.won).length, podiums: done.filter((s) => s.podium).length,
    daySeasons, days, rolled, missed, dayFirsts, dayLasts,
    avgDayRank: rolled ? rankSum / rolled : null,
    bestRoll, medianEP: median(eps), bestStreak, approxDays,
  };
}
