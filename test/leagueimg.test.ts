import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickSeason, type SeasonView } from '../src/format';
import { summaryImageReply, summaryLines, tableImageReply, tableSpec } from '../src/images';
import { cutText, IMG_MAX_H, IMG_W, leagueImageSpec, noEmoji, pointColors, textW } from '../src/leagueimg';
import { quickChartBody } from '../src/quickchart';
import type { LeagueConfig } from '../src/scoring';
import { fictionalLeague } from './fictional';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 5, 5]);
const big = () => fictionalLeague({ days: 9, teams: true, big: true, openLastDay: true, seed: 11 });
const view = (snap = big()) => pickSeason(snap.config, snap.league) as SeasonView;
const texts = (spec: { chart: Record<string, unknown> }) =>
  Object.values((spec.chart as any).options.plugins.annotation.annotations).filter((a: any) => a.type === 'label').map((a: any) => a.content as string);
afterEach(() => vi.unstubAllGlobals());

describe('grafika widoku ligi (fikcyjna liga, 14 graczy, 7 drużyn)', () => {
  it('panel: DRUŻYNY, SOLO, DZIEŃ, nagłówek z liderem, stopka; czysty JSON', () => {
    const v = view();
    const spec = leagueImageSpec({ v, di: 8, kind: 'tabela', dateLabel: '2026-11-09', colors: v.playerColors });
    const t = texts(spec);
    expect(t[0]).toMatch(/^SEZON 5 · lider: /);
    for (const h of ['DRUŻYNY', 'SOLO', 'DZIEŃ 9', 'Jakość', 'Pozycja', 'Dniówka', 'SEZON']) expect(t).toContain(h);
    expect(t.at(-1)).toMatch(/^Zrolowało \d+\/14 · 2026-11-09$/);
    expect(JSON.stringify(spec.chart)).not.toMatch(/function|=>/);
    expect(spec.width).toBe(IMG_W);
    expect(spec.height).toBeLessThanOrEqual(IMG_MAX_H);
    expect(JSON.stringify(quickChartBody(spec)).length).toBeLessThan(200_000);
    expect(quickChartBody(spec)).toMatchObject({ devicePixelRatio: 2, backgroundColor: '#1c1c21' });
  });
  it('emoji usunięte z grafiki (w tekście ANSI zostają)', () => {
    const v = view();
    const t = texts(leagueImageSpec({ v, di: 8, kind: 'tabela', colors: v.playerColors })).join('\n');
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(t).toContain('Łoś');
    expect(noEmoji('Pan Kot 🎲🐉')).toBe('Pan Kot');
  });
  it('tylko nazwy wyświetlane (botDisplay): oryginał nie trafia do QuickChart', () => {
    const snap = big();
    snap.config.botDisplay = { names: { Kostka: 'Zmyslony Pseudonim', Smoki: 'Inna Druzyna' }, blockedWords: ['sowa'] };
    const v = view(snap);
    for (const kind of ['tabela', 'dzien'] as const) {
      const body = JSON.stringify(quickChartBody(leagueImageSpec({ v, di: 8, kind, colors: v.playerColors })));
      expect(body).not.toMatch(/kostka|smoki|sowa/i);
    }
    expect(texts(leagueImageSpec({ v, di: 8, kind: 'tabela', colors: v.playerColors }))).toContain('Inna Druzyna');
  });
  it('/dzien: rzadkość przy nicku, punkty drużyn dnia, kto jeszcze nie zrolował', () => {
    const v = view();
    const t = texts(leagueImageSpec({ v, di: 8, kind: 'dzien', colors: v.playerColors }));
    expect(t[0]).toBe('SEZON 5 · DZIEŃ 9');
    expect(t).toContain('DRUŻYNY · dzień 9');
    expect(t).toContain('jeszcze nie zrolował');
    expect(t.some((x) => /^(Trash|Bad|Common|Uncommon|Rare|Epic|Anomaly|Mythic|Terrible)$/.test(x))).toBe(true);
    expect(t).not.toContain('SOLO');
  });
  it('kolory punktów jak w skrypcie: plus zielony, minus czerwony, zero białe', () => {
    expect(pointColors(3).color).toMatch(/^hsl\(122,/);
    expect(pointColors(-2).color).toMatch(/^hsl\(3,/);
    expect(pointColors(0).color).toBe('#ffffff');
  });
  it('długie nazwy skracane z „…” do szerokości kolumny', () => {
    const s = 'Bardzo Długa Nazwa Drużyny Testowej Która Się Nie Zmieści';
    const c = cutText(s, 200, 18);
    expect(c.endsWith('…')).toBe(true);
    expect(textW(c, 18)).toBeLessThanOrEqual(200);
    expect(cutText('Krótka', 200, 18)).toBe('Krótka');
  });
  it('liga za duża na obrazek (> 3000 px) → bez grafiki (tekst ANSI)', () => {
    const roster = Array.from({ length: 60 }, (_, i) => `Zmyslony${i}`);
    const cfg: LeagueConfig = { ...big().config, roster, teams: [{ name: 'A', members: roster.slice(0, 30) }, { name: 'B', members: roster.slice(30) }] };
    const v = pickSeason(cfg, { season: 1, days: [{ date: '2026-11-01', rolls: Object.fromEntries(roster.map((n, i) => [n, 1000 * i])) }] }) as SeasonView;
    expect(tableSpec(v, 0, 'tabela')).toBeNull();
  });
});

describe('wiadomości z grafiką', () => {
  it('/tabela: embed z attachment:// + plik; bez PNG → tekst ANSI z notką', async () => {
    const v = view();
    const text = { embeds: [{ title: 'ansi', description: '```ansi\nx\n```' }] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG)));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ok = await tableImageReply(v, 8, 'tabela', '2026-11-09', text);
    expect(ok.msg.files![0].data).toEqual(PNG);
    expect(ok.msg.embeds![0].image!.url).toBe('attachment://wykres.png');
    expect(ok.msg.embeds!.length).toBeLessThanOrEqual(10);
    expect(ok.text.content).toContain('wykres chwilowo niedostępny');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = await tableImageReply(v, 8, 'dzien', undefined, text);
    expect(bad.msg.files).toBeUndefined();
    expect(bad.msg.embeds).toEqual(text.embeds);
    expect(bad.msg.content).toContain('wykres chwilowo niedostępny');
    log.mockRestore(); warn.mockRestore();
  });
  it('podsumowanie: zwięzły tekst (lider, top dnia, zmiany) bez pingów', async () => {
    const snap = fictionalLeague({ days: 6 });
    const v = view(snap);
    const lines = summaryLines(v, 5);
    expect(lines[0]).toMatch(/^Lider: \*\*.+\*\* \d+\/120 pkt$/);
    expect(lines[1]).toMatch(/^Top dnia: 1\. \*\*/);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG)));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = await summaryImageReply(v, '2026-11-06', { content: '📋 **Podsumowanie dnia 6**', embeds: [] });
    expect(r.msg.content!.startsWith('📋 **Podsumowanie dnia 6**\nLider:')).toBe(true);
    expect(r.msg.allowed_mentions).toBeUndefined(); // sendMessage adds { parse: [] }
    expect(r.msg.content).not.toMatch(/<@/);
    log.mockRestore();
  });
});
