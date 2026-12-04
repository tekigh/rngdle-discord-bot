/** Scheduled messages (Polish): new rolls, 20:00 reminder, day summary, end of season. Pure: data in, message out. */
import type { MessageBody } from './discord';
import { COLOR, dayEmbed, fmtEP, fmtPts, pendingPlayers, seasonTableEmbed, type SeasonView } from './format';
import { warsawClock, warsawTime } from './gameday';
import { lastPlacePts, playerName, standings, teamOf, winnerCore, type Row } from './scoring';

/** Season-table positions: { key: 1-based place }. */
export function rankMap(v: SeasonView): Record<string, number> {
  return Object.fromEntries(standings(v.X, v.model).map((s, i) => [s.key, i + 1]));
}

function moveTxt(before: number | undefined, after: number): string {
  if (before == null) return `tabela: ${after}.`;
  if (before === after) return `tabela: ${after}. (bez zmian)`;
  return `tabela: ${before}. → ${after}. (${after < before ? '▲' : '▼'}${Math.abs(before - after)})`;
}

/** "🎲 Nowy roll" — one message for every roll that appeared in one data update. */
export function newRollsMessage(v: SeasonView, rows: Row[], prevRanks: Record<string, number> | null): MessageBody {
  const { X, model } = v;
  const di = X.days.length - 1;
  const ranks = rankMap(v);
  const tOf = teamOf(X);
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const lines = rows.map((r) => {
    const team = teamMode && tOf.has(r.key) ? ` · drużyna ${X.teams[tOf.get(r.key)!].name}` : '';
    const head = `**${playerName(X, r.key)}** · ${r.tier!.name} · ${fmtEP(r.ep!)} EP${team}`;
    const pts = r.win
      ? `👑 **${r.tier!.name.toUpperCase()}**: wygrana sezonu, gdy dzień będzie kompletny · miejsce #${r.rank} (${fmtPts(r.position)})`
      : `jakość ${fmtPts(r.quality)} · miejsce #${r.rank} (${fmtPts(r.position)}) · dniówka **${fmtPts(r.daily)}**`;
    return `${head}\n${pts} · ${moveTxt(prevRanks ? prevRanks[r.key] : undefined, ranks[r.key])}`;
  });
  const rolled = (model.perDay[di] || []).filter((r) => !r.missed).length;
  return {
    embeds: [{
      title: rows.length > 1 ? `🎲 Nowe rolle (${rows.length})` : '🎲 Nowy roll',
      description: lines.join('\n\n').slice(0, 4000),
      color: rows.some((r) => r.win) ? COLOR.gold : COLOR.info,
      footer: { text: `Sezon ${X.season} · dzień ${di + 1} · zrolowało ${rolled}/${X.roster.length} · miejsca w dniu mogą się jeszcze zmienić` },
    }],
  };
}

const updated = (ms: number | null): string => {
  if (!ms) return 'brak informacji o ostatniej aktualizacji';
  const c = warsawClock(ms);
  return `ostatnia aktualizacja danych: ${c.date} ${warsawTime(ms)}`;
};

/** 20:00, today's game day not in the data yet: no pings, just ask somebody to open TODAY. */
export function noDataReminder(updatedAt: number | null): MessageBody {
  return { content: `⏰ Brak danych z dzisiaj, otwórzcie **TODAY** na rngdle.com (ranking znajomych). _${updated(updatedAt)}_` };
}

/** 20:00: ping everybody without a roll (and not marked skipped). Null when everybody has rolled. */
export function reminderMessage(v: SeasonView, players: Map<string, string>, updatedAt: number | null): MessageBody | null {
  const { X, model } = v;
  const di = X.days.length - 1;
  const pending = pendingPlayers(X, model, di);
  if (!pending.length) return null;
  const ids: string[] = [];
  const who = pending.map((k) => {
    const id = players.get(k);
    if (id) { ids.push(id); return `<@${id}>`; }
    return `**${playerName(X, k)}**`;
  });
  const pen = X.rules.notRolled.quality + lastPlacePts(X);
  return {
    content: `⏰ Jeszcze bez rolla (${pending.length}/${X.roster.length}): ${who.join(', ')}\n` +
      `Brak rolla do końca dnia = ${fmtPts(pen)} pkt. _${updated(updatedAt)}_`,
    allowed_mentions: { parse: [], users: ids },
  };
}

/** Day summary: when the day becomes complete, or (fallback) shortly before the reset. */
export function summaryMessage(v: SeasonView, gameDay: string, fallback: boolean, minutesLeft?: number): MessageBody {
  const { X, model } = v;
  const di = X.days.length - 1;
  const day = dayEmbed(v, di, gameDay);
  day.title = `📋 Podsumowanie · ${day.title}`;
  const table = seasonTableEmbed(v);
  let content = fallback
    ? `⏳ Do końca dnia gry ${minutesLeft != null ? `zostało ${Math.round(minutesLeft)} min` : 'zostało niewiele czasu'}, a nie wszyscy zrolowali. Kto nie zrobi tego przed resetem, dostanie karę za brak rolla.`
    : '✅ Wszyscy zrolowali (albo mają brak rolla). Dzień kompletny.';
  if (model.ended && model.ended.day === di) content += `\n🏆 **KONIEC SEZONU ${X.season}!** ${winnerCore(X, model.ended, model)}`;
  return { content, embeds: [day, table] };
}

/** Today's game day never made it into the data (nobody opened TODAY). */
export function noDataSummary(gameDay: string, minutesLeft: number, updatedAt: number | null): MessageBody {
  return {
    content: `⏳ Za ${Math.round(minutesLeft)} min koniec dnia gry ${gameDay}, a w danych nie ma go wcale. ` +
      `Jeśli nikt nie otworzy **TODAY** na rngdle.com przed resetem, ten dzień nie zostanie zapisany. _${updated(updatedAt)}_`,
  };
}

/** A finished (archived) season whose end hasn't been announced yet. */
export function seasonEndMessage(v: SeasonView): MessageBody {
  const { X, model } = v;
  const result = model.ended ? winnerCore(X, model.ended, model) : X.result || 'zakończony';
  return { content: `🏁 **Koniec sezonu ${X.season}!** ${result}`, embeds: [seasonTableEmbed(v)] };
}
