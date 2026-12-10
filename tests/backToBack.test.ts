import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import { buildMacroPlan } from '../src/engine/periodization';
import { isHard, planWeek, type PlanInput } from '../src/engine/planner';
import { assessReadiness } from '../src/engine/readiness';
import { computeTrends } from '../src/engine/trends';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

describe('no back-to-back quality days', () => {
  it('a fixed quality day is never followed by another (fewer sessions instead)', () => {
    const asOf = '2026-11-25'; // Wednesday
    const demo = demoData(asOf);
    const g = { ...defaultGoal(asOf), eventType: 'crit' as const, eventDate: '2027-04-24', eventDurationHours: 1, intensity: 'sweetspot' as const };
    for (const hours of [12, 18]) {
      const input: PlanInput = {
        startDate: asOf, asOf,
        week: { startDate: asOf, hours, days: {
          [asOf]: { status: 'off', maxMinutes: 30 },
          [addDays(asOf, 1)]: { status: 'pinned', maxMinutes: 120, pinned: { workoutId: 'sweetspot', durationMin: 120, level: 6 } },
          [addDays(asOf, 4)]: { status: 'available', maxMinutes: 150 },
          [addDays(asOf, 5)]: { status: 'available', maxMinutes: 90 },
          [addDays(asOf, 6)]: { status: 'off', maxMinutes: 120 },
        } },
        goal: g, macro: buildMacroPlan(g, demo.events, asOf), prefs: DEFAULT_PREFS, strength: DEFAULT_STRENGTH,
        readiness: { ...assessReadiness(demo.wellness, asOf), status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0 },
        trends: computeTrends(demo.activities, demo.wellness, asOf), profile: demo.profile, events: [],
      };
      const p = planWeek(input);
      for (let i = 1; i < 7; i++) expect(isHard(p.days[i].ride) && isHard(p.days[i - 1].ride)).toBe(false);
    }
  });
});
