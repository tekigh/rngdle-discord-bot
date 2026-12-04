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

export interface FileResult { status: number; text: string | null; etag: string | null }

/** Raw file from the (private) data repo. With `etag`, an unchanged file answers 304 (doesn't use the rate limit). */
export async function getFile(token: string, s: Settings, path: string, etag?: string): Promise<FileResult> {
  const url = `${API}/repos/${s.repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(s.branch)}`;
  const r = await fetch(url, { headers: headers(token, 'application/vnd.github.raw+json', etag) });
  if (r.status === 304) return { status: 304, text: null, etag: etag || null };
  if (!r.ok) throw new Error(ghError(r.status, path));
  return { status: r.status, text: await r.text(), etag: r.headers.get('ETag') };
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
  if (status === 401) return 'GitHub: zły lub wygasły GITHUB_TOKEN';
  if (status === 403) return 'GitHub: brak uprawnień albo limit zapytań';
  if (status === 404) return `GitHub: nie znaleziono ${path} (sprawdź GITHUB_REPO i uprawnienia tokenu)`;
  return `GitHub: ${path} HTTP ${status}`;
}

export interface Snapshot { config: LeagueConfig; league: LeagueData }

/** Both league files, parsed. */
export async function loadSnapshot(token: string, s: Settings): Promise<Snapshot> {
  const [c, d] = await Promise.all([getFile(token, s, s.configPath), getFile(token, s, s.dataPath)]);
  return { config: parseJson(c.text, s.configPath) as LeagueConfig, league: parseJson(d.text, s.dataPath) as LeagueData };
}

export function parseJson(text: string | null, what: string): unknown {
  try { return JSON.parse(text || ''); } catch { throw new Error(`${what}: niepoprawny JSON`); }
}
