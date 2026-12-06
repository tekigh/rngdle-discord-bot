/**
 * League view in Discord ```ansi blocks, modelled on the userscript's panel:
 *   header "Sezon N · Lider: <name> <pts>/<target>", then DRUŻYNY / SOLO / DZIEŃ N, footer "Zrolowało x/y · date".
 * Every table line is at most MAX_W cells wide (phones), names are cut with "…", no emoji inside tables.
 * Discord limits are enforced in fitEmbeds(): 4096 chars per embed description, 6000 per message, 10 embeds.
 */
import type { Embed } from './discord';
import { lastPlacePts, leader, placesWithTies, playerName, standings, teamStandings, winnerCore, type Ctx, type Row, type SeasonModel } from './scoring';
import { ANSI, color, cutW, hexToAnsi, padEndW, padStartW, stripAnsi, tableSafe, width, type AnsiColor } from './text';

export const MAX_W = 56;
export const COLOR = { info: 0x4d91e8, gold: 0xffd76a, warn: 0xff7a59 };

/** Same team palette as the userscript (TEAM_COLORS), used when a team in config.json has no "color". */
export const TEAM_PALETTE = ['#ff6b6b', '#4dabf7', '#69db7c', '#ffd43b', '#da77f2', '#ffa94d', '#3bc9db', '#f783ac'];

const TIER_COLOR: Record<string, [AnsiColor, boolean]> = {
  trash: [ANSI.gray, false], terrible: [ANSI.red, false], bad: [ANSI.red, false], common: [ANSI.white, false],
  uncommon: [ANSI.green, false], rare: [ANSI.blue, false], epic: [ANSI.pink, false], anomaly: [ANSI.red, true],
  mythic: [ANSI.pink, true], unheard: [ANSI.cyan, false], celestial: [ANSI.yellow, false], divine: [ANSI.cyan, true], legendary: [ANSI.yellow, true],
};
export const tierPaint = (id: string, s: string) => { const [c, b] = TIER_COLOR[id] || [ANSI.white, false]; return color(s, c, b); };

export const fmtPts = (v: number): string => (v < 0 ? '-' : '+') + Math.abs(v);
export const fmtEP = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export const ptsColor = (v: number): AnsiColor => (v > 0 ? ANSI.green : v < 0 ? ANSI.red : ANSI.gray);
export const paintPts = (v: number, s = fmtPts(v)) => color(s, ptsColor(v));

export function teamColor(X: Ctx, i: number, teamColors?: Array<string | undefined>): AnsiColor {
  return hexToAnsi((teamColors && teamColors[i]) || TEAM_PALETTE[i % TEAM_PALETTE.length]);
}

/* ── generic table ── */
export interface Cell { t: string; c?: AnsiColor; b?: boolean }
export interface Col { right?: boolean; flex?: boolean; max?: number }

/** Render rows of cells; the `flex` column shrinks (cut with "…") so every line fits in MAX_W. */
export function table(rows: Cell[][], cols: Col[], maxW = MAX_W): string[] {
  const w = cols.map((col, i) => Math.min(col.max ?? 99, Math.max(0, ...rows.map((r) => width(r[i]?.t ?? '')))));
  const total = () => w.reduce((a, b) => a + b, 0) + (w.length - 1);
  const fi = cols.findIndex((c) => c.flex);
  if (fi >= 0 && total() > maxW) w[fi] = Math.max(4, w[fi] - (total() - maxW));
  return rows.map((r) => r.map((cell, i) => {
    const text = cutW(cell?.t ?? '', w[i]);
    const padded = cols[i].right ? padStartW(text, w[i]) : padEndW(text, w[i]);
    const pad = padded.slice(0, padded.length - text.length), tail = padded.slice(text.length);
    const painted = cell?.c != null ? color(text, cell.c, cell.b) : text;
    return cols[i].right ? pad + painted : painted + (i === r.length - 1 ? '' : tail);
  }).join(' ').trimEnd());
}

const block = (title: string, lines: string[]) => '```ansi\n' + [color(title, ANSI.white, true), ...lines].join('\n') + '\n```';
const nm = (X: Ctx, key: string) => tableSafe(playerName(X, key));
const H = (t: string): Cell => ({ t, c: ANSI.gray });

/* ── sections ── */
export interface ViewOpts { teamColors?: Array<string | undefined> }

export function teamsSection(X: Ctx, model: SeasonModel, di: number, o: ViewOpts = {}): string {
  const st = teamStandings(X, model);
  const rows: Cell[][] = [[H(''), H(''), H('DRUŻYNA'), H('SEZON'), H(di >= 0 ? 'DZIEŃ' : '')]];
  const lines: string[] = [];
  const body = st.map((t, r) => {
    const tc = teamColor(X, t.index, o.teamColors);
    const dayPts = di >= 0 ? model.perDayTeam[di][t.index] : null;
    return [
      { t: `${r + 1}.`, c: ANSI.gray }, { t: '●', c: tc }, { t: `${tableSafe(t.name)} (${t.members.length})`, c: tc, b: t.winner },
      t.winner ? { t: fmtPts(t.total), c: ANSI.yellow, b: true } : { t: fmtPts(t.total), c: ptsColor(t.total) },
      dayPts == null ? { t: '' } : { t: fmtPts(dayPts), c: ptsColor(dayPts) },
    ] as Cell[];
  });
  const rendered = table([...rows, ...body], [{ right: true }, {}, { flex: true }, { right: true }, { right: true }]);
  lines.push(rendered[0]);
  st.forEach((t, i) => {
    lines.push(rendered[i + 1]);
    const members = t.members.map((k) => nm(X, k)).join(', ') || '—';
    lines.push(color(cutW('     ' + members, MAX_W), ANSI.gray));
  });
  const target = X.mode === 'teams' && X.teams.length ? ` · do ${X.teamWinPoints}` : '';
  return block(`DRUŻYNY${target}`, lines);
}

export function soloSection(X: Ctx, model: SeasonModel, title = 'SOLO'): string {
  const rows = standings(X, model).map((s, i) => [
    { t: `${i + 1}.`, c: ANSI.gray }, { t: tableSafe(s.name), b: i === 0 },
    s.insta ? { t: 'WIN', c: ANSI.yellow, b: true } : { t: fmtPts(s.total), c: ptsColor(s.total) },
  ] as Cell[]);
  return block(title, table(rows, [{ right: true }, { flex: true, max: 24 }, { right: true }]));
}

/** People who haven't rolled yet on an open day (no penalty yet). */
export function pendingPlayers(X: Ctx, model: SeasonModel, di: number): string[] {
  const seen = new Set((model.perDay[di] || []).map((r) => r.key));
  return X.roster.filter((r) => !seen.has(r.key)).map((r) => r.key);
}

export function daySection(X: Ctx, model: SeasonModel, di: number, rarity = false): string {
  const rowsIn: Row[] = model.perDay[di] || [];
  const head: Cell[] = [H(''), H('GRACZ'), ...(rarity ? [H('RZADKOŚĆ')] : []), H('JAK'), H('POZ'), H('DZIEŃ')];
  const body = rowsIn.map((r): Cell[] => {
    const rank = { t: `#${r.rank}`, c: ANSI.gray };
    if (r.missed) {
      return [rank, { t: nm(X, r.key) + (rarity ? '' : ' (brak)'), c: ANSI.gray }, ...(rarity ? [{ t: 'brak rolla', c: ANSI.gray }] : []),
        { t: fmtPts(r.quality), c: ptsColor(r.quality) }, { t: fmtPts(r.position), c: ptsColor(r.position) }, { t: fmtPts(r.daily), c: ptsColor(r.daily) }];
    }
    const win: Cell = { t: 'WIN', c: ANSI.yellow, b: true };
    const [tc, tb] = TIER_COLOR[r.tier!.id] || [ANSI.white, false];
    return [rank, { t: nm(X, r.key) }, ...(rarity ? [{ t: r.tier!.name, c: tc, b: tb }] : []),
      r.win ? win : { t: fmtPts(r.quality), c: ptsColor(r.quality) }, { t: fmtPts(r.position), c: ptsColor(r.position) },
      r.win ? win : { t: fmtPts(r.daily), c: ptsColor(r.daily) }];
  });
  const pending = pendingPlayers(X, model, di).map((k): Cell[] => [
    { t: '–', c: ANSI.gray }, { t: nm(X, k), c: ANSI.gray }, ...(rarity ? [{ t: 'czeka', c: ANSI.gray }] : []), { t: '·', c: ANSI.gray }, { t: '·', c: ANSI.gray }, { t: '·', c: ANSI.gray },
  ]);
  const cols: Col[] = [{ right: true }, { flex: true, max: 18 }, ...(rarity ? [{}] : []), { right: true }, { right: true }, { right: true }];
  const after = model.ended && di > model.ended.day ? ' (po sezonie)' : '';
  return block(`DZIEŃ ${di + 1}${after}`, table([head, ...body, ...pending], cols));
}

/* ── header / footer ── */
export function header(X: Ctx, model: SeasonModel, archived: boolean): string {
  if (model.ended) return `Sezon ${X.season} · Koniec: ${winnerCore(X, model.ended, model)}`;
  if (archived) return `Sezon ${X.season} (archiwum) · ${X.result || 'zakończony'}`;
  const l = leader(X, model);
  return l ? `Sezon ${X.season} · Lider: ${l.name} ${l.points}/${l.target}` : `Sezon ${X.season}`;
}

export function footer(X: Ctx, model: SeasonModel, di: number, date?: string): string {
  if (di < 0) return 'Sezon jeszcze się nie zaczął';
  const rolled = (model.perDay[di] || []).filter((r) => !r.missed).length;
  return `Zrolowało ${rolled}/${X.roster.length}${date ? ` · ${date}` : ''}`;
}

export const penaltyNote = (X: Ctx, model: SeasonModel, di: number): string => {
  const pending = pendingPlayers(X, model, di);
  if (!pending.length) return '';
  const pen = X.rules.notRolled.quality + lastPlacePts(X);
  return `Bez rolla do końca dnia: ${fmtPts(pen)} pkt (jakość ${fmtPts(X.rules.notRolled.quality)}, ostatnie miejsce ${fmtPts(lastPlacePts(X))}).`;
};

/* ── Discord limits ── */
const DESC_MAX = 4096, MSG_MAX = 6000, EMBEDS_MAX = 10;
const embedSize = (e: Embed) => (e.title || '').length + (e.description || '').length + (e.footer?.text || '').length +
  (e.fields || []).reduce((a, f) => a + f.name.length + f.value.length, 0);

/** Split too long descriptions, then shed colors, then lines, until the message fits Discord's limits. */
export function fitEmbeds(embeds: Embed[], contentLen = 0): Embed[] {
  let out: Embed[] = [];
  for (const e of embeds) {
    if ((e.description || '').length <= DESC_MAX) { out.push(e); continue; }
    // split an ansi block by lines into several embeds
    const inner = (e.description || '').replace(/^```ansi\n|\n```$/g, '').split('\n');
    let cur: string[] = [];
    const flush = (first: boolean) => { out.push({ ...(first ? e : { color: e.color }), description: '```ansi\n' + cur.join('\n') + '\n```', footer: undefined }); cur = []; };
    let first = true;
    for (const line of inner) {
      if (('```ansi\n' + [...cur, line].join('\n') + '\n```').length > DESC_MAX) { flush(first); first = false; }
      cur.push(line);
    }
    if (cur.length) flush(first);
    if (e.footer) out[out.length - 1].footer = e.footer;
  }
  out = out.slice(0, EMBEDS_MAX);
  const total = () => contentLen + out.reduce((a, e) => a + embedSize(e), 0);
  if (total() > MSG_MAX) out = out.map((e) => ({ ...e, description: e.description && stripAnsi(e.description) }));
  while (total() > MSG_MAX) {
    const big = out.reduce((a, e) => ((e.description || '').length > (a.description || '').length ? e : a));
    // drop lines from the end of the biggest block (keeping its closing fence), marking the cut with one "…"
    const lines = (big.description || '').split('\n');
    const end = lines.lastIndexOf('```');
    const idx = (end > 0 ? end : lines.length) - 1;
    if (idx <= 2) break;
    if (lines[idx] === '…') lines.splice(idx - 1, 1); else lines[idx] = '…';
    big.description = lines.join('\n');
  }
  return out;
}

/** Full league view: header + DRUŻYNY (team mode) + SOLO + DZIEŃ, like the userscript panel. */
export function leagueEmbeds(X: Ctx, model: SeasonModel, archived: boolean, di: number, date?: string, o: ViewOpts = {}): Embed[] {
  const col = model.ended ? COLOR.gold : COLOR.info;
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const parts: string[] = [];
  if (teamMode) parts.push(teamsSection(X, model, di, o));
  parts.push(soloSection(X, model, teamMode ? 'SOLO' : `SOLO · do ${X.rules.winPoints}`));
  if (di >= 0) parts.push(daySection(X, model, di));
  const embeds: Embed[] = parts.map((d, i) => ({ color: col, description: d, ...(i === 0 ? { title: cutW(header(X, model, archived), 250) } : {}) }));
  const note = di >= 0 && !archived && di === X.days.length - 1 ? penaltyNote(X, model, di) : '';
  if (note) embeds[embeds.length - 1].description += '\n' + note;
  embeds[embeds.length - 1].footer = { text: archived ? `Archiwum · ${X.days.length} dni` : footer(X, model, di, date) };
  return fitEmbeds(embeds);
}

/** Results-only season (archive `standings`): the final table, DRUŻYNY (team mode) + SOLO, places with ties. */
export function finalStandingsEmbeds(X: Ctx, o: ViewOpts = {}): Embed[] {
  const st = X.standings!;
  const parts: string[] = [];
  if (st.teams.length) {
    const places = placesWithTies(st.teams.map((t) => t.points));
    const lines: string[] = [];
    const rows = st.teams.map((t, r) => {
      const tc = teamColor(X, t.index, o.teamColors);
      const team = X.teams[t.index];
      return [{ t: `${places[r]}.`, c: ANSI.gray }, { t: '●', c: tc }, { t: `${tableSafe(team.name)} (${team.members.length})`, c: tc, b: places[r] === 1 },
        places[r] === 1 ? { t: fmtPts(t.points), c: ANSI.yellow, b: true } : { t: fmtPts(t.points), c: ptsColor(t.points) }] as Cell[];
    });
    const rendered = table(rows, [{ right: true }, {}, { flex: true }, { right: true }]);
    st.teams.forEach((t, i) => {
      lines.push(rendered[i]);
      lines.push(color(cutW('     ' + (X.teams[t.index].members.map((k) => nm(X, k)).join(', ') || '—'), MAX_W), ANSI.gray));
    });
    parts.push(block('DRUŻYNY · wynik końcowy', lines));
  }
  if (st.players.length) {
    const places = placesWithTies(st.players.map((p) => p.points));
    const rows = st.players.map((p, i) => [{ t: `${places[i]}.`, c: ANSI.gray }, { t: nm(X, p.key), b: places[i] === 1 }, { t: fmtPts(p.points), c: ptsColor(p.points) }] as Cell[]);
    parts.push(block(st.teams.length ? 'SOLO' : 'SOLO · wynik końcowy', table(rows, [{ right: true }, { flex: true, max: 24 }, { right: true }])));
  }
  const embeds: Embed[] = parts.map((d, i) => ({ color: COLOR.gold, description: d, ...(i === 0 ? { title: cutW(`Sezon ${X.season} (archiwum) · ${X.result || 'zakończony'}`, 250) } : {}) }));
  if (!embeds.length) embeds.push({ color: COLOR.gold, title: cutW(`Sezon ${X.season} (archiwum) · ${X.result || 'zakończony'}`, 250) });
  embeds[embeds.length - 1].footer = { text: 'Archiwum · tylko wynik końcowy (bez dni)' };
  return fitEmbeds(embeds);
}

/** Day view (/dzien): DZIEŃ with rarity, team points of that day in team mode. */
export function dayEmbeds(X: Ctx, model: SeasonModel, archived: boolean, di: number, date?: string, o: ViewOpts = {}): Embed[] {
  const col = model.ended && model.ended.day === di ? COLOR.gold : COLOR.info;
  const parts = [daySection(X, model, di, true)];
  if (X.mode === 'teams' && X.teams.length) {
    const rows = X.teams.map((t, i) => [{ t: '●', c: teamColor(X, i, o.teamColors) }, { t: tableSafe(t.name), c: teamColor(X, i, o.teamColors) }, { t: fmtPts(model.perDayTeam[di][i]), c: ptsColor(model.perDayTeam[di][i]) }] as Cell[]);
    parts.push(block(`DRUŻYNY · dzień ${di + 1}`, table(rows, [{}, { flex: true }, { right: true }])));
  }
  let desc = parts.join('\n');
  const note = !archived && di === X.days.length - 1 ? penaltyNote(X, model, di) : '';
  if (note) desc += '\n' + note;
  if (model.ended && model.ended.day === di) desc += `\n**Koniec sezonu ${X.season}: ${winnerCore(X, model.ended, model)}**`;
  const title = `Sezon ${X.season} · Dzień ${di + 1}${date ? ` · ${date}` : ''}`;
  return fitEmbeds([{ title, color: col, description: desc, footer: { text: `${footer(X, model, di)} · ${model.complete[di] ? 'dzień kompletny' : 'dzień w toku'}` } }]);
}

/** Roll card lines (inside an ansi block). */
export function rollLines(X: Ctx, r: Row, rankBefore: number | undefined, rankAfter: number, teamName?: string, teamCol?: AnsiColor): string[] {
  const head = `${color(cutW(nm(X, r.key), 20), ANSI.white, true)} · ${tierPaint(r.tier!.id, r.tier!.name)} · ${fmtEP(r.ep!)} EP`;
  const pts = r.win
    ? `${color(r.tier!.name.toUpperCase(), ANSI.yellow, true)} = wygrana, gdy dzień kompletny · #${r.rank} ${paintPts(r.position)}`
    : `jakość ${paintPts(r.quality)} · miejsce #${r.rank} ${paintPts(r.position)} · dniówka ${paintPts(r.daily)}`;
  const move = rankBefore == null || rankBefore === rankAfter
    ? `tabela: ${rankAfter}.${rankBefore == null ? '' : ' (bez zmian)'}`
    : `tabela: ${rankBefore}. → ${rankAfter}. ${rankAfter < rankBefore ? color(`▲${rankBefore - rankAfter}`, ANSI.green) : color(`▼${rankAfter - rankBefore}`, ANSI.red)}`;
  const lines = [head, pts, move + (teamName ? ` · ${color('●', teamCol ?? ANSI.white)} ${cutW(tableSafe(teamName), 18)}` : '')];
  return lines;
}

export const ansiBlock = (lines: string[]) => '```ansi\n' + lines.join('\n') + '\n```';
