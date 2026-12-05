/**
 * A deterministic FICTIONAL league for chart/stat tests and the PNG preview (scripts/preview-charts.ts).
 * No real nicks or team names: everything here is made up.
 */
import type { Snapshot } from '../src/github';
import type { LeagueConfig, LeagueData } from '../src/scoring';

export const FICT_ROSTER = ['Kostka', 'Zolty_Kot', 'MglaPoranna', 'Rzutnik', 'Pan Kot', 'Lisek', 'Bober', 'Sowa'];

/** Small LCG so the data is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const QUALITY = { trash: 5, terrible: -2, bad: -1, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: 'WIN' };
const PLACEMENT = { '1': 5, '2': 4, '3': 3, '4': 2, '5': 1, '-2': -1, '-1': -2 };

/** EP drawn roughly like real rolls: mostly common/uncommon/rare, sometimes epic+, rarely mythic+. */
function ep(r: () => number): number {
  const x = r();
  if (x < 0.06) return Math.round(500 + r() * 1400);
  if (x < 0.14) return Math.round(2000 + r() * 1400);
  if (x < 0.45) return Math.round(3500 + r() * 2400);
  if (x < 0.72) return Math.round(6000 + r() * 3900);
  if (x < 0.88) return Math.round(10000 + r() * 9000);
  if (x < 0.95) return Math.round(20000 + r() * 9000);
  if (x < 0.985) return Math.round(30000 + r() * 60000);
  return Math.round(100000 + r() * 500000);
}

/** 14 made-up players in 7 made-up teams (stress test for the league image). */
export const FICT_ROSTER_BIG = [...FICT_ROSTER, 'Jeżozwierz', 'Ćma_Nocna', 'Żuraw', 'Bardzo_Dlugi_Nick_Gracza_123', 'Łoś 🎲', 'Kruk'];
const BIG_TEAMS = ['Smoki', 'Jeże', 'Wydry', 'Bardzo Długa Nazwa Drużyny Testowej', 'Rysie', 'Sokoły', 'Żubry'];

export function fictionalLeague(opts: { days?: number; teams?: boolean; openLastDay?: boolean; seed?: number; big?: boolean } = {}): Snapshot {
  const FICT_ROSTER_USED = opts.big ? FICT_ROSTER_BIG : FICT_ROSTER;
  const n = opts.days ?? 24;
  const r = rng(opts.seed ?? 7);
  const days = Array.from({ length: n }, (_, i) => {
    const rolls: Record<string, number> = {};
    const skipped: string[] = [];
    for (const name of FICT_ROSTER_USED) {
      const last = i === n - 1 && opts.openLastDay;
      const miss = r() < 0.08;
      if (last && r() < 0.4) continue; // still pending today
      if (miss) { if (r() < 0.5) skipped.push(name); continue; } // skipped, or simply no entry on a finished day
      rolls[name] = ep(r);
    }
    return { date: `2026-11-${String(i + 1).padStart(2, '0')}`, rolls, skipped };
  });
  const config: LeagueConfig = {
    roster: FICT_ROSTER_USED, winPoints: 120, quality: QUALITY, placement: PLACEMENT, notRolled: { quality: -1, position: 'last' },
    mode: opts.teams ? 'teams' : 'solo', teamWinPoints: 300,
    teams: opts.big
      ? BIG_TEAMS.map((name, t) => ({ name, members: FICT_ROSTER_BIG.filter((_, i) => i % 7 === t), ...(t === 2 ? { color: '#20c997' } : {}) }))
      : [
        { name: 'Drużyna Smoków', members: FICT_ROSTER.filter((_, i) => i % 2 === 0), color: '#ff6b6b' },
        { name: 'Drużyna Jeży', members: FICT_ROSTER.filter((_, i) => i % 2 === 1) },
      ],
  };
  const league: LeagueData = {
    season: 5, days, colors: { kostka: '#ffd43b', zoltykot: 'rgb(105, 219, 124)', rzutnik: '#74c0fc', sowa: '#e599f7', kruk: '#ffa8a8', zuraw: '#ffe066' }, prevDay: null,
    archive: [{ season: 4, result: '🏆 Sowa (60 pkt)', mode: 'solo', roster: FICT_ROSTER.slice(0, 6), days: days.slice(0, 10), rules: { quality: QUALITY, placement: PLACEMENT, notRolled: { quality: -1, position: 'last' }, winPoints: 60 } }],
  };
  return { config, league };
}
