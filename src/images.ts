/**
 * Image versions of the league messages (/tabela, /dzien, day summary): the league view drawn by QuickChart,
 * attached as a PNG. Any problem → the ANSI text message as before, with a short note. Logs time and size only.
 */
import type { ChartSpec } from './chart';
import type { Embed, MessageBody } from './discord';
import type { SeasonView } from './format';
import { IMG_MAX_H, leagueImageSpec } from './leagueimg';
import { renderChart } from './quickchart';
import { playerName, standings, type Row } from './scoring';
import { tableRanksByDay } from './stats';
import { COLOR, fmtPts, header } from './view';
import { CHART_FILE, NO_CHART } from './wykres';

export interface ImageReply { msg: MessageBody; text: MessageBody }

/** Text fallback with the short note (content stays under Discord's 2000 chars). */
export const withNote = (text: MessageBody): MessageBody => ({ ...text, content: `${text.content ? `${text.content}\n` : ''}${NO_CHART}`.slice(0, 2000) });

/**
 * Render `spec` (null = too big for an image) and build the image message; otherwise the noted text.
 * `what` names the message kind in the log ("tabela", "podsumowanie", …): never a player name.
 */
export async function imageOrText(what: string, spec: ChartSpec | null, image: (embed: Embed) => MessageBody, embed: Embed, text: MessageBody, key?: string): Promise<ImageReply> {
  const noted = withNote(text);
  if (!spec) { console.warn('obrazek', what, 'za wysoki, wysyłam tekst'); return { msg: noted, text: noted }; }
  const t0 = Date.now();
  const r = await renderChart(spec, key);
  const ms = Date.now() - t0;
  if (!r.png) { console.warn('obrazek', what, { ms, problem: r.reason }); return { msg: noted, text: noted }; }
  console.log('obrazek', what, { ms, kb: Math.round(r.png.length / 1024), px: `${spec.width}x${spec.height}` });
  const msg = image({ ...embed, image: { url: `attachment://${CHART_FILE}` } });
  return { msg: { ...msg, files: [{ name: CHART_FILE, type: 'image/png', data: r.png }] }, text: noted };
}

const specOrNull = (spec: ChartSpec): ChartSpec | null => (spec.height <= IMG_MAX_H ? spec : null);

export function tableSpec(v: SeasonView, di: number, kind: 'tabela' | 'dzien', dateLabel?: string): ChartSpec | null {
  return specOrNull(leagueImageSpec({ v, di, kind, dateLabel, colors: v.playerColors }));
}

/** /tabela or /dzien as an image; `text` = the ANSI message the command gave so far. */
export function tableImageReply(v: SeasonView, di: number, kind: 'tabela' | 'dzien', dateLabel: string | undefined, text: MessageBody, key?: string): Promise<ImageReply> {
  const color = v.model.ended && (kind === 'tabela' || v.model.ended.day === di) ? COLOR.gold : COLOR.info;
  const title = kind === 'tabela' ? header(v.X, v.model, v.archived) : `Sezon ${v.X.season} · Dzień ${di + 1}${dateLabel ? ` · ${dateLabel}` : ''}`;
  return imageOrText(kind, tableSpec(v, di, kind, dateLabel), (embed) => ({ embeds: [embed] }), { title: title.slice(0, 256), color }, text, key);
}

/** Short text under the summary image: leader, top 3 of the day, table moves (▲/▼) caused by the day. */
export function summaryLines(v: SeasonView, di: number): string[] {
  const { X, model } = v;
  const out: string[] = [];
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  if (!model.ended) {
    if (teamMode) {
      const bt = X.teams.map((t, i) => ({ t, p: model.teamTotals[i] })).sort((a, b) => b.p - a.p)[0];
      if (bt) out.push(`Lider: **${bt.t.name}** ${bt.p}/${X.teamWinPoints} pkt`);
    } else {
      const s = standings(X, model)[0];
      if (s) out.push(`Lider: **${s.name}** ${s.total}/${X.rules.winPoints} pkt`);
    }
  }
  const top = (model.perDay[di] || []).filter((r: Row) => !r.missed).slice(0, 3);
  if (top.length) out.push(`Top dnia: ${top.map((r, i) => `${i + 1}. **${playerName(X, r.key)}** ${r.win ? 'WIN' : fmtPts(r.daily)}`).join(' · ')}`);
  if (di > 0) {
    const ranks = tableRanksByDay(X, model);
    const moves = X.roster.map((r) => ({ key: r.key, before: ranks[di - 1][r.key], after: ranks[di][r.key] }))
      .filter((m) => m.before !== m.after).sort((a, b) => Math.abs(b.before - b.after) - Math.abs(a.before - a.after) || a.after - b.after).slice(0, 6);
    if (moves.length) out.push(`Zmiany w tabeli: ${moves.map((m) => `${m.after < m.before ? `▲${m.before - m.after}` : `▼${m.after - m.before}`} ${playerName(X, m.key)} (${m.after}.)`).join(', ')}`);
  }
  return out;
}

/** Day summary as an image: the summary's own text (header, pending names, season end) + short lines; image = league view. */
export function summaryImageReply(v: SeasonView, gameDay: string, text: MessageBody, key?: string): Promise<ImageReply> {
  const di = v.X.days.length - 1;
  const content = [text.content || '', ...summaryLines(v, di)].filter(Boolean).join('\n').slice(0, 2000);
  const color = v.model.ended && v.model.ended.day === di ? COLOR.gold : COLOR.info;
  return imageOrText('podsumowanie', tableSpec(v, di, 'tabela', gameDay), (embed) => ({ content, embeds: [embed], ...(text.allowed_mentions ? { allowed_mentions: text.allowed_mentions } : {}) }), { color }, text, key);
}
