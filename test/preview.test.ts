import { afterEach, describe, expect, it, vi } from 'vitest';
import cases from './fixtures/cases.json';
import worker from '../src/index';
import { stripAnsi } from '../src/text';
import { buildPreview } from '../src/preview';
import { blankState } from '../src/state';
import type { Env } from '../src/env';
import type { Snapshot } from '../src/github';

const hex = (b: ArrayBuffer | Uint8Array | JsonWebKey) => Array.from(new Uint8Array(b as ArrayBuffer), (x) => x.toString(16).padStart(2, '0')).join('');
const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
const PUB = hex(await crypto.subtle.exportKey('raw', kp.publicKey));
const OWNER = '111111111111111111';
const OTHER = '999999999999999999';

const C = cases as unknown as Record<string, Snapshot>;
// "today" for the fixture: its latest day (2026-11-03) at noon UTC
const NOW = Date.parse('2026-11-03T12:00:00Z');

function harness(extra: Partial<Env> = {}) {
  const kvPuts: string[] = [];
  const state = { ...blankState(), hash: 'x', updatedAt: Date.parse('2026-11-03T10:00:00Z'), gamedays: { '3:2': '2026-11-03' } };
  const env = {
    STATE: {
      get: async (k: string, type?: string) => (k === 'state' ? (type === 'json' ? state : JSON.stringify(state)) : null),
      put: async (k: string) => { kvPuts.push(k); },
      delete: async (k: string) => { kvPuts.push(`delete:${k}`); },
    } as unknown as KVNamespace,
    DISCORD_PUBLIC_KEY: PUB, DISCORD_TOKEN: 'bot', DISCORD_CHANNEL_ID: 'CH', GITHUB_TOKEN: 'gh', GITHUB_REPO: 'example/data',
    OWNER_ID: OWNER, PLAYER_MAP: '{"MgłaPoranna":"222222222222222222","1337":"333333333333333333"}',
    ...extra,
  } as Env;
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.includes('/contents/config.json')) return new Response(JSON.stringify(C['solo-basic'].config));
    if (url.includes('/contents/')) return new Response(JSON.stringify(C['solo-basic'].league));
    if (url.includes('discord.com')) return new Response('{}');
    return new Response('', { status: 404 });
  }));
  return { env, kvPuts, calls };
}

async function call(env: Env, userId: string, typ: string) {
  const raw = JSON.stringify({ type: 2, application_id: 'APP', token: 'TOK', member: { user: { id: userId } }, data: { name: 'podglad', options: [{ name: 'typ', value: typ }] } });
  const ts = '1733300000';
  const sig = hex(await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(ts + raw)));
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  const r = await worker.fetch(new Request('https://bot.example/interactions', { method: 'POST', body: raw, headers: { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': ts } }), env, ctx);
  const first = await r.json();
  await Promise.all(waits);
  return first as { type: number; data?: { flags?: number; content?: string } };
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('/podglad: dostęp', () => {
  it('inny użytkownik: odmowa efemeryczna, bez pobierania danych i bez KV', async () => {
    const { env, kvPuts, calls } = harness();
    const r = await call(env, OTHER, 'rolka');
    expect(r).toEqual({ type: 4, data: { content: 'Ta komenda jest tylko dla właściciela bota.', flags: 64, allowed_mentions: { parse: [] } } });
    expect(calls).toHaveLength(0);
    expect(kvPuts).toEqual([]);
  });
  it('brak OWNER_ID: czytelny błąd konfiguracji, nikt nie może użyć', async () => {
    const { env } = harness({ OWNER_ID: '' });
    const r = await call(env, OWNER, 'rolka');
    expect(r.data!.flags).toBe(64);
    expect(r.data!.content).toContain('nie ustawiono sekretu OWNER_ID');
  });
  for (const typ of ['rolka', 'podsumowanie', 'przypomnienie']) {
    it(`właściciel, ${typ}: efemerycznie, [TEST], bez pingów, zero zapisów KV`, async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
      const { env, kvPuts, calls } = harness();
      const r = await call(env, OWNER, typ);
      expect(r).toEqual({ type: 5, data: { flags: 64 } });
      const edit = calls.find((c) => c.url === 'https://discord.com/api/v10/webhooks/APP/TOK/messages/@original')!;
      const body = JSON.parse(String(edit.init!.body));
      expect(body.content).toMatch(/^\*\*\[TEST\]\*\*/);
      expect(body.allowed_mentions).toEqual({ parse: [] });
      expect(kvPuts).toEqual([]);
      expect(calls.some((c) => c.url.includes('/channels/'))).toBe(false); // nothing posted to the channel
    });
  }
});

describe('/podglad: treść', () => {
  const base = { snap: C['solo-basic'], players: new Map([['mgłaporanna', '222222222222222222']]), nowMs: NOW, resetUtcMin: 0 };
  const st = { ...blankState(), updatedAt: NOW, gamedays: { '3:2': '2026-11-03' } };

  it('rolka: ostatni roll dnia z punktami i zmianą pozycji', () => {
    const m = buildPreview({ ...base, kind: 'rolka', state: st });
    expect(m.embeds![0].title).toBe('[TEST] 🎲 Nowy roll');
    expect(stripAnsi(m.embeds![0].description!)).toContain('KostkaLosu · Anomaly · 31 000 EP'); // last valid key of the day ("nieznany" is not in the roster)
    expect(m.embeds![0].description).toMatch(/tabela: \d+\./);
  });
  it('podsumowanie: niekompletny dzień = wersja awaryjna', () => {
    const m = buildPreview({ ...base, kind: 'podsumowanie', state: st });
    expect(m.content).toContain('nie jest kompletny');
    expect(m.content).toContain('📋 **Podsumowanie dnia 3**');
    expect(m.content).toContain('Jeszcze bez rolla (2): **MgłaPoranna**, **1337**');
    expect(m.embeds![0].title).toBe('[TEST] Sezon 3 · Lider: 1337 21/50');
  });
  it('przypomnienie: wzmianka jest w tekście, ale bez pingów', () => {
    const m = buildPreview({ ...base, kind: 'przypomnienie', state: st });
    expect(m.content).toContain('<@222222222222222222>');
    expect(m.allowed_mentions).toEqual({ parse: [] });
  });
  it('przypomnienie bez dzisiejszych danych: prośba o TODAY', () => {
    const m = buildPreview({ ...base, kind: 'przypomnienie', state: st, nowMs: Date.parse('2026-11-05T12:00:00Z') });
    expect(m.content).toContain('Brak danych z dzisiaj');
  });
  it('nieznany typ', () => {
    expect(JSON.stringify(buildPreview({ ...base, kind: 'xyz', state: st }))).toContain('Nieznany typ podglądu');
  });
});
