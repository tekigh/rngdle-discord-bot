/** Scheduled messages (Polish): new rolls, 20:00 reminder, day summary, end of season. Pure: data in, message out. */
import type { MessageBody } from './discord';
import type { SeasonView } from './format';
import { warsawClock, warsawTime } from './gameday';
import { lastPlacePts, playerName, standings, teamOf, resultText, winnerCore, type Row } from './scoring';
import { ansiBlock, COLOR, fitEmbeds, fmtPts, leagueEmbeds, pendingPlayers, rollLines, teamColor } from './view';

/** Season-table positions: { key: 1-based place }. */
export function rankMap(v: SeasonView): Record<string, number> {
  return Object.fromEntries(standings(v.X, v.model).map((s, i) => [s.key, i + 1]));
}

/** "🎲 Nowy roll" — one message for every roll that appeared in one data update. */
export function newRollsMessage(v: SeasonView, rows: Row[], prevRanks: Record<string, number> | null): MessageBody {
  const { X, model } = v;
  const di = X.days.length - 1;
  const ranks = rankMap(v);
  const tOf = teamOf(X);
  const teamMode = X.mode === 'teams' && X.teams.length > 0;
  const cards = rows.map((r) => {
    const ti = teamMode && tOf.has(r.key) ? tOf.get(r.key)! : null;
    return rollLines(X, r, prevRanks ? prevRanks[r.key] : undefined, ranks[r.key],
      ti != null ? X.teams[ti].name : undefined, ti != null ? teamColor(X, ti, v.teamColors) : undefined).join('\n');
  });
  const rolled = (model.perDay[di] || []).filter((r) => !r.missed).length;
  return {
    embeds: fitEmbeds([{
      title: rows.length > 1 ? `🎲 Nowe rolle (${rows.length})` : '🎲 Nowy roll',
      description: ansiBlock(cards.join('\n\n').split('\n')),
      color: rows.some((r) => r.win) ? COLOR.gold : COLOR.info,
      footer: { text: `Sezon ${X.season} · dzień ${di + 1} · zrolowało ${rolled}/${X.roster.length} · miejsca w dniu mogą się zmienić` },
    }]),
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
/** `rolledOnSite`: players the bot already saw roll today on rngdle.com (even if saving it to the data failed): no ping. */
export function reminderMessage(v: SeasonView, players: Map<string, string>, updatedAt: number | null, rolledOnSite?: Set<string>): MessageBody | null {
  const { X, model } = v;
  const di = X.days.length - 1;
  const pending = pendingPlayers(X, model, di).filter((k) => !rolledOnSite?.has(k));
  if (!pending.length) return null;
  const ids: string[] = [];
  const who = pending.map((k) => {
    const id = players.get(k); // PLAYER_MAP is keyed by the original nick, pings go by Discord id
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

/** Day summary: when the day becomes complete, or (fallback) shortly before the reset. Full league view. */
export function summaryMessage(v: SeasonView, gameDay: string, fallback: boolean, minutesLeft?: number): MessageBody {
  const { X, model } = v;
  const di = X.days.length - 1;
  let content = fallback
    ? `📋 **Podsumowanie dnia ${di + 1}** · ⏳ do końca dnia gry ${minutesLeft != null ? `zostało ${Math.round(minutesLeft)} min` : 'zostało niewiele czasu'}, a nie wszyscy zrolowali. Kto nie zrobi tego przed resetem, dostanie karę za brak rolla.`
    : `📋 **Podsumowanie dnia ${di + 1}** · ✅ wszyscy zrolowali (albo mają brak rolla), dzień kompletny.`;
  if (fallback) {
    const pending = pendingPlayers(X, model, di); // names only, no pings in the summary
    if (pending.length) content += `\nJeszcze bez rolla (${pending.length}): ${pending.map((k) => `**${playerName(X, k)}**`).join(', ')}`;
  }
  if (model.ended && model.ended.day === di) content += `\n🏆 **KONIEC SEZONU ${X.season}!** ${winnerCore(X, model.ended, model)}`;
  return { content, embeds: fitEmbeds(leagueEmbeds(X, model, v.archived, di, gameDay, { teamColors: v.teamColors }), content.length) };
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
  const result = resultText(X, model);
  const content = `🏁 **Koniec sezonu ${X.season}!** ${result}`;
  return { content, embeds: fitEmbeds(leagueEmbeds(X, model, true, X.days.length - 1, undefined, { teamColors: v.teamColors }), content.length) };
}
