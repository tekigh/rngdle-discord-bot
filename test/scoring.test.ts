import { describe, expect, it } from 'vitest';
import cases from './fixtures/cases.json';
import golden from './fixtures/golden.json';
import { botGolden } from './helpers';
import {
  computeSeason, ctxCurrent, placementFor, tierForEP, tiersFrom, normName, DEFAULT_TIERS, winnerCore, type LeagueConfig, type LeagueData,
} from '../src/scoring';

type Case = { config: LeagueConfig; league: LeagueData };
const C = cases as unknown as Record<string, Case>;
const G = golden as Record<string, unknown>;

describe('identyczne wyniki jak w skrypcie (golden z rngdle-liga.user.js)', () => {
  for (const name of Object.keys(C)) {
    it(name, () => {
      // JSON round trip: the golden file is JSON, so compare JSON-shaped values
      expect(JSON.parse(JSON.stringify(botGolden(C[name])))).toEqual(G[name]);
    });
  }
});

describe('zasady, które łatwo „poprawić” przez pomyłkę', () => {
  it('miejsce liczone względem całego rosteru, nie liczby rolli', () => {
    const X = ctxCurrent(C['few-rollers'].config, C['few-rollers'].league);
    // roster 8: place 3 is +3 (positive key), place 6 = -3 key, place 8 = -1 key
    expect(placementFor(3, X)).toBe(3);
    expect(placementFor(6, X)).toBe(-1);
    expect(placementFor(8, X)).toBe(-3);
    expect(placementFor(4, X)).toBe(0);
  });

  it('dodatni klucz ma pierwszeństwo przed ujemnym (mały roster)', () => {
    const X = ctxCurrent(C['small-roster'].config, C['small-roster'].league);
    expect(placementFor(4, X)).toBe(2); // "4": 2 wins over "-1": -2
  });

  it('remis EP: wygrywa wcześniejszy klucz w rolls (klucze liczbowe JSON idą pierwsze)', () => {
    const X = ctxCurrent(C['solo-basic'].config, C['solo-basic'].league);
    const day1 = computeSeason(X, false).perDay[0];
    expect(day1.map((r) => r.key).slice(1, 3)).toEqual(['1337', 'kostkalosu']);
  });

  it('Legendary: 0 za jakość, ale punkty za miejsce się liczą; wygrywa wyższe EP', () => {
    const X = ctxCurrent(C['insta-win'].config, C['insta-win'].league);
    const m = computeSeason(X, false);
    const bravo = m.perDay[1].find((r) => r.key === 'bravo')!;
    expect([bravo.win, bravo.quality, bravo.position, bravo.daily]).toEqual([true, 0, 3, 3]);
    expect(m.ended).toEqual({ type: 'insta', key: 'bravo', team: null, day: 1 });
    expect(winnerCore(X, m.ended!, m)).toBe('👑 Bravo — Legendary (insta win)');
  });

  it('niekompletny ostatni dzień nie kończy sezonu, dopiero gdy dzień minie', () => {
    const X = ctxCurrent(C['insta-pending'].config, C['insta-pending'].league);
    expect(computeSeason(X, false).ended).toBeNull();
    expect(computeSeason(X, true).ended?.key).toBe('bravo');
  });

  it('kara za brak rolla na bieżącym dniu tylko dla skipped', () => {
    const X = ctxCurrent(C['solo-basic'].config, C['solo-basic'].league);
    const m = computeSeason(X, false);
    const last = m.perDay[2];
    expect(last.filter((r) => r.missed).map((r) => r.key)).toEqual(['pankot']);
    expect(m.complete[2]).toBe(false);
  });
});

describe('progi rzadkości', () => {
  it('domyślne progi jak w skrypcie', () => {
    expect(tierForEP(1999, DEFAULT_TIERS).id).toBe('trash');
    expect(tierForEP(2000, DEFAULT_TIERS).id).toBe('terrible');
    expect(tierForEP(50_000_000, DEFAULT_TIERS).id).toBe('divine');
    expect(tierForEP(50_000_001, DEFAULT_TIERS).id).toBe('legendary');
  });
  it('config.tiers nadpisuje progi', () => {
    const t = tiersFrom({ trash: 0, common: 1000, legendary: 5000 });
    expect(t.map((x) => x.name)).toEqual(['Trash', 'Common', 'Legendary']);
    expect(tierForEP(4999, t).id).toBe('common');
    expect(tierForEP(5000, t).id).toBe('legendary');
  });
  it('normName jak w skrypcie', () => {
    expect(normName('Pan_Kot 🎲')).toBe('pankot');
    expect(normName('MgłaPoranna')).toBe('mgłaporanna');
  });
});

import { parseJson } from '../src/github';
describe('parseJson: błąd składni z miejscem, bez treści pliku', () => {
  it('brak przecinka przed nowym polem → linia i kolumna', () => {
    const bad = '{\n  "roster": ["Alfa"],\n  "mode": "solo"\n  "botDisplay": {}\n}';
    let msg = '';
    try { parseJson(bad, 'config.json'); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/^config\.json: niepoprawny JSON \(linia 4, kolumna 3\)/);
    expect(msg).not.toContain('Alfa');
  });
  it('BOM na początku jest akceptowany, pusty plik opisany', () => {
    expect(parseJson('﻿{"a":1}', 'x')).toEqual({ a: 1 });
    expect(() => parseJson('', 'config.json')).toThrow('(pusty plik)');
  });
});
