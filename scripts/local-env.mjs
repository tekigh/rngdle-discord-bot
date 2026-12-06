// Helpers for local scripts (register, pobierz-historie): settings from .dev.vars (gitignored) or the environment,
// and a terminal prompt that doesn't echo what is typed (for the bot token).
import { existsSync, readFileSync } from 'node:fs';

/** .dev.vars (KEY=value lines) overridden by the environment. */
export function localVars() {
  const file = existsSync('.dev.vars') ? Object.fromEntries(readFileSync('.dev.vars', 'utf8').split(/\r?\n/)
    .filter((l) => /^\s*[A-Z_]+\s*=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })) : {};
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v));
  return { ...file, ...env };
}

/** Read a line from the terminal; `hidden` = don't show the characters. */
export function ask(question, hidden = false) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) { reject(new Error('Brak terminala do wpisania wartości: ustaw ją w zmiennej środowiskowej.')); return; }
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const done = (err) => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); err ? reject(err) : resolve(value.trim()); };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('Przerwano.')); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') { if (value) { value = value.slice(0, -1); if (!hidden) stdout.write('\b \b'); } }
        else if (ch >= ' ') { value += ch; if (!hidden) stdout.write(ch); }
      }
    };
    stdin.on('data', onData);
  });
}

/** DISCORD_TOKEN from the environment / .dev.vars, otherwise asked for without echo. Never stored. */
export async function discordToken(vars) {
  if (vars.DISCORD_TOKEN) return vars.DISCORD_TOKEN;
  const t = await ask('DISCORD_TOKEN (znaki nie będą widoczne, Enter = zatwierdź): ', true);
  if (!t) throw new Error('Nie podano tokenu.');
  return t;
}
