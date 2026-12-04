/** Monospace text helpers: display width, cutting, padding, ANSI colors (Discord ```ansi blocks). */

const isZeroWidth = (c: number) => c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f3fb && c <= 0x1f3ff);
const isWide = (c: number) => c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf);

/** Display width: emoji / wide symbols take two cells, joiners and variation selectors none. ANSI codes ignored. */
export function width(s: string): number {
  let w = 0;
  for (const ch of stripAnsi(s)) {
    const c = ch.codePointAt(0)!;
    if (isZeroWidth(c)) continue;
    w += isWide(c) ? 2 : 1;
  }
  return w;
}

/** Cut to at most `max` cells, ending with "…" when shortened. */
export function cutW(s: string, max: number): string {
  if (width(s) <= max) return s;
  let out = '';
  for (const ch of s) {
    if (width(out + ch) > max - 1) break;
    out += ch;
  }
  return out.trimEnd() + '…';
}

/** Names inside tables: no emoji (they break column widths), collapsed spaces. */
export const tableSafe = (s: string): string =>
  Array.from(s).filter((ch) => { const c = ch.codePointAt(0)!; return !isWide(c) && !isZeroWidth(c); }).join('').replace(/\s+/g, ' ').trim() || '?';

export const padEndW = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - width(s)));
export const padStartW = (s: string, w: number) => ' '.repeat(Math.max(0, w - width(s))) + s;

/* ── ANSI (Discord supports 30–37 foreground, 0 normal / 1 bold) ── */
const ESC = '\u001b[';
export const ANSI = { gray: 30, red: 31, green: 32, yellow: 33, blue: 34, pink: 35, cyan: 36, white: 37 } as const;
export type AnsiColor = (typeof ANSI)[keyof typeof ANSI];

export const color = (s: string, c: AnsiColor, bold = false): string => (s ? `${ESC}${bold ? 1 : 0};${c}m${s}${ESC}0m` : s);
export const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, '');

/** Hex color → nearest of Discord's ANSI colors, by hue. */
export function hexToAnsi(hex: string): AnsiColor {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return ANSI.white;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.12) return max > 0.6 ? ANSI.white : ANSI.gray;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 18 || h >= 340) return ANSI.red;
  if (h < 70) return ANSI.yellow;
  if (h < 165) return ANSI.green;
  if (h < 200) return ANSI.cyan;
  if (h < 255) return ANSI.blue;
  return ANSI.pink;
}
