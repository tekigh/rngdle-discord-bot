import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { settings } from '../src/env';
import {
  botIdFromToken, gimpsonCommand, IDLE_SAVE_MS, KEY_CHAT, MAX_REPLIES, NO_FILE, parseLines, pickLine,
  resetChatMemory, resetGimpsonMemory, runMentions,
} from '../src/gimpson';

/* Fictional lines only (the real file lives in the private data repo). */
const FILE = '# komentarz\nPierwsza zmyślona linia\n\n  Druga zmyślona linia  \nTrzecia zmyślona linia\n';
const BOT = '123456789012345678';
const USER = '234567890123456789';
const TOKEN = `${btoa(BOT)}.abc.def`;

let kv: Map<string, string>;
let writes: number;
let channel: Array<Record<string, unknown>>;
let posted: Array<Record<string, any>>;
let file: string | null;
let ghCalls: number;
let channelStatus: number;

function env(): Env {
  return {
    STATE: {
      get: async (k: string, t?: string) => { const v = kv.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; },
      put: async (k: string, v: string) => { writes++; kv.set(k, v); },
    } as unknown as KVNamespace,
    DISCORD_TOKEN: TOKEN, DISCORD_CHANNEL_ID: '345678901234567890', DISCORD_PUBLIC_KEY: '', GITHUB_TOKEN: 't', GITHUB_REPO: 'example/data',
  } as Env;
}
const S = () => settings(env());
const msg = (id: number, o: Record<string, unknown> = {}) => ({ id: String(1000000000000000000n + BigInt(id)), author: { id: USER }, mentions: [], ...o });
const mention = (id: number, o: Record<string, unknown> = {}) => msg(id, { mentions: [{ id: BOT }], ...o });

beforeEach(() => {
  kv = new Map(); writes = 0; channel = []; posted = []; file = FILE; ghCalls = 0; channelStatus = 200;
  resetGimpsonMemory(); resetChatMemory();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('api.github.com')) {
      ghCalls++;
      if (file == null) return new Response('', { status: 404 });
      return new Response(file, { headers: { ETag: '"e1"' } });
    }
    if (url.includes('/messages?')) {
      if (channelStatus !== 200) return new Response('{}', { status: channelStatus });
      const q = new URL(url).searchParams;
      const after = q.get('after');
      const list = after ? channel.filter((m) => BigInt(m.id as string) > BigInt(after)) : channel.slice(-1);
      return new Response(JSON.stringify(list.slice(0, Number(q.get('limit'))).reverse())); // Discord: newest first
    }
    if (url.endsWith('/messages') && init?.method === 'POST') { posted.push(JSON.parse(String(init.body))); return new Response('{}'); }
    return new Response('nope', { status: 404 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('plik z tekstami', () => {
  it('jedna linia = jedna wiadomość; puste i # pomijane', () => {
    expect(parseLines(FILE)).toEqual(['Pierwsza zmyślona linia', 'Druga zmyślona linia', 'Trzecia zmyślona linia']);
    expect(parseLines('﻿A\r\nB\r\n')).toEqual(['A', 'B']);
  });
  it('losowa linia bez powtórzenia poprzedniej (bez zapisu do KV)', () => {
    const lines = ['A', 'B'];
    let prev = pickLine(lines, () => 0);
    for (let i = 0; i < 20; i++) { const next = pickLine(lines, Math.random); expect(next).not.toBe(prev); prev = next; }
    expect(pickLine(['tylko jedna'])).toBe('tylko jedna');
  });
  it('/gimpson: linia z pliku, publicznie', async () => {
    const m = await gimpsonCommand('t', S());
    expect(parseLines(FILE)).toContain(m.content);
    expect(m.embeds).toBeUndefined();
  });
  it('/gimpson: brak pliku → krótka wiadomość, bez błędu', async () => {
    file = null;
    expect(await gimpsonCommand('t', S())).toEqual({ content: NO_FILE });
    file = '# same komentarze\n';
    resetGimpsonMemory();
    expect(await gimpsonCommand('t', S())).toEqual({ content: NO_FILE });
  });
  it('id bota z tokenu', () => {
    expect(botIdFromToken(TOKEN)).toBe(BOT);
    expect(botIdFromToken('zly')).toBeNull();
  });
});

describe('odpowiedzi na oznaczenie', () => {
  it('pierwsze uruchomienie: zapamiętuje najnowszą wiadomość, nie odpowiada na stare', async () => {
    channel = [mention(1), mention(2)];
    const r = await runMentions(env(), S(), 0);
    expect(r).toMatchObject({ checked: true, replies: 0, wrote: true });
    expect(posted).toEqual([]);
    expect(JSON.parse(kv.get(KEY_CHAT)!).lastId).toBe(mention(2).id);
  });

  it('odpowiada na oznaczenie: odpowiedź na wiadomość, bez pingów, z nonce; ignoruje boty i zwykłe wiadomości', async () => {
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    channel.push(msg(2), mention(3, { author: { id: '456789012345678901', bot: true } }), mention(4));
    const r = await runMentions(env(), S(), 60_000);
    expect(r.replies).toBe(1);
    expect(posted).toHaveLength(1);
    expect(parseLines(FILE)).toContain(posted[0].content);
    expect(posted[0].message_reference.message_id).toBe(mention(4).id);
    expect(posted[0].allowed_mentions).toEqual({ parse: [], replied_user: false });
    expect(posted[0].nonce).toBe(`g${mention(4).id}`);
    expect(posted[0].enforce_nonce).toBe(true);
    expect(JSON.parse(kv.get(KEY_CHAT)!).lastId).toBe(mention(4).id);
    // next minute: nothing new → no reply, no write
    const w = writes;
    expect((await runMentions(env(), S(), 120_000)).replies).toBe(0);
    expect(writes).toBe(w);
  });

  it(`maks. ${MAX_REPLIES} odpowiedzi na minutę; reszta w następnej minucie, bez duplikatów`, async () => {
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    channel.push(mention(2), mention(3), mention(4), mention(5), mention(6));
    expect((await runMentions(env(), S(), 60_000)).replies).toBe(3);
    expect((await runMentions(env(), S(), 120_000)).replies).toBe(2);
    expect(posted.map((p) => p.message_reference.message_id)).toEqual([2, 3, 4, 5, 6].map((i) => mention(i).id));
  });

  it('jedno zapytanie o wiadomości na minutę; plik pobierany tylko gdy jest komu odpowiedzieć', async () => {
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    channel.push(msg(2));
    await runMentions(env(), S(), 60_000);
    expect(ghCalls).toBe(0);
    const reads = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes('/messages?'));
    expect(reads).toHaveLength(2);
  });

  it('KV tylko przy zmianie: bez odpowiedzi ostatnie id zapisywane najwyżej co 10 min', async () => {
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    expect(writes).toBe(1);
    for (let i = 1; i <= 9; i++) { channel.push(msg(1 + i)); await runMentions(env(), S(), i * 60_000); }
    expect(writes).toBe(1); // progress kept in memory
    channel.push(msg(20));
    await runMentions(env(), S(), IDLE_SAVE_MS);
    expect(writes).toBe(2);
    expect(JSON.parse(kv.get(KEY_CHAT)!).lastId).toBe(msg(20).id);
  });

  it('odpowiedź zapisana od razu: inny izolat (bez pamięci) nie odpowie drugi raz', async () => {
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    channel.push(mention(2));
    await runMentions(env(), S(), 60_000);
    resetChatMemory();
    await runMentions(env(), S(), 120_000);
    expect(posted).toHaveLength(1);
  });

  it('brak pliku → krótka odpowiedź zamiast błędu', async () => {
    file = null;
    channel = [msg(1)];
    await runMentions(env(), S(), 0);
    channel.push(mention(2));
    await runMentions(env(), S(), 60_000);
    expect(posted[0].content).toBe(NO_FILE);
  });

  it('brak uprawnień do kanału → czytelny problem, bez zapisu', async () => {
    channelStatus = 403;
    const r = await runMentions(env(), S(), 0);
    expect(r.checked).toBe(false);
    expect(r.problem).toContain('View Channel / Read Message History');
    expect(writes).toBe(0);
  });
});
