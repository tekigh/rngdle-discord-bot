/**
 * One-off configuration self-test, OFF by default. Runs once per value of the SELFTEST_ID variable, e.g.
 *   npx wrangler deploy --var SELFTEST_ID:1
 * and logs to `wrangler tail` (statuses and counts only — never secret values or Discord IDs):
 *   - GITHUB_TOKEN + GITHUB_REPO: HTTP status of config.json and data/league.json
 *   - PLAYER_MAP: does it parse, how many roster players have an entry / are missing, how many entries match nobody
 *   - DISCORD_TOKEN: GET /users/@me;  DISCORD_CHANNEL_ID: one test message, no pings
 */
import { sendMessage } from './discord';
import type { Env, Settings } from './env';
import { getFile, parseJson } from './github';
import { makeRoster, normName, type LeagueConfig } from './scoring';
import { KEY_PLAYERS } from './state';

export const KEY_SELFTEST = 'selftest';

const log = (msg: string) => console.log(`[selftest] ${msg}`);

export async function selfTestIfRequested(env: Env, s: Settings): Promise<boolean> {
  const id = (env.SELFTEST_ID || '').trim();
  if (!id) return false;
  if ((await env.STATE.get(KEY_SELFTEST)) === id) return false;
  await env.STATE.put(KEY_SELFTEST, id); // mark first: even a failing test runs only once per id
  log(`start (SELFTEST_ID=${id})`);

  // GitHub
  let config: LeagueConfig | null = null;
  for (const path of [s.configPath, s.dataPath]) {
    try {
      const r = await getFile(env.GITHUB_TOKEN, s, path);
      log(`GitHub ${path}: HTTP ${r.status} OK (${(r.text || '').length} B)`);
      if (path === s.configPath) config = parseJson(r.text, path) as LeagueConfig;
    } catch (e) {
      log(`GitHub ${path}: BŁĄD ${(e as Error).message}`);
    }
  }

  // PLAYER_MAP
  let raw: Record<string, unknown> | null = null;
  let source = 'sekret PLAYER_MAP';
  if (env.PLAYER_MAP) {
    try { raw = JSON.parse(env.PLAYER_MAP); log('PLAYER_MAP: JSON OK'); } catch { log('PLAYER_MAP: BŁĄD, niepoprawny JSON'); }
  } else {
    source = `KV "${KEY_PLAYERS}"`;
    raw = await env.STATE.get<Record<string, unknown>>(KEY_PLAYERS, 'json').catch(() => null);
    log(raw ? `PLAYER_MAP: brak sekretu, używam KV "${KEY_PLAYERS}"` : 'PLAYER_MAP: brak (ani sekretu, ani KV) — przypomnienia bez pingów');
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const entries = Object.entries(raw);
    const badIds = entries.filter(([, v]) => !/^\d{15,22}$/.test(String(v))).map(([k]) => k);
    log(`PLAYER_MAP (${source}): ${entries.length} wpisów, z niepoprawnym ID: ${badIds.length}`);
    if (config && Array.isArray(config.roster)) {
      const roster = makeRoster(config.roster.map(String));
      const mapKeys = new Set(entries.map(([k]) => normName(k)));
      const matched = roster.list.filter((r) => mapKeys.has(r.key));
      const missing = roster.list.filter((r) => !mapKeys.has(r.key)).map((r) => r.name);
      const unknown = entries.map(([k]) => k).filter((k) => !roster.byKey.has(normName(k)));
      log(`PLAYER_MAP: pasuje do rosteru ${matched.length}/${roster.list.length}`);
      log(`PLAYER_MAP: graczy z rosteru bez wpisu: ${missing.length}`); // counts only: logs never contain nicks
      log(`PLAYER_MAP: wpisów spoza rosteru: ${unknown.length}`);
    } else log('PLAYER_MAP: nie sprawdzam rosteru (brak config.json)');
  } else if (raw) log('PLAYER_MAP: BŁĄD, to nie jest obiekt {"nick":"id"}');

  // Discord
  try {
    const me = await fetch('https://discord.com/api/v10/users/@me', { headers: { Authorization: `Bot ${env.DISCORD_TOKEN}` } });
    const name = me.ok ? ((await me.json()) as { username?: string }).username || 'bot' : null;
    log(`Discord token: HTTP ${me.status}${me.ok ? ` OK (bot: ${name})` : ' BŁĄD (zły DISCORD_TOKEN?)'}`);
    await sendMessage(env.DISCORD_TOKEN, env.DISCORD_CHANNEL_ID, { content: `${name || 'Bot ligi'} online ✅` });
    log('Discord kanał: wiadomość testowa wysłana OK');
  } catch (e) {
    log(`Discord: BŁĄD ${(e as Error).message} (sprawdź DISCORD_CHANNEL_ID i uprawnienia bota na kanale)`);
  }
  log('koniec');
  return true;
}
