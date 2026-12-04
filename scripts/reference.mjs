// Loads the ORIGINAL scoring functions straight out of the userscript, so the bot can be compared with it.
// The userscript is private (it contains the real roster) and is never committed: it is read from
// rngdle-liga/rngdle-liga.user.js (git-ignored) or from the path in $RNGDLE_USERSCRIPT.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const USERSCRIPT_PATH = process.env.RNGDLE_USERSCRIPT || resolve(root, 'rngdle-liga/rngdle-liga.user.js');
export const hasUserscript = () => existsSync(USERSCRIPT_PATH);

function slice(src, start, end) {
  const a = src.indexOf(start);
  if (a < 0) throw new Error(`userscript: nie znaleziono "${start}"`);
  const b = src.indexOf(end, a);
  if (b < 0) throw new Error(`userscript: nie znaleziono "${end}"`);
  return src.slice(a, b);
}
function match(src, re, what) {
  const m = re.exec(src);
  if (!m) throw new Error(`userscript: nie znaleziono ${what}`);
  return m[0];
}

export function loadReference(path = USERSCRIPT_PATH) {
  const src = readFileSync(path, 'utf8');
  const code = [
    slice(src, 'const TIERS = [', 'const byId'),
    slice(src, 'function tierForEP', '// The labels'),
    match(src, /const normName = [^\n]+\n/, 'normName'),
    slice(src, 'function makeRoster', 'let ROSTER'),
    slice(src, '/* ── scoring (pure) ── */', 'const playerName'),
    // season table order, from the panel
    'function standingOrder(X, model) {\n  const n = X.days.length;\n' +
      match(src, /const lastRank = [^\n]+\n[^\n]+\n\s*const standing = [\s\S]*?a\.order - b\.order\);/, 'standing sort') +
      '\n  return standing.map((s) => [s.key, s.total]);\n}',
    // team table order, from the panel
    'function teamOrder(X, model) {\n  const winTeam = model.ended ? model.ended.team : null;\n' +
      '  const teamMode = X.mode === "teams" && X.teams.length > 0;\n' +
      '  const order = X.teams.map((t, i) => ({ t, i, total: model.teamTotals[i] }));\n' +
      match(src, /if \(teamMode\) order\.sort\([^\n]+\n/, 'team sort') +
      '  return order.map((o) => [o.i, o.total]);\n}',
    'return { TIERS, tierForEP, normName, makeRoster, qualityFor, placementFor, lastPlacePts, teamOf, computeDay, computeSeason, standingOrder, teamOrder };',
  ].join('\n');
  const ref = new Function(code)();

  // Contexts built exactly like the userscript does (applyRemoteConfig + normalizeLeague + ctxCurrent / ctxArchive).
  const normDay = (d) => ({
    ...d,
    date: String((d && d.date) || ''),
    rolls: Object.fromEntries(Object.entries((d && d.rolls) || {}).map(([k, ep]) => [ref.normName(k), Number(ep)])),
    ...(d && d.skipped ? { skipped: d.skipped.map(ref.normName) } : {}),
  });
  const currentRules = (cfg) => ({ quality: cfg.quality, placement: cfg.placement, notRolled: cfg.notRolled, winPoints: Number(cfg.winPoints) });
  ref.ctxCurrent = (cfg, league) => {
    const R = ref.makeRoster(cfg.roster.map(String));
    const teams = (Array.isArray(cfg.teams) ? cfg.teams : []).map((t, i) => ({
      name: String((t && t.name) || `Drużyna ${i + 1}`),
      members: ((t && t.members) || []).map(ref.normName).filter((k) => R.byKey.has(k)),
    }));
    const rules = currentRules(cfg);
    return { season: Number(league.season), days: (league.days || []).map(normDay), roster: R.list, byKey: R.byKey, rules,
      mode: cfg.mode === 'teams' && teams.length ? 'teams' : 'solo', teams, teamWinPoints: Number(cfg.teamWinPoints) || rules.winPoints, current: true };
  };
  ref.ctxArchive = (a, cfg) => {
    const R = ref.makeRoster(a.roster || cfg.roster);
    const rules = a.rules || currentRules(cfg);
    // the userscript keeps its own archive's team members as normalized keys already
    const teams = (a.teams || []).map((t) => ({ name: t.name, members: (t.members || []).map(ref.normName) }));
    return { season: a.season, days: (a.days || []).map(normDay), roster: R.list, byKey: R.byKey, rules, mode: a.mode || 'solo',
      teams, teamWinPoints: a.teamWinPoints || rules.winPoints, current: false, result: a.result };
  };
  return ref;
}

/** Plain-JSON snapshot of a season model (what the tests compare). */
export function snapshot(ref, X, lastFinal) {
  const m = ref.computeSeason(X, lastFinal);
  return {
    totals: m.totals,
    teamTotals: m.teamTotals,
    perDayTeam: m.perDayTeam,
    ended: m.ended,
    perDay: m.perDay.map((rows) => rows.map((r) => ({ key: r.key, ep: r.ep, rank: r.rank, tier: r.tier ? r.tier.id : null, win: r.win, missed: r.missed, quality: r.quality, position: r.position, daily: r.daily }))),
    standings: ref.standingOrder(X, m),
    teams: ref.teamOrder(X, m),
  };
}

/** Golden data for one test case: current season (open and closed) + every archived season. */
export function goldenFor(ref, { config, league }) {
  const cur = ref.ctxCurrent(config, league);
  return {
    current: snapshot(ref, cur, false),
    currentFinal: snapshot(ref, cur, true),
    archive: (league.archive || []).map((a) => snapshot(ref, ref.ctxArchive(a, config), true)),
  };
}
