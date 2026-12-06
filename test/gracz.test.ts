import { afterEach, describe, expect, it, vi } from 'vitest';
import { globalChart } from '../src/chart';
import { pickSeason, rulesEmbed, type SeasonView } from '../src/format';
import { quickChartBody } from '../src/quickchart';
import type { LeagueConfig, LeagueData } from '../src/scoring';
import { playerSeries, playerStats, teamTotalsByDay } from '../src/stats';
import { globalChartSpec, playerCardEmbed, playerCardReply, playerTextEmbeds } from '../src/wykres';
import { fictionalLeague } from './fictional';

/* A tiny fictional league, every number below is computed by hand. */
const CFG: LeagueConfig = {
  roster: ['Alfa', 'Bravo', 'Charlie'], winPoints: 100,
  quality: { trash: 0, terrible: 0, bad: 0, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: 'WIN' },
  placement: { 1: 5, 2: 4, '-1': -2 }, notRolled: { quality: -1, position: 'last' }, mode: 'solo',
};
const LEAGUE: LeagueData = {
  season: 3,
  days: [
    { date: '2026-11-01', rolls: { alfa: 12000, bravo: 7000, charlie: 4000 } }, // A rare #1 = 7, B uncommon #2 = 5, C common #3 = -2
    { date: '2026-11-02', rolls: { charlie: 7000, bravo: 4000 } }, //             A missed = -1-2 = -3, C #1 = 6, B #2 = 4
    { date: '2026-11-03', rolls: { bravo: 12000, charlie: 7000, alfa: 4000 } }, // B #1 = 7, C #2 = 5, A #3 = -2
  ],
};
const v = () => pickSeason(CFG, LEAGUE) as SeasonView;
afterEach(() => vi.unstubAllGlobals());

describe('/gracz: statystyki (ręcznie policzone)', () => {
  it('Alfa: tabela, dni, miejsca, najlepszy/najgorszy dzień, roll, mediana, punkty, porównanie z ligą', () => {
    const s = playerStats(v().X, v().model, 'alfa');
    expect(s).toMatchObject({
      tableRank: 3, total: 2, team: null, teamShare: null, days: 3, rolled: 2, missed: 1, avgDayRank: 2, wins: 1, podiums: 2,
      best: { day: 0, daily: 7, tierName: 'Rare', missed: false }, worst: { day: 1, daily: -3, missed: true },
      longestPlus: 1, currentPlus: 0, bestRoll: { ep: 12000, tierName: 'Rare', day: 0 }, medianEP: 8000, qualityPts: 1, positionPts: 1,
      leagueAvgDaily: 3, leagueAvgDayRank: 15 / 8,
    });
    expect(s.avgDaily).toBeCloseTo(2 / 3);
    expect(s.rarity).toEqual([{ id: 'common', name: 'Common', count: 1 }, { id: 'rare', name: 'Rare', count: 1 }]);
  });
  it('Bravo: seria dni na plusie 3 (najdłuższa i obecna), 1. miejsce', () => {
    const s = playerStats(v().X, v().model, 'bravo');
    expect(s).toMatchObject({ tableRank: 1, total: 16, longestPlus: 3, currentPlus: 3, missed: 0, wins: 1, podiums: 3 });
  });
  it('dzień w toku (bez rolla) się nie liczy; drużyny: udział w punktach drużyny', () => {
    const open: LeagueData = { ...LEAGUE, days: [...LEAGUE.days!, { date: '2026-11-04', rolls: { bravo: 5000 } }] };
    const s = playerStats((pickSeason(CFG, open) as SeasonView).X, (pickSeason(CFG, open) as SeasonView).model, 'alfa');
    expect(s.days).toBe(3);
    const t = pickSeason({ ...CFG, mode: 'teams', teams: [{ name: 'Drużyna Testowa', members: ['Alfa', 'Bravo'] }, { name: 'Inna', members: ['Charlie'] }] }, LEAGUE) as SeasonView;
    const st = playerStats(t.X, t.model, 'alfa');
    expect(st.team).toBe(0);
    expect(st.teamShare).toBeCloseTo(2 / 18);
    expect(teamTotalsByDay(t.X, t.model)).toEqual([[12, -2], [13, 4], [18, 9]]); // cumulative
  });
  it('karta: pola i limity Discorda (≤ 25 pól, ≤ 1024 znaki), stopka o brakujących danych', () => {
    const e = playerCardEmbed(v(), playerStats(v().X, v().model, 'alfa'));
    expect(e.title).toBe('Sezon 3 · Alfa');
    expect(e.fields!.length).toBeLessThanOrEqual(25);
    for (const f of e.fields!) expect(f.value.length).toBeLessThanOrEqual(1024);
    const all = JSON.stringify(e);
    expect(all).toContain('**3.** miejsce · **2/100** pkt');
    expect(all).toContain('-3 (dzień 2, brak rolla)');
    expect(e.fields!.find((f) => f.name === 'Średnie miejsce dnia')!.value).toBe('**2,0** · liga 1,9 ▼ gorzej niż średnia'); // lower place = better
    expect(e.fields!.find((f) => f.name === 'Średnia dniówka')!.value).toContain('▼ gorzej');
    const b = playerCardEmbed(v(), playerStats(v().X, v().model, 'bravo'));
    expect(b.fields!.find((f) => f.name === 'Średnia dniówka')!.value).toBe('**5,3** · liga 3,0 ▲ lepiej niż średnia');
    expect(e.footer!.text).toContain('Godzin rolli');
  });
  it('karta z małym wykresem rzadkości (PNG) albo bez niego z notką', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))));
    const ok = await playerCardReply(v(), 'alfa');
    expect(ok.msg.embeds![0].image!.url).toBe('attachment://wykres.png');
    expect(ok.msg.files).toHaveLength(1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 429 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = await playerCardReply(v(), 'alfa');
    expect(bad.msg.files).toBeUndefined();
    expect(bad.msg.content).toContain('wykres chwilowo niedostępny');
    expect(bad.msg.embeds![0].fields!.length).toBeGreaterThan(5);
    warn.mockRestore();
  });
});

describe('dni z przybliżonymi EP (approx) i notka archiwum', () => {
  // day 1 has placeholder EP: points, places and rarities count, EP records skip it
  const APPROX: LeagueData = { ...LEAGUE, days: [{ ...LEAGUE.days![0], approx: true }, ...LEAGUE.days!.slice(1)] };
  const av = () => pickSeason(CFG, APPROX) as SeasonView;
  it('punkty, miejsca i rzadkości bez zmian; najwyższy roll i mediana tylko z prawdziwych EP', () => {
    const exact = playerStats(v().X, v().model, 'alfa');
    const s = playerStats(av().X, av().model, 'alfa');
    expect({ ...s, bestRoll: null, medianEP: null, approxDays: [] }).toEqual({ ...exact, bestRoll: null, medianEP: null, approxDays: [] });
    expect(s.rarity).toEqual(exact.rarity);
    expect(s.bestRoll).toEqual({ ep: 4000, tierName: 'Common', day: 2 }); // the 12 000 of day 1 is a placeholder
    expect(s.medianEP).toBe(4000);
    expect(s.approxDays).toEqual([1]);
    expect(playerStats(av().X, av().model, 'bravo').approxDays).toEqual([1]);
  });
  it('karta: stopka o przybliżonych dniach; tabela tekstowa: ≈ przy EP', () => {
    const e = playerCardEmbed(av(), playerStats(av().X, av().model, 'alfa'));
    expect(e.footer!.text).toContain('EP z dni 1 są przybliżone');
    expect(playerCardEmbed(v(), playerStats(v().X, v().model, 'alfa')).footer!.text).not.toContain('przybliżone');
    const txt = JSON.stringify(playerTextEmbeds(av(), 'alfa', playerSeries(av().X, av().model, 'alfa')));
    expect(txt).toContain('≈12 000');
    expect(txt).toContain('≈ = EP przybliżone');
  });
  it('archiwum: approx i notka przechodzą do sezonu, notka w /zasady (z nazwami wyświetlanymi)', () => {
    const cfg: LeagueConfig = { ...CFG, botDisplay: { names: { Alfa: 'Zmyslony' } } };
    const league: LeagueData = { season: 4, days: [], archive: [{ season: 3, result: '🏆 Bravo (16 pkt)', days: APPROX.days, roster: CFG.roster,
      rules: { quality: CFG.quality!, placement: CFG.placement!, notRolled: CFG.notRolled!, winPoints: 100 }, note: 'Zmiana zasad w trakcie, Alfa protestował.' }] };
    const a = pickSeason(cfg, league, 3) as SeasonView;
    expect(a.X.days[0].approx).toBe(true);
    expect(a.X.days[1].approx).toBeUndefined();
    const f = rulesEmbed(a).fields!.find((x) => x.name === 'Uwaga')!;
    expect(f.value).toBe('Zmiana zasad w trakcie, Zmyslony protestował.');
    expect(rulesEmbed(v()).fields!.some((x) => x.name === 'Uwaga')).toBe(false);
  });
});

describe('/wykres global', () => {
  const body = (spec: ReturnType<typeof globalChart>) => JSON.stringify(quickChartBody(spec));
  it('punkty: linia na gracza w kolejności tabeli, brak rolla jako szary krzyżyk, nazwa na końcu linii', () => {
    const spec = globalChartSpec(v(), 'punkty');
    if (typeof spec === 'string') throw new Error(spec);
    const ds = (spec.chart as any).data.datasets;
    const players = ds.filter((d: any) => d.label !== 'brak rolla').reverse(); // drawn in reverse
    expect(players.map((d: any) => d.label)).toEqual(['Bravo', 'Charlie', 'Alfa']);
    expect(players[2].data.map((p: any) => p.y)).toEqual([7, 4, 2]);
    expect(players[2].pointStyle).toEqual(['circle', 'crossRot', 'circle']);
    expect(players[2].datalabels.display).toEqual([false, false, 'auto']);
    expect(ds.some((d: any) => d.label === 'brak rolla')).toBe(true);
    expect(body(spec)).not.toMatch(/function|=>/);
  });
  it('miejsca: oś odwrócona 1…N, wartości = miejsce w tabeli po dniu', () => {
    const spec = globalChartSpec(v(), 'miejsca');
    if (typeof spec === 'string') throw new Error(spec);
    expect((spec.chart as any).options.scales.y).toMatchObject({ reverse: true, min: 1, max: 3 });
    const alfa = (spec.chart as any).data.datasets.find((d: any) => d.label === 'Alfa');
    expect(alfa.data.map((p: any) => p.y)).toEqual([1, 3, 3]); // after day 2 Alfa and Charlie have 4 pts: the day's place breaks the tie
  });
  it('drużyny: tylko w trybie drużyn; linia celu tylko blisko celu', () => {
    expect(globalChartSpec(v(), 'druzyny')).toMatch(/trybie solo/);
    const far = globalChart({ season: 1, view: 'druzyny', days: 2, goal: 300, lines: [{ name: 'A', color: '#fff', values: [10, 20] }] });
    expect((far.chart as any).options.plugins.annotation.annotations.goal).toBeUndefined();
    expect((far.chart as any).options.plugins.title.text).toContain('(cel 300)');
    const near = globalChart({ season: 1, view: 'druzyny', days: 2, goal: 30, lines: [{ name: 'A', color: '#fff', values: [10, 20] }] });
    expect((near.chart as any).options.plugins.annotation.annotations.goal.yMin).toBe(30);
  });
  it('tylko nazwy wyświetlane, legenda pod wykresem przy > 10 liniach', () => {
    const snap = fictionalLeague({ days: 6, teams: true, big: true });
    snap.config.botDisplay = { names: { Kostka: 'Zmyslony Pseudonim', Smoki: 'Inna Druzyna' }, blockedWords: ['sowa'] };
    const dv = pickSeason(snap.config, snap.league) as SeasonView;
    for (const view of ['punkty', 'miejsca', 'druzyny'] as const) {
      const spec = globalChartSpec(dv, view);
      if (typeof spec === 'string') throw new Error(spec);
      expect(body(spec)).not.toMatch(/kostka|smoki|sowa/i);
    }
    const spec = globalChartSpec(dv, 'punkty') as ReturnType<typeof globalChart>;
    expect((spec.chart as any).options.plugins.legend.position).toBe('bottom');
    expect(spec.height).toBeGreaterThan(520);
  });
});
