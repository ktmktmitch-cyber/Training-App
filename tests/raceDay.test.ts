import { describe, expect, it } from 'vitest';
import { fuelTargets, fuelingFor } from '../src/engine/fueling';
import { formOn, pastRaces, raceActivity, raceDayTimeline, stepTime } from '../src/engine/raceDay';
import type { Activity, CalendarEvent, GoalSettings, PlannedWorkout } from '../src/engine/types';
import { defaultGoal } from '../src/lib/defaults';

describe('fueling targets', () => {
  it('scales with length and intensity', () => {
    expect(fuelTargets({ durationMin: 45, intensity: 'easy', category: 'endurance' }).carbsPerHour).toEqual([0, 0]);
    const long = fuelTargets({ durationMin: 140, intensity: 'hard', category: 'sweetspot' });
    expect(long).toEqual({ carbsPerHour: [60, 90], totalCarbs: [120, 180], bottles: 2 });
    expect(fuelingFor({ durationMin: 140, intensity: 'hard', category: 'sweetspot' } as PlannedWorkout, 70)).toMatch(/^60-90 g carbs\/h · 120-180 g total · 2 bottles/);
  });
});

describe('race day', () => {
  it('short races get a full warm-up finishing ~12 min before the start; times follow the start time', () => {
    const t = raceDayTimeline(20, 70);
    const wu = t.find((s) => s.title.startsWith('Warm-up'))!;
    expect(wu.offset).toBe(-50);
    expect(t.find((s) => s.title === 'Pre-race meal')!.detail).toMatch(/~140 g carbs/);
    expect(stepTime('09:30', -50)).toBe('08:40');
    expect(raceDayTimeline(180, null).find((s) => s.title.startsWith('Warm-up'))!.title).toMatch(/10–15 min/);
  });
  it('lists past races from the app and the calendar, once each, newest first', () => {
    const goal = { ...defaultGoal('2026-12-12'), eventType: 'fitness', races: [{ id: 'a', name: 'Quals', date: '2026-11-20', priority: 'B', durationMin: 3 }, { id: 'b', name: 'Later', date: '2027-01-01', priority: 'A', durationMin: 60 }] } as GoalSettings;
    const ev = [{ id: '1', date: '2026-12-05', category: 'RACE_C', name: 'Crit' } as CalendarEvent];
    expect(pastRaces(goal, ev, '2026-12-12').map((r) => r.name)).toEqual(['Crit', 'Quals']);
  });
  it('finds the race ride and the form going in', () => {
    const acts = [{ id: 'x', date: '2026-12-05', isRide: true, name: 'Warm up', tss: 20 }, { id: 'y', date: '2026-12-05', isRide: true, name: 'Morning Ride', tss: 60 }] as Activity[];
    expect(raceActivity('2026-12-05', 'Downtown Crit', acts)!.id).toBe('y');
    expect(formOn('2026-12-05', [{ date: '2026-12-04', ctl: 50, atl: 45 } as never])).toEqual({ fitness: 50, form: 5 });
  });
});
