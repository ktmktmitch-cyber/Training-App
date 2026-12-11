import { describe, expect, it } from 'vitest';
import { buildMacroPlan } from '../src/engine/periodization';
import { planWeek, type PlanInput } from '../src/engine/planner';
import { assessReadiness } from '../src/engine/readiness';
import { computeTrends } from '../src/engine/trends';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

describe('today’s kept workout', () => {
  it('plans the kept workout as the day’s plan (not “your pick”), with the rest of the week around it', () => {
    const asOf = '2026-12-10';
    const demo = demoData(asOf);
    const g = { ...defaultGoal(asOf), eventType: 'crit' as const, eventDate: '2027-04-24', eventDurationHours: 1 };
    const input: PlanInput = {
      startDate: asOf, asOf,
      week: { startDate: asOf, hours: 10, days: { [asOf]: { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'ss_micro', durationMin: 75, level: 3, locked: true } } } },
      goal: g, macro: buildMacroPlan(g, demo.events, asOf), prefs: DEFAULT_PREFS, strength: DEFAULT_STRENGTH,
      // red readiness would normally make today easy: the kept workout stays
      readiness: { ...assessReadiness(demo.wellness, asOf), status: 'red', volumeModifier: 0.7 },
      trends: computeTrends(demo.activities, demo.wellness, asOf), profile: demo.profile, events: [],
    };
    const r = planWeek(input).days[0].ride!;
    expect(r.templateId).toBe('ss_micro');
    expect(r.locked).toBe(true);
    expect(r.why[0]).toMatch(/stays as it was planned/);
  });
});
