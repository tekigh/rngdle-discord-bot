// Randomized comparison with the ORIGINAL userscript. Runs only where the private userscript exists locally
// (it is git-ignored), so the public repo / CI just skips it and relies on golden.json.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS helper
import { hasUserscript, loadReference, goldenFor } from '../scripts/reference.mjs';
import { botGolden } from './helpers';

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}
const NAMES = ['Alfa', 'Bravo_2', 'Ćma', 'delta', '77', 'Echo Echo', 'Foxtrot', 'Gżegżółka', '5', 'Hotel', 'India', 'Julia'];
const EPS = [0, 1999, 2000, 2500, 3500, 6000, 10000, 20000, 30000, 100000, 500000, 1000000, 10000000, 50000001];

function randomCase(r: () => number) {
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const roster = NAMES.filter(() => r() < 0.7);
  if (roster.length < 2) roster.push('Zapas1', 'Zapas2');
  const ep = () => (r() < 0.5 ? pick(EPS) : Math.floor(r() ** 3 * 60_000_000)) + (r() < 0.2 ? 0 : Math.floor(r() * 3));
  const day = () => {
    const rolls: Record<string, number> = {};
    for (const n of roster) if (r() < 0.8) rolls[r() < 0.5 ? n : n.toLowerCase()] = r() < 0.15 ? 20000 : ep();
    if (r() < 0.2) rolls['Obcy'] = ep();
    const d: Record<string, unknown> = { date: '2026-11-01', rolls };
    if (r() < 0.4) d.skipped = roster.filter((n) => !(n in rolls) && r() < 0.6);
    return d;
  };
  const quality = { trash: pick([5, 0]), terrible: -2, bad: -1, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: r() < 0.8 ? 'WIN' : 40 };
  const placement = pick([{ 1: 5, 2: 4, 3: 3, 4: 2, 5: 1, '-2': -1, '-1': -2 }, { 1: 3, 2: 2, '-1': -1 }, { 1: 5, 2: 5, 3: 1, '-3': -1, '-1': -3 }]);
  const notRolled = { quality: pick([-1, -2, 0]), position: r() < 0.7 ? 'last' : pick([-4, 0]) };
  const teams = roster.length > 3 && r() < 0.5
    ? [{ name: 'A', members: roster.filter(() => r() < 0.4) }, { name: 'B', members: roster.filter(() => r() < 0.4) }, { name: 'C', members: ['Obcy'] }]
    : [];
  const config = { roster, winPoints: pick([10, 20, 50]), quality, placement, notRolled, mode: teams.length && r() < 0.8 ? 'teams' : 'solo', teamWinPoints: pick([15, 40, 0]), teams };
  const days = Array.from({ length: 1 + Math.floor(r() * 8) }, day);
  const archive = r() < 0.5 ? [{ season: 1, result: 'x', mode: r() < 0.5 ? 'teams' : 'solo', teams: [{ name: 'X', members: roster.slice(0, 2).map((n) => n.toLowerCase()) }],
    teamWinPoints: 25, rules: { quality, placement: { 1: 2, '-1': -1 }, notRolled: { quality: -1, position: 'last' }, winPoints: 15 },
    roster: roster.slice(0, 3), days: Array.from({ length: 1 + Math.floor(r() * 5) }, day) }] : [];
  return { config, league: { season: 2, days, archive } };
}

describe.skipIf(!hasUserscript())('losowe porównanie z oryginalnym skryptem (lokalnie)', () => {
  const ref = hasUserscript() ? loadReference() : null;
  it('2000 losowych lig daje identyczne wyniki', () => {
    const r = rng(20261204);
    for (let i = 0; i < 2000; i++) {
      const c = randomCase(r);
      const want = JSON.parse(JSON.stringify(goldenFor(ref, c)));
      const got = JSON.parse(JSON.stringify(botGolden(c as never)));
      if (JSON.stringify(got) !== JSON.stringify(want)) expect({ i, case: c, got }).toEqual({ i, case: c, got: want });
    }
  });
});
