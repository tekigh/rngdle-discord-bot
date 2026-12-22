import type { Settings } from './env';
import type { LeagueConfig, LeagueData } from './scoring';

const API = 'https://api.github.com';

function headers(token: string, accept: string, etag?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: accept,
    Authorization: `Bearer ${token}`,
    'User-Agent': 'rngdle-league-bot',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (etag) h['If-None-Match'] = etag;
  return h;
}

/** HTTP error from the GitHub API; `status` lets callers treat e.g. a missing optional file (404) gently. */
export class GitHubHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface FileResult { status: number; text: string | null; etag: string | null }

/** Raw file from the (private) data repo. With `etag`, an unchanged file answers 304 (doesn't use the rate limit). */
export async function getFile(token: string, s: Settings, path: string, etag?: string): Promise<FileResult> {
  const url = `${API}/repos/${s.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(s.branch)}`;
  const r = await fetch(url, { headers: headers(token, 'application/vnd.github.raw+json', etag) });
  if (r.status === 304) return { status: 304, text: null, etag: etag || null };
  if (!r.ok) throw new GitHubHttpError(r.status, ghError(r.status, path));
  return { status: r.status, text: await r.text(), etag: r.headers.get('ETag') };
}

/* ── writing (the bot's own roll sync; needs a token with "Contents: Read and write") ── */
const b64enc = (s: string): string => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64dec = (s: string): string => {
  const bin = atob(String(s).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

/** A file with its blob SHA (needed to overwrite it), or null when it doesn't exist yet. */
export async function getFileForWrite(token: string, s: Settings, path: string): Promise<{ text: string; sha: string } | null> {
  const url = `${API}/repos/${s.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(s.branch)}`;
  const r = await fetch(url, { headers: headers(token, 'application/vnd.github+json') });
  if (r.status === 404) return null;
  if (!r.ok) throw new GitHubHttpError(r.status, ghError(r.status, path));
  const j = (await r.json()) as { content?: string; sha?: string };
  if (j.content == null || !j.sha) throw new GitHubHttpError(r.status, `GitHub: ${path} bez treści`);
  return { text: b64dec(j.content), sha: j.sha };
}

/** Overwrite a file. false = somebody saved in between (409/422: read again and retry); throws on other errors. */
export async function putFile(token: string, s: Settings, path: string, text: string, sha: string | null, message: string): Promise<boolean> {
  const url = `${API}/repos/${s.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const body: Record<string, string> = { message, content: b64enc(text), branch: s.branch };
  if (sha) body.sha = sha;
  const r = await fetch(url, { method: 'PUT', headers: { ...headers(token, 'application/vnd.github+json'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 200 || r.status === 201) return true;
  if (r.status === 409 || r.status === 422) return false;
  const why = String(((await r.json().catch(() => null)) as { message?: string } | null)?.message || '').slice(0, 120);
  throw new GitHubHttpError(r.status, r.status === 403 || r.status === 404
    ? `GitHub: brak prawa zapisu do ${path} (GITHUB_TOKEN musi mieć „Contents: Read and write”; HTTP ${r.status}${why ? `, ${why}` : ''})`
    : ghError(r.status, path));
}

/** Time (ms) of the latest commit that touched `path`, or null. */
export async function lastCommitMs(token: string, s: Settings, path: string): Promise<number | null> {
  const url = `${API}/repos/${s.repo}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(s.branch)}&per_page=1`;
  const r = await fetch(url, { headers: headers(token, 'application/vnd.github+json') });
  if (!r.ok) return null;
  const list = (await r.json()) as Array<{ commit?: { committer?: { date?: string } } }>;
  const t = Date.parse(list?.[0]?.commit?.committer?.date || '');
  return Number.isFinite(t) ? t : null;
}

function ghError(status: number, path: string): string {
  if (status === 401) return 'GitHub: zły lub wygasły GITHUB_TOKEN (HTTP 401)';
  if (status === 403) return 'GitHub: brak uprawnień albo limit zapytań (HTTP 403)';
  if (status === 404) return `GitHub: nie znaleziono ${path} (sprawdź GITHUB_REPO i uprawnienia tokenu; HTTP 404)`;
  return `GitHub: ${path} HTTP ${status}`;
}

export interface Snapshot { config: LeagueConfig; league: LeagueData }

/** Both league files, parsed. */
export async function loadSnapshot(token: string, s: Settings): Promise<Snapshot> {
  const [c, d] = await Promise.all([getFile(token, s, s.configPath), getFile(token, s, s.dataPath)]);
  return { config: parseJson(c.text, s.configPath) as LeagueConfig, league: parseJson(d.text, s.dataPath) as LeagueData };
}

/** Parse a data file; on a syntax error say where (line, column), never quote the content. */
export function parseJson(text: string | null, what: string): unknown {
  const t = (text || '').replace(/^﻿/, '');
  try { return JSON.parse(t); } catch (e) {
    const m = /position (\d+)/.exec((e as Error).message);
    const pos = m ? Number(m[1]) : t.length;
    const before = t.slice(0, pos);
    const where = t.trim() ? ` (linia ${before.split('\n').length}, kolumna ${pos - before.lastIndexOf('\n')})` : ' (pusty plik)';
    throw new Error(`${what}: niepoprawny JSON${where}. Sprawdź przecinki i cudzysłowy, np. \`npm.cmd run check-config\``);
  }
}

/* config.json cache per isolate (autocomplete must answer within 3 s; an unchanged file answers 304) */
let cfgCache: { key: string; etag: string | null; config: LeagueConfig } | null = null;
export function resetConfigCache(): void { cfgCache = null; }

export async function loadConfigCached(token: string, s: Settings): Promise<LeagueConfig> {
  const key = `${s.repo}/${s.branch}/${s.configPath}`;
  const etag = cfgCache?.key === key ? cfgCache.etag ?? undefined : undefined;
  const f = await getFile(token, s, s.configPath, etag);
  if (f.status === 304 && cfgCache) return cfgCache.config;
  cfgCache = { key, etag: f.etag, config: parseJson(f.text, s.configPath) as LeagueConfig };
  return cfgCache.config;
}
