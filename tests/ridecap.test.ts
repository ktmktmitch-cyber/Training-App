import { describe, expect, it } from 'vitest';
import { buildWindow, weekMaxRideAt, writeWindow, type UsualWeek } from '../src/lib/store';

const usual: UsualWeek = { hours: 8, days: {}, maxRideMin: 120 };

describe('longest ride: this week, next week, usual week', () => {
  it('a week’s own limit beats the usual week; others use the usual one', () => {
    const weeks = writeWindow({}, { startDate: '2026-12-07', hours: 8, days: {}, maxRideMin: 90 }, usual, true);
    expect(weekMaxRideAt(weeks, '2026-12-07', usual)).toBe(90);
    expect(weekMaxRideAt(weeks, '2026-12-14', usual)).toBe(120);
    // "No limit" for one week
    const w2 = writeWindow(weeks, { startDate: '2026-12-14', hours: 8, days: {}, maxRideMin: null }, usual, true);
    expect(weekMaxRideAt(w2, '2026-12-14', usual)).toBeNull();
    // a window from Wednesday covers both weeks, day by day
    const win = buildWindow(w2, '2026-12-09', 10, usual);
    expect(win.rideCaps?.['2026-12-13']).toBe(90);
    expect(win.rideCaps?.['2026-12-14']).toBeUndefined();
  });
});
