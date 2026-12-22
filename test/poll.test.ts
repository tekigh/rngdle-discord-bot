import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { resetConfigCache } from '../src/github';
import { applyBoard, normalizeLeague, recordBoard, serializeLeague } from '../src/leaguewrite';
import { KEY_POLL, pickBatch, pollRolls, rngdleName, syncStatus, type PollState } from '../src/poll';
import { runScheduled } from '../src/scheduler';
import { settings } from '../src/env';
import { playerMap } from '../src/state';
import type { LeagueConfig, LeagueData } from '../src/scoring';

/* Fictional league only. Game day = UTC date (reset 00:00 UTC). */
const CONFIG: LeagueConfig = {
  roster: ['Alfa', 'Bravo', 'Charlie_X'],
  winPoints: 12,
  quality: { trash: 0, terrible: 0, bad: 0, common: 0, uncommon: 1, rare: 2, epic: 3, anomaly: 4, mythic: 5, unheard: 10, celestial: 20, divine: 30, legendary: 'WIN' },
  placement: { 1: 5, 2: 4, '-1': -2 },
  notRolled: { quality: -1, position: 'last' },
  mode: 'solo',
  rngdleNames: { Charlie_X: 'charlie_x' },
};

let repo: { config: LeagueConfig; leagueText: string; sha: number; commitMs: number };
let kv: Map<string, string>;
let kvWrites: number;
let puts: Array<{ message: string; text: string }>;
let putStatus: number[];
let site: Record<string, { at: string; ep: number } | 'missing' | 'error'>;
let siteCalls: string[];
let sent: Array<Record<string, any>>;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const unb64 = (s: string) => Buffer.from(s, 'base64').toString('utf8');
const setLeague = (l: LeagueData) => { repo.leagueText = JSON.stringify(l, null, 1) + '\n'; repo.sha++; };
const league = () => JSON.parse(repo.leagueText) as LeagueData;

function env(extra: Partial<Env> = {}): Env {
  return {
    STATE: {
      get: async (k: string, type?: string) => { const v = kv.get(k) ?? null; return v && type === 'json' ? JSON.parse(v) : v; },
      put: async (k: string, v: string) => { kvWrites++; kv.set(k, v); },
    } as unknown as KVNamespace,
    DISCORD_TOKEN: 'bot', DISCORD_PUBLIC_KEY: '', DISCORD_CHANNEL_ID: 'CH', GITHUB_TOKEN: 'gh', GITHUB_REPO: 'example/data',
    ...extra,
  } as Env;
}

beforeEach(() => {
  resetConfigCache();
  repo = { config: structuredClone(CONFIG), leagueText: '', sha: 0, commitMs: Date.parse('2026-12-01T10:00:00Z') };
  setLeague({ season: 1, days: [], archive: [] });
  kv = new Map(); kvWrites = 0; puts = []; putStatus = []; site = {}; siteCalls = []; sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const h = (init?.headers || {}) as Record<string, string>;
    if (url.startsWith('https://www.rngdle.com/api/users/')) {
      const name = decodeURIComponent(url.split('/api/users/')[1].split('/')[0]);
      siteCalls.push(name.toLowerCase());
      const x = site[name.toLowerCase()];
      if (x === 'missing' || x === undefined) return new Response('{"error":"not found"}', { status: 404 });
      if (x === 'error') return new Response('busy', { status: 503 });
      return new Response(JSON.stringify({ rolls: [{ rolledAt: x.at, totalScore: x.ep, number: 123456 }], hasMore: true }));
    }
    if (url.startsWith('https://api.github.com/')) {
      if (url.includes('/commits?')) return new Response(JSON.stringify([{ commit: { committer: { date: new Date(repo.commitMs).toISOString() } } }]));
      const isConfig = url.includes('/contents/config.json');
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        const status = putStatus.shift() ?? 200;
        if (status !== 200) return new Response('{}', { status });
        if (body.sha !== `sha${repo.sha}`) return new Response('{}', { status: 409 });
        repo.leagueText = unb64(body.content); repo.sha++; repo.commitMs = Date.now();
        puts.push({ message: body.message, text: repo.leagueText });
        return new Response('{}', { status: 200 });
      }
      const text = isConfig ? JSON.stringify(repo.config) : repo.leagueText;
      const etag = `"${isConfig ? 'c' : 'd' + repo.sha}"`;
      if (h['If-None-Match'] === etag) return new Response(null, { status: 304 });
      if (h.Accept === 'application/vnd.github+json') return new Response(JSON.stringify({ content: b64(text), sha: isConfig ? 'cfg' : `sha${repo.sha}` }));
      return new Response(text, { headers: { ETag: etag } });
    }
    if (url === 'https://discord.com/api/v10/channels/CH/messages') { sent.push(JSON.parse(String(init!.body))); return new Response('{}'); }
    if (url.startsWith('https://quickchart.io/')) return new Response('x', { status: 503 });
    return new Response('?', { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const at = (iso: string) => Date.parse(iso);
const s = () => settings(env());
const pollState = () => JSON.parse(kv.get(KEY_POLL)!) as PollState;

describe('zapis jak w skrypcie (leaguewrite)', () => {
  it('nowy dzień, potem ten sam dzień (równe EP = ten sam), plik z wcięciem 1 i w kolejności skryptu', () => {
    const L = normalizeLeague({ season: 1, days: [{ date: '2026-12-01', rolls: { Alfa: 12000, Bravo: 4000 } }], archive: [] });
    expect(recordBoard(L, CONFIG, [{ key: 'alfa', ep: 7000 }], '2026-12-02')).toBe(true);
    expect(L.days.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02']);
    expect(recordBoard(L, CONFIG, [{ key: 'alfa', ep: 7000 }, { key: 'bravo', ep: 5000 }], '2026-12-02')).toBe(true);
    expect(L.days[1].rolls).toEqual({ alfa: 7000, bravo: 5000 });
    expect(recordBoard(L, CONFIG, [{ key: 'alfa', ep: 7000 }], '2026-12-02')).toBe(false);
    const text = serializeLeague(L);
    expect(Object.keys(JSON.parse(text))).toEqual(['season', 'days', 'colors', 'prevDay', 'archive']);
    expect(text.startsWith('{\n "season": 1,')).toBe(true);
  });
  it('tablica starszego dnia jest pomijana; „skipped” znika, gdy gracz jednak zrolował', () => {
    const L = normalizeLeague({ season: 1, days: [{ date: 'a', rolls: { alfa: 1000, bravo: 2000 } }, { date: 'b', rolls: { alfa: 3000 }, skipped: ['charliex'] }], archive: [] });
    expect(recordBoard(L, CONFIG, [{ key: 'alfa', ep: 1000 }, { key: 'bravo', ep: 2000 }], 'c')).toBe(false);
    expect(recordBoard(L, CONFIG, [{ key: 'alfa', ep: 3000 }, { key: 'charliex', ep: 500 }], 'b')).toBe(true);
    expect(L.days[1].skipped).toEqual([]);
  });
  it('pierwszy roll dnia robi gracz bez rolla wczoraj (albo z tym samym EP): nowy dzień, wczorajszy bez zmian', () => {
    const day = { date: '2026-12-01', rolls: { alfa: 1000, bravo: 2000 }, skipped: ['charliex'] };
    for (const board of [[{ key: 'charliex', ep: 500 }], [{ key: 'alfa', ep: 1000 }]]) {
      const L = normalizeLeague({ season: 1, days: [structuredClone(day)], archive: [] });
      expect(recordBoard(L, CONFIG, board, '2026-12-02')).toBe(true);
      expect(L.days).toEqual([day, { date: '2026-12-02', rolls: { [board[0].key]: board[0].ep } }]);
    }
  });
  it('koniec sezonu: zarchiwizowany z wynikiem, gdy zaczyna się następny dzień (dodatkowe pola archiwum zostają)', () => {
    const L = normalizeLeague({
      season: 2,
      days: [{ date: 'd1', rolls: { alfa: 12000, bravo: 7000, charliex: 4000 } }, { date: 'd2', rolls: { alfa: 12000, bravo: 4000, charliex: 7000 } }],
      archive: [{ season: 1, result: 'stary', days: [], standings: { players: [{ name: 'Alfa', points: 3 }] }, note: 'x' } as any],
    });
    // after day 2: Alfa 7 + 7 = 14 ≥ 12 → ended on day 2, stays for the rest of that day
    expect(applyBoard(L, CONFIG, [{ key: 'alfa', ep: 12000 }], 'd2')).toBe(false);
    expect(L.season).toBe(2);
    expect(applyBoard(L, CONFIG, [{ key: 'bravo', ep: 9000 }], 'd3')).toBe(true);
    expect(L.season).toBe(3);
    expect(L.archive[1]).toMatchObject({ season: 2, result: '🏆 Alfa (14 pkt)', mode: 'solo', roster: CONFIG.roster });
    expect(L.archive[1].days).toHaveLength(2);
    expect(L.prevDay).toEqual({ rolls: { alfa: 12000, bravo: 4000, charliex: 7000 } });
    expect(L.days).toEqual([{ date: 'd3', rolls: { bravo: 9000 } }]);
    expect(L.archive[0]).toMatchObject({ standings: { players: [{ name: 'Alfa', points: 3 }] }, note: 'x' });
  });
});

describe('playerMap', () => {
  it('klucz KV „players” uzupełnia sekret PLAYER_MAP i ma pierwszeństwo; złe ID pomijane', async () => {
    const e = env({ PLAYER_MAP: JSON.stringify({ Alfa: '111111111111111111', Bravo: '222222222222222222' }) });
    expect(Object.fromEntries(await playerMap(e))).toEqual({ alfa: '111111111111111111', bravo: '222222222222222222' });
    kv.set('players', JSON.stringify({ Charlie_X: '333333333333333333', Bravo: '999999999999999999', Obcy: 'x' }));
    expect(Object.fromEntries(await playerMap(e))).toEqual({ alfa: '111111111111111111', bravo: '999999999999999999', charliex: '333333333333333333' });
  });
});

describe('odpytywanie rngdle.com (pollRolls)', () => {
  it('nazwa na rngdle z config.json „rngdleNames”, inaczej klucz nicku; rotacja co ≥ 2 minuty, max 5 naraz', () => {
    expect(rngdleName(CONFIG, 'charliex')).toBe('charlie_x');
    expect(rngdleName(CONFIG, 'alfa')).toBe('Alfa'); // the nick as written in the roster (e.g. with "_")
    expect(rngdleName({ roster: ['Delta_Y'] }, 'deltay')).toBe('Delta_Y');
    const many = Array.from({ length: 14 }, (_, i) => `p${i}`);
    const seen = new Set<string>();
    for (let m = 0; m < 3; m++) { const b = pickBatch(many, m); expect(b.length).toBe(5); b.forEach((k) => seen.add(k)); }
    expect(seen.size).toBe(14);
    expect([pickBatch(['a', 'b'], 0), pickBatch(['a', 'b'], 1)]).toEqual([['a'], ['b']]); // ≥ 2 minutes between asks
    expect(pickBatch(['a', 'b', 'c'], 7)).toHaveLength(2);
    expect(pickBatch([], 3)).toEqual([]);
    expect(pickBatch(['a', 'b', 'c'], 7, true)).toHaveLength(3); // end of the day: everybody every minute
  });

  it('nowy dzień, nikt nie zrolował: bez zapisu na GitHub, 1 zapis KV na dzień, potem bez zapisów', async () => {
    site = { alfa: { at: '2026-12-01T09:00:00Z', ep: 5000 }, bravo: { at: '2026-12-01T09:00:00Z', ep: 6000 }, charlie_x: { at: '2026-12-01T09:00:00Z', ep: 7000 } };
    const r1 = await pollRolls(env(), s(), at('2026-12-02T08:00:00Z'));
    expect([r1.found, r1.wrote, r1.kv, r1.checked]).toEqual([0, false, true, 2]);
    const r2 = await pollRolls(env(), s(), at('2026-12-02T08:01:00Z'));
    expect([r2.found, r2.wrote, r2.kv, kvWrites, puts.length]).toEqual([0, false, false, 1, 0]);
    expect(new Set(siteCalls)).toEqual(new Set(['alfa', 'bravo', 'charlie_x'])); // everybody asked within two minutes
  });

  it('nowy roll: zapis dnia do league.json (jak skrypt), w KV zapamiętany, kolejne minuty już o niego nie pytają', async () => {
    site = { alfa: { at: '2026-12-02T07:30:00Z', ep: 12000 }, bravo: { at: '2026-12-01T09:00:00Z', ep: 6000 }, charlie_x: { at: '2026-12-01T09:00:00Z', ep: 7000 } };
    for (let m = 0; m < 2; m++) await pollRolls(env(), s(), at(`2026-12-02T08:0${m}:00Z`));
    expect(puts).toHaveLength(1);
    expect(puts[0].message).toBe('Liga: wyniki 2026-12-02 (bot)');
    expect(league().days).toEqual([{ date: '2026-12-02', rolls: { alfa: 12000 } }]);
    expect(pollState().found).toEqual({ alfa: 12000 });
    siteCalls = [];
    for (let m = 2; m < 6; m++) await pollRolls(env(), s(), at(`2026-12-02T08:0${m}:00Z`));
    expect(siteCalls).not.toContain('alfa');
    expect(puts).toHaveLength(1);
  });

  it('skrypt zapisał to samo pierwszy: bez drugiego zapisu; konflikt zapisu (409): czyta jeszcze raz i ponawia', async () => {
    setLeague({ season: 1, days: [{ date: '2026-12-02', rolls: { alfa: 12000 } }], archive: [] });
    site = { alfa: { at: '2026-12-02T07:30:00Z', ep: 12000 }, bravo: { at: '2026-12-02T07:40:00Z', ep: 3000 }, charlie_x: { at: '2026-12-01T09:00:00Z', ep: 1 } };
    putStatus = [409];
    for (let m = 0; m < 4; m++) await pollRolls(env(), s(), at(`2026-12-02T08:0${m}:00Z`));
    expect(puts).toHaveLength(1); // only Bravo's roll was new; the 409 was retried
    expect(league().days![0].rolls).toEqual({ alfa: 12000, bravo: 3000 });
    expect(putStatus).toEqual([]); // the 409 answer was used
  });

  it('nick nieznany na rngdle (404): zapamiętany, komunikat bez nicków; błąd strony nie zatrzymuje bota', async () => {
    site = { alfa: 'error', bravo: { at: '2026-12-01T09:00:00Z', ep: 1 } }; // charlie_x: unknown (404)
    const reports = [];
    for (let m = 0; m < 4; m++) reports.push(await pollRolls(env(), s(), at(`2026-12-02T08:0${m}:00Z`)));
    expect(reports.some((r) => r.problem === 'rngdle.com: HTTP 503')).toBe(true); // reported, nothing thrown
    expect(pollState().missing).toEqual(['charliex']);
    const last = await pollRolls(env(), s(), at('2026-12-02T08:05:00Z'));
    expect(last.problem).toMatch(/^rngdle\.com: HTTP 503$|^rngdle\.com nie zna 1 nicków z rosteru \(dopisz je w config\.json → "rngdleNames"\)$/);
    siteCalls = [];
    for (let m = 6; m < 9; m++) await pollRolls(env(), s(), at(`2026-12-02T08:0${m}:00Z`));
    expect(siteCalls).not.toContain('charlie_x'); // not asked again today
    expect(JSON.stringify([...reports, last])).not.toMatch(/alfa|bravo|charlie/i);
  });

  it('razem z harmonogramem: roll znaleziony przez API jest ogłaszany w tej samej minucie, bez pingów', async () => {
    setLeague({ season: 1, days: [{ date: '2026-12-01', rolls: { alfa: 5000, bravo: 6000, charliex: 7000 } }], archive: [] });
    site = { alfa: { at: '2026-12-01T09:00:00Z', ep: 5000 }, bravo: { at: '2026-12-01T09:00:00Z', ep: 6000 }, charlie_x: { at: '2026-12-01T09:00:00Z', ep: 7000 } };
    await runScheduled(env(), at('2026-12-02T07:00:00Z')); // first run of the bot: remembers the state, sends nothing
    site.bravo = { at: '2026-12-02T07:59:00Z', ep: 25000 };
    for (const m of ['08:00', '08:01']) {
      await pollRolls(env(), s(), at(`2026-12-02T${m}:00Z`));
      await runScheduled(env(), at(`2026-12-02T${m}:00Z`));
    }
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain('Bravo');
    expect(sent[0].allowed_mentions).toEqual({ parse: [] });
  });
  it('brak prawa zapisu (403): rolle zapamiętane, zapis ponawiany co minutę, bez pingu o 20:00 dla graczy znalezionych na rngdle', async () => {
    setLeague({ season: 1, days: [{ date: '2026-12-02', rolls: { alfa: 12000 } }], archive: [] });
    repo.commitMs = at('2026-12-02T08:00:00Z'); // the day was saved today
    site = { alfa: { at: '2026-12-02T07:30:00Z', ep: 12000 }, bravo: { at: '2026-12-02T17:40:00Z', ep: 3000 }, charlie_x: { at: '2026-12-01T09:00:00Z', ep: 1 } };
    const e = env({ PLAYER_MAP: JSON.stringify({ Alfa: '111111111111111111', Bravo: '222222222222222222', Charlie_X: '333333333333333333' }) });
    await runScheduled(e, at('2026-12-02T18:00:00Z')); // first run: remembers the state, sends nothing
    putStatus = Array(20).fill(403);
    let r;
    for (const m of ['18:50', '18:51', '18:52', '18:53']) r = await pollRolls(e, s(), at(`2026-12-02T${m}:00Z`));
    expect(r!.problem).toMatch(/brak prawa zapisu/);
    expect(r!.saveFailed).toBe(true);
    expect(await syncStatus(e, '2026-12-02')).toMatch(/^⚠️ .*znalezione 2, ale NIE zapisane\. GitHub: brak prawa zapisu/);
    expect(pollState()).toMatchObject({ found: { alfa: 12000, bravo: 3000 }, unsaved: true });
    expect(league().days![0].rolls).toEqual({ alfa: 12000 });
    const kvBefore = kvWrites;
    await pollRolls(e, s(), at('2026-12-02T18:54:00Z'));
    expect(kvWrites).toBe(kvBefore); // a failing retry doesn't write KV again
    await runScheduled(e, at('2026-12-02T19:00:00Z')); // 20:00 in Poland
    const rem = sent.find((m) => String(m.content).startsWith('⏰'))!;
    expect(rem.allowed_mentions.users).toEqual(['333333333333333333']); // only the player who really hasn't rolled
    expect(rem.content).toContain('(1/3)');
    putStatus = []; // token fixed: the next minute saves the rolls
    const ok = await pollRolls(e, s(), at('2026-12-02T19:01:00Z'));
    expect([ok.wrote, ok.problem]).toEqual([true, undefined]);
    expect(league().days![0].rolls).toEqual({ alfa: 12000, bravo: 3000 });
    expect(pollState().unsaved).toBeUndefined();
    expect(await syncStatus(e, '2026-12-02')).toBe('✅ Rolle z rngdle.com: znalezione 2, zapisane.');
  });
});
