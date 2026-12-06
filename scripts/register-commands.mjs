// Registers the slash commands from src/commands.json.
//   npm.cmd run register
// DISCORD_APPLICATION_ID and DISCORD_GUILD_ID (not secret) come from .dev.vars (gitignored) or the environment.
// DISCORD_TOKEN: from the environment or .dev.vars; if missing, the script asks for it without echoing the characters
// (it is used for this one request only and never written anywhere).
// With DISCORD_GUILD_ID the commands appear in that server immediately; without it they are global (can take a while).
import { readFileSync } from 'node:fs';
import { discordToken, localVars } from './local-env.mjs';

const vars = localVars();

const appId = vars.DISCORD_APPLICATION_ID, guild = vars.DISCORD_GUILD_ID;
if (!appId) { console.error('Brak DISCORD_APPLICATION_ID (wpisz go do .dev.vars).'); process.exit(1); }
let token;
try { token = await discordToken(vars); } catch (e) { console.error(e.message); process.exit(1); }

const commands = JSON.parse(readFileSync(new URL('../src/commands.json', import.meta.url), 'utf8'));
const url = `https://discord.com/api/v10/applications/${appId}${guild ? `/guilds/${guild}` : ''}/commands`;
const r = await fetch(url, { method: 'PUT', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
if (!r.ok) {
  // the status and Discord's numeric code only: the body may echo request details
  let code = ''; try { const j = await r.json(); if (typeof j.code === 'number') code = `, kod ${j.code}`; } catch { /* no JSON */ }
  console.error(`Błąd HTTP ${r.status}${code}${r.status === 401 ? ' (zły token)' : ''}.`);
  process.exit(1);
}
console.log(`Zarejestrowano ${(await r.json()).length} komend ${guild ? 'na serwerze z DISCORD_GUILD_ID' : 'globalnie'}.`);
