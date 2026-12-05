/**
 * /wykres gracz: chart image (QuickChart PNG as a Discord attachment) with a text fallback (ANSI table) when
 * QuickChart is unavailable. Player names are always display names (botDisplay); autocomplete values are
 * roster positions ("#3"), so the original nick never appears in a choice.
 */
import { PLAYER_KINDS, playerChart, playerHex, type ChartSpec, type PlayerChartKind } from './chart';
import type { Embed, MessageBody } from './discord';
import { applyDisplay } from './display';
import { errorEmbed, type SeasonView } from './format';
import { renderChart } from './quickchart';
import { ctxCurrent, normName, playerName, type LeagueConfig } from './scoring';
import { playerSeries, type PlayerDay } from './stats';
import { ANSI, cutW } from './text';
import { COLOR, fitEmbeds, fmtEP, fmtPts, ptsColor, table, tierPaint, type Cell } from './view';

export const CHART_FILE = 'wykres.png';
export const NO_CHART = '_(wykres chwilowo niedostępny)_';

/** Display names of the CURRENT roster (for autocomplete and matching typed text). */
function currentRoster(config: LeagueConfig): Array<{ key: string; name: string; order: number }> {
  const X = applyDisplay(ctxCurrent(config, {}), config.botDisplay).X;
  return X.roster.map((r) => ({ key: r.key, name: r.name, order: r.order }));
}

/** Autocomplete: up to 25 roster players whose display name contains the typed text; value = "#<roster position>". */
export function autocompleteChoices(config: LeagueConfig, typed: string): Array<{ name: string; value: string }> {
  const q = normName(typed || '');
  return currentRoster(config)
    .filter((r) => !q || normName(r.name).includes(q))
    .slice(0, 25)
    .map((r) => ({ name: cutW(r.name, 100), value: `#${r.order}` }));
}

/**
 * Which player: "#n" (an autocomplete choice), typed text (display name or nick, also a unique prefix),
 * or nothing = the caller via PLAYER_MAP. Returns the player key or an error text (shown ephemerally).
 */
export function resolvePlayer(v: SeasonView, config: LeagueConfig, typed: string | undefined, callerId: string, players: Map<string, string>): { key: string } | string {
  let key: string | null = null;
  const t = (typed || '').trim();
  const idx = /^#(\d{1,3})$/.exec(t);
  if (idx) {
    const name = config.roster?.[Number(idx[1])];
    if (name == null) return 'Nie ma takiego gracza w rosterze.';
    key = normName(name);
  } else if (t) {
    const q = normName(t);
    const pool = [...currentRoster(config), ...v.X.roster];
    const exact = pool.find((r) => r.key === q || normName(r.name) === q);
    if (exact) key = exact.key;
    else {
      const hits = [...new Set(pool.filter((r) => normName(r.name).startsWith(q)).map((r) => r.key))];
      if (hits.length === 1) key = hits[0];
      else return hits.length ? 'Pasuje kilku graczy: wybierz nick z podpowiedzi.' : 'Nie znam takiego gracza: wybierz nick z podpowiedzi.';
    }
  } else {
    for (const [nick, id] of players) if (id === callerId) { key = nick; break; }
    if (!key) return 'Nie wiem, który gracz to Ty (brak w PLAYER_MAP): podaj nick w opcji `nick`.';
  }
  if (!v.X.byKey.has(key)) return `Ten gracz nie grał w sezonie ${v.X.season}.`;
  return { key };
}

const teamMode = (v: SeasonView) => v.X.mode === 'teams' && v.X.teams.length > 0;

export function playerChartSpec(v: SeasonView, key: string, kind: PlayerChartKind): ChartSpec {
  const days = playerSeries(v.X, v.model, key);
  return playerChart({
    X: v.X, key, name: playerName(v.X, key), days, kind,
    color: playerHex(v.X, v.playerColors, key), goal: teamMode(v) ? null : v.X.rules.winPoints,
  });
}

/** One-line summary under the chart (and on top of the text fallback). */
export function playerSummary(v: SeasonView, days: PlayerDay[]): string {
  const last = [...days].reverse().find((d) => !d.pending) ?? days[days.length - 1];
  if (!last) return 'Sezon nie ma jeszcze żadnego dnia.';
  const missed = days.filter((d) => d.missed).length;
  const goal = teamMode(v) ? '' : `/${v.X.rules.winPoints}`;
  return `Punkty: **${last.total}${goal}** · miejsce w tabeli: **${last.tableRank}.** · dni bez rolla: **${missed}**`;
}

/** Text fallback: the player's days as an ANSI table (rarity, EP, day place, day points, season total). */
export function playerTextEmbeds(v: SeasonView, key: string, days: PlayerDay[]): Embed[] {
  const head: Cell[] = ['DZ', 'RZADKOŚĆ', 'EP', 'POZ', 'DNIÓWKA', 'SUMA'].map((t) => ({ t, c: ANSI.gray }));
  const rows = days.map((d): Cell[] => {
    if (d.pending) return [{ t: String(d.day + 1), c: ANSI.gray }, { t: 'czeka', c: ANSI.gray }, { t: '' }, { t: '' }, { t: '·', c: ANSI.gray }, { t: String(d.total), c: ANSI.gray }];
    if (d.missed) return [{ t: String(d.day + 1), c: ANSI.gray }, { t: 'brak rolla', c: ANSI.gray }, { t: '' }, { t: `#${d.dayRank}`, c: ANSI.gray }, { t: fmtPts(d.daily), c: ptsColor(d.daily) }, { t: String(d.total) }];
    return [{ t: String(d.day + 1), c: ANSI.gray }, { t: tierPaint(d.tierId || '', d.win ? 'WIN' : d.tierName || '?') }, { t: fmtEP(d.ep || 0) },
      { t: `#${d.dayRank}` }, { t: fmtPts(d.daily), c: ptsColor(d.daily) }, { t: String(d.total) }];
  });
  const lines = table([head, ...rows], [{ right: true }, {}, { right: true }, { right: true }, { right: true }, { right: true }]);
  return fitEmbeds([{
    title: `Sezon ${v.X.season} · ${playerName(v.X, key)}`, color: COLOR.info,
    description: playerSummary(v, days) + '\n```ansi\n' + lines.join('\n') + '\n```',
  }]);
}

export interface ChartReply { msg: MessageBody; text: MessageBody }

/** Image message (embed + attachment) when the PNG is there, otherwise the text fallback with a short note. */
export function chartMessage(title: string, summary: string, png: Uint8Array | null, text: Embed[], color = COLOR.info): ChartReply {
  const fallback: MessageBody = { content: NO_CHART, embeds: text };
  if (!png) return { msg: fallback, text: fallback };
  return {
    msg: { embeds: [{ title, description: summary, color, image: { url: `attachment://${CHART_FILE}` } }], files: [{ name: CHART_FILE, type: 'image/png', data: png }] },
    text: fallback,
  };
}

export const parseKind = (raw: unknown): PlayerChartKind => (PLAYER_KINDS.includes(raw as PlayerChartKind) ? (raw as PlayerChartKind) : 'wszystko');

/** /wykres gracz, given the chosen season and player. */
export async function playerChartReply(v: SeasonView, key: string, kind: PlayerChartKind, quickchartKey?: string): Promise<ChartReply> {
  const days = playerSeries(v.X, v.model, key);
  const text = playerTextEmbeds(v, key, days);
  if (!days.length) return { msg: { embeds: text }, text: { embeds: text } };
  const r = await renderChart(playerChartSpec(v, key, kind), quickchartKey);
  if (!r.png) console.warn('quickchart', r.reason);
  return chartMessage(`Sezon ${v.X.season} · ${playerName(v.X, key)}`, playerSummary(v, days), r.png, text);
}

export { errorEmbed };
