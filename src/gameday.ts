/**
 * Time helpers: RNGdle "game day" (resets at a fixed UTC time, midnight by default → 1:00 in Poland in winter,
 * 2:00 in summer) and wall-clock time in Europe/Warsaw (for the 20:00 reminder), DST included.
 */

const DAY_MS = 86_400_000;

/** "HH:MM" → minutes after midnight. Throws on garbage so a bad setting fails loudly. */
export function parseHHMM(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`Zły format godziny: "${s}" (oczekiwano HH:MM)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Game day (YYYY-MM-DD) that is being played at `now`, for a reset at `resetUtcMin` minutes after UTC midnight. */
export function gameDayOf(now: Date | number, resetUtcMin = 0): string {
  return isoDate(+now - resetUtcMin * 60_000);
}

/** Instant (ms) at which the game day that is being played at `now` ends. */
export function nextResetMs(now: Date | number, resetUtcMin = 0): number {
  const day = gameDayOf(now, resetUtcMin);
  return Date.parse(day + 'T00:00:00Z') + DAY_MS + resetUtcMin * 60_000;
}

/** Minutes left until the next reset (0 < result ≤ 1440). */
export function minutesToReset(now: Date | number, resetUtcMin = 0): number {
  return (nextResetMs(now, resetUtcMin) - +now) / 60_000;
}

const WARSAW = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Wall clock in Poland: { date: 'YYYY-MM-DD', minutes: minutes after local midnight }. */
export function warsawClock(now: Date | number): { date: string; minutes: number } {
  const p: Record<string, string> = {};
  for (const x of WARSAW.formatToParts(new Date(+now))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** "17:05" in Polish time (for "data last updated at …"). */
export function warsawTime(ms: number): string {
  const c = warsawClock(ms);
  const h = Math.floor(c.minutes / 60), m = c.minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Has the daily moment `atMin` (minutes after local midnight in Poland) arrived today, and is it still within
 * `graceMin` minutes? Lets a once-a-minute cron fire a job once even if a run or two is skipped.
 */
export function warsawDue(now: Date | number, atMin: number, graceMin = 30): { due: boolean; date: string } {
  const c = warsawClock(now);
  return { due: c.minutes >= atMin && c.minutes < atMin + graceMin, date: c.date };
}
