/**
 * QuickChart client: POST the Chart.js config, get PNG bytes back. Never throws: any problem (timeout, HTTP error,
 * not a PNG, too big) gives null and the caller falls back to the text view. Logs only the reason, never the config.
 */
import type { ChartSpec } from './chart';
import { DPR, STYLE } from './chart';

export const QUICKCHART_URL = 'https://quickchart.io/chart';
export const TIMEOUT_MS = 5000;
/** Discord's upload limit per file (10 MiB). */
export const DISCORD_FILE_MAX = 10 * 1024 * 1024;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const isPng = (b: Uint8Array): boolean => b.length > 8 && PNG_MAGIC.every((v, i) => b[i] === v);

/** The request body sent to QuickChart (also used by the preview script and tests). */
export function quickChartBody(spec: ChartSpec, key?: string): Record<string, unknown> {
  return {
    version: '4', backgroundColor: spec.bg ?? STYLE.bg, width: spec.width, height: spec.height, devicePixelRatio: DPR, format: 'png',
    chart: spec.chart, ...(key ? { key } : {}),
  };
}

export interface RenderResult { png: Uint8Array | null; reason?: string }

export async function renderChart(spec: ChartSpec, key?: string, timeoutMs = TIMEOUT_MS): Promise<RenderResult> {
  try {
    const r = await fetch(QUICKCHART_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(quickChartBody(spec, key)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { png: null, reason: `HTTP ${r.status}` };
    const png = new Uint8Array(await r.arrayBuffer());
    if (!isPng(png)) return { png: null, reason: 'odpowiedź nie jest PNG' };
    if (png.length > DISCORD_FILE_MAX) return { png: null, reason: `PNG za duży (${png.length} B)` };
    return { png };
  } catch (e) {
    const name = (e as Error).name;
    return { png: null, reason: name === 'TimeoutError' || name === 'AbortError' ? `brak odpowiedzi w ${timeoutMs} ms` : 'błąd sieci' };
  }
}
