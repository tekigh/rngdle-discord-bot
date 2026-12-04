import { afterEach, describe, expect, it, vi } from 'vitest';
import cases from './fixtures/cases.json';
import worker from '../src/index';
import type { Env } from '../src/env';
import { editOriginal } from '../src/discord';
import commandDefs from '../src/commands.json';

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
    expect(body.embeds[0].title).toBe('Sezon 3 · Lider: 1337 21/50');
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
    const post = calls.find((x) => x.url.includes('discord.com') && x.init?.method === 'POST')!;
    const body = JSON.parse(String(post.init!.body));
    expect(body.embeds[0].description).toContain('zły lub wygasły GITHUB_TOKEN');
    expect(body.flags).toBe(64);
  });
  it('edycja szybsza niż Discord (404, odpowiedź jeszcze nie istnieje) → ponowienie, wiadomość dochodzi', async () => {
    const snap = (cases as Record<string, { config: unknown; league: unknown }>)['solo-basic'];
    let patches = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/contents/config.json')) return new Response(JSON.stringify(snap.config));
      if (url.includes('/contents/data/league.json')) return new Response(JSON.stringify(snap.league));
      if (url.includes('/messages/@original')) return ++patches === 1 ? new Response('{"message":"Unknown Message","code":10008}', { status: 404 }) : new Response('{}');
      return new Response('nope', { status: 404 });
    }));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const name of ['tabela', 'dzien']) {
      patches = 0;
      const { c, waits } = ctx();
      await worker.fetch(await signed({ type: 2, application_id: 'APP', token: 'TOK', data: { name } }), env, c);
      await Promise.all(waits);
      expect(patches).toBe(2);
    }
    patches = 0;
    const { c, waits } = ctx();
    const owner = { ...env, OWNER_ID: '123456789012345678' } as Env;
    const r = await worker.fetch(await signed({ type: 2, application_id: 'APP', token: 'TOK', member: { user: { id: '123456789012345678' } }, data: { name: 'podglad', options: [{ name: 'typ', value: 'podsumowanie' }] } }), owner, c);
    expect(await r.json()).toEqual({ type: 5, data: { flags: 64 } });
    await Promise.all(waits);
    expect(patches).toBe(2);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });
  it('trwały 404 → po kilku próbach błąd z kodem Discorda (bez treści)', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { n++; return new Response('{"message":"Unknown Webhook","code":10015}', { status: 404 }); }));
    await expect(editOriginal('APP', 'TOK', { content: 'x' }, [1, 1, 1])).rejects.toThrow('Discord: edycja odpowiedzi HTTP 404, kod 10015 (próba 4)');
    expect(n).toBe(4);
    n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => { n++; return new Response('{}', { status: 400 }); }));
    await expect(editOriginal('APP', 'TOK', { content: 'x' }, [1])).rejects.toThrow('HTTP 400');
    expect(n).toBe(1); // only 404 is retried
  });
});

describe('widoczność odpowiedzi', () => {
  const snap = (cases as Record<string, { config: unknown; league: unknown }>)['solo-basic'];
  const playerCommands = (commandDefs as Array<{ name: string }>).map((c) => c.name).filter((n) => n !== 'podglad');
  type Call = { url: string; method: string; body: Record<string, unknown> | null };
  function stub(githubOk: boolean) {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('discord.com')) { calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(String(init.body)) : null }); return new Response('{}'); }
      if (!githubOk) return new Response('', { status: 500 });
      if (url.includes('/contents/config.json')) return new Response(JSON.stringify(snap.config));
      if (url.includes('/contents/data/league.json')) return new Response(JSON.stringify(snap.league));
      return new Response('nope', { status: 404 });
    }));
    return calls;
  }
  async function run(name: string, options: Array<{ name: string; value: number | string }> = [], e: Env = env) {
    const { c, waits } = ctx();
    const r = await worker.fetch(await signed({ type: 2, application_id: 'APP', token: 'TOK', member: { user: { id: '123456789012345678' } }, data: { name, options } }), e, c);
    const first = await r.json();
    await Promise.all(waits);
    return first as { type: number; data?: { flags?: number } };
  }

  it('lista komend gracza pochodzi z commands.json (każda nowa komenda trafia do testu)', () => {
    expect(playerCommands).toEqual(expect.arrayContaining(['tabela', 'dzien', 'sezon', 'zasady']));
  });
  for (const name of playerCommands) {
    it(`/${name}: publicznie (typ 5 bez flagi 64, edycja bez flag)`, async () => {
      const calls = stub(true);
      const first = await run(name);
      expect(first).toEqual({ type: 5 });
      expect(calls.map((c) => c.method)).toEqual(['PATCH']);
      expect(calls[0].url).toBe('https://discord.com/api/v10/webhooks/APP/TOK/messages/@original');
      expect(calls[0].body!.flags).toBeUndefined();
      expect(JSON.stringify(calls[0].body)).not.toContain('"title":"Ups"');
    });
    it(`/${name}: błąd („Ups…”) tylko dla wpisującego: usunięcie publicznego „myśli…” + efemeryczna wiadomość`, async () => {
      const calls = stub(false);
      await run(name);
      expect(calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
      expect(calls[1].url).toBe('https://discord.com/api/v10/webhooks/APP/TOK');
      expect(calls[1].body!.flags).toBe(64);
      expect((calls[1].body!.embeds as Array<{ title: string }>)[0].title).toBe('Ups');
    });
  }
  it('błąd w danych komendy (np. nieistniejący sezon) też efemeryczny', async () => {
    const calls = stub(true);
    await run('tabela', [{ name: 'sezon', value: 99 }]);
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
    expect(calls[1].body!.flags).toBe(64);
  });
  it('/podglad: efemeryczny już w odpowiedzi typu 5 (flaga 64)', async () => {
    const calls = stub(true);
    const first = await run('podglad', [{ name: 'typ', value: 'podsumowanie' }], { ...env, OWNER_ID: '123456789012345678' } as Env);
    expect(first).toEqual({ type: 5, data: { flags: 64 } });
    expect(calls.map((c) => c.method)).toEqual(['PATCH']);
  });
});
