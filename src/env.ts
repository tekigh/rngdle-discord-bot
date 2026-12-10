import { parseHHMM } from './gameday';

export interface Env {
  STATE: KVNamespace;
  DISCORD_TOKEN: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_CHANNEL_ID: string;
  GITHUB_TOKEN: string;
  /** owner/repo of the league data (a secret; no default) */
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  CONFIG_PATH?: string;
  DATA_PATH?: string;
  GIMPSON_PATH?: string;
  DAY_RESET_UTC?: string;
  REMINDER_TIME?: string;
  SUMMARY_FALLBACK_MINUTES?: string;
  /** Discord user id allowed to use /podglad (a secret) */
  OWNER_ID?: string;
  /** One-off self-test: runs once per value (off when empty). */
  SELFTEST_ID?: string;
  /** JSON: { "rngdle nick": "discord user id" } */
  PLAYER_MAP?: string;
  /** optional QuickChart API key (paid plan, lifts the rate limit); without it the free plan is used */
  QUICKCHART_KEY?: string;
  /** "off" turns off the bot's own roll sync from rngdle.com (default on) */
  RNGDLE_SYNC?: string;
}

/** Missing or wrong bot configuration (shown to the user as is). */
export class ConfigError extends Error {}

export interface Settings {
  repo: string;
  branch: string;
  configPath: string;
  dataPath: string;
  gimpsonPath: string;
  resetUtcMin: number;
  reminderMin: number;
  fallbackMin: number;
}

export function settings(env: Env): Settings {
  const repo = (env.GITHUB_REPO || '').trim();
  if (!repo) throw new ConfigError('Brak konfiguracji: nie ustawiono GITHUB_REPO. Ustaw go poleceniem `npx wrangler secret put GITHUB_REPO` (wartość: login/repo-z-danymi).');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ConfigError('Zła konfiguracja: GITHUB_REPO musi mieć postać login/repo-z-danymi.');
  if (!env.GITHUB_TOKEN) throw new ConfigError('Brak konfiguracji: nie ustawiono GITHUB_TOKEN (`npx wrangler secret put GITHUB_TOKEN`).');
  const fallback = Number(env.SUMMARY_FALLBACK_MINUTES ?? 15);
  return {
    repo,
    branch: env.GITHUB_BRANCH || 'main',
    configPath: env.CONFIG_PATH || 'config.json',
    dataPath: env.DATA_PATH || 'data/league.json',
    gimpsonPath: env.GIMPSON_PATH || 'gimpson.txt',
    resetUtcMin: parseHHMM(env.DAY_RESET_UTC || '00:00'),
    reminderMin: parseHHMM(env.REMINDER_TIME || '20:00'),
    fallbackMin: Number.isFinite(fallback) && fallback > 0 && fallback < 600 ? fallback : 15,
  };
}
