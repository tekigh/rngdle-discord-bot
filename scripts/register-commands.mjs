// Registers the slash commands (/tabela, /dzien, /sezon, /zasady).
//   node scripts/register-commands.mjs            (reads DISCORD_APPLICATION_ID, DISCORD_TOKEN, DISCORD_GUILD_ID from env or .dev.vars)
// With DISCORD_GUILD_ID the commands appear in that server immediately; without it they are global (can take a while).
import { existsSync, readFileSync } from 'node:fs';

const vars = { ...(existsSync('.dev.vars') ? Object.fromEntries(readFileSync('.dev.vars', 'utf8').split(/\r?\n/)
  .filter((l) => /^\s*[A-Z_]+\s*=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })) : {}), ...process.env };
const appId = vars.DISCORD_APPLICATION_ID, token = vars.DISCORD_TOKEN, guild = vars.DISCORD_GUILD_ID;
if (!appId || !token) { console.error('Brak DISCORD_APPLICATION_ID albo DISCORD_TOKEN (zmienne środowiskowe albo .dev.vars).'); process.exit(1); }

const commands = JSON.parse(readFileSync(new URL('../src/commands.json', import.meta.url), 'utf8'));
const url = `https://discord.com/api/v10/applications/${appId}${guild ? `/guilds/${guild}` : ''}/commands`;
const r = await fetch(url, { method: 'PUT', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
if (!r.ok) { console.error(`Błąd ${r.status}: ${await r.text()}`); process.exit(1); }
console.log(`Zarejestrowano ${(await r.json()).length} komend ${guild ? `na serwerze ${guild}` : 'globalnie'}.`);
