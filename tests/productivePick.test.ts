import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import { buildMacroPlan } from '../src/engine/periodization';
import { planWeek, type PlanInput } from '../src/engine/planner';
import { PROG_ZONES, type Progression } from '../src/engine/progression';
import { assessReadiness } from '../src/engine/readiness';
import { computeTrends } from '../src/engine/trends';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

describe('rotation picks productive sessions', () => {
  it('a strong sweet-spot rider never gets a session that tops out at “recovery” or “achievable”', () => {
    const progression = Object.fromEntries(PROG_ZONES.map((z) => [z, { level: z === 'sweetspot' || z === 'tempo' ? 7.5 : 5, date: '2026-11-01', source: 'history' }])) as Progression;
    const labels: string[] = [];
    for (let w = 0; w < 6; w++) {
      const asOf = addDays('2026-11-02', w * 7); // Mondays
      const demo = demoData(asOf);
      const g = { ...defaultGoal(asOf), eventType: 'crit' as const, eventDate: '2027-04-24', eventDurationHours: 1, intensity: 'sweetspot' as const, planStart: '2026-09-01' };
      const input: PlanInput = {
        startDate: asOf, asOf,
        week: { startDate: asOf, hours: 12, days: {} },
        goal: g, macro: buildMacroPlan(g, demo.events, asOf), prefs: DEFAULT_PREFS, strength: DEFAULT_STRENGTH,
        readiness: { ...assessReadiness(demo.wellness, asOf), status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0 },
        trends: computeTrends(demo.activities, demo.wellness, asOf), profile: demo.profile, events: [], progression,
      };
      for (const d of planWeek(input).days) {
        const r = d.ride;
        if (r?.key && r.progression?.difficulty) labels.push(`${asOf} ${r.name}: ${r.progression.difficulty}`);
      }
    }
    expect(labels.length).toBeGreaterThan(4);
    expect(labels.filter((l) => /recovery|achievable/.test(l))).toEqual([]);
  });
});
