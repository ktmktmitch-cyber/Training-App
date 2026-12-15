import { describe, expect, it } from 'vitest';
import { buildWindow, rideTimeOn, writeWindow, type UsualWeek } from '../src/lib/store';
import { dow } from '../src/engine/dates';

const MON = '2027-01-04';
const usual: UsualWeek = { hours: 10, days: { 2: { status: 'available', maxMinutes: null, startTime: '17:30', strengthTime: '07:00' } } };

describe('usual start times', () => {
  it('fill each new week, and a single day can still change or clear them', () => {
    const tue = '2027-01-05';
    expect(dow(tue)).toBe(2);
    const w = buildWindow({}, MON, 7, usual);
    expect(w.days[tue]?.startTime).toBe('17:30');
    expect(w.days[tue]?.strengthTime).toBe('07:00');
    // change one week's Tuesday: only that week changes
    const edited = writeWindow({}, { ...w, days: { ...w.days, [tue]: { ...w.days[tue]!, startTime: '06:00' } } }, usual, true);
    expect(buildWindow(edited, MON, 7, usual).days[tue]?.startTime).toBe('06:00');
    expect(buildWindow(edited, '2027-01-11', 7, usual).days['2027-01-12']?.startTime).toBe('17:30');
    // clearing it leaves that day all-day
    const cleared = writeWindow({}, { ...w, days: { ...w.days, [tue]: { ...w.days[tue]!, startTime: undefined } } }, usual, true);
    expect(buildWindow(cleared, MON, 7, usual).days[tue]?.startTime).toBeUndefined();
  });

  it('a team ride starts at its own time unless you set one on the day', () => {
    const u = usual.days[2];
    expect(rideTimeOn({ status: 'available', maxMinutes: null, startTime: '17:30' }, u, '09:00')).toBe('09:00');
    expect(rideTimeOn({ status: 'available', maxMinutes: null, startTime: '06:00' }, u, '09:00')).toBe('06:00');
    expect(rideTimeOn({ status: 'available', maxMinutes: null, startTime: '17:30' }, u, null)).toBe('17:30');
    expect(rideTimeOn(undefined, undefined, null)).toBeNull();
  });
});
