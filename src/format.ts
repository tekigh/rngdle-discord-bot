/** Discord message formatting (Polish). Pure functions: data in, embed out. */
import type { Embed } from './discord';
import { applyDisplay, type DisplayStats } from './display';
import {
  computeSeason, ctxArchive, ctxCurrent, leader, normName, placementFor, lastPlacePts, playerName, resultText, winnerCore,
  type Ctx, type LeagueConfig, type LeagueData, type SeasonModel,
} from './scoring';
import { width } from './text';
import { COLOR, dayEmbeds, finalStandingsEmbeds, fmtEP, fmtPts, leagueEmbeds } from './view';

export { COLOR, fmtEP, fmtPts };
export { pendingPlayers } from './view';

/** Plain monospace table (/zasady); `right[i]` = right-align column i. */
export function table(rows: string[][], right: boolean[] = []): string {
  const w: number[] = [];
  for (const r of rows) r.forEach((c, i) => { w[i] = Math.max(w[i] || 0, width(c)); });
  return rows.map((r) => r.map((c, i) => {
    const pad = ' '.repeat(w[i] - width(c));
    return right[i] ? pad + c : c + (i === r.length - 1 ? '' : pad);
  }).join('  ').trimEnd()).join('\n');
}
export const block = (s: string): string => '\n```\n' + s.replace(/```/g, "'''") + '\n```';
const limit = (s: string, n = 4000) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ── season selection ── */
export interface SeasonView {
  X: Ctx;
  model: SeasonModel;
  archived: boolean;
  /** names replaced for display (config.botDisplay) */
  display: DisplayStats;
  /** team colors from config.json (optional "color" per team) */
  teamColors: Array<string | undefined>;
  /** player colors from league.json "colors" (nick color on the website), by player key */
  playerColors: Record<string, string>;
}

export function seasonNumbers(league: LeagueData): number[] {
  return [...(league.archive || []).map((a) => Number(a.season)), Number(league.season) || 1];
}

/**
 * Current season (open: the latest day isn't treated as over, like the panel/website) or an archived one.
 * Names are already the display names (botDisplay); scoring is done on keys, so it is unaffected.
 */
export function pickSeason(config: LeagueConfig, league: LeagueData, season?: number | null): SeasonView | string {
  const cur = ctxCurrent(config, league);
  const colors = (config.teams || []).map((t) => (t && typeof t.color === 'string' ? t.color : undefined));
  const playerColors: Record<string, string> = {};
  for (const [k, c] of Object.entries(league.colors || {})) if (typeof c === 'string') playerColors[normName(k)] = c;
  if (season == null || season === cur.season) {
    const d = applyDisplay(cur, config.botDisplay);
    return { X: d.X, model: computeSeason(cur, false), archived: false, display: d.stats, teamColors: colors, playerColors };
  }
  const a = (league.archive || []).slice().reverse().find((x) => Number(x.season) === season);
  if (!a) return `Nie ma sezonu ${season}. Dostępne: ${seasonNumbers(league).join(', ')}.`;
  const X = ctxArchive(a, config);
  const d = applyDisplay(X, config.botDisplay);
  return { X: d.X, model: computeSeason(X, true), archived: true, display: d.stats, teamColors: (a.teams || []).map((t) => t.color), playerColors };
}

const teamMode = (X: Ctx) => X.mode === 'teams' && X.teams.length > 0;

function headline(v: SeasonView): string {
  const { X, model } = v;
  if (model.ended) return `**${v.archived ? 'Wynik' : `KONIEC SEZONU ${X.season}`}: ${winnerCore(X, model.ended, model)}**`;
  if (v.archived) return `**Wynik:** ${resultText(X, model)}`;
  const l = leader(X, model);
  return l ? `Lider: **${l.name}** ${l.points}/${l.target} pkt` : '';
}

/* ── /tabela: like the userscript panel (DRUŻYNY, SOLO, latest DZIEŃ) ── */
export function seasonTableEmbeds(v: SeasonView, dateLabel?: string): Embed[] {
  if (v.X.standings) return finalStandingsEmbeds(v.X, v.model, { teamColors: v.teamColors });
  const n = v.X.days.length;
  return leagueEmbeds(v.X, v.model, v.archived, n - 1, dateLabel ?? (n ? v.X.days[n - 1].date : undefined), { teamColors: v.teamColors });
}

/* ── /dzien ── */
export function dayEmbedsFor(v: SeasonView, di: number, dateLabel?: string): Embed[] {
  return dayEmbeds(v.X, v.model, v.archived, di, dateLabel, { teamColors: v.teamColors });
}

/* ── /sezon ── */
export function seasonInfoEmbed(config: LeagueConfig, league: LeagueData, v: SeasonView): Embed {
  const { X, model } = v;
  const lines = [
    headline(v),
    `Tryb: **${teamMode(X) ? `drużyny (${X.teams.length})` : 'solo'}** · do wygranej: **${teamMode(X) ? X.teamWinPoints : X.rules.winPoints} pkt**`,
    X.standings ? `Graczy: ${X.roster.length} · zapisany tylko wynik końcowy (bez dni)` : `Graczy: ${X.roster.length} · dni: ${X.days.length}${model.ended ? ` (rozstrzygnięty w dniu ${model.ended.day + 1})` : ''}`,
  ];
  if (teamMode(X)) for (const t of X.teams) lines.push(`• **${t.name}**: ${t.members.map((k) => playerName(X, k)).join(', ') || '—'}`);
  // archived results are texts written by the userscript: show them with display names too
  const all = (league.archive || []).map((a) => {
    const av = pickSeason(config, league, Number(a.season));
    const shown = typeof av === 'string' ? 'zakończony' : resultText(av.X, av.model);
    return `Sezon ${a.season}: ${shown} (${a.standings ? 'tylko wynik' : `${(a.days || []).length} dni`})`;
  });
  const cur = pickSeason(config, league) as SeasonView;
  const cl = cur.model.ended ? winnerCore(cur.X, cur.model.ended, cur.model) : (() => { const l = leader(cur.X, cur.model); return l ? `w toku · lider ${l.name} ${l.points}/${l.target}` : 'w toku'; })();
  all.push(`Sezon ${cur.X.season}: ${cl} (${cur.X.days.length} dni)`);
  lines.push('', '**Wszystkie sezony**', ...all.slice(-15));
  return { title: `Sezon ${X.season}${v.archived ? ' (archiwum)' : ''}`, description: limit(lines.filter((l) => l !== null).join('\n')), color: model.ended ? COLOR.gold : COLOR.info };
}

/* ── /zasady ── */
export function rulesEmbed(v: SeasonView): Embed {
  const { X } = v;
  const N = X.roster.length;
  const q = X.tiers.map((t) => {
    const val = X.rules.quality[t.id];
    return [t.name, `od ${fmtEP(t.min)}`, val === 'WIN' ? 'WIN' : fmtPts(Number(val) || 0)];
  });
  // every place of the roster that is worth points (exactly what placementFor gives, so no rule is re-interpreted)
  const places: string[][] = [];
  for (let k = 1; k <= N; k++) {
    const p = placementFor(k, X);
    if (p) places.push([`${k}. miejsce${k === N ? ' (ostatnie)' : k === N - 1 ? ' (przedostatnie)' : ''}`, fmtPts(p)]);
  }
  const nr = X.rules.notRolled;
  const lp = lastPlacePts(X);
  const hasWin = Object.values(X.rules.quality).includes('WIN');
  const winTiers = X.tiers.filter((t) => X.rules.quality[t.id] === 'WIN').map((t) => t.name).join(', ');
  const win = teamMode(X)
    ? `Drużyna, która po kompletnym dniu ma co najmniej **${X.teamWinPoints} pkt** (suma punktów członków).`
    : `Gracz, który po kompletnym dniu ma co najmniej **${X.rules.winPoints} pkt**.`;
  const fields = [
    { name: 'Jakość rolla (rzadkość wg EP)', value: block(table(q, [false, true, true])) },
    { name: `Miejsce w dniu (roster: ${N} graczy)`, value: (places.length ? block(table(places, [false, true])) : '\nZa miejsce nie ma punktów.') + '\nPozostałe miejsca: 0. Punkty „od końca” liczone względem całego rosteru, nie liczby rolli. Równe EP: wyżej ten, kto wcześniej trafił do danych.' },
    { name: 'Brak rolla', value: `Jakość ${fmtPts(nr.quality)} i ${typeof nr.position === 'number' ? `miejsce ${fmtPts(nr.position)}` : `ostatnie miejsce (${fmtPts(lp)})`} = **${fmtPts(nr.quality + lp)} pkt**. Za dni, które już minęły, kara nalicza się automatycznie.` },
    { name: 'Wygrana sezonu', value: win + (hasWin ? `\n${winTiers} = natychmiastowa wygrana (po kompletnym dniu; przy kilku: najwyższe EP).` : '') + '\nSezon może się skończyć tylko w dniu, w którym wszyscy zrolowali albo dzień już minął.' },
  ];
  if (X.note) fields.push({ name: 'Uwaga', value: X.note });
  if (teamMode(X)) fields.push({ name: 'Drużyny', value: X.teams.map((t) => `**${t.name}**: ${t.members.map((k) => playerName(X, k)).join(', ') || '—'}`).join('\n') });
  return {
    title: `Zasady · sezon ${X.season}${v.archived ? ' (archiwum)' : ''}`,
    description: `Dniówka = punkty za jakość + punkty za miejsce. Tryb: **${teamMode(X) ? 'drużyny' : 'solo'}**.`,
    color: COLOR.info,
    fields: fields.map((f) => ({ ...f, value: limit(f.value, 1024) })),
  };
}

export const errorEmbed = (msg: string): Embed => ({ title: 'Ups', description: msg, color: COLOR.warn });
/** An "Ups…" message: shown only to the caller (ephemeral), never on the channel. */
export const isErrorMessage = (m: { embeds?: Embed[]; content?: string }): boolean => !m.content && m.embeds?.length === 1 && m.embeds[0].title === 'Ups';
