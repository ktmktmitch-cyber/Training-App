import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import { ftpTestAdvice } from '../src/engine/ftpTest';
import type { FtpEstimate } from '../src/engine/performance';
import type { Activity, PlannedDay, PlannedWorkout } from '../src/engine/types';

const asOf = '2026-12-12';
const ftp = (x: Partial<FtpEstimate>): FtpEstimate => ({ current: 280, estimate: 282, low: null, high: null, confidence: 'medium', sources: [], suggestion: '', staleDays: 10, history: [], ...x });
const ride = (intensity: PlannedWorkout['intensity'], category: PlannedWorkout['category'] = 'endurance', durationMin = 90) => ({ intensity, category, durationMin, sport: 'ride' }) as PlannedWorkout;
const day = (i: number, r: PlannedWorkout | null): PlannedDay => ({ date: addDays(asOf, i), dow: 0, phase: 'base', weekType: 'load', ride: r, strength: null, notes: [], status: 'available' }) as unknown as PlannedDay;
const week = [day(0, ride('easy')), day(1, ride('hard', 'sweetspot')), day(2, ride('easy')), day(3, null), day(4, ride('hard', 'threshold', 60)), day(5, ride('easy')), day(6, ride('easy'))];

describe('FTP test reminder', () => {
  it('no reminder when FTP is fresh and matches your rides', () => {
    expect(ftpTestAdvice(ftp({}), [], week, asOf)).toBeNull();
  });
  it('rides pointing 5 %+ away from your FTP → test on a quality day after an easy day', () => {
    const a = ftpTestAdvice(ftp({ estimate: 300 }), [], week, asOf)!;
    expect(a.reason).toMatch(/300 W, up from the 280 W/);
    expect(a.date).toBe(addDays(asOf, 1));
    expect(a.workoutId).toBe('ftp_test');
  });
  it('no hard effort for 6 weeks → test; short day → ramp test', () => {
    const a = ftpTestAdvice(ftp({ staleDays: 50 }), [], [day(0, null), day(1, ride('hard', 'vo2max', 60))], asOf)!;
    expect(a.reason).toMatch(/7 weeks/);
    expect(a.workoutId).toBe('ramp_test');
  });
  it('not when you tested in the last 4 weeks, or before a race', () => {
    const tested = [{ isRide: true, name: 'Ramp Test', date: addDays(asOf, -10) } as Activity];
    expect(ftpTestAdvice(ftp({ estimate: 300 }), tested, week, asOf)).toBeNull();
    const race = [day(0, null), day(1, ride('hard', 'sweetspot')), day(2, ride('hard', 'race'))];
    expect(ftpTestAdvice(ftp({ estimate: 300 }), [], race, asOf)!.date).toBeNull();
  });
});
