/**
 * League view as an IMAGE, modelled on the userscript's panel (header "SEZON N · lider", DRUŻYNY with members,
 * SOLO, DZIEŃ N with Jakość / Pozycja / Dniówka pills, footer "Zrolowało x/y").
 *
 * QuickChart runs JS functions in a sandbox without canvas access, so a custom drawing plugin is impossible.
 * Instead the whole table is drawn with chartjs-plugin-annotation on an empty chart whose axes map 1:1 to pixels:
 * label = text, box = pill / divider, point = team dot. Pure JSON, no functions. Text can't be measured there,
 * so widths are estimated here (conservatively) and long names are cut with "…" before sending.
 */
import type { ChartSpec } from './chart';
import { TIER_HEX } from './chart';
import type { SeasonView } from './format';
import { leader, playerName, standings, teamStandings, resultText, winnerCore, type Row } from './scoring';
import { pendingPlayers, TEAM_PALETTE } from './view';

export const IMG_W = 640;
/** QuickChart's height limit (before devicePixelRatio); a taller league view falls back to the ANSI text. */
export const IMG_MAX_H = 3000;

/** Emoji render as gray outlines on QuickChart: the image drops them (the ANSI text keeps them). */
export const noEmoji = (s: string): string =>
  Array.from(s).filter((ch) => { const c = ch.codePointAt(0)!; return !(c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf) || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f3fb && c <= 0x1f3ff)); })
    .join('').replace(/\s+/g, ' ').trim();
const PAD = 18;
const C = { bg: '#1c1c21', head: '#c9c9d2', text: '#f2f2f5', muted: '#8c8c97', small: '#a0a0ab', sep: 'rgba(255,255,255,0.07)', white: '#ffffff' };
const FONT = 'sans-serif';

/* ── text width estimate (bold sans ≈ the panel font); errs on the wide side so nothing overlaps ── */
/** Em widths per character class, calibrated against QuickChart's bold sans (see the preview). */
const CLASSES: Array<[RegExp, number]> = [
  [/[ijlıíìłI.,:;'!|()[\]]/, 0.28], [/\s/, 0.27], [/[ftr\-]/, 0.38], [/[_]/, 0.45], [/[zżźsścćJ]/, 0.49],
  [/[WM]/, 0.95], [/[mw]/, 0.86], [/[ŁL]/, 0.55], [/[A-ZĄĆĘŃÓŚŹŻ]/, 0.67], [/[0-9+]/, 0.58],
];
export function textW(s: string, size: number, bold = true): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf)) { w += 1.05; continue; }
    if (c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) continue;
    const hit = CLASSES.find(([re]) => re.test(ch));
    w += hit ? hit[1] : 0.57;
  }
  return w * size * (bold ? 1.08 : 1.0); // a few % to spare: an overestimate only adds a small gap
}
export function cutText(s: string, maxW: number, size: number, bold = true): string {
  if (textW(s, size, bold) <= maxW) return s;
  let out = '';
  for (const ch of s) { if (textW(out + ch + '…', size, bold) > maxW) break; out += ch; }
  return out.trimEnd() + '…';
}

/* ── point colors exactly like the panel (pointStyle in the userscript) ── */
const hsl = (h: number, s: number, l: number, a?: number) => (a == null ? `hsl(${h},${s.toFixed(0)}%,${l.toFixed(0)}%)` : `hsla(${h},${s.toFixed(0)}%,${l.toFixed(0)}%,${a})`);
export function pointColors(v: number): { color: string; bg: string } {
  if (v === 0) return { color: '#ffffff', bg: 'rgba(0,0,0,0)' };
  if (v > 0) { const t = 1 - 1 / (1 + (v - 1) / 6); return { color: hsl(122, 36 + 52 * t, 84 - 42 * t), bg: hsl(122, 36 + 52 * t, 84 - 42 * t, 0.12) }; }
  const t = 1 - 1 / (1 + (-v - 1) / 3);
  return { color: hsl(3, 56 + 32 * t, 80 - 30 * t), bg: hsl(3, 56 + 32 * t, 80 - 30 * t, 0.12) };
}
const fmtPts = (v: number) => (v < 0 ? '-' : '+') + Math.abs(v);
const WIN = { color: '#ffe08a', bg: 'rgba(255,215,106,0.16)' };

/* ── drawing primitives → annotations ── */
type Align = 'start' | 'center' | 'end';
class Canvas {
  ann: Record<string, unknown> = {};
  private n = 0;
  private add(a: unknown) { this.ann[`a${this.n++}`] = a; }
  text(x: number, y: number, t: string, o: { size?: number; color?: string; bold?: boolean; align?: Align; maxW?: number } = {}) {
    const size = o.size ?? 18, bold = o.bold ?? true;
    const clean = noEmoji(t) || (t.trim() ? '?' : '');
    const content = o.maxW ? cutText(clean, o.maxW, size, bold) : clean;
    if (!content) return 0;
    this.add({ type: 'label', xValue: x, yValue: y, content, color: o.color ?? C.text, font: { family: FONT, size, weight: bold ? 'bold' : 'normal' }, position: { x: o.align ?? 'start', y: 'center' }, textAlign: 'left', padding: 0 });
    return textW(content, size, bold);
  }
  box(x0: number, y0: number, x1: number, y1: number, fill: string, r = 0, border?: string) {
    this.add({ type: 'box', xMin: x0, xMax: x1, yMin: y0, yMax: y1, backgroundColor: fill, borderWidth: border ? 1 : 0, borderColor: border ?? 'rgba(0,0,0,0)', borderRadius: r, drawTime: 'beforeDatasetsDraw' });
  }
  dot(x: number, y: number, color: string, r = 4.5) {
    this.add({ type: 'point', xValue: x, yValue: y, radius: r, backgroundColor: color, borderWidth: 0 });
  }
  pill(cx: number, y: number, v: number | 'WIN') {
    const st = v === 'WIN' ? WIN : pointColors(v);
    const t = v === 'WIN' ? 'WIN' : fmtPts(v);
    const w = Math.max(48, textW(t, 17) + 16);
    this.box(cx - w / 2, y - 13, cx + w / 2, y + 13, st.bg, 6);
    this.text(cx, y + 1, t, { size: 17, color: st.color, align: 'center' });
  }
}

export interface LeagueImageInput {
  v: SeasonView;
  /** day shown (-1 = none) */
  di: number;
  /** 'tabela' = panel (teams + solo + day), 'dzien' = one day (with rarity and team day points) */
  kind: 'tabela' | 'dzien';
  dateLabel?: string;
  /** player colors as on the website (league.colors) */
  colors: Record<string, string>;
}

export function leagueImageSpec(p: LeagueImageInput): ChartSpec {
  const { v, di, kind } = p;
  const { X, model } = v;
  const cv = new Canvas();
  const W = IMG_W;
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const teamCol = (i: number) => v.teamColors[i] || TEAM_PALETTE[i % TEAM_PALETTE.length];
  const tOf = new Map<string, number>();
  X.teams.forEach((t, i) => t.members.forEach((k) => { if (!tOf.has(k)) tOf.set(k, i); }));
  const pColor = (k: string) => p.colors[k] || C.text;
  let y = 0;

  // header bar
  let lead = '';
  if (!model.ended && !v.archived) { const l = leader(X, model); if (l) lead = ` · lider: ${l.name} ${l.points}/${l.target}`; }
  const title = kind === 'dzien' ? `SEZON ${X.season}${v.archived ? ' (archiwum)' : ''} · DZIEŃ ${di + 1}${p.dateLabel ? ` · ${p.dateLabel}` : ''}` : `SEZON ${X.season}${v.archived ? ' (archiwum)' : ''}${lead}`;
  cv.text(PAD, 23, title, { size: 15, color: C.head, maxW: W - 2 * PAD });
  cv.box(0, 45, W, 46, C.sep);
  y = 46;

  // banner (season over / archive)
  const bannerTxt = model.ended ? `KONIEC SEZONU ${X.season} — ${winnerCore(X, model.ended, model)}` : v.archived ? `SEZON ${X.season} — ${resultText(X, model)}` : '';
  if (bannerTxt && (kind === 'tabela' || (model.ended && model.ended.day === di))) {
    cv.box(PAD, y + 12, W - PAD, y + 48, 'rgba(255,215,106,0.13)', 8, 'rgba(255,215,106,0.5)');
    cv.text(W / 2, y + 30, bannerTxt, { size: 16, color: '#ffe9a8', align: 'center', maxW: W - 2 * PAD - 20 });
    y += 52;
  }

  const sep = (yy: number) => cv.box(PAD, yy, W - PAD, yy + 1, 'rgba(255,255,255,0.05)');
  const colR = W - PAD - 30; // right-most pill center

  // DRUŻYNY (team mode, panel only)
  if (teamMode && kind === 'tabela') {
    y += 14;
    const tw = cv.text(PAD + 5, y + 12, 'DRUŻYNY', { size: 20 });
    cv.text(PAD + 5 + tw + 10, y + 14, `do ${X.teamWinPoints} pkt`, { size: 13, color: '#9a9aa5' });
    const colD = colR, colS = colR - 66;
    cv.text(colS, y + 14, 'SEZON', { size: 13, color: C.white, align: 'center' });
    if (di >= 0) cv.text(colD, y + 14, `DZIEŃ ${di + 1}`, { size: 13, color: C.white, align: 'center' });
    y += 30;
    const nameX = PAD + 44;
    teamStandings(X, model).forEach((t, r) => {
      if (r) sep(y);
      const cy = y + 17;
      cv.text(PAD + 22, cy, String(r + 1), { size: 13, color: C.muted, align: 'end' });
      cv.dot(PAD + 32, cy, teamCol(t.index));
      const count = ` (${t.members.length})`;
      const nmMax = colS - 32 - nameX - textW(count, 12) - 6;
      const nw = cv.text(nameX, cy, t.name + (t.winner ? ' 🏆' : ''), { size: 18, color: teamCol(t.index), maxW: nmMax });
      cv.text(nameX + nw + 4, cy + 1, count.trim(), { size: 12, color: C.small });
      cv.pill(colS, cy, t.total);
      if (di >= 0) cv.pill(colD, cy, model.perDayTeam[di][t.index]);
      // members: colored nicks, wrapped by the width estimate
      let lx = nameX, ly = y + 40;
      const maxX = W - PAD;
      const parts = t.members.length ? t.members : [];
      if (!parts.length) cv.text(lx, ly, 'brak graczy', { size: 13, color: C.small, bold: false });
      parts.forEach((k, i) => {
        const label = playerName(X, k) + (i < parts.length - 1 ? ',' : '');
        const w = textW(label + ' ', 14);
        if (lx > nameX && lx + w > maxX) { lx = nameX; ly += 20; }
        lx += cv.text(lx, ly, label, { size: 14, color: pColor(k), maxW: maxX - nameX }) + textW(' ', 14);
      });
      y = ly + 14;
    });
    y += 4;
  }

  // SOLO / SEZON N
  if (kind === 'tabela') {
    y += 16;
    cv.text(W / 2, y + 14, teamMode ? 'SOLO' : `SEZON ${X.season}`, { size: 22, align: 'center' });
    if (!teamMode) cv.text(W / 2 + textW(`SEZON ${X.season}`, 22) / 2 + 10, y + 16, `do ${X.rules.winPoints} pkt`, { size: 13, color: '#9a9aa5' });
    y += 36;
    standings(X, model).forEach((s, i) => {
      if (i) sep(y);
      const cy = y + 16;
      cv.text(PAD + 22, cy, String(i + 1), { size: 13, color: C.muted, align: 'end' });
      let nx = PAD + 32;
      if (teamMode && tOf.has(s.key)) { cv.dot(nx + 4, cy, teamCol(tOf.get(s.key)!)); nx += 16; }
      cv.text(nx, cy, s.name, { size: 18, color: pColor(s.key), maxW: colR - 34 - nx });
      cv.pill(colR, cy, s.insta ? 'WIN' : s.total);
      y += 32;
    });
  }

  // DZIEŃ N
  if (di >= 0) {
    y += 16;
    const after = model.ended && di > model.ended.day ? ' (po sezonie)' : '';
    cv.text(W / 2, y + 14, `DZIEŃ ${di + 1}${after}`, { size: 22, align: 'center' });
    y += 34;
    const c3 = colR, c2 = colR - 64, c1 = colR - 128;
    for (const [x, t] of [[c1, 'Jakość'], [c2, 'Pozycja'], [c3, 'Dniówka']] as Array<[number, string]>) cv.text(x, y + 8, t, { size: 13, color: C.white, align: 'center' });
    y += 20;
    const nameX = PAD + 44;
    const rows: Row[] = model.perDay[di] || [];
    rows.forEach((r, i) => {
      if (i) sep(y);
      const cy = y + 16;
      cv.text(PAD + 30, cy, `#${r.rank}`, { size: 13, color: C.muted, align: 'end' });
      let nx = nameX - 8;
      if (teamMode && tOf.has(r.key)) { cv.dot(nx + 4, cy, teamCol(tOf.get(r.key)!)); nx += 14; }
      const tag = r.missed ? 'brak rolla' : r.win ? r.tier!.name.toUpperCase() : r.tier!.name;
      const tagW = textW(tag, 12) + 8;
      const nw = cv.text(nx, cy, playerName(X, r.key), { size: 17, color: pColor(r.key), maxW: c1 - 30 - nx - tagW });
      cv.text(nx + nw + 6, cy + 1, tag, { size: 12, color: r.missed ? C.small : r.win ? WIN.color : (TIER_HEX[r.tier!.id] || C.text) });
      cv.pill(c1, cy, r.win ? 'WIN' : r.quality);
      cv.pill(c2, cy, r.position);
      cv.pill(c3, cy, r.win ? 'WIN' : r.daily);
      y += 32;
    });
    for (const k of pendingPlayers(X, model, di)) {
      if (rows.length || k !== pendingPlayers(X, model, di)[0]) sep(y);
      const cy = y + 16;
      cv.text(PAD + 30, cy, '–', { size: 13, color: C.muted, align: 'end' });
      cv.text(nameX - 8 + (teamMode ? 14 : 0), cy, playerName(X, k), { size: 17, color: C.muted, maxW: c1 - 30 - nameX });
      cv.text(c1 - 24, cy, 'jeszcze nie zrolował', { size: 13, color: C.muted, bold: false });
      if (teamMode && tOf.has(k)) cv.dot(nameX - 4, cy, teamCol(tOf.get(k)!));
      y += 32;
    }
    // team points of that day (/dzien)
    if (kind === 'dzien' && teamMode) {
      y += 14;
      cv.text(PAD + 5, y + 12, `DRUŻYNY · dzień ${di + 1}`, { size: 18 });
      y += 30;
      X.teams.map((t, i) => ({ t, i, v: model.perDayTeam[di][i] })).sort((a, b) => b.v - a.v).forEach((o, r) => {
        if (r) sep(y);
        const cy = y + 16;
        cv.dot(PAD + 32, cy, teamCol(o.i));
        cv.text(PAD + 44, cy, o.t.name, { size: 17, color: teamCol(o.i), maxW: colR - 34 - PAD - 44 });
        cv.pill(colR, cy, o.v);
        y += 32;
      });
    }
  }

  // footer
  y += 10;
  const rolled = di >= 0 ? (model.perDay[di] || []).filter((r) => !r.missed).length : 0;
  const foot = v.archived ? `Archiwum · ${X.days.length} dni` : di >= 0 ? `Zrolowało ${rolled}/${X.roster.length}${p.dateLabel ? ` · ${p.dateLabel}` : ''}${kind === 'dzien' ? ` · ${model.complete[di] ? 'dzień kompletny' : 'dzień w toku'}` : ''}` : 'Sezon jeszcze się nie zaczął';
  cv.text(PAD, y + 8, foot, { size: 13, color: C.muted, bold: false, maxW: W - 2 * PAD });
  y += 26;

  const H = Math.ceil(y);
  return {
    width: W,
    height: H,
    bg: C.bg,
    chart: {
      type: 'scatter',
      data: { datasets: [] },
      options: {
        animation: false,
        layout: { padding: 0 },
        plugins: { legend: { display: false }, tooltip: { enabled: false }, datalabels: { display: false }, annotation: { clip: false, annotations: cv.ann } },
        scales: { x: { display: false, min: 0, max: W }, y: { display: false, min: 0, max: H, reverse: true } },
      },
    },
  };
}

export const IMG_BG = C.bg;
