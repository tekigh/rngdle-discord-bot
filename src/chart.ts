/**
 * Chart.js v4 configurations for QuickChart (pure JSON: no functions, so the free plan renders them as is).
 * Every label is a display name (SeasonView already went through botDisplay); nothing else names a player.
 * A PNG has no tooltips, so rarity is shown by the point/bar color plus a legend (and a label when few days),
 * and a day without a roll is drawn as a gray hollow cross, never as a plain 0.
 */
import type { Ctx } from './scoring';
import type { PlayerDay } from './stats';
import { TEAM_PALETTE } from './view';

export interface ChartSpec { chart: Record<string, unknown>; width: number; height: number; /** background (default STYLE.bg) */ bg?: string }

export const STYLE = { bg: '#1e1f22', grid: '#2b2d31', text: '#dbdee1', muted: '#949ba4', missed: '#80848e', font: 'sans-serif' };
/** Phone-friendly: ~900 px wide, rendered at 2× (QuickChart caps DPR at 2 and sides at 3000 px). */
export const WIDTH = 900;
export const DPR = 2;

/** Tier colors of the userscript; the darkest ones use their brighter "glow" color so they stay visible on dark gray. */
export const TIER_HEX: Record<string, string> = {
  trash: '#8FA32A', terrible: '#9A5A4E', bad: '#B56B43', common: '#A4A9B0', uncommon: '#69B66D', rare: '#4D91E8',
  epic: '#A16BDF', anomaly: '#FF5B22', mythic: '#E0388C', unheard: '#00C9B7', celestial: '#FFD76A', divine: '#8FD6FF', legendary: '#FFFFFF',
};
export const tierHex = (id: string | null): string => (id && TIER_HEX[id]) || STYLE.text;

/** Player color: league.colors (the nick color from the website), else the palette in roster order. */
export function playerHex(X: Ctx, colors: Record<string, string>, key: string): string {
  const c = colors[key];
  if (c && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(c.trim())) return c.trim();
  const order = X.byKey.get(key)?.order ?? 0;
  return TEAM_PALETTE[order % TEAM_PALETTE.length];
}

const font = (size: number, weight: string | number = 'normal') => ({ family: STYLE.font, size, weight });
const axisTitle = (text: string) => ({ display: true, text, color: STYLE.muted, font: font(13) });
const ticks = (extra: Record<string, unknown> = {}) => ({ color: STYLE.text, font: font(13), ...extra });

export type PlayerChartKind = 'jakosc' | 'miejsca' | 'punkty' | 'wszystko';
export const PLAYER_KINDS: PlayerChartKind[] = ['wszystko', 'jakosc', 'miejsca', 'punkty'];
const KIND_TITLE: Record<PlayerChartKind, string> = { jakosc: 'jakość rolli', miejsca: 'miejsce w dniu', punkty: 'punkty sezonu', wszystko: 'jakość, miejsca, punkty' };

/** Day labels on the x axis: "1", "2", … (day of the season). */
const dayLabels = (days: PlayerDay[]) => days.map((d) => String(d.day + 1));

/** Point styles per day: tier color for a roll, gray hollow cross for a missed day. */
function pointStyle(days: PlayerDay[]) {
  const shown = days.filter((d) => !d.pending);
  return {
    pointBackgroundColor: shown.map((d) => (d.missed ? 'rgba(0,0,0,0)' : tierHex(d.tierId))),
    pointBorderColor: shown.map((d) => (d.missed ? STYLE.missed : tierHex(d.tierId))),
    pointStyle: shown.map((d) => (d.missed ? 'crossRot' : 'circle')),
    pointRadius: shown.map((d) => (d.missed ? 7 : 5)),
    pointBorderWidth: shown.map((d) => (d.missed ? 2.5 : 1)),
  };
}

export interface PlayerChartInput {
  X: Ctx;
  key: string;
  name: string;
  days: PlayerDay[];
  color: string;
  kind: PlayerChartKind;
  /** solo goal line on the points panel (null in team mode) */
  goal: number | null;
}

/** Player chart: one panel, or "wszystko" = three panels stacked vertically with a shared day axis (one image). */
export function playerChart(p: PlayerChartInput): ChartSpec {
  const { X, days, kind } = p;
  const labels = dayLabels(days);
  const shown = days.filter((d) => !d.pending);
  const fewDays = days.length <= 21;
  const panels: PlayerChartKind[] = kind === 'wszystko' ? ['jakosc', 'miejsca', 'punkty'] : [kind];
  const datasets: Array<Record<string, unknown>> = [];
  const scales: Record<string, unknown> = {
    x: { type: 'category', labels, grid: { color: STYLE.grid }, ticks: ticks({ maxRotation: 0, autoSkip: true, autoSkipPadding: 6 }), title: axisTitle('dzień sezonu') },
  };
  const stacked = panels.length > 1;
  // Chart.js stacks axes bottom-up in definition order: collect them and add in reverse, so the first panel is on top
  const axes: Array<[string, Record<string, unknown>]> = [];
  const panelAxis = (id: string, title: string, extra: Record<string, unknown>) => {
    axes.unshift([id, {
      type: 'linear', position: 'left', grid: { color: STYLE.grid }, ticks: ticks(), title: axisTitle(title),
      ...(stacked ? { stack: 'panels', stackWeight: 1, offset: true } : {}), ...extra,
    }]);
  };

  for (const panel of panels) {
    if (panel === 'jakosc') {
      panelAxis('yQ', 'pkt za jakość', { grace: '10%' });
      // one bar dataset per rarity present → the legend explains the colors; grouped:false keeps bars full width
      const tierIds = X.tiers.map((t) => t.id).filter((id) => shown.some((d) => d.tierId === id));
      for (const id of tierIds) {
        const t = X.tiers.find((x) => x.id === id)!;
        datasets.push({
          type: 'bar', label: t.name, yAxisID: 'yQ', grouped: false, minBarLength: 4, backgroundColor: tierHex(id), borderColor: tierHex(id), borderWidth: 1,
          data: shown.filter((d) => d.tierId === id).map((d) => ({ x: String(d.day + 1), y: d.quality, label: d.win ? 'WIN' : t.name })),
          datalabels: fewDays ? { display: true, anchor: 'end', align: 'end', rotation: days.length > 10 ? -90 : 0, color: STYLE.text, font: font(11) } : { display: false },
        });
      }
      if (shown.some((d) => d.missed)) {
        datasets.push({
          type: 'bar', label: 'brak rolla', yAxisID: 'yQ', grouped: false, minBarLength: 4,
          backgroundColor: 'rgba(128,132,142,0.25)', borderColor: STYLE.missed, borderWidth: 2,
          data: shown.filter((d) => d.missed).map((d) => ({ x: String(d.day + 1), y: d.quality, label: 'brak' })),
          datalabels: fewDays ? { display: true, anchor: 'end', align: 'start', color: STYLE.muted, font: font(11) } : { display: false },
        });
      }
    }
    if (panel === 'miejsca') {
      panelAxis('yP', 'miejsce w dniu', { reverse: true, min: 1, max: Math.max(2, X.roster.length), ticks: ticks({ stepSize: 1, precision: 0 }) });
      datasets.push({
        type: 'line', label: 'miejsce w dniu', yAxisID: 'yP', borderColor: p.color, backgroundColor: p.color, borderWidth: 2, tension: 0, spanGaps: false, clip: 12,
        data: shown.map((d) => ({ x: String(d.day + 1), y: d.dayRank })), ...pointStyle(days), datalabels: { display: false },
      });
    }
    if (panel === 'punkty') {
      panelAxis('yC', 'punkty sezonu', { grace: '5%' });
      datasets.push({
        type: 'line', label: 'punkty sezonu', yAxisID: 'yC', borderColor: p.color, backgroundColor: p.color, borderWidth: 2.5, tension: 0, spanGaps: false, clip: 12,
        data: shown.map((d) => ({ x: String(d.day + 1), y: d.total })), ...pointStyle(days), datalabels: { display: false },
      });
    }
  }
  // legend entry for missed days on line panels (the bar panel has its own "brak rolla" dataset)
  if (!panels.includes('jakosc') && shown.some((d) => d.missed)) {
    datasets.push({ type: 'line', label: 'brak rolla', data: [], yAxisID: panels.includes('miejsca') ? 'yP' : 'yC', borderColor: STYLE.missed, backgroundColor: 'rgba(0,0,0,0)', borderWidth: 2, pointStyle: 'crossRot', pointRadius: 7, pointBorderWidth: 2.5, showLine: false });
  }
  // rarity legend on line-only charts: empty datasets just for the legend
  if (!panels.includes('jakosc')) {
    for (const t of X.tiers.filter((x) => shown.some((d) => d.tierId === x.id))) {
      datasets.push({ type: 'line', label: t.name, data: [], yAxisID: panels.includes('miejsca') ? 'yP' : 'yC', borderColor: tierHex(t.id), backgroundColor: tierHex(t.id), pointStyle: 'circle', pointRadius: 5, showLine: false });
    }
  }

  for (const [id, axis] of axes) scales[id] = axis;

  const annotations: Record<string, unknown> = {};
  if (p.goal != null && panels.includes('punkty')) {
    annotations.goal = {
      type: 'line', yScaleID: 'yC', yMin: p.goal, yMax: p.goal, borderColor: STYLE.muted, borderWidth: 1.5, borderDash: [6, 4],
      label: { display: true, content: `cel ${p.goal}`, position: 'start', color: STYLE.text, backgroundColor: STYLE.grid, font: font(12) },
    };
  }

  const height = stacked ? 1050 : 480;
  return {
    width: WIDTH,
    height,
    chart: {
      type: 'bar',
      data: { labels, datasets },
      options: {
        animation: false,
        layout: { padding: { top: 4, right: 16, bottom: 4, left: 4 } },
        plugins: {
          title: { display: true, text: `Sezon ${X.season} · ${p.name} · ${KIND_TITLE[kind]}`, color: STYLE.text, font: font(17, 'bold'), padding: { top: 6, bottom: 8 } },
          legend: { display: true, position: 'top', labels: { color: STYLE.text, font: font(13), usePointStyle: false, boxWidth: 14, boxHeight: 14, padding: 12 } },
          datalabels: { display: false },
          annotation: { annotations },
          tooltip: { enabled: false },
        },
        scales,
      },
    },
  };
}

/* ── /wykres global ── */
export type GlobalView = 'punkty' | 'miejsca' | 'druzyny';
export const GLOBAL_VIEWS: GlobalView[] = ['punkty', 'miejsca', 'druzyny'];
const GLOBAL_TITLE: Record<GlobalView, string> = { punkty: 'punkty sezonu', miejsca: 'miejsce w tabeli', druzyny: 'punkty drużyn' };

export interface GlobalLine {
  name: string;
  color: string;
  /** one value per day; null = no point (pending) */
  values: Array<number | null>;
  /** per day: no roll that day (drawn as a gray cross) */
  missed?: boolean[];
}

const endLabel = (name: string) => (Array.from(name).length > 12 ? Array.from(name).slice(0, 11).join('').trimEnd() + '…' : name);

/** Several lines over the season (players or teams), the name at the end of each line (colors may repeat), legend below. */
export function globalChart(o: { season: number; view: GlobalView; days: number; lines: GlobalLine[]; goal?: number | null; maxRank?: number }): ChartSpec {
  const labels = Array.from({ length: o.days }, (_, i) => String(i + 1));
  const many = o.lines.length > 10;
  // drawn in reverse (the first line = leader on top, and its end label wins over overlapping ones); legend reversed back
  const datasets = o.lines.slice().reverse().map((l) => {
    const idx = l.values.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
    const last = idx[idx.length - 1];
    return {
      type: 'line', label: l.name, borderColor: l.color, backgroundColor: l.color, borderWidth: 2.5, tension: 0, clip: 12,
      data: idx.map((i) => ({ x: labels[i], y: l.values[i], label: endLabel(l.name) })),
      pointRadius: idx.map((i) => (l.missed?.[i] ? 6 : 3)),
      pointStyle: idx.map((i) => (l.missed?.[i] ? 'crossRot' : 'circle')),
      pointBorderColor: idx.map((i) => (l.missed?.[i] ? STYLE.missed : l.color)),
      pointBackgroundColor: idx.map((i) => (l.missed?.[i] ? 'rgba(0,0,0,0)' : l.color)),
      pointBorderWidth: idx.map((i) => (l.missed?.[i] ? 2.5 : 1)),
      // name at the line's last point (lines may share a color)
      // 'auto' hides a name that would overlap another one
      datalabels: { display: idx.map((i) => (i === last ? 'auto' : false)), align: 'right', anchor: 'end', offset: 4, color: l.color, font: font(12, 'bold'), clamp: true },
    };
  });
  if (o.lines.some((l) => l.missed?.some(Boolean))) {
    datasets.unshift({ type: 'line', label: 'brak rolla', data: [], borderColor: STYLE.missed, backgroundColor: 'rgba(0,0,0,0)', borderWidth: 2 } as never);
  }
  const y: Record<string, unknown> = { grid: { color: STYLE.grid }, ticks: ticks(), title: axisTitle(GLOBAL_TITLE[o.view]) };
  if (o.view === 'miejsca') Object.assign(y, { reverse: true, min: 1, max: Math.max(2, o.maxRank ?? 2), ticks: ticks({ stepSize: 1, precision: 0 }) });
  else y.grace = '5%';
  const annotations: Record<string, unknown> = {};
  // the goal line only once somebody is near it; far away it would squash all the lines (then it's in the title)
  const top = Math.max(0, ...o.lines.flatMap((l) => l.values.filter((x): x is number => x != null)));
  const showGoal = o.goal != null && top >= 0.6 * o.goal;
  if (showGoal) {
    annotations.goal = {
      type: 'line', yScaleID: 'y', yMin: o.goal, yMax: o.goal, borderColor: STYLE.muted, borderWidth: 1.5, borderDash: [6, 4],
      label: { display: true, content: `cel ${o.goal}`, position: 'start', color: STYLE.text, backgroundColor: STYLE.grid, font: font(12) },
    };
  }
  const legendRows = Math.ceil((o.lines.length + 1) / 4);
  return {
    width: WIDTH,
    height: 520 + (many ? legendRows * 24 : 0),
    chart: {
      type: 'line',
      data: { labels, datasets },
      options: {
        animation: false,
        layout: { padding: { top: 4, right: 90, bottom: 4, left: 4 } }, // room for the end-of-line names
        plugins: {
          title: { display: true, text: `Sezon ${o.season} · ${GLOBAL_TITLE[o.view]}${o.goal != null && !showGoal ? ` (cel ${o.goal})` : ''}`, color: STYLE.text, font: font(17, 'bold'), padding: { top: 6, bottom: 8 } },
          legend: { display: true, reverse: true, position: many ? 'bottom' : 'top', labels: { color: STYLE.text, font: font(13), boxWidth: 14, boxHeight: 14, padding: 10 } },
          datalabels: { display: false },
          annotation: { annotations },
          tooltip: { enabled: false },
        },
        scales: {
          x: { type: 'category', grid: { color: STYLE.grid }, ticks: ticks({ maxRotation: 0, autoSkip: true, autoSkipPadding: 6 }), title: axisTitle('dzień sezonu') },
          y,
        },
      },
    },
  };
}

/* ── /gracz: rarity distribution (small horizontal bars) ── */
export function rarityChart(o: { season: number; name: string; rarity: Array<{ id: string; name: string; count: number }>; missed: number }): ChartSpec {
  const rows = [...o.rarity.map((r) => ({ label: r.name, count: r.count, color: tierHex(r.id) })), ...(o.missed ? [{ label: 'brak rolla', count: o.missed, color: 'rgba(128,132,142,0.35)' }] : [])];
  return {
    width: 640,
    height: 90 + rows.length * 34,
    chart: {
      type: 'bar',
      data: {
        labels: rows.map((r) => r.label),
        datasets: [{
          data: rows.map((r) => r.count), backgroundColor: rows.map((r) => r.color), borderColor: rows.map((r) => (r.label === 'brak rolla' ? STYLE.missed : r.color)),
          borderWidth: 1.5, borderRadius: 4, barPercentage: 0.8,
          datalabels: { display: true, anchor: 'end', align: 'end', color: STYLE.text, font: font(13, 'bold') },
        }],
      },
      options: {
        indexAxis: 'y',
        animation: false,
        layout: { padding: { top: 4, right: 36, bottom: 4, left: 4 } },
        plugins: {
          title: { display: true, text: `Sezon ${o.season} · ${o.name} · rzadkość rolli`, color: STYLE.text, font: font(16, 'bold'), padding: { top: 6, bottom: 8 } },
          legend: { display: false }, tooltip: { enabled: false }, datalabels: { display: false },
        },
        scales: {
          x: { beginAtZero: true, grid: { color: STYLE.grid }, ticks: ticks({ precision: 0 }), title: axisTitle('liczba dni') },
          y: { grid: { display: false }, ticks: ticks({ font: font(14, 'bold') }) },
        },
      },
    },
  };
}

/* ── /gracz zakres:all-time: final place in every season ── */
export interface SeasonPlacePoint { season: number; place: number | null; of: number; label: string; won: boolean; live: boolean }

/**
 * The player's own place in each season's final table (1 on top). Gold point = season won, hollow point = still running;
 * a season with an unknown own place (only team points known) has a label but no point.
 */
export function seasonPlacesChart(o: { name: string; color: string; seasons: SeasonPlacePoint[] }): ChartSpec {
  const labels = o.seasons.map((s) => `S${s.season}`);
  const pts = o.seasons.map((s, i) => ({ s, i })).filter(({ s }) => s.place != null);
  const gold = '#f0b232';
  const max = Math.max(2, ...o.seasons.map((s) => s.of));
  return {
    width: 640,
    height: 380,
    chart: {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: o.name, borderColor: o.color, backgroundColor: o.color, borderWidth: 2.5, tension: 0, clip: 14, spanGaps: true,
          data: pts.map(({ s, i }) => ({ x: labels[i], y: s.place, label: s.label })),
          pointRadius: pts.map(({ s }) => (s.won ? 8 : 5)),
          pointBackgroundColor: pts.map(({ s }) => (s.live ? 'rgba(0,0,0,0)' : s.won ? gold : o.color)),
          pointBorderColor: pts.map(({ s }) => (s.won ? gold : o.color)),
          pointBorderWidth: 2,
          datalabels: { display: true, align: 'top', anchor: 'end', offset: 6, color: STYLE.text, font: font(12, 'bold'), clamp: true },
        }],
      },
      options: {
        animation: false,
        layout: { padding: { top: 18, right: 24, bottom: 4, left: 4 } },
        plugins: {
          title: { display: true, text: `${o.name} · miejsce w kolejnych sezonach`, color: STYLE.text, font: font(16, 'bold'), padding: { top: 6, bottom: 8 } },
          legend: { display: false }, tooltip: { enabled: false }, datalabels: { display: false },
        },
        scales: {
          x: { type: 'category', grid: { color: STYLE.grid }, ticks: ticks({ font: font(14, 'bold') }), title: axisTitle('sezon') },
          y: { reverse: true, min: 1, max, grid: { color: STYLE.grid }, ticks: ticks({ stepSize: 1, precision: 0 }), title: axisTitle('miejsce w tabeli sezonu') },
        },
      },
    },
  };
}
