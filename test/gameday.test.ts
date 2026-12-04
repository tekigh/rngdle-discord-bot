import { describe, expect, it } from 'vitest';
import { gameDayOf, minutesToReset, nextResetMs, parseHHMM, warsawClock, warsawDue } from '../src/gameday';

describe('dzień gry (reset o północy UTC)', () => {
  it('zimą 0:30 w Polsce to jeszcze poprzedni dzień gry, 1:00 już nowy', () => {
    expect(gameDayOf(Date.parse('2026-12-04T23:30:00Z'))).toBe('2026-12-04'); // 0:30 PL, 5 Dec
    expect(gameDayOf(Date.parse('2026-12-05T00:00:00Z'))).toBe('2026-12-05'); // 1:00 PL
  });
  it('latem reset o 2:00 w Polsce', () => {
    expect(gameDayOf(Date.parse('2026-07-10T23:59:00Z'))).toBe('2026-07-10'); // 1:59 PL
    expect(warsawClock(Date.parse('2026-07-11T00:00:00Z'))).toEqual({ date: '2026-07-11', minutes: 120 });
  });
  it('awaryjne podsumowanie 15 min przed resetem', () => {
    expect(minutesToReset(Date.parse('2026-12-04T23:45:00Z'))).toBe(15); // 0:45 PL zimą
    expect(minutesToReset(Date.parse('2026-07-10T23:45:00Z'))).toBe(15); // 1:45 PL latem
    expect(nextResetMs(Date.parse('2026-12-04T10:00:00Z'))).toBe(Date.parse('2026-12-05T00:00:00Z'));
  });
  it('inny reset, np. 05:00 UTC', () => {
    expect(gameDayOf(Date.parse('2026-12-05T04:59:00Z'), parseHHMM('05:00'))).toBe('2026-12-04');
  });
});

describe('czas w Polsce (zmiana czasu)', () => {
  it('20:00 zimą = 19:00 UTC, latem = 18:00 UTC', () => {
    expect(warsawDue(Date.parse('2026-12-04T19:00:00Z'), parseHHMM('20:00')).due).toBe(true);
    expect(warsawDue(Date.parse('2026-12-04T18:59:00Z'), parseHHMM('20:00')).due).toBe(false);
    expect(warsawDue(Date.parse('2026-07-04T18:00:00Z'), parseHHMM('20:00')).due).toBe(true);
  });
  it('dzień zmiany czasu (29.03.2026 i 25.10.2026)', () => {
    expect(warsawClock(Date.parse('2026-03-29T00:59:00Z')).minutes).toBe(1 * 60 + 59);
    expect(warsawClock(Date.parse('2026-03-29T01:00:00Z')).minutes).toBe(3 * 60);
    expect(warsawClock(Date.parse('2026-10-25T00:30:00Z')).minutes).toBe(2 * 60 + 30);
    expect(warsawClock(Date.parse('2026-10-25T01:30:00Z')).minutes).toBe(2 * 60 + 30);
  });
  it('zły format godziny', () => { expect(() => parseHHMM('25:00')).toThrow(); });
});
