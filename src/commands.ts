import type { MessageBody } from './discord';
import { dayEmbedsFor, errorEmbed, pickSeason, rulesEmbed, seasonInfoEmbed, seasonTableEmbeds, type SeasonView } from './format';
import type { Snapshot } from './github';

export type Options = Record<string, number | string | boolean | undefined>;

/** Optional label for a day (the bot's own game-day date, see state.ts); falls back to the date in the data. */
export type DayLabel = (season: number, dayIndex: number, date: string) => string | undefined;

export function runCommand(name: string, opts: Options, snap: Snapshot, dayLabel?: DayLabel): MessageBody {
  const { config, league } = snap;
  const num = (k: string) => (typeof opts[k] === 'number' ? (opts[k] as number) : null);
  const seasonArg = name === 'sezon' ? num('numer') : num('sezon');
  const v = pickSeason(config, league, seasonArg);
  if (typeof v === 'string') return { embeds: [errorEmbed(v)] };
  switch (name) {
    case 'tabela':
      { const n = v.X.days.length; const d = n ? v.X.days[n - 1].date : ''; return { embeds: seasonTableEmbeds(v, n ? (dayLabel && dayLabel(v.X.season, n - 1, d)) || d || undefined : undefined) }; }
    case 'dzien': {
      const n = v.X.days.length;
      if (v.X.standings) return { embeds: [errorEmbed(`Z sezonu ${v.X.season} jest zapisany tylko wynik końcowy, bez dni. Zobacz \`/tabela sezon:${v.X.season}\`.`)] };
      if (!n) return { embeds: [errorEmbed(`Sezon ${v.X.season} nie ma jeszcze żadnego dnia.`)] };
      const want = num('numer');
      if (want != null && (want < 1 || want > n)) return { embeds: [errorEmbed(`Sezon ${v.X.season} ma ${n} dni (1–${n}).`)] };
      const di = want == null ? n - 1 : want - 1;
      const date = v.X.days[di].date;
      return { embeds: dayEmbedsFor(v, di, (dayLabel && dayLabel(v.X.season, di, date)) || date || undefined) };
    }
    case 'sezon':
      return { embeds: [seasonInfoEmbed(config, league, v)] };
    case 'zasady':
      return { embeds: [rulesEmbed(v)] };
    default:
      return { embeds: [errorEmbed(`Nieznana komenda /${name}`)] };
  }
}

/** Season view, day index and date label shown by /tabela or /dzien (null when the command answers with an error). */
export function tableTarget(name: string, opts: Options, snap: Snapshot, dayLabel?: DayLabel): { v: SeasonView; di: number; date?: string } | null {
  if (name !== 'tabela' && name !== 'dzien') return null;
  const v = pickSeason(snap.config, snap.league, typeof opts.sezon === 'number' ? opts.sezon : null);
  if (typeof v === 'string') return null;
  const n = v.X.days.length;
  if (!n) return name === 'tabela' ? { v, di: -1 } : null;
  const want = name === 'dzien' && typeof opts.numer === 'number' ? opts.numer : null;
  if (want != null && (want < 1 || want > n)) return null;
  const di = want == null ? n - 1 : want - 1;
  const d = v.X.days[di].date;
  return { v, di, date: (dayLabel && dayLabel(v.X.season, di, d)) || d || undefined };
}
