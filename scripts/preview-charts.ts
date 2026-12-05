// PNG preview of the charts on the FICTIONAL league (test/fictional.ts), rendered by QuickChart.
//   npm.cmd run preview-charts   (PNG files land in .preview/, gitignored)
// Sends only made-up names to QuickChart. Prints file sizes (Discord limit: 10 MiB per file).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLAYER_KINDS } from '../src/chart';
import { pickSeason, type SeasonView } from '../src/format';
import { DISCORD_FILE_MAX, renderChart } from '../src/quickchart';
import { normName } from '../src/scoring';
import { fictionalLeague } from '../test/fictional';
import { globalChartSpec, playerChartSpec } from '../src/wykres';
import { rarityChart } from '../src/chart';
import { playerStats } from '../src/stats';
import { leagueImageSpec } from '../src/leagueimg';

const out = process.argv[2] || 'chart-preview';
mkdirSync(out, { recursive: true });

const snap = fictionalLeague({ days: 24, openLastDay: true });
const v = pickSeason(snap.config, snap.league) as SeasonView;
const jobs: Array<[string, ReturnType<typeof playerChartSpec>]> = [];
const only = process.argv[3];
const bv0 = () => { const b = fictionalLeague({ days: 16, teams: true, big: true, seed: 3 }); return pickSeason(b.config, b.league) as SeasonView; };
for (const kind of PLAYER_KINDS) jobs.push([`gracz-${kind}`, playerChartSpec(v, normName('Kostka'), kind)]);
jobs.push(['gracz-wszystko-2', playerChartSpec(v, normName('Pan Kot'), 'wszystko')]);
for (const view of ['punkty', 'miejsca', 'druzyny'] as const) {
  const g = globalChartSpec(view === 'druzyny' ? bv0() : v, view);
  if (typeof g !== 'string') jobs.push([`global-${view}`, g]);
}
{ const st = playerStats(v.X, v.model, normName('Kostka')); jobs.push(['gracz-rzadkosc', rarityChart({ season: 5, name: 'Kostka', rarity: st.rarity, missed: st.missed })]); }
// league view images: 14 players in 7 teams, and solo
const big = fictionalLeague({ days: 9, teams: true, big: true, openLastDay: true, seed: 11 });
const bv = pickSeason(big.config, big.league) as SeasonView;
jobs.push(['tabela-druzyny', leagueImageSpec({ v: bv, di: bv.X.days.length - 1, kind: 'tabela', dateLabel: '2026-11-09', colors: bv.playerColors })]);
jobs.push(['dzien-druzyny', leagueImageSpec({ v: bv, di: bv.X.days.length - 1, kind: 'dzien', dateLabel: '2026-11-09', colors: bv.playerColors })]);
jobs.push(['tabela-solo', leagueImageSpec({ v, di: v.X.days.length - 1, kind: 'tabela', dateLabel: '2026-11-24', colors: v.playerColors })]);

for (const [name, spec] of jobs.filter(([n]) => !only || n.startsWith(only))) {
  const r = await renderChart(spec, undefined, 15000);
  if (!r.png) { console.log(`${name}: brak PNG (${r.reason})`); continue; }
  const file = join(out, `${name}.png`);
  writeFileSync(file, r.png);
  console.log(`${name}: ${spec.width}×${spec.height} px ×2 → ${(r.png.length / 1024).toFixed(0)} KB (limit ${DISCORD_FILE_MAX / 1048576} MiB) ${file}`);
}
