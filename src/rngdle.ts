/**
 * Public rngdle.com API (no login): the latest roll of one player, as shown on their profile page rngdle.com/u/<name>.
 *   GET https://www.rngdle.com/api/users/<name>/rolls?limit=1
 *   → { rolls: [{ rolledAt: ISO time, totalScore: EP, number, ... }], hasMore }
 */
const BASE = 'https://www.rngdle.com';

export interface LatestRoll { at: number; ep: number; number: number | null }

export class RngdleHttpError extends Error {
  constructor(readonly status: number) { super(`rngdle.com: HTTP ${status}`); }
}

/** Latest roll of `username`, null when they never rolled, 'missing' when there is no such user (404). */
export async function latestRoll(username: string): Promise<LatestRoll | null | 'missing'> {
  const r = await fetch(`${BASE}/api/users/${encodeURIComponent(username)}/rolls?limit=1&offset=0`, {
    headers: { Accept: 'application/json', 'User-Agent': 'rngdle-league-bot' },
  });
  if (r.status === 404) return 'missing';
  if (!r.ok) throw new RngdleHttpError(r.status);
  const d = (await r.json().catch(() => null)) as { rolls?: Array<{ rolledAt?: string; totalScore?: number; number?: number }> } | null;
  const x = d?.rolls?.[0];
  if (!x) return null;
  const at = Date.parse(x.rolledAt || '');
  const ep = Number(x.totalScore);
  if (!Number.isFinite(at) || !Number.isFinite(ep)) return null;
  return { at, ep, number: Number.isFinite(Number(x.number)) ? Number(x.number) : null };
}
