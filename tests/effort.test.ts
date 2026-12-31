import { describe, expect, it } from 'vitest';
import { effortCap, goalFactor } from '../src/engine/effort';
import { checkGoalTime, logPrediction, progressRate } from '../src/engine/goalTime';
import { buildMacroPlan, resolveGoalDate } from '../src/engine/periodization';
import type { GoalSettings } from '../src/engine/types';

const goal = (o: Partial<GoalSettings> = {}): GoalSettings =>
  ({ eventName: '', eventDate: '2027-04-18', eventType: 'run_half', eventDurationHours: 1.75, typicalWeeklyHours: 8, ...o }) as GoalSettings;
const asOf = '2026-12-31';
const thr = 1000 / 270; // 4:30/km threshold → predicts a half around 1:37:30

describe('maintain fitness', () => {
  it('caps at ~40% of recent hours, never under 2 h', () => {
    expect(effortCap(goal({ eventType: 'maintain' }), { recentWeeklyHours: 10 })?.hours).toBe(4);
    expect(effortCap(goal({ eventType: 'maintain' }), { recentWeeklyHours: 3 })?.hours).toBe(2);
    expect(effortCap(goal({ eventType: 'maintain', typicalWeeklyHours: 7.5 }), { recentWeeklyHours: null })?.hours).toBe(3);
  });
  it('ignores races and builds the same steady week with no recovery weeks', () => {
    const g = goal({ eventType: 'maintain' });
    expect(resolveGoalDate(g, [], asOf).date).toBeNull();
    const m = buildMacroPlan(g, [], asOf);
    const next = m.weeks.slice(0, 12);
    expect(next.every((w) => w.phase === 'maintain')).toBe(true);
    expect(next.every((w) => w.weekType === 'load' && w.loadStep === 2 && w.volumeFactor === 1)).toBe(true);
  });
});

describe('minimum effort', () => {
  it('only applies when chosen', () => {
    expect(effortCap(goal(), { recentWeeklyHours: 8 })).toBeNull();
    expect(effortCap(goal({ approach: 'minimum' }), { recentWeeklyHours: 8 })?.hours).toBe(4.5);
  });
  it('trims when on track and adds when behind', () => {
    const ahead = checkGoalTime({ goal: goal({ approach: 'minimum', goalTime: { totalSec: 6600 } }), runThresholdMps: thr, swimCssMps: null, activities: [], asOf });
    const behind = checkGoalTime({ goal: goal({ approach: 'minimum', goalTime: { totalSec: 5400 } }), runThresholdMps: thr, swimCssMps: null, activities: [], asOf });
    const base = effortCap(goal({ approach: 'minimum' }), { recentWeeklyHours: 8 })!.hours;
    expect(effortCap(goal({ approach: 'minimum' }), { recentWeeklyHours: 8, check: ahead })!.hours).toBeLessThan(base);
    expect(effortCap(goal({ approach: 'minimum' }), { recentWeeklyHours: 8, check: behind })!.hours).toBeGreaterThan(base);
  });
  it('follows how fast you are improving', () => {
    // 1:37:30 predicted, goal 1:33 → ~4.8% to find over 15 weeks ≈ 0.3% a week
    const g = (pts: { date: string; sec: number }[]) => goal({ approach: 'minimum', goalTime: { totalSec: 5580 }, goalLog: { event: 'run_half', points: pts } });
    const chk = (pts: { date: string; sec: number }[]) => checkGoalTime({ goal: g(pts), runThresholdMps: thr, swimCssMps: null, activities: [], asOf })!;
    const fast = chk([{ date: '2026-11-19', sec: 6100 }, { date: '2026-12-31', sec: 5855 }]); // ~0.7%/week
    const slow = chk([{ date: '2026-11-19', sec: 5870 }, { date: '2026-12-31', sec: 5855 }]); // ~0.04%/week
    expect(fast.progress!.perWeek).toBeGreaterThan(fast.neededPerWeek!);
    expect(slow.progress!.perWeek).toBeLessThan(slow.neededPerWeek!);
    expect(goalFactor(fast).factor).toBeLessThan(1);
    expect(goalFactor(slow).factor).toBeGreaterThan(goalFactor(fast).factor);
    expect(slow.notes.join(' ')).toMatch(/more slowly than the goal needs/);
  });
});

describe('prediction log', () => {
  it('saves at most one point every 6 days and restarts on a new event', () => {
    const a = logPrediction(null, 'run_half', 6000, '2026-12-01')!;
    expect(logPrediction(a, 'run_half', 5990, '2026-12-04')).toBeNull();
    const b = logPrediction(a, 'run_half', 5950, '2026-12-08')!;
    expect(b.points).toHaveLength(2);
    expect(logPrediction(b, 'run_10k', 2700, '2026-12-09')!.points).toHaveLength(1);
  });
  it('needs 3+ weeks of history for a rate', () => {
    expect(progressRate([{ date: '2026-12-20', sec: 6000 }, { date: '2026-12-31', sec: 5900 }], asOf)).toBeNull();
    expect(progressRate([{ date: '2026-12-01', sec: 6000 }, { date: '2026-12-31', sec: 5900 }], asOf)?.weeks).toBe(4);
  });
});
