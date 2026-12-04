import { afterEach, describe, expect, it, vi } from 'vitest';
import { selfTestIfRequested } from '../src/selftest';
import { settings, type Env } from '../src/env';

afterEach(() => vi.unstubAllGlobals());

function setup(extra: Partial<Env>) {
  const kv = new Map<string, string>();
  const env = {
    STATE: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); } } as unknown as KVNamespace,
    DISCORD_TOKEN: 'bot', DISCORD_PUBLIC_KEY: '', DISCORD_CHANNEL_ID: 'CH', GITHUB_TOKEN: 'gh', GITHUB_REPO: 'example/data',
    ...extra,
  } as Env;
  const sent: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('/contents/config.json')) return new Response(JSON.stringify({ roster: ['Alfa', 'Bravo_B', 'Charlie'] }));
    if (url.includes('/contents/')) return new Response('{}');
    if (url.endsWith('/users/@me')) return new Response(JSON.stringify({ username: 'TestBot' }));
    if (url.endsWith('/channels/CH/messages')) { sent.push(JSON.parse(String(init!.body))); return new Response('{}'); }
    return new Response('', { status: 404 });
  }));
  const logs: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((m: string) => { logs.push(m); });
  return { env, sent, logs };
}

describe('self-test (flaga SELFTEST_ID)', () => {
  it('wyłączony domyślnie', async () => {
    const { env, sent } = setup({});
    expect(await selfTestIfRequested(env, settings(env))).toBe(false);
    expect(sent).toHaveLength(0);
  });
  it('raz na wartość flagi; same liczby i nicki, bez ID', async () => {
    const { env, sent, logs } = setup({ SELFTEST_ID: '1', PLAYER_MAP: '{"alfa":"123456789012345678","BRAVOB":"223456789012345678","Obcy":"323456789012345678"}' });
    expect(await selfTestIfRequested(env, settings(env))).toBe(true);
    expect(await selfTestIfRequested(env, settings(env))).toBe(false);
    const out = logs.join('\n');
    expect(out).toContain('GitHub config.json: HTTP 200 OK');
    expect(out).toContain('PLAYER_MAP: pasuje do rosteru 2/3');
    expect(out).toContain('graczy z rosteru bez wpisu: 1');
    expect(out).toContain('wpisów spoza rosteru: 1');
    expect(out).not.toMatch(/Charlie|Obcy|alfa/i);
    expect(out).toContain('Discord token: HTTP 200 OK (bot: TestBot)');
    expect(out).not.toMatch(/\d{17,}/);
    expect(sent).toEqual([{ allowed_mentions: { parse: [] }, content: 'TestBot online ✅' }]);
  });
});
