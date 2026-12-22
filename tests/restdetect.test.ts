import { describe, expect, it } from 'vitest';
import { addDays, mondayOf } from '../src/engine/dates';
import { buildMacroPlan, detectRestWeeks, lastRestFromActivities, lastRestWeek, REST_LOOKBACK_DAYS, restOverdue } from '../src/engine/periodization';
import { riderLastRest, type TeamRider } from '../src/engine/team';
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

import { affectedMornings } from '../src/engine/journal';
import { riderTrainingState } from '../src/engine/teamState';
import { trainingStatus } from '../src/engine/status';
describe('journal stands in for a night without data', () => {
  const asOf = '2026-12-01';
  const night = (i: number, extra: Partial<Wellness> = {}) => ({ date: addDays(asOf, -i), hrv: 60, rhr: 48, sleepSec: 8 * 3600, ctl: 50, atl: 50, ...extra }) as unknown as Wellness;
  const full = Array.from({ length: 60 }, (_, i) => night(i));
  const noLastNight = [night(0, { hrv: null, sleepSec: null } as never), ...full.slice(1)];
  const effects = affectedMornings({ [addDays(asOf, -1)]: ['alcohol_heavy'] });
  it('3+ drinks lowers readiness by 12 when nothing was recorded overnight', () => {
    const base = assessReadiness(noLastNight, asOf);
    const r = assessReadiness(noLastNight, asOf, { effects });
    expect(base.score! - r.score!).toBe(12);
    expect(r.flags.find((f) => f.id === 'journal-no-data')?.detail).toMatch(/alcohol \(3\+ drinks\)/);
  });
  it('counts half when HRV was recorded, and not at all when the night was fully measured', () => {
    const hrvOnly = [night(0, { sleepSec: null } as never), ...full.slice(1)];
    expect(assessReadiness(hrvOnly, asOf).score! - assessReadiness(hrvOnly, asOf, { effects }).score!).toBe(6);
    expect(assessReadiness(full, asOf, { effects }).flags.some((f) => f.id === 'journal-no-data')).toBe(false);
  });
  it('the second morning after heavy drinking counts half', () => {
    const e2 = affectedMornings({ [addDays(asOf, -2)]: ['alcohol_heavy'] });
    expect(assessReadiness(noLastNight, asOf).score! - assessReadiness(noLastNight, asOf, { effects: e2 }).score!).toBe(6);
  });
});

describe('rising fitness with heavy fatigue is "improving"; only an extreme dip is strained', () => {
  it('form −20 at fitness 54 is Optimal, not strained (same zones as the badges)', () => {
    const trend = Array.from({ length: 42 }, (_, i) => ({ date: addDays('2026-12-01', -41 + i), fitness: 54, fatigue: i === 40 ? 74 : 56, form: i === 40 ? -20 : -2 }));
    const r = { id: 'x', rider: 'X', trend, weeks: [0, 1, 2, 3].map((k) => ({ week: addDays('2026-12-01', -7 * k - 1), hours: 8 })), recent_rides: [{ date: addDays('2026-12-01', -1) }], prs: [], eftp_watts: 250 } as never;
    expect(riderTrainingState(r, '2026-12-01').key).not.toBe('strained');
  });
  const asOf = '2026-12-01';
  const teamRider = (yForm: number) => {
    const trend = Array.from({ length: 42 }, (_, i) => {
      const fitness = 30 + i * 0.4; // +11 over 4 weeks
      const form = i === 40 ? yForm : -5; // yesterday (the last completed day)
      return { date: addDays(asOf, -41 + i), fitness, fatigue: fitness - form, form };
    });
    const r = { id: 'x', rider: 'X', trend, weeks: [0, 1, 2, 3].map((k) => ({ week: addDays(asOf, -7 * k - 1), hours: 8 })), recent_rides: [{ date: addDays(asOf, -1) }], prs: [], eftp_watts: 250 } as never;
    return riderTrainingState(r, asOf);
  };
  it('team: fitness rising with form in the High risk zone (−35) → improving, with the fatigue noted', () => {
    const s = teamRider(-35);
    expect(s.key).toBe('improving');
    expect(s.why).toMatch(/Fatigue is high right now/);
  });
  it('team: an extreme dip (form below −45) is still strained', () => {
    const s = teamRider(-50);
    expect(s.key).toBe('strained');
    expect(s.why).toMatch(/Fitness is rising/);
  });
  it('team: deep fatigue without fitness rising → strained', () => {
    const trend = Array.from({ length: 42 }, (_, i) => ({ date: addDays(asOf, -41 + i), fitness: 40, fatigue: i === 40 ? 75 : 42, form: i === 40 ? -35 : -2 }));
    const r = { id: 'x', rider: 'X', trend, weeks: [0, 1, 2, 3].map((k) => ({ week: addDays(asOf, -7 * k - 1), hours: 8 })), recent_rides: [{ date: addDays(asOf, -1) }], prs: [], eftp_watts: 250 } as never;
    expect(riderTrainingState(r, asOf).key).toBe('strained');
  });
  it('your status: form below −30 while CTL rises → improving (same as the leaderboard)', () => {
    const w = Array.from({ length: 40 }, (_, i) => ({ date: addDays(asOf, -39 + i), ctl: 40 + i * 0.3, atl: i === 39 ? 88 : 45 }) as unknown as Wellness);
    const acts = Array.from({ length: 28 }, (_, i) => ({ id: `a${i}`, date: addDays(asOf, -i), movingSec: 3600, tss: 60 }) as never);
    const st = trainingStatus(w, assessReadiness(w, asOf), asOf, null, acts);
    expect(st.key).toBe('improving');
    expect(st.detail).toMatch(/Fatigue is high right now/);
  });
});

import { planStrength } from '../src/engine/strength';
import { withJournalContext, hrConfounders, applyRideContext } from '../src/engine/rideContext';
import { DEFAULT_STRENGTH } from '../src/lib/defaults';
describe('strength is never back to back with a lift you did', () => {
  const asOf = '2026-12-01';
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(asOf, i), ride: i % 2 ? null : ({ category: 'endurance', intensity: 'easy', key: false, durationMin: 60, tss: 40 } as never) }) as never);
  const run = (daysSinceStrength: number | null) =>
    Object.keys(
      planStrength({
        days,
        settings: { ...DEFAULT_STRENGTH, frequency: 2, goal: 'build' },
        trends: { daysSinceStrength, strengthSessions28: 8 } as never,
        readiness: { easyDays: 0 } as never,
        dayCfg: () => ({ status: 'available', maxMinutes: null }),
        aRaceDates: [],
        raceDates: [],
        basePhase: 'MS',
      }).sessions,
    ).sort();
  it('lifted yesterday → nothing today, first one 2+ days after', () => {
    const s = run(1);
    expect(s.length).toBeGreaterThan(0);
    expect(s).not.toContain(asOf);
    expect(s[0] >= addDays(asOf, 1)).toBe(true);
  });
  it('lifted today already → not again today or tomorrow', () => {
    const s = run(0);
    expect(s).not.toContain(asOf);
    expect(s).not.toContain(addDays(asOf, 1));
  });
});

describe('drank the night before', () => {
  const r = { ...ride('2026-12-01', 80, 0.7), id: 'r1' };
  it('rides the day after drinks in your journal are tagged automatically', () => {
    expect(withJournalContext([r], {}, { '2026-11-30': ['alcohol_heavy'] })).toEqual({ r1: ['alcohol'] });
    expect(withJournalContext([r], {}, { '2026-11-29': ['alcohol_heavy'] })).toEqual({});
  });
  it('your own tags win once you edit the ride', () => {
    expect(withJournalContext([r], { r1: ['caffeine'] }, { '2026-11-30': ['alcohol_light'] })).toEqual({ r1: ['caffeine'] });
  });
  it('keeps the ride out of heart-rate fitness numbers until its effect is learned', () => {
    const [t] = applyRideContext([r], { r1: ['alcohol'] });
    expect(hrConfounders(t)).toEqual(['alcohol']);
  });
});

describe('short sleep the night before', () => {
  const r = { ...ride('2026-12-01', 80, 0.7), id: 'r1' };
  const nights = (h: number, last: number) => [
    ...Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${String(16 + i).padStart(2, '0')}`, sleepSec: h * 3600 })),
    { date: '2026-12-01', sleepSec: last * 3600 },
  ];
  it('tags rides after a night under 6 h', () => {
    expect(withJournalContext([r], {}, {}, nights(7.5, 5.5))).toEqual({ r1: ['short_sleep'] });
    expect(withJournalContext([r], {}, {}, nights(7.5, 7))).toEqual({});
  });
  it('tags rides after a night well under your usual', () => {
    expect(withJournalContext([r], {}, {}, nights(8.5, 6.8))).toEqual({ r1: ['short_sleep'] });
  });
  it('no sleep data → no tag; disturbed sleep in the journal still counts; combines with drinks', () => {
    expect(withJournalContext([r], {}, {}, [])).toEqual({});
    expect(withJournalContext([r], {}, { '2026-11-30': ['poor_sleep', 'alcohol_light'] })).toEqual({ r1: ['alcohol', 'short_sleep'] });
  });
  it('your own tags win', () => {
    expect(withJournalContext([r], { r1: ['caffeine'] }, {}, nights(7.5, 4))).toEqual({ r1: ['caffeine'] });
  });
});

describe('last rest week: one calculation everywhere', () => {
  const asOf = '2026-12-01';
  const acts = history(asOf, [[ride('1', 120), ride('3', 60)], [ride('1', 100, 0.9), ride('3', 90, 0.88), ride('5', 150), ride('6', 110)], [ride('1', 100, 0.9), ride('3', 90, 0.88), ride('5', 150), ride('6', 110)]]);
  it('is the latest week the planner itself detects as a rest week', () => {
    const l = lastRestFromActivities(acts, asOf);
    const planner = detectRestWeeks(acts, asOf);
    const last = planner[planner.length - 1];
    // the clearest 7 days in a row (Wed–Tue here), counted as the plan week holding most of them
    expect(l.week).toBe(last.from);
    expect(l.end).toBe(last.to);
    expect(last.start).toBe(addDays(mondayOf(asOf), -21));
    expect(l.week).toBe(addDays(mondayOf(asOf), -19));
    expect(l.weeksAgo).toBe(3);
    expect(l.pct).toBe(last.tss && Math.round((last.tss / last.usual) * 100));
  });
  it('team weekly totals give the same answer as the rider’s own activities', () => {
    const cur = mondayOf(asOf);
    const weekly = [] as { week: string; load: number; hard: number }[];
    for (let m = mondayOf(addDays(asOf, 6 - REST_LOOKBACK_DAYS)); m < cur; m = addDays(m, 7)) {
      const wk = acts.filter((a) => a.date >= m && a.date <= addDays(m, 6));
      weekly.push({ week: m, load: wk.reduce((s, a) => s + (a.tss ?? 0), 0), hard: wk.filter((a) => (a.intensity ?? 0) >= 0.85).length });
    }
    // team data with daily loads (the Action and coaches' apps write them) matches the rider's own app exactly
    const from = addDays(asOf, -REST_LOOKBACK_DAYS);
    const days = Array.from({ length: REST_LOOKBACK_DAYS }, (_, i) => acts.filter((a) => a.date === addDays(from, i)));
    const daily = { from, load: days.map((d) => d.reduce((s, a) => s + (a.tss ?? 0), 0)), hard: days.map((d) => d.filter((a) => (a.intensity ?? 0) >= 0.85).length) };
    const r = { id: 'x', rider: 'X', weekly_load: weekly, daily_load: daily } as unknown as TeamRider;
    expect(riderLastRest(r, asOf)).toEqual(lastRestFromActivities(acts, asOf));
    // older team data with only weekly totals still finds the same rest, by its Monday week
    expect(riderLastRest({ ...r, daily_load: undefined }, asOf)).toMatchObject({ kind: 'rest', week: addDays(mondayOf(asOf), -21), weeksAgo: 3 });
    expect(riderLastRest({ ...r, weekly_load: undefined, daily_load: undefined }, asOf)).toBeNull();
  });
  const steady = (n: number, last: number[] = []) => [...Array.from({ length: n }, () => 450), ...last].map((load, i, a) => ({ week: addDays(mondayOf(asOf), -7 * (a.length - i)), load, hard: 2 }));
  it('training steadily with no rest week is overdue', () => {
    const l = lastRestWeek(steady(10), asOf);
    expect(l.week).toBeNull();
    expect(restOverdue(l)).toBe(true);
  });
  it('light but steady training never makes a rest week overdue', () => {
    const light = lastRestWeek(steady(0, [220, 240, 230, 250, 240, 230, 220, 250, 240, 230]), asOf);
    expect(light.week).toBeNull();
    expect(light.avgSince).toBeLessThan(300);
    expect(restOverdue(light)).toBe(false);
  });
  it('a week of time off counts, and a rider who isn’t training isn’t overdue', () => {
    const off = lastRestWeek(steady(8, [40, 450, 450]), asOf);
    expect(off).toMatchObject({ weeksAgo: 3, tss: 40, inactive: false });
    // a light week that the rest rule can't judge (too little training before it) still counts as a break
    expect(lastRestWeek(steady(0, [100, 100, 100, 100, 450, 450]), asOf)).toMatchObject({ kind: 'break', weeksAgo: 3 });
    expect(restOverdue(off)).toBe(false);
    const idle = lastRestWeek(steady(8, [0, 0, 0]), asOf);
    expect(idle.inactive).toBe(true);
    expect(restOverdue(idle)).toBe(false);
  });
  it('one very light week after normal training is a rest week, not "not training lately"', () => {
    const rest = lastRestWeek(steady(8, [100]), asOf);
    expect(rest).toMatchObject({ kind: 'rest', weeksAgo: 1, inactive: false });
    const daily = lastRestFromActivities(history(asOf, [[ride('1', 60), ride('4', 41)]]), asOf);
    expect(daily).toMatchObject({ kind: 'rest', inactive: false });
    // two light weeks in a row is
    expect(lastRestWeek(steady(8, [100, 60]), asOf).inactive).toBe(true);
    expect(lastRestFromActivities(history(asOf, [[ride('1', 60)], [ride('4', 41)]]), asOf).inactive).toBe(true);
  });
});

describe('a rest week doesn’t have to be a calendar week', () => {
  const asOf = '2026-12-01';
  // easy from Thursday to the next Wednesday: neither Monday–Sunday week is light enough on its own
  const normal = (m: string) => [ride(addDays(m, 1), 100, 0.9), ride(addDays(m, 3), 90, 0.88), ride(addDays(m, 5), 150), ride(addDays(m, 6), 110)];
  const cur = mondayOf(asOf);
  const acts: Activity[] = [];
  for (let k = 9; k >= 4; k--) acts.push(...normal(addDays(cur, -7 * k)));
  const w3 = addDays(cur, -21);
  const w2 = addDays(cur, -14);
  acts.push(ride(addDays(w3, 0), 110, 0.9), ride(addDays(w3, 1), 120, 0.88), ride(addDays(w3, 2), 100), ride(addDays(w3, 4), 40), ride(addDays(w3, 6), 40));
  acts.push(ride(addDays(w2, 1), 40), ride(addDays(w2, 3), 150, 0.9), ride(addDays(w2, 5), 150), ride(addDays(w2, 6), 110));
  acts.push(...normal(addDays(cur, -7)));
  it('finds the rest across the two weeks', () => {
    const calendar = lastRestWeek(
      [9, 8, 7, 6, 5, 4, 3, 2, 1].map((k) => {
        const m = addDays(cur, -7 * k);
        const wk = acts.filter((a) => a.date >= m && a.date <= addDays(m, 6));
        return { week: m, load: wk.reduce((s, a) => s + (a.tss ?? 0), 0), hard: wk.filter((a) => (a.intensity ?? 0) >= 0.85).length };
      }),
      asOf,
    );
    expect(calendar.kind).toBeNull(); // Monday–Sunday weeks miss it
    const l = lastRestFromActivities(acts, asOf);
    expect(l.kind).toBe('rest');
    expect(l.week! > w3 && l.week! < w2).toBe(true);
    expect(l.end! > w2).toBe(true);
    expect(restOverdue(l)).toBe(false);
  });
  it('the plan counts it, so the loading cycle restarts from it', () => {
    const d = detectRestWeeks(acts, asOf);
    expect(d).toHaveLength(1);
    expect(d[0].from! > w3 && d[0].to! > w2).toBe(true);
    const macro = buildMacroPlan({ ...defaultGoal(asOf), planStart: addDays(cur, -63), eventDate: '2027-06-01' } as never, [], asOf, acts);
    const w = macro.weeks.find((x) => x.start === d[0].start);
    expect(w?.detectedRest).toBeTruthy();
    expect(w?.weekType).toBe('recovery');
  });
});
