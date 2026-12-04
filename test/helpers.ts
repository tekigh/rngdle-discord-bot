import { computeSeason, ctxArchive, ctxCurrent, standings, teamStandings, type Ctx, type LeagueConfig, type LeagueData } from '../src/scoring';

/** Same shape as scripts/reference.mjs → snapshot(), so the bot can be compared with the userscript. */
export function botSnapshot(X: Ctx, lastFinal: boolean) {
  const m = computeSeason(X, lastFinal);
  return {
    totals: m.totals,
    teamTotals: m.teamTotals,
    perDayTeam: m.perDayTeam,
    ended: m.ended,
    perDay: m.perDay.map((rows) => rows.map((r) => ({ key: r.key, ep: r.ep, rank: r.rank, tier: r.tier ? r.tier.id : null, win: r.win, missed: r.missed, quality: r.quality, position: r.position, daily: r.daily }))),
    standings: standings(X, m).map((s) => [s.key, s.total]),
    teams: teamStandings(X, m).map((t) => [t.index, t.total]),
  };
}

export function botGolden({ config, league }: { config: LeagueConfig; league: LeagueData }) {
  const cur = ctxCurrent(config, league);
  return {
    current: botSnapshot(cur, false),
    currentFinal: botSnapshot(cur, true),
    archive: (league.archive || []).map((a) => botSnapshot(ctxArchive(a, config), true)),
  };
}
