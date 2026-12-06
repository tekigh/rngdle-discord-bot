import { afterEach, describe, expect, it, vi } from 'vitest';
import { allSeasons, allTimeStats, seasonLine } from '../src/alltime';
import { seasonPlacesChart } from '../src/chart';
import { pickSeason, type SeasonView } from '../src/format';
import { quickChartBody } from '../src/quickchart';
import { placesWithTies, type ArchiveEntry, type LeagueConfig, type LeagueData } from '../src/scoring';
import { runCommand } from '../src/commands';
import { playerStats } from '../src/stats';
import { allTimeCardEmbed, allTimeReply, allTimeShort, playerCardEmbed, resolvePlayer, seasonLineText } from '../src/wykres';

/*
 * Fictional league, every number computed by hand:
 *  S1 results only (team season): Drużyna Testowa A (Alfa, Bravo) 100 pkt, Inna Drużyna (Charlie, Delta) 60;
 *     players: Alfa 60, Charlie 60, Bravo 40, Delta 10.
 *  S2 days (solo, goal 12), day 1 = placeholder EP:
 *     d1 A 12000 rare #1 = 7, B 7000 #2 = 5, C 4000 #3 = -2
 *     d2 C 7000 #1 = 6, B 4000 #2 = 4, A missed = -3
 *     d3 B 12000 #1 = 7, C 7000 #2 = 5, A 4000 #3 = -2   → B 16 (ends on day 3), C 9, A 2
 *  S3 current, open: A 30000 anomaly #1 = 9, B 5000 #2 = 4, C pending.
 */
const RULES = {
  quality: { trash: 0, terrible: 0, bad: 0, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: 'WIN' as const },
  placement: { 1: 5, 2: 4, '-1': -2 }, notRolled: { quality: -1, position: 'last' as const },
};
const CFG: LeagueConfig = { roster: ['Alfa', 'Bravo', 'Charlie'], winPoints: 100, mode: 'solo', ...RULES };
const S1: ArchiveEntry = {
  season: 1, result: '🏆 Drużyna Testowa A (100 pkt)', mode: 'teams', teamWinPoints: 100, days: [],
  roster: ['Alfa', 'Bravo', 'Charlie', 'Delta'], rules: { ...RULES, winPoints: 100 },
  teams: [{ name: 'Drużyna Testowa A', members: ['Alfa', 'Bravo'] }, { name: 'Inna Drużyna', members: ['Charlie', 'Delta'] }],
  standings: { teams: [{ name: 'Drużyna Testowa A', points: 100 }, { name: 'Inna Drużyna', points: 60 }], players: [{ name: 'Alfa', points: 60 }, { name: 'Charlie', points: 60 }, { name: 'Bravo', points: 40 }, { name: 'Delta', points: 10 }] },
};
const S2: ArchiveEntry = {
  season: 2, result: '🏆 Bravo (16 pkt)', mode: 'solo', roster: CFG.roster, rules: { ...RULES, winPoints: 12 },
  days: [
    { date: '2026-11-01', rolls: { alfa: 12000, bravo: 7000, charlie: 4000 }, approx: true },
    { date: '2026-11-02', rolls: { charlie: 7000, bravo: 4000 } },
    { date: '2026-11-03', rolls: { bravo: 12000, charlie: 7000, alfa: 4000 } },
  ],
};
const LEAGUE: LeagueData = { season: 3, days: [{ date: '2026-12-01', rolls: { alfa: 30000, bravo: 5000 } }], archive: [S1, S2] };
const views = (cfg = CFG, league = LEAGUE) => allSeasons(cfg, league);
afterEach(() => vi.unstubAllGlobals());

describe('/gracz all-time: statystyki (ręcznie policzone)', () => {
  it('Alfa: 3 sezony, 1 wygrany (drużyna w S1), 2 podia, bieżący w toku się nie liczy', () => {
    const a = allTimeStats(views(), 'alfa');
    expect(a).toMatchObject({ played: 3, finished: 2, won: 1, podiums: 2, daySeasons: 2, days: 4, rolled: 3, missed: 1, dayFirsts: 2, dayLasts: 1, approxDays: 1 });
    expect(a.avgDayRank).toBeCloseTo(5 / 3);
    expect(a.bestRoll).toEqual({ ep: 30000, tierName: 'Anomaly', season: 3, day: 0 });
    expect(a.medianEP).toBe(17000); // 4000 and 30000; the 12 000 of the placeholder day is left out
    expect(a.bestStreak).toEqual({ len: 1, season: 2 });
    expect(a.seasons).toEqual([
      { season: 1, live: false, source: 'standings', teams: true, place: 1, of: 4, points: 60, team: 'Drużyna Testowa A', teamPlace: 1, teamPoints: 100, teamsCount: 2, won: true, podium: true },
      { season: 2, live: false, source: 'days', teams: false, place: 3, of: 3, points: 2, team: null, teamPlace: null, teamPoints: null, teamsCount: 0, won: false, podium: true },
      { season: 3, live: true, source: 'days', teams: false, place: 1, of: 3, points: 9, team: null, teamPlace: null, teamPoints: null, teamsCount: 0, won: false, podium: false },
    ]);
  });
  it('Bravo wygrał S2 (koniec w dniu 3) i z drużyną S1; Delta tylko w sezonie bez dni', () => {
    expect(allTimeStats(views(), 'bravo')).toMatchObject({ played: 3, won: 2, podiums: 2 });
    const d = allTimeStats(views(), 'delta');
    expect(d).toMatchObject({ played: 1, won: 0, podiums: 1, daySeasons: 0, days: 0, bestRoll: null });
    expect(d.seasons[0]).toMatchObject({ place: 4, team: 'Inna Drużyna', teamPlace: 2 });
  });
  it('sezon drużynowy z samymi punktami drużyn: miejsce gracza nieznane, wygrana wg drużyny', () => {
    const only: ArchiveEntry = { ...S1, standings: { teams: S1.standings!.teams } };
    const v = pickSeason(CFG, { ...LEAGUE, archive: [only, S2] }, 1) as SeasonView;
    expect(seasonLine(v, 'bravo')).toMatchObject({ place: null, points: null, teamPlace: 1, won: true });
    expect(seasonLine(v, 'charlie')).toMatchObject({ place: null, teamPlace: 2, won: false, podium: true });
  });
  it('sezon zakończony ręcznie (bez końca w danych): wygrywa lider tabeli', () => {
    const manual: ArchiveEntry = { ...S2, rules: { ...RULES, winPoints: 100 }, result: 'zakończony ręcznie' };
    const v = pickSeason(CFG, { ...LEAGUE, archive: [manual] }, 2) as SeasonView;
    expect(seasonLine(v, 'bravo')).toMatchObject({ place: 1, won: true });
  });
});

describe('/gracz all-time: karta i wykres', () => {
  it('karta: sezony z punktami osobno, dni tylko z sezonów z dniami, stopka mówi z ilu sezonów', () => {
    const e = allTimeCardEmbed(allTimeStats(views(), 'alfa'));
    expect(e.title).toBe('All-time · Alfa');
    expect(e.fields![0].value).toBe('**3** rozegrane (1 w toku) · 🏆 **1** · 🏅 podia **2**');
    expect(e.fields![1].name).toContain('bez sumowania');
    expect(e.fields![1].value.split('\n')).toEqual([
      'S1 · **1.**/4 · 60 pkt · drużyna Drużyna Testowa A 1./2 (100 pkt) · 🏆 · _tylko wynik_',
      'S2 · **3.**/3 · 2 pkt · 🏅',
      'S3 · **1.**/3 · 9 pkt · _w toku_',
    ]);
    const f = (n: string) => e.fields!.find((x) => x.name === n)!.value;
    expect(f('Dni')).toBe('4 (zrolowane 3, bez rolla **1**)');
    expect(f('Miejsca dnia')).toBe('🥇 pierwsze **2** · ostatnie **1**');
    expect(f('Średnie miejsce dnia')).toBe('**1,7**');
    expect(f('Najwyższy roll')).toBe('30 000 EP (Anomaly, sezon 3, dzień 1)');
    expect(f('Najdłuższa seria na plusie')).toBe('1 dzień (sezon 2)');
    expect(e.footer!.text).toContain('Dane dzienne z 2 z 3 sezonów (pozostałe mają tylko tabelę końcową).');
    expect(e.footer!.text).toContain('bez 1 dnia z przybliżonymi EP');
    for (const x of e.fields!) expect(x.value.length).toBeLessThanOrEqual(1024);
    const d = allTimeCardEmbed(allTimeStats(views(), 'delta'));
    expect(d.fields!.some((x) => x.name === 'Dni')).toBe(false);
    expect(d.footer!.text).toContain('Dane dzienne z 0 z 1 sezonu');
  });
  it('karta sezonowa: jedna linia all-time', () => {
    const v = pickSeason(CFG, LEAGUE) as SeasonView;
    const e = playerCardEmbed(v, playerStats(v.X, v.model, 'alfa'), allTimeStats(views(), 'alfa'));
    expect(e.description).toBe('All-time: 3 sezony, 1 wygrana · `/gracz zakres:all-time`');
    expect(playerCardEmbed(v, playerStats(v.X, v.model, 'alfa')).description).toBeUndefined();
  });
  it('odmiana liczebników', () => {
    const a = (played: number, won: number) => allTimeShort({ played, won } as never);
    expect([a(1, 0), a(2, 1), a(5, 2), a(12, 5), a(22, 22)]).toEqual(['1 sezon, 0 wygranych', '2 sezony, 1 wygrana', '5 sezonów, 2 wygrane', '12 sezonów, 5 wygranych', '22 sezony, 22 wygrane']);
  });
  it('wykres miejsc: oś odwrócona, złoty punkt za wygraną, pusty w toku, bez funkcji', () => {
    const spec = seasonPlacesChart({ name: 'Alfa', color: '#ff0000', seasons: [
      { season: 1, place: 1, of: 4, label: '1. · 60', won: true, live: false },
      { season: 2, place: null, of: 3, label: '', won: false, live: false },
      { season: 3, place: 2, of: 3, label: '2. · 9', won: false, live: true },
    ] });
    const ds = (spec.chart as any).data.datasets[0];
    expect((spec.chart as any).data.labels).toEqual(['S1', 'S2', 'S3']);
    expect(ds.data).toEqual([{ x: 'S1', y: 1, label: '1. · 60' }, { x: 'S3', y: 2, label: '2. · 9' }]);
    expect(ds.pointBackgroundColor).toEqual(['#f0b232', 'rgba(0,0,0,0)']);
    expect((spec.chart as any).options.scales.y).toMatchObject({ reverse: true, min: 1, max: 4 });
    expect(JSON.stringify(quickChartBody(spec))).not.toMatch(/function|=>/);
  });
  it('odpowiedź: PNG jako załącznik albo karta z notką; tylko nazwy wyświetlane', async () => {
    const cfg: LeagueConfig = { ...CFG, botDisplay: { names: { Alfa: 'Zmyslony Gracz', 'Drużyna Testowa A': 'Zmyslona Ekipa' } } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))));
    const ok = await allTimeReply(views(cfg), 'alfa');
    expect(ok.msg.files).toHaveLength(1);
    expect(ok.msg.embeds![0].image!.url).toBe('attachment://wykres.png');
    expect(JSON.stringify(ok.msg.embeds)).not.toMatch(/Alfa|Testowa/);
    expect(ok.msg.embeds![0].title).toBe('All-time · Zmyslony Gracz');
    const body = JSON.parse(String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body));
    expect(JSON.stringify(body)).not.toMatch(/Alfa|Testowa/);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 429 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = await allTimeReply(views(cfg), 'alfa');
    expect(bad.msg.files).toBeUndefined();
    expect(bad.msg.content).toContain('wykres chwilowo niedostępny');
    warn.mockRestore();
  });
});

describe('/gracz all-time: wybór gracza', () => {
  it('gracz spoza obecnego rosteru (tylko w archiwum) też się znajduje; ktoś nieznany → błąd', () => {
    const v = pickSeason(CFG, LEAGUE) as SeasonView;
    const all = views();
    expect(resolvePlayer(v, CFG, 'delta', '', new Map(), all)).toEqual({ key: 'delta' });
    expect(resolvePlayer(v, CFG, 'delta', '', new Map())).toMatch(/Nie znam/); // the season card only knows its season
    expect(resolvePlayer(v, CFG, 'zulu', '', new Map(), all)).toMatch(/Nie znam/);
    expect(resolvePlayer(v, CFG, '#1', '', new Map(), all)).toEqual({ key: 'bravo' });
  });
  it('tekst pozycji sezonu bez własnych punktów (tylko drużyna)', () => {
    expect(seasonLineText({ season: 4, live: false, source: 'standings', teams: true, place: null, of: 0, points: null, team: 'Ekipa', teamPlace: 2, teamPoints: 84, teamsCount: 2, won: false, podium: true }))
      .toBe('S4 · drużyna Ekipa 2./2 (84 pkt) · 🏅 · _tylko wynik_');
  });
});

describe('sezon zapisany tylko jako wynik (standings)', () => {
  const snap = { config: CFG, league: LEAGUE } as unknown as Parameters<typeof runCommand>[2];
  it('ex aequo: równe punkty = to samo miejsce (Alfa i Charlie po 60 → obaj 1., Bravo 3.)', () => {
    expect(placesWithTies([60, 60, 40, 10])).toEqual([1, 1, 3, 4]);
    const v = pickSeason(CFG, LEAGUE, 1) as SeasonView;
    expect(seasonLine(v, 'charlie')).toMatchObject({ place: 1, teamPlace: 2, won: false });
    expect(seasonLine(v, 'bravo')).toMatchObject({ place: 3, teamPlace: 1, won: true });
  });
  it('/tabela sezon:1 pokazuje tabelę końcową (drużyny + solo), bez zer z pustych dni', () => {
    const e = runCommand('tabela', { sezon: 1 }, snap).embeds!;
    const text = e.map((x) => x.description).join('\n');
    expect(e[0].title).toBe('Sezon 1 (archiwum) · 🏆 Drużyna Testowa A (100 pkt)');
    expect(text).toContain('DRUŻYNY · wynik końcowy');
    expect(text).toMatch(/1\..*Drużyna Testowa A \(2\).*\+100/);
    expect(text).toMatch(/1\..*Charlie.*\+60/);
    expect(text).toMatch(/3\..*Bravo.*\+40/);
    expect(e.at(-1)!.footer!.text).toBe('Archiwum · tylko wynik końcowy (bez dni)');
  });
  it('/dzien sezon:1 → komunikat, że są tylko wyniki; /sezon: „tylko wynik” zamiast „0 dni”', () => {
    expect(runCommand('dzien', { sezon: 1 }, snap).embeds![0].description).toContain('tylko wynik końcowy, bez dni');
    const info = runCommand('sezon', { numer: 1 }, snap).embeds![0].description!;
    expect(info).toContain('zapisany tylko wynik końcowy');
    expect(info).toContain('Sezon 1: 🏆 Drużyna Testowa A (100 pkt) (tylko wynik)');
    expect(info).toContain('Sezon 2: 🏆 Bravo (16 pkt) (3 dni)');
  });
});
