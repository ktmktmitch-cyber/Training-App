import { describe, expect, it } from 'vitest';
import { applyGoalPace } from '../src/engine/multisport';
import { checkGoalTime, fmtClock, goalRacePace, parseClock, predictRunSec, thresholdForRun } from '../src/engine/goalTime';
import { getTemplate } from '../src/engine/workouts';
import { instantiate } from '../src/engine/planner';
import type { GoalSettings } from '../src/engine/types';

const goal = (patch: Partial<GoalSettings>): GoalSettings =>
  ({ eventName: 'Race', eventDate: '2027-04-18', eventType: 'run_half', eventDurationHours: 1.75, model: 'auto', intensity: 'auto', loadPattern: 'auto', typicalWeeklyHours: 6, planStart: null, useCalendarRaces: false, ...patch }) as GoalSettings;
const base = { runThresholdMps: 1000 / 270, swimCssMps: 100 / 105, activities: [], asOf: '2026-12-31' }; // 4:30/km, 1:45/100 m

describe('goal time parsing', () => {
  it('reads common time formats', () => {
    expect(parseClock('1:45:00')).toBe(6300);
    expect(parseClock('48:10')).toBe(2890);
    expect(parseClock('2h30')).toBe(9000);
    expect(parseClock('90')).toBe(5400);
    expect(parseClock('abc')).toBeNull();
    expect(fmtClock(6300)).toBe('1:45:00');
    expect(fmtClock(2890)).toBe('48:10');
  });
});

describe('run predictions', () => {
  it('threshold pace predicts about a one-hour race and the inverse matches', () => {
    const thr = 1000 / 270;
    const kmInHour = (thr * 3600) / 1000;
    expect(predictRunSec(thr, kmInHour)).toBeCloseTo(3600, 0);
    const half = predictRunSec(thr, 21.0975);
    expect(half).toBeGreaterThan(5800); // 4:30 threshold → ~1:37–1:38 half
    expect(half).toBeLessThan(6000);
    expect(thresholdForRun(half, 21.0975)).toBeCloseTo(thr, 4);
  });

  it('says on track, close or behind', () => {
    expect(checkGoalTime({ ...base, goal: goal({ goalTime: { totalSec: 6300 } }) })!.status).toBe('on_track');
    expect(checkGoalTime({ ...base, goal: goal({ goalTime: { totalSec: 5750 } }) })!.status).toBe('close');
    const behind = checkGoalTime({ ...base, goal: goal({ goalTime: { totalSec: 5400 } }) })!;
    expect(behind.status).toBe('behind');
    expect(behind.legs[0].line).toMatch(/needs a threshold pace of about/);
  });

  it('no threshold pace: asks for it instead of guessing', () => {
    const c = checkGoalTime({ ...base, runThresholdMps: null, goal: goal({ goalTime: { totalSec: 6300 } }) })!;
    expect(c.status).toBe('unknown');
    expect(c.legs[0].line).toMatch(/threshold run pace/);
  });

  it('no goal time: nothing to show', () => {
    expect(checkGoalTime({ ...base, goal: goal({}) })).toBeNull();
    expect(checkGoalTime({ ...base, goal: goal({ eventType: 'fitness', goalTime: { totalSec: 100 } }) })).toBeNull();
  });
});

describe('bike goals', () => {
  it('give the average speed needed, no prediction', () => {
    const c = checkGoalTime({ ...base, goal: goal({ eventType: 'gran_fondo', goalTime: { totalSec: 4 * 3600, distanceKm: 120 } }) })!;
    expect(c.status).toBe('unknown');
    expect(c.legs[0].goalPace).toBe('30.0 km/h');
  });
});

describe('triathlon', () => {
  it('splits add up to the total and each leg is checked', () => {
    const c = checkGoalTime({ ...base, goal: goal({ eventType: 'tri_olympic', goalTime: { splits: { swim: 1700, t1: 120, bike: 4200, t2: 60, run: 3000 } } }) })!;
    expect(c.totalSec).toBe(1700 + 120 + 4200 + 60 + 3000);
    expect(c.legs.map((l) => l.leg)).toEqual(['swim', 'bike', 'run']);
    expect(c.legs[0].status).not.toBe('unknown');
    expect(c.legs[2].status).not.toBe('unknown');
  });

  it('total only: works out the bike split left after your predicted swim and run', () => {
    const c = checkGoalTime({ ...base, goal: goal({ eventType: 'tri_olympic', goalTime: { totalSec: 2.5 * 3600 } }) })!;
    const bike = c.legs.find((l) => l.leg === 'bike')!;
    expect(bike.goalSec).toBeGreaterThan(3600);
    expect(bike.line).toMatch(/the bike needs about/);
  });

  it('flags splits that don’t match the total', () => {
    const c = checkGoalTime({ ...base, goal: goal({ eventType: 'tri_sprint', goalTime: { totalSec: 3600, splits: { swim: 900, bike: 2400, run: 1500 } } }) })!;
    expect(c.notes.join(' ')).toMatch(/add up to/);
  });
});

describe('race-pace workouts follow the goal', () => {
  it('uses goal pace when it is within reach', () => {
    const gp = goalRacePace(goal({ goalTime: { totalSec: 6300 } }), base.runThresholdMps)!;
    expect(gp.pace).toBe('4:59/km');
    const t = getTemplate('run_racepace');
    const w = instantiate(t, 60, 1, 70, undefined, [], { sport: 'run' });
    const out = applyGoalPace(w, gp, 'run_half');
    const rp = out.blocks.find((b) => b.name === 'Race pace')!;
    expect(rp.steps[0].low).toBe(gp.pct - 1);
    expect(rp.steps[0].label).toMatch(/goal race pace 4:59/);
    expect(rp.steps[1].low).toBe(w.blocks.find((b) => b.name === 'Race pace')!.steps[1].low); // recovery unchanged
    expect(out.why.join(' ')).toMatch(/goal pace/);
  });

  it('steps toward a goal that is out of reach for now', () => {
    const gp = goalRacePace(goal({ goalTime: { totalSec: 5000 } }), base.runThresholdMps)!;
    expect(gp.note).toMatch(/a step toward your goal pace/);
  });

  it('leaves rides alone', () => {
    const w = instantiate(getTemplate('endurance'), 60, 0, 70, undefined, []);
    expect(applyGoalPace(w, { pct: 100, pace: '4:00/km', note: '' }, 'run_half')).toBe(w);
  });
});
