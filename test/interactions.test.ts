import { afterEach, describe, expect, it, vi } from 'vitest';
import cases from './fixtures/cases.json';
import worker from '../src/index';
import type { Env } from '../src/env';

const hex = (b: ArrayBuffer | Uint8Array | JsonWebKey) => Array.from(new Uint8Array(b as ArrayBuffer), (x) => x.toString(16).padStart(2, '0')).join('');
const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
const PUB = hex(await crypto.subtle.exportKey('raw', kp.publicKey));

const env = { DISCORD_PUBLIC_KEY: PUB, GITHUB_TOKEN: 't', GITHUB_REPO: 'example/data', DISCORD_TOKEN: 'x', DISCORD_CHANNEL_ID: '1' } as unknown as Env;

async function signed(body: unknown, tamper = false) {
  const raw = JSON.stringify(body);
  const ts = '1733300000';
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(ts + raw));
  return new Request('https://bot.example/', {
    method: 'POST', body: tamper ? raw + ' ' : raw,
    headers: { 'X-Signature-Ed25519': hex(sig), 'X-Signature-Timestamp': ts, 'Content-Type': 'application/json' },
  });
}
function ctx() {
  const waits: Promise<unknown>[] = [];
  return { waits, c: { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException() {} } as unknown as ExecutionContext };
}
afterEach(() => vi.unstubAllGlobals());

describe('endpoint interakcji', () => {
  it('PING → PONG przy poprawnym podpisie', async () => {
    const r = await worker.fetch(await signed({ type: 1 }), env, ctx().c);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ type: 1 });
  });
  it('zły podpis → 401', async () => {
    const r = await worker.fetch(await signed({ type: 1 }, true), env, ctx().c);
    expect(r.status).toBe(401);
    const r2 = await worker.fetch(new Request('https://bot.example/', { method: 'POST', body: '{}' }), env, ctx().c);
    expect(r2.status).toBe(401);
  });
  it('komenda: odroczona odpowiedź, potem edycja wiadomości danymi z GitHuba', async () => {
    const snap = (cases as Record<string, { config: unknown; league: unknown }>)['solo-basic'];
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes('/contents/config.json')) return new Response(JSON.stringify(snap.config));
      if (url.includes('/contents/data/league.json')) return new Response(JSON.stringify(snap.league));
      if (url.includes('discord.com')) return new Response('{}');
      return new Response('nope', { status: 404 });
    }));
    const { c, waits } = ctx();
    const r = await worker.fetch(await signed({ type: 2, application_id: 'APP', token: 'TOK', data: { name: 'tabela' } }), env, c);
    expect(await r.json()).toEqual({ type: 5 });
    await Promise.all(waits);
    const gh = calls.filter((x) => x.url.startsWith('https://api.github.com/repos/example/data/contents/'));
    expect(gh).toHaveLength(2);
    expect((gh[0].init!.headers as Record<string, string>).Authorization).toBe('Bearer t');
    const edit = calls.find((x) => x.url === 'https://discord.com/api/v10/webhooks/APP/TOK/messages/@original')!;
    expect(edit.init!.method).toBe('PATCH');
    const body = JSON.parse(String(edit.init!.body));
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds[0].title).toBe('Sezon 3');
  });
  it('błąd GitHuba → czytelny komunikat zamiast ciszy', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return url.includes('discord.com') ? new Response('{}') : new Response('', { status: 401 });
    }));
    const { c, waits } = ctx();
    await worker.fetch(await signed({ type: 2, application_id: 'APP', token: 'TOK', data: { name: 'dzien' } }), env, c);
    await Promise.all(waits);
    const body = JSON.parse(String(calls.find((x) => x.url.includes('discord.com'))!.init!.body));
    expect(body.embeds[0].description).toContain('zły lub wygasły GITHUB_TOKEN');
  });
});
