import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScheduled } from '../src/scheduler';
import { stripAnsi } from '../src/text';
import type { Env } from '../src/env';
import type { LeagueConfig, LeagueData } from '../src/scoring';

/* ── fakes: GitHub data repo, KV, Discord channel ── */
const CONFIG: LeagueConfig = {
  roster: ['Alfa', 'Bravo', 'Charlie'],
  winPoints: 50,
  quality: { trash: 5, terrible: -2, bad: -1, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: 'WIN' },
  placement: { 1: 5, 2: 4, '-1': -2 },
  notRolled: { quality: -1, position: 'last' },
  mode: 'solo',
};

let repo: { config: LeagueConfig; league: LeagueData; commitMs: number };
let kv: Map<string, string>;
let writes: number;
let sent: Array<Record<string, any>>;
let ghCalls: string[];

const etagOf = (s: string) => `"${s.length}-${Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}"`;

function env(extra: Partial<Env> = {}): Env {
  return {
    STATE: {
      get: async (k: string, type?: string) => { const v = kv.get(k) ?? null; return v && type === 'json' ? JSON.parse(v) : v; },
      put: async (k: string, v: string) => { writes++; kv.set(k, v); },
    } as unknown as KVNamespace,
    DISCORD_TOKEN: 'bot', DISCORD_PUBLIC_KEY: '', DISCORD_CHANNEL_ID: 'CH', GITHUB_TOKEN: 'gh', GITHUB_REPO: 'example/data',
    ...extra,
  } as Env;
}

beforeEach(() => {
  repo = { config: structuredClone(CONFIG), league: { season: 1, days: [], archive: [] }, commitMs: Date.parse('2026-12-01T10:00:00Z') };
  kv = new Map(); writes = 0; sent = []; ghCalls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const h = (init?.headers || {}) as Record<string, string>;
    if (url.startsWith('https://api.github.com/')) {
      ghCalls.push(url.replace(/\?.*/, ''));
      if (url.includes('/commits?')) return new Response(JSON.stringify([{ commit: { committer: { date: new Date(repo.commitMs).toISOString() } } }]));
      const body = JSON.stringify(url.includes('/contents/config.json') ? repo.config : repo.league);
      const etag = etagOf(body);
      if (h['If-None-Match'] === etag) return new Response(null, { status: 304 });
      return new Response(body, { headers: { ETag: etag } });
    }
    if (url === 'https://discord.com/api/v10/channels/CH/messages') { sent.push(JSON.parse(String(init!.body))); return new Response('{}'); }
    return new Response('?', { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const at = (iso: string) => Date.parse(iso);
const push = (iso: string, mutate: (l: LeagueData) => void) => { mutate(repo.league); repo.commitMs = at(iso); };
const all = (m: Record<string, any>) => JSON.stringify(m);

describe('harmonogram', () => {
  it('pierwsze uruchomienie: nic nie wysyła, zapamiętuje stan; potem 304 bez zapisu', async () => {
    push('2026-12-04T09:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: { alfa: 12000 } }]; });
    const r1 = await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    expect(r1.sent).toEqual([]);
    expect(writes).toBe(1);
    const r2 = await runScheduled(env(), at('2026-12-04T10:01:00Z'));
    expect([r2.changed, r2.wrote, writes]).toEqual([false, false, 1]);
    expect(ghCalls.slice(-1)).toEqual(['https://api.github.com/repos/example/data/contents/data/league.json']); // 1 request, 304
  });

  it('nowy roll: kto, rzadkość, punkty, zmiana pozycji; bez duplikatów', async () => {
    push('2026-12-04T09:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: { alfa: 12000 } }]; });
    await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    push('2026-12-04T10:30:00Z', (l) => { l.days![0].rolls!.bravo = 40000; });
    const r = await runScheduled(env(), at('2026-12-04T10:31:00Z'));
    expect(r.sent).toEqual(['roll:1:0:bravo']);
    const e = sent[0].embeds[0];
    expect(e.title).toBe('🎲 Nowy roll');
    const d = stripAnsi(e.description);
    expect(d).toContain('Bravo · Anomaly · 40 000 EP');
    expect(d).toContain('jakość +4 · miejsce #1 +5 · dniówka +9');
    expect(d).toContain('tabela: 2. → 1. ▲1');
    expect(sent[0].enforce_nonce).toBe(true);
    expect(sent[0].nonce).toHaveLength(25);
    expect(sent[0].allowed_mentions).toEqual({ parse: [] });
    await runScheduled(env(), at('2026-12-04T10:32:00Z'));
    expect(sent).toHaveLength(1);
  });

  it('dzień kompletny → jedno podsumowanie; zwycięzca w tej samej wiadomości', async () => {
    repo.config.winPoints = 8;
    push('2026-12-04T09:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: { alfa: 12000, bravo: 3000 } }]; });
    await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    push('2026-12-04T12:00:00Z', (l) => { l.days![0].rolls!.charlie = 40000; });
    const r = await runScheduled(env(), at('2026-12-04T12:01:00Z'));
    expect(r.sent).toEqual(['roll:1:0:charlie', 'sum:2026-12-04']);
    expect(sent[1].content).toContain('📋 **Podsumowanie dnia 1** · ✅');
    expect(sent[1].content).toContain('KONIEC SEZONU 1!** 🏆 Charlie (9 pkt)');
    expect(sent[1].embeds[0].title).toBe('Sezon 1 · Koniec: 🏆 Charlie (9 pkt)');
    // next day the script archives season 1 → no second announcement
    push('2026-12-05T08:00:00Z', (l) => {
      l.archive = [{ season: 1, result: '🏆 Charlie (9 pkt)', days: l.days, rules: { quality: CONFIG.quality!, placement: { 1: 5, 2: 4, '-1': -2 }, notRolled: { quality: -1, position: 'last' }, winPoints: 8 }, roster: CONFIG.roster }];
      l.season = 2; l.days = [{ date: '2026-12-05', rolls: { alfa: 5000 } }];
    });
    const r2 = await runScheduled(env(), at('2026-12-05T08:01:00Z'));
    expect(r2.sent).toEqual(['roll:2:0:alfa']);
  });

  it('koniec sezonu widoczny dopiero w archiwum (kary) → ogłoszenie', async () => {
    push('2026-12-04T09:00:00Z', (l) => { l.season = 3; l.days = [{ date: '2026-12-04', rolls: { alfa: 12000 } }]; });
    await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    push('2026-12-05T09:00:00Z', (l) => {
      l.archive = [{ season: 3, result: '🏆 Alfa (50 pkt)', days: [{ date: '2026-12-04', rolls: { alfa: 60000000 } }], roster: CONFIG.roster }];
      l.season = 4; l.days = [{ date: '2026-12-05', rolls: { bravo: 7000 } }];
    });
    const r = await runScheduled(env(), at('2026-12-05T09:01:00Z'));
    expect(r.sent).toEqual(['roll:4:0:bravo', 'end:3']);
    expect(sent[1].content).toBe('🏁 **Koniec sezonu 3!** 👑 Alfa — Legendary (insta win)');
  });

  it('20:00 zimą (19:00 UTC): ping tylko brakujących z mapy nick → ID, raz dziennie', async () => {
    push('2026-12-04T09:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: { alfa: 12000 }, skipped: ['charlie'] }]; });
    await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    const e = env({ PLAYER_MAP: '{"BRAVO":"123456789012345678","Charlie":"223456789012345678"}' });
    expect((await runScheduled(e, at('2026-12-04T18:59:00Z'))).sent).toEqual([]);
    const r = await runScheduled(e, at('2026-12-04T19:00:00Z'));
    expect(r.sent).toEqual(['rem:2026-12-04']);
    expect(sent[0].content).toContain('Jeszcze bez rolla (1/3): <@123456789012345678>');
    expect(sent[0].content).toContain('ostatnia aktualizacja danych: 2026-12-04 10:00');
    expect(sent[0].allowed_mentions).toEqual({ parse: [], users: ['123456789012345678'] });
    expect((await runScheduled(e, at('2026-12-04T19:01:00Z'))).sent).toEqual([]);
  });

  it('20:00 bez danych z bieżącego dnia gry → prośba o TODAY, bez pingów', async () => {
    push('2026-12-03T15:00:00Z', (l) => { l.days = [{ date: '2026-12-03', rolls: { alfa: 12000 } }]; });
    await runScheduled(env(), at('2026-12-03T16:00:00Z'));
    const r = await runScheduled(env(), at('2026-12-04T19:05:00Z'));
    expect(r.sent).toEqual(['nodata:2026-12-04']);
    expect(sent[0].content).toContain('Brak danych z dzisiaj, otwórzcie **TODAY**');
    expect(sent[0].allowed_mentions).toEqual({ parse: [] });
  });

  it('latem przypomnienie o 18:00 UTC', async () => {
    push('2026-07-04T09:00:00Z', (l) => { l.days = [{ date: '2026-07-04', rolls: { alfa: 12000 } }]; });
    await runScheduled(env(), at('2026-07-04T10:00:00Z'));
    expect((await runScheduled(env(), at('2026-07-04T18:00:00Z'))).sent).toEqual(['rem:2026-07-04']);
  });

  it('awaryjne podsumowanie 15 min przed resetem, jeśli dzień niekompletny; raz', async () => {
    push('2026-12-04T09:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: { alfa: 12000, bravo: 2000 } }]; });
    await runScheduled(env(), at('2026-12-04T10:00:00Z'));
    expect((await runScheduled(env(), at('2026-12-04T23:44:00Z'))).sent).toEqual([]);
    const r = await runScheduled(env(), at('2026-12-04T23:45:00Z')); // 0:45 in Poland
    expect(r.sent).toEqual(['sum:2026-12-04']);
    expect(sent[0].content).toContain('zostało 15 min');
    expect(sent[0].content).toContain('Jeszcze bez rolla (1): **Charlie**');
    expect(stripAnsi(sent[0].embeds.map((e: any) => e.description).join('\n'))).toMatch(/– Charlie/);
    expect((await runScheduled(env(), at('2026-12-04T23:46:00Z'))).sent).toEqual([]);
    // Charlie rolls at 0:50 PL: still the same game day → roll message, but no second summary
    push('2026-12-04T23:50:00Z', (l) => { l.days![0].rolls!.charlie = 5000; });
    expect((await runScheduled(env(), at('2026-12-04T23:51:00Z'))).sent).toEqual(['roll:1:0:charlie']);
  });

  it('dzień gry z czasu commita: dzień założony o 0:30 PL to wciąż poprzedni dzień gry', async () => {
    push('2026-12-03T15:00:00Z', (l) => { l.days = [{ date: '2026-12-03', rolls: { alfa: 1 } }]; });
    await runScheduled(env(), at('2026-12-03T15:01:00Z'));
    // the script stamps the browser's date 2026-12-05 at 0:30 PL (23:30 UTC on the 4th)
    push('2026-12-04T23:30:00Z', (l) => { l.days!.push({ date: '2026-12-05', rolls: { bravo: 7000 } }); });
    await runScheduled(env(), at('2026-12-04T23:31:00Z'));
    expect(JSON.parse(kv.get('state')!).gamedays['1:1']).toBe('2026-12-04');
  });

  it('brak GITHUB_REPO → czytelny błąd konfiguracji', async () => {
    await expect(runScheduled(env({ GITHUB_REPO: '' }), Date.now())).rejects.toThrow('nie ustawiono GITHUB_REPO');
  });

  it('cała doba co minutę: zapisów KV tyle co zmian danych + znaczniki', async () => {
    push('2026-12-04T00:00:00Z', (l) => { l.days = [{ date: '2026-12-04', rolls: {} }]; });
    let changes = 0;
    const start = at('2026-12-04T00:00:00Z');
    for (let m = 0; m < 1440; m++) {
      const t = start + m * 60_000;
      if (m % 45 === 30) { // ~32 data updates during the day
        push(new Date(t).toISOString(), (l) => { const r = l.days![0].rolls!; r.alfa = 1000 + m; r.bravo = 2000 + m; });
        changes++;
      }
      await runScheduled(env(), t);
    }
    console.log(`doba: ${changes} zmian danych, ${writes} zapisów KV`);
    expect(writes).toBeLessThanOrEqual(changes + 4);
    expect(writes).toBeGreaterThan(0);
  });
});

describe('logi bez nicków', () => {
  it('logSafe zamienia id wiadomości na rodzaj i liczbę', async () => {
    const { logSafe } = await import('../src/scheduler');
    expect(logSafe({ fetched: true, changed: true, wrote: true, sent: ['roll:7:7:alfa,bravo', 'sum:2026-12-04', 'rem:2026-12-04'] }).sent)
      .toEqual(['roll×2', 'sum', 'rem']);
  });
});
