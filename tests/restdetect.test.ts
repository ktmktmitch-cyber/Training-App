import { describe, expect, it } from 'vitest';
import { addDays, mondayOf } from '../src/engine/dates';
import { buildMacroPlan, detectRestWeeks } from '../src/engine/periodization';
import { assessReadiness } from '../src/engine/readiness';
import { recentLoad } from '../src/engine/recentLoad';
import type { Activity, Wellness } from '../src/engine/types';
import { defaultGoal } from '../src/lib/defaults';

const ride = (date: string, tss: number, intensity = 0.7, extra: Partial<Activity> = {}): Activity => ({ id: `${date}-${tss}-${intensity}`, date, name: 'Ride', type: 'Ride', isRide: true, isStrength: false, movingSec: 3600, tss, intensity, normalizedPower: null, avgHr: null, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals', ...extra });
const lift = (date: string, exercises?: string[]): Activity => ({ ...ride(date, 30, 0.5), id: `lift-${date}`, type: 'WeightTraining', isRide: false, isStrength: true, lifts: exercises ? { exercises: exercises.map((t) => ({ title: t, sets: 4, top: null, e1rm: null, volumeKg: 1000 })), sets: exercises.length * 4, volumeKg: 1000 } : undefined });

/** n weeks of normal training (~450 TSS incl. 2 hard rides) then the given last weeks. */
function history(asOf: string, lastWeeks: Activity[][]): Activity[] {
  const cur = mondayOf(asOf);
  const out: Activity[] = [];
  const nNormal = 6;
  for (let k = nNormal + lastWeeks.length; k > lastWeeks.length; k--) {
    const m = addDays(cur, -7 * k);
    out.push(ride(addDays(m, 1), 100, 0.9), ride(addDays(m, 3), 90, 0.88), ride(addDays(m, 5), 150), ride(addDays(m, 6), 110));
  }
  lastWeeks.forEach((acts, i) => {
    const m = addDays(cur, -7 * (lastWeeks.length - i));
    out.push(...acts.map((a) => ({ ...a, date: addDays(m, Number(a.date)) })));
  });
  return out;
}

describe('detecting rest weeks you took', () => {
  const asOf = '2026-12-01';
  it('a low-load week counts as a rest week; a normal one does not', () => {
    const easy = history(asOf, [[ride('1', 120), ride('3', 60)]]);
    const d = detectRestWeeks(easy, asOf);
    expect(d.map((x) => x.start)).toEqual([addDays(mondayOf(asOf), -7)]);
    expect(d[0].usual).toBe(450);
    const normal = history(asOf, [[ride('1', 100, 0.9), ride('3', 90, 0.88), ride('5', 150), ride('6', 110)]]);
    expect(detectRestWeeks(normal, asOf)).toEqual([]);
  });
  it('near-normal volume with no hard sessions also counts', () => {
    const d = detectRestWeeks(history(asOf, [[ride('1', 100), ride('3', 90), ride('5', 110)]]), asOf);
    expect(d).toHaveLength(1);
    expect(d[0].hard).toBe(0);
  });
  it('with little history, nothing is detected', () => {
    expect(detectRestWeeks([ride(addDays(asOf, -8), 40)], asOf)).toEqual([]);
  });

  // A 3:1 plan whose next recovery week is this week or soon: an easy week last week restarts the cycle
  const goal = { ...defaultGoal('2026-09-01'), planStart: '2026-09-07', loadPattern: '3:1' as const, eventType: 'road_race' as const, eventDate: '2027-05-01' };
  it('restarts the loading cycle so you keep building', () => {
    const plain = buildMacroPlan(goal, [], asOf);
    const withEasy = buildMacroPlan(goal, [], asOf, history(asOf, [[ride('1', 120), ride('3', 60)]]));
    const last = addDays(mondayOf(asOf), -7);
    const lw = withEasy.weeks.find((w) => w.start === last)!;
    expect(lw.weekType).toBe('recovery');
    expect(lw.detectedRest).toBeTruthy();
    expect(lw.userRest).toBeFalsy();
    // the next 3 weeks are loading weeks, then a recovery week
    const i = withEasy.weeks.indexOf(lw);
    const next = withEasy.weeks.slice(i + 1, i + 5).map((w) => w.weekType);
    if (next.every((t) => t === 'load' || t === 'recovery')) expect(next).toEqual(['load', 'load', 'load', 'recovery']);
    expect(plain.weeks.find((w) => w.start === last)!.detectedRest).toBeUndefined();
  });
  it('you can choose not to count it', () => {
    const last = addDays(mondayOf(asOf), -7);
    const p = buildMacroPlan({ ...goal, ignoreDetectedRest: [last] }, [], asOf, history(asOf, [[ride('1', 120), ride('3', 60)]]));
    expect(p.weeks.find((w) => w.start === last)!.detectedRest).toBeUndefined();
  });
});

describe('training through a planned recovery week', () => {
  const asOf = '2026-12-01';
  const goal = { ...defaultGoal('2026-09-01'), planStart: '2026-09-07', loadPattern: '3:1' as const, eventType: 'road_race' as const, eventDate: '2027-05-01' };
  const plain = buildMacroPlan(goal, [], asOf);
  const rec = plain.weeks.find((w) => w.start >= mondayOf(asOf) && w.weekType === 'recovery')!;
  it('makes it a loading week and moves the recovery to the week after', () => {
    const p = buildMacroPlan({ ...goal, skipRestWeeks: [rec.start] }, [], asOf);
    const i = p.weeks.findIndex((w) => w.start === rec.start);
    expect(p.weeks[i].weekType).toBe('load');
    expect(p.weeks[i].skippedRest).toBe(true);
    expect(p.weeks[i].focus).toMatch(/loading weeks in a row/);
    expect(p.weeks[i + 1].weekType).toBe('recovery');
  });
});

describe('readiness and recent load', () => {
  const asOf = '2026-12-01';
  const y = addDays(asOf, -1);
  const d2 = addDays(asOf, -2);
  it('a hard session yesterday counts fully; two days ago half', () => {
    expect(recentLoad([ride(y, 80, 0.9)], asOf, 50).points).toBe(8);
    expect(recentLoad([ride(d2, 80, 0.9)], asOf, 50).points).toBe(4);
    expect(recentLoad([ride(y, 110, 0.97)], asOf, 50).points).toBe(12);
  });
  it('easy rides don’t count, long ones a little', () => {
    expect(recentLoad([ride(y, 45, 0.65)], asOf, 50).points).toBe(0);
    expect(recentLoad([ride(y, 80, 0.68)], asOf, 50).points).toBe(4);
  });
  it('leg days count more than upper-body lifts', () => {
    expect(recentLoad([lift(y, ['Back Squat', 'Romanian Deadlift'])], asOf, 50).points).toBe(6);
    expect(recentLoad([lift(y, ['Bench Press', 'Pull Up'])], asOf, 50).points).toBe(1);
    expect(recentLoad([lift(y)], asOf, 50).points).toBe(4);
  });
  it('is capped and shows up as a readiness factor', () => {
    expect(recentLoad([ride(y, 200, 0.97), lift(y, ['Back Squat', 'Lunge']), ride(d2, 120, 0.95)], asOf, 50).points).toBe(15);
    const wellness: Wellness[] = Array.from({ length: 60 }, (_, i) => ({ date: addDays(asOf, -i), hrv: 60, rhr: 48, sleepSec: 8 * 3600, ctl: 50, atl: 50 }) as unknown as Wellness);
    const base = assessReadiness(wellness, asOf);
    const after = assessReadiness(wellness, asOf, { activities: [ride(y, 80, 0.9)] });
    expect(base.score! - after.score!).toBe(8);
    expect(after.flags.some((f) => f.id === 'recent-load')).toBe(true);
  });
});
