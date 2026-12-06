import { afterEach, describe, expect, it, vi } from 'vitest';
import cases from './fixtures/cases.json';
import { runCommand } from '../src/commands';
import { applyDisplay, blockForm, displayRules } from '../src/display';
import { pickSeason, type SeasonView } from '../src/format';
import type { Snapshot } from '../src/github';
import { newRollsMessage, reminderMessage, summaryMessage } from '../src/notify';
import { computeSeason, ctxCurrent } from '../src/scoring';
import { stripAnsi } from '../src/text';

const C = cases as unknown as Record<string, Snapshot>;
const all = (m: unknown) => stripAnsi(JSON.stringify(m));
afterEach(() => vi.restoreAllMocks());

/** Fictional names only. "Kret" and "Borsuk" play the role of names to hide. */
function withDisplay(botDisplay: unknown): Snapshot {
  const s = structuredClone(C['teams']);
  s.config.botDisplay = botDisplay;
  return s;
}

describe('botDisplay: zamiany nazw tylko w wiadomościach', () => {
  it('names: dokładna nazwa bez wielkości liter (gracze i drużyny)', () => {
    const s = withDisplay({ names: { kret: 'Kreciu', 'SMOKI': 'Smoczki' } });
    const t = all(runCommand('tabela', {}, s));
    expect(t).toContain('Kreciu');
    expect(t).toContain('Smoczki');
    expect(t).not.toMatch(/\bKret\b|\bSmoki\b/);
  });

  it('blockedWords: fragment, bez wielkości liter, cyfry zamiast liter → „Gracz N” / „Drużyna N”', () => {
    expect(blockForm('B0r5uK_!!')).not.toBe('');
    expect(blockForm('B0r5uK_')).toBe('borsuk');
    const s = withDisplay({ blockedWords: ['ORSU', 'pior'] });
    s.config.roster = s.config.roster.map((n) => (n === 'Borsuk' ? 'B0rsuk' : n));
    s.config.teams![2].members = ['B0rsuk', 'Żubr'];
    const t = all(runCommand('tabela', {}, s));
    expect(t).toContain('Gracz 5'); // B0rsuk is 5th in the roster
    expect(t).toContain('Drużyna 3'); // Pioruny is the 3rd team
    expect(t).not.toMatch(/b0rsuk|pioruny/i);
  });

  it('names ma pierwszeństwo przed blockedWords', () => {
    const t = all(runCommand('tabela', {}, withDisplay({ names: { Borsuk: 'Bursztyn' }, blockedWords: ['borsuk'] })));
    expect(t).toContain('Bursztyn');
    expect(t).not.toContain('Gracz 5');
  });

  it('dotyczy wszystkich wiadomości: dzień, rolka, podsumowanie, przypomnienie, archiwum, /sezon, /zasady', () => {
    const s = withDisplay({ names: { Lis: 'Liseł' }, blockedWords: ['wilk'] });
    const v = pickSeason(s.config, s.league) as SeasonView;
    const texts = [
      runCommand('dzien', { numer: 3 }, s), runCommand('sezon', {}, s), runCommand('zasady', {}, s),
      newRollsMessage(v, v.model.perDay[3].filter((r) => !r.missed), {}),
      summaryMessage(v, '2026-11-04', true, 15),
      reminderMessage(v, new Map([['sowa', '123456789012345678']]), null),
      runCommand('tabela', { sezon: 3 }, s), // archived season: its own roster + result text
    ].map(all).join('\n');
    expect(texts).not.toMatch(/\bLis\b|\bWilk\b|"lis"|"wilk"/);
    expect(texts).toContain('Liseł');
  });

  it('wynik archiwalny (tekst ze skryptu) też z zamienionymi nazwami', () => {
    const s = withDisplay({ names: { Stare: 'Weterani' } });
    // the winner text is built from the data (end found in the days), with the display name
    expect(all(runCommand('sezon', {}, s))).toContain('Sezon 3: 🏆 Weterani (23 pkt)');
  });

  it('wynik archiwalny: tekst result nie przecieka, nawet gdy nazwa jest w nim zapisana inaczej', () => {
    // a season ended by hand (no end in the days): the stored text is the only source, written with a different spelling
    const s = withDisplay({ blockedWords: ['stare'] });
    const a = s.league.archive![0];
    a.result = '🏆 S-T-A-R-E ekipa (12 pkt)';
    a.teamWinPoints = 999;
    const sezon = all(runCommand('sezon', {}, s)), tabela = all(runCommand('tabela', { sezon: 3 }, s));
    for (const t of [sezon, tabela]) {
      expect(t).not.toMatch(/stare|S-T-A-R-E/i);
      expect(t).toMatch(/Sezon 3[^"]*🏆 Drużyna \d \(\d+ pkt\)/); // rebuilt from the table, with the display name
    }
  });

  it('sezon tylko z wynikiem (standings): zwycięzca z tabeli końcowej, z nazwą po botDisplay', () => {
    const s = withDisplay({ names: { Stare: 'Weterani' } });
    const a = s.league.archive![0];
    a.result = '🏆 Stare (100 pkt)';
    a.days = [];
    a.standings = { teams: [{ name: a.teams![0].name!, points: 100 }] };
    a.teams![0].name = 'Stare';
    a.standings.teams![0].name = 'Stare';
    const t = all(runCommand('tabela', { sezon: 3 }, s)) + all(runCommand('sezon', {}, s));
    expect(t).toContain('🏆 Weterani (100 pkt)');
    expect(t).not.toMatch(/\bStare\b/);
  });

  it('punkty i pingi bez zmian', () => {
    const plain = C['teams'];
    const s = withDisplay({ names: { Sowa: 'Puchacz' }, blockedWords: ['lis'] });
    const a = computeSeason(ctxCurrent(plain.config, plain.league), false);
    const b = (pickSeason(s.config, s.league) as SeasonView).model;
    expect(b.totals).toEqual(a.totals);
    const v = pickSeason(s.config, s.league) as SeasonView;
    const pending = reminderMessage(v, new Map([['borsuk', '223456789012345678']]), null);
    expect(pending?.allowed_mentions?.users).toEqual(['223456789012345678']); // PLAYER_MAP by original nick
  });

  it('brak pola = bez zmian; błędny format = ostrzeżenie bez treści i bez zamian', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(displayRules(undefined)).toBeNull();
    const X = ctxCurrent(C['teams'].config, C['teams'].league);
    for (const bad of [['x'], { names: ['a'] }, { names: { a: 1 } }, { blockedWords: 'kret' }, 'tekst']) {
      const r = applyDisplay(X, bad);
      expect(r.X).toBe(X);
      expect(r.stats).toEqual({ names: 0, blocked: 0 });
    }
    expect(warn).toHaveBeenCalledTimes(1); // once per isolate
    expect(String(warn.mock.calls[0][0])).toBe('botDisplay: niepoprawny format, działam bez zamian nazw');
  });

  it('statystyki zamian (do /podglad)', () => {
    const s = withDisplay({ names: { Lis: 'Liseł', Smoki: 'Smoczki' }, blockedWords: ['wilk', 'pioru'] });
    expect((pickSeason(s.config, s.league) as SeasonView).display).toEqual({ names: 2, blocked: 2 });
  });
});
