/**
 * /wykres gracz: chart image (QuickChart PNG as a Discord attachment) with a text fallback (ANSI table) when
 * QuickChart is unavailable. Player names are always display names (botDisplay); autocomplete values are
 * roster positions ("#3"), so the original nick never appears in a choice.
 */
import { GLOBAL_VIEWS, globalChart, rarityChart, seasonPlacesChart, PLAYER_KINDS, playerChart, playerHex, type ChartSpec, type GlobalView, type PlayerChartKind } from './chart';
import type { Embed, MessageBody } from './discord';
import { applyDisplay } from './display';
import { errorEmbed, seasonTableEmbeds, type SeasonView } from './format';
import { renderChart } from './quickchart';
import { ctxCurrent, leader, normName, playerName, standings, type LeagueConfig } from './scoring';
import { allTimeStats, type AllTimeStats, type SeasonLine } from './alltime';
import { playerSeries, playerStats, tableRanksByDay, teamTotalsByDay, totalsByDay, type DayRef, type PlayerDay, type PlayerStats } from './stats';
import { ANSI, cutW } from './text';
import { COLOR, fitEmbeds, fmtEP, fmtPts, ptsColor, table, TEAM_PALETTE, tierPaint, type Cell } from './view';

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
export function resolvePlayer(v: SeasonView, config: LeagueConfig, typed: string | undefined, callerId: string, players: Map<string, string>, all?: SeasonView[]): { key: string } | string {
  let key: string | null = null;
  const t = (typed || '').trim();
  const idx = /^#(\d{1,3})$/.exec(t);
  if (idx) {
    const name = config.roster?.[Number(idx[1])];
    if (name == null) return 'Nie ma takiego gracza w rosterze.';
    key = normName(name);
  } else if (t) {
    const q = normName(t);
    const pool = [...currentRoster(config), ...v.X.roster, ...(all || []).flatMap((s) => s.X.roster)];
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
  if (all) return all.some((s) => s.X.byKey.has(key!) || s.X.standings?.players.some((p) => p.key === key)) ? { key } : 'Ten gracz nie grał w żadnym sezonie.';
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
    return [{ t: String(d.day + 1), c: ANSI.gray }, { t: tierPaint(d.tierId || '', d.win ? 'WIN' : d.tierName || '?') }, { t: (d.approx ? '≈' : '') + fmtEP(d.ep || 0) },
      { t: `#${d.dayRank}` }, { t: fmtPts(d.daily), c: ptsColor(d.daily) }, { t: String(d.total) }];
  });
  const lines = table([head, ...rows], [{ right: true }, {}, { right: true }, { right: true }, { right: true }, { right: true }]);
  return fitEmbeds([{
    title: `Sezon ${v.X.season} · ${playerName(v.X, key)}`, color: COLOR.info,
    description: playerSummary(v, days) + '\n```ansi\n' + lines.join('\n') + '\n```' +
      (days.some((d) => d.approx && !d.missed && !d.pending) ? '\n≈ = EP przybliżone (prawdziwe są tylko rzadkość i miejsce)' : ''),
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

/* ── /wykres global ── */
export const parseView = (raw: unknown): GlobalView => (GLOBAL_VIEWS.includes(raw as GlobalView) ? (raw as GlobalView) : 'punkty');

/** Chart spec for /wykres global, or an error text (team view in a solo season, no days yet). */
export function globalChartSpec(v: SeasonView, view: GlobalView): ChartSpec | string {
  const { X, model } = v;
  const n = X.days.length;
  if (!n) return `Sezon ${X.season} nie ma jeszcze żadnego dnia.`;
  if (view === 'druzyny') {
    if (!teamMode(v)) return `Sezon ${X.season} jest w trybie solo: nie ma punktów drużyn. Spróbuj \`widok:punkty\`.`;
    const tt = teamTotalsByDay(X, model);
    return globalChart({
      season: X.season, view, days: n, goal: X.teamWinPoints,
      lines: X.teams.map((t, i) => ({ name: t.name, color: v.teamColors[i] || TEAM_PALETTE[i % TEAM_PALETTE.length], values: tt.map((d) => d[i]) })),
    });
  }
  const ranks = tableRanksByDay(X, model);
  const totals = totalsByDay(X, model);
  const order = standings(X, model).map((s) => s.key); // legend in table order
  return globalChart({
    season: X.season, view, days: n, goal: view === 'punkty' && !teamMode(v) ? X.rules.winPoints : null, maxRank: X.roster.length,
    lines: order.map((key) => {
      const rows = model.perDay.map((d) => d.find((r) => r.key === key));
      return {
        name: playerName(X, key), color: playerHex(X, v.playerColors, key),
        values: rows.map((r, i) => (r ? (view === 'miejsca' ? ranks[i][key] : totals[i][key]) : null)),
        missed: rows.map((r) => !!r?.missed),
      };
    }),
  });
}

export async function globalChartReply(v: SeasonView, view: GlobalView, quickchartKey?: string): Promise<ChartReply | MessageBody> {
  const spec = globalChartSpec(v, view);
  if (typeof spec === 'string') return { embeds: [errorEmbed(spec)] };
  const text = seasonTableEmbeds(v);
  const r = await renderChart(spec, quickchartKey);
  if (!r.png) console.warn('quickchart', r.reason);
  const titles: Record<GlobalView, string> = { punkty: 'punkty sezonu', miejsca: 'miejsce w tabeli po każdym dniu', druzyny: 'punkty drużyn' };
  const lead = leader(v.X, v.model);
  const summary = v.model.ended ? `Sezon rozstrzygnięty w dniu ${v.model.ended.day + 1}.` : lead ? `Lider: **${lead.name}** ${lead.points}/${lead.target} pkt · dni: ${v.X.days.length}` : '';
  return chartMessage(`Sezon ${v.X.season} · ${titles[view]}`, summary, r.png, text);
}

/* ── /gracz: stats card ── */
const f1 = (x: number | null) => (x == null ? '—' : x.toFixed(1).replace('.', ','));
const pct = (x: number | null) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const dayTxt = (d: DayRef | null) => (d ? `${fmtPts(d.daily)} (dzień ${d.day + 1}${d.missed ? ', brak rolla' : d.tierName ? `, ${d.win ? 'WIN' : d.tierName}` : ''})` : '—');
const vs = (me: number | null, lg: number | null, lowerBetter = false) => {
  if (me == null || lg == null) return '';
  const better = lowerBetter ? me < lg : me > lg;
  return me === lg ? ' (= średnia)' : better ? ' ▲ lepiej niż średnia' : ' ▼ gorzej niż średnia';
};

export function playerCardEmbed(v: SeasonView, st: PlayerStats, allTime?: AllTimeStats | null): Embed {
  const { X } = v;
  const goal = teamMode(v) ? '' : `/${X.rules.winPoints}`;
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'Tabela', value: `**${st.tableRank}.** miejsce · **${st.total}${goal}** pkt`, inline: true },
  ];
  if (st.team != null) fields.push({ name: 'Drużyna', value: `**${X.teams[st.team].name}** · ${pct(st.teamShare)} punktów drużyny`, inline: true });
  fields.push(
    { name: 'Dni', value: `${st.days} (zrolowane ${st.rolled}, bez rolla **${st.missed}**)`, inline: true },
    { name: 'Średnie miejsce dnia', value: `**${f1(st.avgDayRank)}** · liga ${f1(st.leagueAvgDayRank)}${vs(st.avgDayRank, st.leagueAvgDayRank, true)}`, inline: false },
    { name: 'Średnia dniówka', value: `**${f1(st.avgDaily)}** · liga ${f1(st.leagueAvgDaily)}${vs(st.avgDaily, st.leagueAvgDaily)}`, inline: false },
    { name: 'Wygrane dni / podia', value: `🥇 ${st.wins} · 🏅 ${st.podiums}`, inline: true },
    { name: 'Seria na plusie', value: `najdłuższa ${st.longestPlus} · obecna ${st.currentPlus}`, inline: true },
    { name: 'Najlepszy dzień', value: dayTxt(st.best), inline: true },
    { name: 'Najgorszy dzień', value: dayTxt(st.worst), inline: true },
    { name: 'Najwyższy roll', value: st.bestRoll ? `${fmtEP(st.bestRoll.ep)} EP (${st.bestRoll.tierName}, dzień ${st.bestRoll.day + 1})` : '—', inline: true },
    { name: 'Mediana EP', value: st.medianEP == null ? '—' : fmtEP(st.medianEP), inline: true },
    { name: 'Punkty z jakości / z miejsc', value: `${fmtPts(st.qualityPts)} / ${fmtPts(st.positionPts)}`, inline: true },
  );
  return {
    title: `Sezon ${X.season}${v.archived ? ' (archiwum)' : ''} · ${playerName(X, st.key)}`.slice(0, 256),
    ...(allTime ? { description: `All-time: ${allTimeShort(allTime)} · \`/gracz zakres:all-time\`` } : {}),
    color: COLOR.info,
    fields,
    footer: { text: 'Liczone z dni, które się już rozstrzygnęły i liczą się do sezonu. Godzin rolli i liczby prób w danych nie ma.' +
      (st.approxDays.length ? ` EP z dni ${st.approxDays.join(', ')} są przybliżone: pominięte w najwyższym rollu i medianie.` : '') },
  };
}

export async function playerCardReply(v: SeasonView, key: string, quickchartKey?: string, allTime?: AllTimeStats | null): Promise<ChartReply> {
  const st = playerStats(v.X, v.model, key);
  const card = playerCardEmbed(v, st, allTime);
  const text: MessageBody = { embeds: [card] };
  if (!st.days) return { msg: text, text };
  const r = await renderChart(rarityChart({ season: v.X.season, name: playerName(v.X, key), rarity: st.rarity, missed: st.missed }), quickchartKey);
  if (!r.png) { console.warn('quickchart', r.reason); const noted = { content: NO_CHART, embeds: [card] }; return { msg: noted, text: noted }; }
  return {
    msg: { embeds: [{ ...card, image: { url: `attachment://${CHART_FILE}` } }], files: [{ name: CHART_FILE, type: 'image/png', data: r.png }] },
    text: { content: NO_CHART, embeds: [card] },
  };
}

/* ── /gracz zakres:all-time ── */
const plural = (n: number, one: string, few: string, many: string) =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;

/** "7 sezonów, 2 wygrane" */
export const allTimeShort = (a: AllTimeStats): string =>
  `${a.played} ${plural(a.played, 'sezon', 'sezony', 'sezonów')}, ${a.won} ${plural(a.won, 'wygrana', 'wygrane', 'wygranych')}`;

/** One season in the list: own place and points, the team's place in a team season. */
export function seasonLineText(s: SeasonLine): string {
  const own = s.place != null ? `**${s.place}.**/${s.of}${s.points != null ? ` · ${s.points} pkt` : ''}` : '';
  const team = s.teams && s.team ? `drużyna ${s.team}${s.teamPlace != null ? ` ${s.teamPlace}./${s.teamsCount}` : ''}${s.teamPoints != null ? ` (${s.teamPoints} pkt)` : ''}` : '';
  const tags = [s.won ? '🏆' : s.podium ? '🏅' : '', s.live ? '_w toku_' : '', s.source === 'standings' ? '_tylko wynik_' : ''].filter(Boolean).join(' · ');
  return [`S${s.season}`, own, team, tags].filter(Boolean).join(' · ');
}

export function allTimeCardEmbed(a: AllTimeStats): Embed {
  const lines = a.seasons.map(seasonLineText);
  let list = lines.join('\n');
  while (list.length > 1000 && lines.length > 1) { lines.shift(); list = '…\n' + lines.join('\n'); }
  const live = a.played - a.finished;
  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'Sezony', value: `**${a.played}** ${plural(a.played, 'rozegrany', 'rozegrane', 'rozegranych')}${live ? ` (${live} w toku)` : ''} · 🏆 **${a.won}** · 🏅 podia **${a.podiums}**`, inline: false },
    { name: 'Miejsca i punkty w sezonach (punkty wg zasad danego sezonu, bez sumowania)', value: list || '—', inline: false },
  ];
  if (a.daySeasons) {
    fields.push(
      { name: 'Dni', value: `${a.days} (zrolowane ${a.rolled}, bez rolla **${a.missed}**)`, inline: true },
      { name: 'Miejsca dnia', value: `🥇 pierwsze **${a.dayFirsts}** · ostatnie **${a.dayLasts}**`, inline: true },
      { name: 'Średnie miejsce dnia', value: `**${f1(a.avgDayRank)}**`, inline: true },
      { name: 'Najwyższy roll', value: a.bestRoll ? `${fmtEP(a.bestRoll.ep)} EP (${a.bestRoll.tierName}, sezon ${a.bestRoll.season}, dzień ${a.bestRoll.day + 1})` : '—', inline: true },
      { name: 'Mediana EP', value: a.medianEP == null ? '—' : fmtEP(a.medianEP), inline: true },
      { name: 'Najdłuższa seria na plusie', value: a.bestStreak ? `${a.bestStreak.len} ${plural(a.bestStreak.len, 'dzień', 'dni', 'dni')} (sezon ${a.bestStreak.season})` : '—', inline: true },
    );
  }
  const foot = [
    `Dane dzienne z ${a.daySeasons} z ${a.played} ${plural(a.played, 'sezonu', 'sezonów', 'sezonów')}${a.daySeasons < a.played ? ' (pozostałe mają tylko tabelę końcową)' : ''}.`,
    'Wygrane i podia: miejsce gracza (solo) albo drużyny (sezon drużynowy), tylko zakończone sezony.',
    a.approxDays ? `Rekordy EP bez ${a.approxDays} ${plural(a.approxDays, 'dnia', 'dni', 'dni')} z przybliżonymi EP.` : '',
  ].filter(Boolean).join(' ');
  return { title: `All-time · ${a.name}`.slice(0, 256), color: COLOR.info, fields, footer: { text: foot } };
}

/** /gracz zakres:all-time: the card plus a small chart of the final places (text card with a note without it). */
export async function allTimeReply(views: SeasonView[], key: string, quickchartKey?: string): Promise<ChartReply> {
  const a = allTimeStats(views, key);
  const card = allTimeCardEmbed(a);
  const text: MessageBody = { embeds: [card] };
  if (!a.seasons.some((s) => s.place != null)) return { msg: text, text };
  const latest = [...views].reverse().find((v) => v.X.byKey.has(key));
  const color = latest ? playerHex(latest.X, latest.playerColors, key) : COLOR_HEX;
  const spec = seasonPlacesChart({
    name: a.name, color,
    seasons: a.seasons.map((s) => ({ season: s.season, place: s.place, of: s.of, won: s.won, live: s.live, label: s.place != null ? `${s.place}.${s.points != null ? ` · ${s.points}` : ''}` : '' })),
  });
  const r = await renderChart(spec, quickchartKey);
  if (!r.png) { console.warn('quickchart', r.reason); const noted = { content: NO_CHART, embeds: [card] }; return { msg: noted, text: noted }; }
  return {
    msg: { embeds: [{ ...card, image: { url: `attachment://${CHART_FILE}` } }], files: [{ name: CHART_FILE, type: 'image/png', data: r.png }] },
    text: { content: NO_CHART, embeds: [card] },
  };
}
const COLOR_HEX = '#5865f2';
