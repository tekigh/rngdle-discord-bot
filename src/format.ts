/** Discord message formatting (Polish). Pure functions: data in, embed out. */
import type { Embed } from './discord';
import {
  computeSeason, ctxArchive, ctxCurrent, leader, placementFor, lastPlacePts, playerName, standings, teamStandings, winnerCore,
  type Ctx, type LeagueConfig, type LeagueData, type Row, type SeasonModel,
} from './scoring';

export const COLOR = { info: 0x4d91e8, gold: 0xffd76a, warn: 0xff7a59, ok: 0x69b66d };

export const fmtPts = (v: number): string => (v < 0 ? '-' : '+') + Math.abs(v);
export const fmtEP = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/** Display width in a monospace block: emoji / wide symbols take two cells, joiners and variation selectors none. */
const len = (s: string) => {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f3fb && c <= 0x1f3ff)) continue;
    w += c >= 0x1f000 || (c >= 0x2600 && c <= 0x27bf) ? 2 : 1;
  }
  return w;
};
const cut = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);

/** Monospace table; `right[i]` = right-align column i. */
export function table(rows: string[][], right: boolean[] = []): string {
  const w: number[] = [];
  for (const r of rows) r.forEach((c, i) => { w[i] = Math.max(w[i] || 0, len(c)); });
  return rows.map((r) => r.map((c, i) => {
    const pad = ' '.repeat(w[i] - len(c));
    return right[i] ? pad + c : c + (i === r.length - 1 ? '' : pad);
  }).join('  ').trimEnd()).join('\n');
}
export const block = (s: string): string => '\n```\n' + s.replace(/```/g, "'''") + '\n```';
const limit = (s: string, n = 4000) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ── season selection ── */
export interface SeasonView { X: Ctx; model: SeasonModel; archived: boolean }

export function seasonNumbers(league: LeagueData): number[] {
  return [...(league.archive || []).map((a) => Number(a.season)), Number(league.season) || 1];
}

/** Current season (open: the latest day isn't treated as over, like the panel/website) or an archived one. */
export function pickSeason(config: LeagueConfig, league: LeagueData, season?: number | null): SeasonView | string {
  const cur = ctxCurrent(config, league);
  if (season == null || season === cur.season) return { X: cur, model: computeSeason(cur, false), archived: false };
  const a = (league.archive || []).slice().reverse().find((x) => Number(x.season) === season);
  if (!a) return `Nie ma sezonu ${season}. Dostępne: ${seasonNumbers(league).join(', ')}.`;
  const X = ctxArchive(a, config);
  return { X, model: computeSeason(X, true), archived: true };
}

const teamMode = (X: Ctx) => X.mode === 'teams' && X.teams.length > 0;

function headline(v: SeasonView): string {
  const { X, model } = v;
  if (model.ended) return `**${v.archived ? 'Wynik' : `KONIEC SEZONU ${X.season}`}: ${winnerCore(X, model.ended, model)}**`;
  if (v.archived) return `**Wynik:** ${X.result || 'zakończony'}`;
  const l = leader(X, model);
  return l ? `Lider: **${l.name}** ${l.points}/${l.target} pkt` : '';
}

/* ── /tabela ── */
export function seasonTableEmbed(v: SeasonView): Embed {
  const { X, model } = v;
  const parts = [headline(v)];
  if (teamMode(X)) {
    const rows = teamStandings(X, model).map((t, i) => [`${i + 1}.`, cut(t.name, 18) + (t.winner ? ' 🏆' : ''), String(t.members.length), fmtPts(t.total)]);
    parts.push(`**Drużyny** (do ${X.teamWinPoints} pkt)` + block(table([['', 'Drużyna', 'os.', 'pkt'], ...rows], [true, false, true, true])));
  }
  const rows = standings(X, model).map((s, i) => [`${i + 1}.`, cut(s.name, 20), s.insta ? 'WIN' : fmtPts(s.total)]);
  parts.push((teamMode(X) ? '**Solo**' : `Do wygranej: ${X.rules.winPoints} pkt`) + block(table(rows, [true, false, true])));
  const n = X.days.length;
  const footer = v.archived
    ? `Archiwum · ${n} dni`
    : n ? `Dzień ${n} · zrolowało ${(model.perDay[n - 1] || []).filter((r) => !r.missed).length}/${X.roster.length}` : 'Sezon jeszcze się nie zaczął';
  return { title: `Sezon ${X.season}${v.archived ? ' (archiwum)' : ''}`, description: limit(parts.filter(Boolean).join('\n')), color: model.ended ? COLOR.gold : COLOR.info, footer: { text: footer } };
}

/* ── /dzien ── */
function rowCells(X: Ctx, r: Row): string[] {
  const name = cut(playerName(X, r.key), 18);
  if (r.missed) return [`#${r.rank}`, name, 'brak rolla', '', fmtPts(r.quality), fmtPts(r.position), fmtPts(r.daily)];
  return [`#${r.rank}`, name, r.tier!.name, fmtEP(r.ep!), r.win ? 'WIN' : fmtPts(r.quality), fmtPts(r.position), r.win ? 'WIN' : fmtPts(r.daily)];
}

/** People who haven't rolled yet on an open day (no penalty yet). */
export function pendingPlayers(X: Ctx, model: SeasonModel, di: number): string[] {
  const seen = new Set((model.perDay[di] || []).map((r) => r.key));
  return X.roster.filter((r) => !seen.has(r.key)).map((r) => r.key);
}

export function dayEmbed(v: SeasonView, di: number, dateLabel?: string): Embed {
  const { X, model } = v;
  const rows = model.perDay[di] || [];
  const parts: string[] = [];
  if (model.ended && di > model.ended.day) parts.push('_Dzień po zakończeniu sezonu: nie liczy się do wyniku._');
  if (rows.length) {
    parts.push(block(table([['', 'Gracz', 'Rzadkość', 'EP', 'Jak.', 'Msc', 'Dzień'], ...rows.map((r) => rowCells(X, r))], [true, false, false, true, true, true, true])));
  } else parts.push('_Nikt jeszcze nie zrolował._');
  const pending = pendingPlayers(X, model, di);
  if (pending.length) {
    const pen = X.rules.notRolled.quality + lastPlacePts(X);
    parts.push(`**Jeszcze bez rolla (${pending.length}):** ${pending.map((k) => playerName(X, k)).join(', ')}\n` +
      `_Jeśli nie zrolują do końca dnia: ${fmtPts(pen)} pkt (jakość ${fmtPts(X.rules.notRolled.quality)}, ostatnie miejsce ${fmtPts(lastPlacePts(X))})._`);
  }
  if (teamMode(X)) {
    const t = X.teams.map((team, i) => `${team.name} ${fmtPts(model.perDayTeam[di][i])}`).join(' · ');
    parts.push(`**Drużyny tego dnia:** ${t}`);
  }
  if (model.ended && model.ended.day === di) parts.push(`**${v.archived ? 'Koniec sezonu' : `KONIEC SEZONU ${X.season}`}: ${winnerCore(X, model.ended, model)}**`);
  const rolled = rows.filter((r) => !r.missed).length;
  const status = model.complete[di] ? 'dzień kompletny' : 'dzień w toku';
  return {
    title: `Sezon ${X.season} · Dzień ${di + 1}${dateLabel ? ` · ${dateLabel}` : ''}`,
    description: limit(parts.join('\n')),
    color: model.ended && model.ended.day === di ? COLOR.gold : COLOR.info,
    footer: { text: `Zrolowało ${rolled}/${X.roster.length} · ${status}` },
  };
}

/* ── /sezon ── */
export function seasonInfoEmbed(config: LeagueConfig, league: LeagueData, v: SeasonView): Embed {
  const { X, model } = v;
  const lines = [
    headline(v),
    `Tryb: **${teamMode(X) ? `drużyny (${X.teams.length})` : 'solo'}** · do wygranej: **${teamMode(X) ? X.teamWinPoints : X.rules.winPoints} pkt**`,
    `Graczy: ${X.roster.length} · dni: ${X.days.length}${model.ended ? ` (rozstrzygnięty w dniu ${model.ended.day + 1})` : ''}`,
  ];
  if (teamMode(X)) for (const t of X.teams) lines.push(`• **${t.name}**: ${t.members.map((k) => playerName(X, k)).join(', ') || '—'}`);
  const all = (league.archive || []).map((a) => `Sezon ${a.season}: ${a.result || 'zakończony'} (${(a.days || []).length} dni)`);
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
  if (teamMode(X)) fields.push({ name: 'Drużyny', value: X.teams.map((t) => `**${t.name}**: ${t.members.map((k) => playerName(X, k)).join(', ') || '—'}`).join('\n') });
  return {
    title: `Zasady · sezon ${X.season}${v.archived ? ' (archiwum)' : ''}`,
    description: `Dniówka = punkty za jakość + punkty za miejsce. Tryb: **${teamMode(X) ? 'drużyny' : 'solo'}**.`,
    color: COLOR.info,
    fields: fields.map((f) => ({ ...f, value: limit(f.value, 1024) })),
  };
}

export const errorEmbed = (msg: string): Embed => ({ title: 'Ups', description: msg, color: COLOR.warn });
