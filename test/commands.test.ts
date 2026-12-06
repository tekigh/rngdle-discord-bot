import { describe, expect, it } from 'vitest';
import cases from './fixtures/cases.json';
import { runCommand } from '../src/commands';
import type { Snapshot } from '../src/github';
import { stripAnsi } from '../src/text';

const C = cases as unknown as Record<string, Snapshot>;
/** Plain text of every embed (colors stripped). */
const text = (m: ReturnType<typeof runCommand>) => (m.embeds || []).map((e) => stripAnsi([e.title, e.description, e.footer?.text].filter(Boolean).join('\n'))).join('\n');

describe('/tabela', () => {
  it('bieżący sezon: nagłówek z liderem, SOLO w kolejności panelu, ostatni dzień, stopka', () => {
    const m = runCommand('tabela', {}, C['solo-basic']);
    expect(m.embeds![0].title).toBe('Sezon 3 · Lider: 1337 21/50');
    const t = text(m);
    expect(t).toMatch(/SOLO · do 50\n1\. 1337\s+\+21\n2\. KostkaLosu\s+\+13\n3\. MgłaPoranna\s+\+13/); // tie 13 → better rank on the last day
    expect(t).toContain('DZIEŃ 3');
    expect(t).toContain('Zrolowało 3/6 · 2026-11-03');
  });
  it('archiwum liczone jego własnymi zasadami', () => {
    const t = text(runCommand('tabela', { sezon: 2 }, C['solo-basic']));
    expect(t).toContain('Sezon 2 · Koniec: 🏆 StaryWyga');
    expect(t).toContain('Archiwum · 3 dni');
  });
  it('nieistniejący sezon', () => {
    expect(text(runCommand('tabela', { sezon: 99 }, C['solo-basic']))).toContain('Nie ma sezonu 99. Dostępne: 2, 3.');
  });
  it('drużyny: kropka, nazwa, (liczba osób), skład, punkty sezonu i dnia', () => {
    const t = text(runCommand('tabela', {}, C['teams']));
    expect(t).toContain('Sezon 4 · Koniec: 🏆 Rakiety (38 pkt)');
    expect(t).toMatch(/1\. ● Rakiety \(3\)\s+\+38\s+\+0\n\s+Sowa, Jeż, Lis/);
    expect(t).toMatch(/2\. ● Smoki \(3\)\s+\+28\s+\+12/);
    expect(t).toContain('DZIEŃ 4 (po sezonie)');
  });
  it('insta win: WIN na górze', () => {
    expect(text(runCommand('tabela', {}, C['insta-win']))).toMatch(/1\. Bravo\s+WIN/);
  });
});

describe('/dzien', () => {
  it('ostatni dzień: rzadkość, brak rolla, czekający, kara, status', () => {
    const m = runCommand('dzien', {}, C['solo-basic']);
    expect(m.embeds![0].title).toBe('Sezon 3 · Dzień 3 · 2026-11-03');
    const t = text(m);
    expect(t).toMatch(/#1 Zolty_Kot\s+Anomaly\s+\+4\s+\+5\s+\+9/);
    expect(t).toMatch(/#6 Pan Kot\s+brak rolla\s+-1\s+-2\s+-3/);
    expect(t).toMatch(/– MgłaPoranna\s+czeka/);
    expect(t).toContain('Bez rolla do końca dnia: -3 pkt');
    expect(t).toContain('Zrolowało 3/6 · dzień w toku');
  });
  it('wybrany dzień i etykieta dnia gry', () => {
    const m = runCommand('dzien', { numer: 1 }, C['solo-basic'], () => '2026-10-31');
    expect(m.embeds![0].title).toBe('Sezon 3 · Dzień 1 · 2026-10-31');
    expect(text(m)).toMatch(/#1 MgłaPoranna\s+Mythic\s+\+5\s+\+5\s+\+10/);
  });
  it('dzień poza zakresem i pusty sezon', () => {
    expect(text(runCommand('dzien', { numer: 9 }, C['solo-basic']))).toContain('ma 3 dni (1–3)');
    expect(text(runCommand('dzien', {}, C['empty-season']))).toContain('nie ma jeszcze żadnego dnia');
  });
  it('Legendary: WIN w kolumnach i koniec sezonu', () => {
    const t = text(runCommand('dzien', { numer: 2 }, C['insta-win']));
    expect(t).toMatch(/#1 Bravo\s+Legendary\s+WIN\s+\+3\s+WIN/);
    expect(t).toContain('Koniec sezonu 7');
  });
  it('drużyny: punkty dnia drużyn', () => {
    expect(text(runCommand('dzien', { numer: 1 }, C['teams']))).toMatch(/DRUŻYNY · dzień 1\n● Smoki\s+\+\d+/);
  });
});

describe('/sezon i /zasady', () => {
  it('lista sezonów', () => {
    const e = runCommand('sezon', {}, C['solo-basic']).embeds![0];
    expect(e.description).toContain('Sezon 2: 🏆 StaryWyga (26 pkt) (3 dni)');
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
