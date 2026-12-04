import { describe, expect, it } from 'vitest';
import cases from './fixtures/cases.json';
import { runCommand } from '../src/commands';
import type { Snapshot } from '../src/github';

const C = cases as unknown as Record<string, Snapshot>;
const text = (m: ReturnType<typeof runCommand>) => JSON.stringify(m.embeds);

describe('/tabela', () => {
  it('bieżący sezon: kolejność jak w panelu i lider', () => {
    const e = runCommand('tabela', {}, C['solo-basic']).embeds![0];
    expect(e.title).toBe('Sezon 3');
    expect(e.description).toContain('Lider: **1337** 21/50 pkt');
    const lines = e.description!.split('\n').filter((l) => /^\s*\d+\./.test(l));
    expect(lines[0]).toMatch(/1\.\s+1337\s+\+21/);
    expect(lines[1]).toMatch(/2\.\s+KostkaLosu\s+\+13/); // tie 13 with MgłaPoranna → better rank on the last day
  });
  it('archiwum liczone jego własnymi zasadami', () => {
    const e = runCommand('tabela', { sezon: 2 }, C['solo-basic']).embeds![0];
    expect(e.title).toBe('Sezon 2 (archiwum)');
    expect(e.description).toContain('StaryWyga');
  });
  it('nieistniejący sezon', () => {
    expect(text(runCommand('tabela', { sezon: 99 }, C['solo-basic']))).toContain('Nie ma sezonu 99. Dostępne: 2, 3.');
  });
  it('drużyny', () => {
    const e = runCommand('tabela', {}, C['teams']).embeds![0];
    expect(e.description).toContain('**Drużyny** (do 30 pkt)');
    expect(e.description).toContain('KONIEC SEZONU 4');
  });
  it('insta win: WIN na górze', () => {
    const e = runCommand('tabela', {}, C['insta-win']).embeds![0];
    expect(e.description).toMatch(/1\.\s+Bravo\s+WIN/);
  });
});

describe('/dzien', () => {
  it('ostatni dzień: skipped z karą, reszta „jeszcze bez rolla”', () => {
    const e = runCommand('dzien', {}, C['solo-basic']).embeds![0];
    expect(e.title).toBe('Sezon 3 · Dzień 3 · 2026-11-03');
    expect(e.description).toContain('brak rolla');
    expect(e.description).toContain('Jeszcze bez rolla (2):** MgłaPoranna, 1337');
    expect(e.footer!.text).toBe('Zrolowało 3/6 · dzień w toku');
  });
  it('wybrany dzień i etykieta dnia gry', () => {
    const e = runCommand('dzien', { numer: 1 }, C['solo-basic'], () => '2026-10-31').embeds![0];
    expect(e.title).toBe('Sezon 3 · Dzień 1 · 2026-10-31');
    expect(e.description).toMatch(/#1\s+MgłaPoranna\s+Mythic\s+120 000\s+\+5\s+\+5\s+\+10/);
  });
  it('dzień poza zakresem i pusty sezon', () => {
    expect(text(runCommand('dzien', { numer: 9 }, C['solo-basic']))).toContain('ma 3 dni (1–3)');
    expect(text(runCommand('dzien', {}, C['empty-season']))).toContain('nie ma jeszcze żadnego dnia');
  });
  it('Legendary: WIN w kolumnach', () => {
    const e = runCommand('dzien', { numer: 2 }, C['insta-win']).embeds![0];
    expect(e.description).toMatch(/#1\s+Bravo\s+Legendary\s+60 000 000\s+WIN\s+\+3\s+WIN/);
    expect(e.description).toContain('KONIEC SEZONU 7');
  });
});

describe('/sezon i /zasady', () => {
  it('lista sezonów', () => {
    const e = runCommand('sezon', {}, C['solo-basic']).embeds![0];
    expect(e.description).toContain('Sezon 2: 🏆 StaryWyga (21 pkt) (3 dni)');
    expect(e.description).toContain('Sezon 3: w toku · lider 1337 21/50');
  });
  it('zasady bieżącego sezonu z config.json', () => {
    const e = runCommand('zasady', {}, C['few-rollers']).embeds![0];
    const all = JSON.stringify(e);
    expect(all).toContain('roster: 8 graczy');
    expect(all).toContain('8. miejsce (ostatnie)');
    expect(all).toContain('6. miejsce');
    expect(all).not.toContain('4. miejsce');
    expect(all).toContain('miejsce -4');
    expect(all).toContain('**-5 pkt**');
    for (const f of e.fields!) expect(f.value.length).toBeLessThanOrEqual(1024);
  });
  it('zasady archiwalne z wpisu archiwum', () => {
    const all = JSON.stringify(runCommand('zasady', { sezon: 2 }, C['solo-basic']).embeds);
    expect(all).toContain('co najmniej **20 pkt**');
    expect(all).toContain('**-7 pkt**'); // notRolled -2 + position -5
  });
});
