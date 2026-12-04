import { describe, expect, it } from 'vitest';
import cases from './fixtures/cases.json';
import { runCommand } from '../src/commands';
import { pickSeason, type SeasonView } from '../src/format';
import type { Snapshot } from '../src/github';
import { newRollsMessage, summaryMessage } from '../src/notify';
import type { LeagueConfig, LeagueData } from '../src/scoring';
import { hexToAnsi, stripAnsi, width, ANSI } from '../src/text';
import { fitEmbeds, MAX_W } from '../src/view';
import type { MessageBody } from '../src/discord';

const C = cases as unknown as Record<string, Snapshot>;

/** Every line inside ```ansi blocks of a message. */
function blockLines(m: MessageBody): string[] {
  const out: string[] = [];
  for (const e of m.embeds || []) {
    for (const b of (e.description || '').matchAll(/```ansi\n([\s\S]*?)\n```/g)) out.push(...b[1].split('\n'));
  }
  return out;
}
const msgSize = (m: MessageBody) => (m.content || '').length + (m.embeds || []).reduce((a, e) => a + (e.title || '').length + (e.description || '').length + (e.footer?.text || '').length, 0);

/** A fictional league with very long names, emoji and 20 players in 4 teams (stress test for widths and limits). */
function bigLeague(): Snapshot {
  const roster = Array.from({ length: 20 }, (_, i) => (i % 5 === 0 ? `Bardzo_Dlugi_Nick_Gracza_Numer_${i} 🎲🎲` : `Gracz${i}`));
  const teams = [0, 1, 2, 3].map((t) => ({ name: `Drużyna o naprawdę bardzo długiej nazwie ${t} 🐉`, members: roster.filter((_, i) => i % 4 === t) }));
  const day = (seed: number) => ({ date: '2026-11-01', rolls: Object.fromEntries(roster.map((n, i) => [n, ((i + 3) * 7919 * seed) % 12_000_000])) });
  const config: LeagueConfig = { ...C['teams'].config, roster, teams, teamWinPoints: 100000, winPoints: 100000 };
  const league: LeagueData = { season: 9, days: [1, 2, 3, 4, 5].map(day), archive: [] };
  return { config, league };
}

describe('widok ANSI: szerokość linii i limity Discorda', () => {
  const variants: Array<[string, () => MessageBody]> = [];
  for (const k of Object.keys(C)) {
    variants.push([`/tabela ${k}`, () => runCommand('tabela', {}, C[k])]);
    if ((C[k].league.days || []).length) variants.push([`/dzien ${k}`, () => runCommand('dzien', {}, C[k])]);
  }
  variants.push(['/tabela duża liga', () => runCommand('tabela', {}, bigLeague())]);
  variants.push(['/dzien duża liga', () => runCommand('dzien', {}, bigLeague())]);
  variants.push(['podsumowanie duża liga', () => { const v = pickSeason(bigLeague().config, bigLeague().league) as SeasonView; return summaryMessage(v, '2026-11-05', true, 15); }]);
  variants.push(['rolle duża liga', () => { const v = pickSeason(bigLeague().config, bigLeague().league) as SeasonView; return newRollsMessage(v, v.model.perDay[4].filter((r) => !r.missed), {}); }]);

  for (const [name, make] of variants) {
    it(`${name}: linie ≤ ${MAX_W}, bez emoji w tabelach, limity`, () => {
      const m = make();
      for (const line of blockLines(m)) {
        expect(width(line), stripAnsi(line)).toBeLessThanOrEqual(MAX_W);
        expect(stripAnsi(line)).not.toMatch(/\p{Extended_Pictographic}/u);
      }
      expect((m.embeds || []).length).toBeLessThanOrEqual(10);
      for (const e of m.embeds || []) expect((e.description || '').length).toBeLessThanOrEqual(4096);
      expect(msgSize(m)).toBeLessThanOrEqual(6000);
    });
  }

  it('fitEmbeds: za długi opis dzielony na kilka embedów, całość ≤ 6000', () => {
    const long = '```ansi\n' + Array.from({ length: 400 }, (_, i) => `linia ${i} ${'x'.repeat(30)}`).join('\n') + '\n```';
    const out = fitEmbeds([{ title: 'T', description: long, footer: { text: 'stopka' } }]);
    expect(out.length).toBeGreaterThan(1);
    for (const e of out) { expect(e.description!.length).toBeLessThanOrEqual(4096); expect(e.description).toMatch(/^```ansi\n[\s\S]*\n```$/); }
    expect(out.reduce((a, e) => a + (e.title || '').length + (e.description || '').length + (e.footer?.text || '').length, 0)).toBeLessThanOrEqual(6000);
    expect(out[out.length - 1].footer?.text).toBe('stopka');
  });
});

describe('kolory', () => {
  it('plusy zielone, minusy czerwone, zera szare', () => {
    const d = runCommand('dzien', {}, C['solo-basic']).embeds![0].description!;
    expect(d).toContain('\u001b[0;32m+9\u001b[0m');
    expect(d).toContain('\u001b[0;31m-3\u001b[0m');
    const t = runCommand('tabela', {}, C['teams']).embeds!.map((e) => e.description).join('\n');
    expect(t).toContain('\u001b[0;30m+0\u001b[0m');
  });
  it('kolory drużyn: z config.json albo paleta skryptu → paleta ANSI', () => {
    expect(hexToAnsi('#ff6b6b')).toBe(ANSI.red);
    expect(hexToAnsi('#4dabf7')).toBe(ANSI.blue);
    expect(hexToAnsi('#69db7c')).toBe(ANSI.green);
    expect(hexToAnsi('#ffd43b')).toBe(ANSI.yellow);
    expect(hexToAnsi('#da77f2')).toBe(ANSI.pink);
    expect(hexToAnsi('#3bc9db')).toBe(ANSI.cyan);
    const snap = structuredClone(C['teams']);
    snap.config.teams![0].color = '#3bc9db';
    const t = runCommand('tabela', {}, snap).embeds![0].description!;
    expect(t).toContain('\u001b[0;36m●\u001b[0m');
  });
});

describe('golden (fikcyjne dane)', () => {
  it('/tabela drużyny', () => { expect(runCommand('tabela', {}, C['teams'])).toMatchSnapshot(); });
  it('/tabela solo', () => { expect(runCommand('tabela', {}, C['solo-basic'])).toMatchSnapshot(); });
  it('/dzien solo', () => { expect(runCommand('dzien', {}, C['solo-basic'])).toMatchSnapshot(); });
  it('podsumowanie i rolka', () => {
    const v = pickSeason(C['teams'].config, C['teams'].league) as SeasonView;
    expect(summaryMessage(v, '2026-11-04', false)).toMatchSnapshot();
    expect(newRollsMessage(v, v.model.perDay[3].filter((r) => !r.missed), { lis: 1, wilk: 5 })).toMatchSnapshot();
  });
});
