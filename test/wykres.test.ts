import { afterEach, describe, expect, it, vi } from 'vitest';
import { playerChart } from '../src/chart';
import { messageInit } from '../src/discord';
import { pickSeason, type SeasonView } from '../src/format';
import { DISCORD_FILE_MAX, isPng, quickChartBody, renderChart } from '../src/quickchart';
import { normName, standings } from '../src/scoring';
import { playerSeries, tableRanksByDay } from '../src/stats';
import { autocompleteChoices, chartMessage, CHART_FILE, NO_CHART, playerChartReply, playerChartSpec, resolvePlayer } from '../src/wykres';
import { FICT_ROSTER, fictionalLeague } from './fictional';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const view = (o: Parameters<typeof fictionalLeague>[0] = {}, season?: number) => {
  const snap = fictionalLeague(o);
  return { snap, v: pickSeason(snap.config, snap.league, season) as SeasonView };
};
const K = (n: string) => normName(n);
afterEach(() => vi.unstubAllGlobals());

describe('statystyki gracza (fikcyjna liga)', () => {
  it('golden: dzień po dniu (solo, otwarty ostatni dzień)', () => {
    const { v } = view({ days: 12, openLastDay: true });
    expect(playerSeries(v.X, v.model, K('Kostka'))).toMatchSnapshot();
  });
  it('golden: drużyny i archiwum', () => {
    const t = view({ days: 8, teams: true }).v;
    expect(playerSeries(t.X, t.model, K('Sowa')).map((d) => [d.day, d.daily, d.total, d.tableRank])).toMatchSnapshot();
    const a = view({}, 4).v;
    expect(a.archived).toBe(true);
    expect(playerSeries(a.X, a.model, K('Pan Kot')).map((d) => [d.day, d.tierId, d.missed, d.total])).toMatchSnapshot();
  });
  it('miejsce w tabeli po ostatnim dniu = /tabela', () => {
    const { v } = view({ days: 24 });
    const ranks = tableRanksByDay(v.X, v.model);
    const last = ranks[ranks.length - 1];
    standings(v.X, v.model).forEach((s, i) => expect(last[s.key]).toBe(i + 1));
  });
  it('dzień bez rolla: missed (kara), dzisiaj bez rolla: pending (bez punktów)', () => {
    const { v } = view({ days: 24, openLastDay: true });
    const all = v.X.roster.flatMap((r) => playerSeries(v.X, v.model, r.key));
    expect(all.some((d) => d.missed)).toBe(true);
    for (const d of all.filter((x) => x.missed)) { expect(d.ep).toBeNull(); expect(d.daily).toBe(v.X.rules.notRolled.quality + d.position); }
    const pend = all.filter((d) => d.pending);
    expect(pend.length).toBeGreaterThan(0);
    for (const d of pend) { expect(d.day).toBe(23); expect(d.daily).toBe(0); }
  });
});

describe('konfiguracja wykresu', () => {
  const { v } = view({ days: 24, openLastDay: true });
  const json = (k: 'wszystko' | 'jakosc' | 'miejsca' | 'punkty', who = 'Kostka') => JSON.stringify(playerChartSpec(v, K(who), k).chart);

  it('czysty JSON (bez funkcji), etykiet ≤ 250, rozmiar dla telefonu', () => {
    for (const k of ['wszystko', 'jakosc', 'miejsca', 'punkty'] as const) {
      const spec = playerChartSpec(v, K('Kostka'), k);
      expect(json(k)).not.toMatch(/function|=>/);
      expect((spec.chart as any).data.labels.length).toBeLessThanOrEqual(250);
      expect(spec.width).toBeGreaterThanOrEqual(800);
      expect(spec.width).toBeLessThanOrEqual(1000);
      expect(spec.height).toBeLessThanOrEqual(3000);
      expect(quickChartBody(spec).devicePixelRatio).toBe(2);
      expect(JSON.stringify(quickChartBody(spec)).length).toBeLessThan(200_000);
    }
  });
  it('rzadkość widoczna bez tooltipów: kolor punktu/słupka wg rzadkości + legenda', () => {
    const c = playerChartSpec(v, K('Kostka'), 'wszystko').chart as any;
    const labels = c.data.datasets.map((d: any) => d.label);
    const tiers = new Set(playerSeries(v.X, v.model, K('Kostka')).filter((d) => d.tierName).map((d) => d.tierName));
    for (const t of tiers) expect(labels).toContain(t);
    const line = c.data.datasets.find((d: any) => d.label === 'miejsce w dniu');
    expect(new Set(line.pointBackgroundColor).size).toBeGreaterThan(2);
  });
  it('dni bez rolla zaznaczone (szary krzyżyk / szary słupek), dzień w toku bez punktu', () => {
    const days = playerSeries(v.X, v.model, K('Kostka'));
    expect(days.some((d) => d.missed)).toBe(true);
    const c = playerChartSpec(v, K('Kostka'), 'wszystko').chart as any;
    const line = c.data.datasets.find((d: any) => d.label === 'punkty sezonu');
    const shown = days.filter((d) => !d.pending);
    expect(line.data).toHaveLength(shown.length);
    shown.forEach((d, i) => expect(line.pointStyle[i]).toBe(d.missed ? 'crossRot' : 'circle'));
    expect(c.data.datasets.find((d: any) => d.label === 'brak rolla').data).toHaveLength(days.filter((d) => d.missed).length);
  });
  it('tylko nazwy wyświetlane (botDisplay): oryginalny nick nie trafia do QuickChart', () => {
    const snap = fictionalLeague({ days: 6 });
    snap.config.botDisplay = { names: { Kostka: 'Zmyslony Pseudonim' }, blockedWords: ['lisek'] };
    const dv = pickSeason(snap.config, snap.league) as SeasonView;
    for (const who of ['Kostka', 'Lisek']) {
      const body = JSON.stringify(quickChartBody(playerChartSpec(dv, K(who), 'wszystko')));
      expect(body).not.toMatch(/kostka|lisek/i);
    }
    expect(JSON.stringify(playerChartSpec(dv, K('Kostka'), 'punkty').chart)).toContain('Zmyslony Pseudonim');
    expect(JSON.stringify(playerChartSpec(dv, K('Lisek'), 'punkty').chart)).toContain('Gracz 6');
  });
  it('linia celu tylko w trybie solo', () => {
    const solo = playerChartSpec(v, K('Kostka'), 'punkty').chart as any;
    expect(solo.options.plugins.annotation.annotations.goal.yMin).toBe(120);
    const t = view({ days: 6, teams: true }).v;
    expect((playerChartSpec(t, K('Kostka'), 'punkty').chart as any).options.plugins.annotation.annotations.goal).toBeUndefined();
  });
  it('snapshot konfiguracji (mała liga)', () => {
    const s = view({ days: 4 }).v;
    const days = playerSeries(s.X, s.model, K('Rzutnik'));
    expect(playerChart({ X: s.X, key: K('Rzutnik'), name: 'Rzutnik', days, color: '#ffd43b', kind: 'wszystko', goal: 120 })).toMatchSnapshot();
  });
});

describe('QuickChart: tekst zastępczy zamiast błędu', () => {
  const spec = () => playerChartSpec(view({ days: 5 }).v, K('Kostka'), 'punkty');
  it('PNG → bajty; wysyłany jest Chart.js v4, DPR 2, ciemne tło', async () => {
    let sent: any;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(PNG, { headers: { 'Content-Type': 'image/png' } }); }));
    const r = await renderChart(spec());
    expect(r.png && isPng(r.png)).toBe(true);
    expect(sent).toMatchObject({ version: '4', devicePixelRatio: 2, backgroundColor: '#1e1f22', format: 'png' });
    expect(sent.key).toBeUndefined();
  });
  it('limit czasu → null', async () => {
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)))));
    const r = await renderChart(spec(), undefined, 30);
    expect(r.png).toBeNull();
    expect(r.reason).toContain('brak odpowiedzi');
  });
  it('HTTP 500 / 429, nie-PNG, za duży plik → null', async () => {
    for (const res of [new Response('x', { status: 500 }), new Response('x', { status: 429 }), new Response('<html>'), new Response(new Uint8Array(DISCORD_FILE_MAX + 1).fill(1).map((b, i) => (i < 8 ? PNG[i] : b)))]) {
      vi.stubGlobal('fetch', vi.fn(async () => res));
      expect((await renderChart(spec())).png).toBeNull();
    }
  });
  it('bez PNG: wiadomość = tabela ANSI + notka, bez „Ups”', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 503 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { v } = view({ days: 10 });
    const r = await playerChartReply(v, K('Kostka'), 'wszystko');
    expect(r.msg.content).toBe(NO_CHART);
    expect(r.msg.files).toBeUndefined();
    expect(r.msg.embeds![0].title).not.toBe('Ups');
    expect(r.msg.embeds![0].description).toContain('```ansi');
    expect(r.msg.embeds!.length).toBeLessThanOrEqual(10);
    expect(String(warn.mock.calls[0])).not.toMatch(/kostka/i); // logs the reason only
    warn.mockRestore();
  });
});

describe('załącznik (multipart)', () => {
  it('payload_json + files[0], embed pokazuje attachment://, bez pingów', async () => {
    const { msg } = chartMessage('Sezon 5 · Kostka', 'opis', PNG, []);
    expect(msg.embeds).toHaveLength(1);
    expect(msg.embeds![0].image!.url).toBe(`attachment://${CHART_FILE}`);
    const init = messageInit('PATCH', msg);
    const form = init.body as FormData;
    const payload = JSON.parse(String(form.get('payload_json')));
    expect(payload.attachments).toEqual([{ id: 0, filename: CHART_FILE }]);
    expect(payload.allowed_mentions).toEqual({ parse: [] });
    expect(payload.files).toBeUndefined();
    const file = form.get('files[0]') as File;
    expect(file.size).toBe(PNG.length);
    expect(file.size).toBeLessThanOrEqual(DISCORD_FILE_MAX);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined(); // boundary set by fetch
  });
  it('bez plików: zwykły JSON jak dotąd', () => {
    const init = messageInit('POST', { content: 'x' }, { flags: 64 });
    expect(JSON.parse(String(init.body))).toEqual({ allowed_mentions: { parse: [] }, content: 'x', flags: 64 });
  });
});

describe('wybór gracza i autouzupełnianie', () => {
  const { snap, v } = view({ days: 5 });
  it('podpowiedzi: nazwy wyświetlane, max 25, wartość = numer w rosterze', () => {
    const c = autocompleteChoices(snap.config, '');
    expect(c).toHaveLength(FICT_ROSTER.length);
    expect(c[0]).toEqual({ name: 'Kostka', value: '#0' });
    expect(autocompleteChoices(snap.config, 'kot').map((x) => x.name)).toEqual(['Zolty_Kot', 'Pan Kot']);
    const big = { ...snap.config, roster: Array.from({ length: 40 }, (_, i) => `Zmyslony${i}`) };
    expect(autocompleteChoices(big, '')).toHaveLength(25);
    const hidden = { ...snap.config, botDisplay: { names: { Kostka: 'Inny Pseudonim' } } };
    expect(JSON.stringify(autocompleteChoices(hidden, ''))).not.toMatch(/kostka/i);
  });
  it('#n, wpisany nick, domyślnie wpisujący (PLAYER_MAP)', () => {
    const map = new Map([[K('Rzutnik'), '111111111111111111']]);
    expect(resolvePlayer(v, snap.config, '#2', '', map)).toEqual({ key: K('MglaPoranna') });
    expect(resolvePlayer(v, snap.config, 'pan_kot', '', map)).toEqual({ key: K('Pan Kot') });
    expect(resolvePlayer(v, snap.config, 'Bob', '', map)).toEqual({ key: K('Bober') });
    expect(resolvePlayer(v, snap.config, undefined, '111111111111111111', map)).toEqual({ key: K('Rzutnik') });
    expect(resolvePlayer(v, snap.config, undefined, '999999999999999999', map)).toMatch(/PLAYER_MAP/);
    expect(resolvePlayer(v, snap.config, 'nikt-taki', '', map)).toMatch(/Nie znam/);
    expect(resolvePlayer(v, snap.config, '#99', '', map)).toMatch(/Nie ma takiego/);
  });
  it('gracz spoza rosteru archiwalnego sezonu → czytelny błąd', () => {
    const a = view({}, 4).v;
    expect(resolvePlayer(a, snap.config, '#7', '', new Map())).toMatch(/nie grał w sezonie 4/);
  });
});
