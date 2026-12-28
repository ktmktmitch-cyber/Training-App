import { describe, expect, it } from 'vitest';
import { customTemplate, registerCustomWorkouts } from '../src/engine/custom';
import { addDays } from '../src/engine/dates';
import { describeWorkout } from '../src/engine/describe';
import { buildMacroPlan } from '../src/engine/periodization';
import { instantiate, planWeek, workoutAlternatives, type PlanInput } from '../src/engine/planner';
import { assessReadiness } from '../src/engine/readiness';
import { atLength, resizeBlocks } from '../src/engine/resize';
import { computeTrends } from '../src/engine/trends';
import type { CheckIn, DayConfig } from '../src/engine/types';
import { totalSeconds, WORKOUTS } from '../src/engine/workouts';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

const written = (text: string) => {
  const d = describeWorkout(text, 265);
  return { id: 'custom-t', name: d.name, sport: d.sport, blocks: d.blocks, updatedAt: 0, oneOff: true };
};
const at = (text: string, min: number) => instantiate(atLength(customTemplate(written(text)), min), min, 0, null, undefined, []);
const FOUR_BY_EIGHT = '15 min warm up, 4x8 min threshold with 4 min rest, 10 min cool down';

function input(asOf: string, day: DayConfig | null = null, feel: CheckIn['feel'] | null = null): PlanInput {
  const demo = demoData(asOf);
  const g = defaultGoal(asOf);
  const checkIn = feel ? { date: asOf, feel } : null;
  return {
    startDate: asOf, asOf, week: { startDate: asOf, hours: 9, days: day ? { [asOf]: day } : {} },
    goal: g, macro: buildMacroPlan(g, demo.events, asOf), prefs: DEFAULT_PREFS, strength: DEFAULT_STRENGTH,
    readiness: assessReadiness(demo.wellness, asOf, { checkIn }), trends: computeTrends(demo.activities, demo.wellness, asOf), profile: demo.profile, events: demo.events,
  };
}
const pin = (workoutId: string, durationMin: number, exact?: boolean): DayConfig => ({ status: 'pinned', maxMinutes: null, pinned: { workoutId, durationMin, level: 0, ...(exact ? { exact } : {}) } });

describe('fitting a workout to a length', () => {
  it('hits the length you set, shorter or longer, for anything you write', () => {
    for (const text of [FOUR_BY_EIGHT, '3x15 sweet spot', '90 min zone 2', '90 min zone 2 with 6x10s sprints', '45 min tempo', '3 sets of 10 x 30/30 with 5 min between sets', '3x12min over-unders', '3x (3x (4:30 z2-3 then 30s z6) 5 min reco)'])
      for (const min of [20, 30, 45, 60, 75, 90, 120, 180]) {
        const w = at(text, min);
        expect(w.durationMin, `${text} at ${min}`).toBe(min);
        for (const b of w.blocks) {
          expect(b.reps).toBeGreaterThanOrEqual(1);
          for (const s of b.steps) expect(s.durationSec).toBeGreaterThanOrEqual(5);
        }
      }
  });
  it('shorter keeps the intervals until easy riding runs out, then drops repeats and renames', () => {
    expect(at(FOUR_BY_EIGHT, 60).name).toBe('4×8 min Threshold');
    expect(at(FOUR_BY_EIGHT, 45).name).toBe('2×8 min Threshold');
    expect(at('3x15 sweet spot', 45).name).toBe('2×10 min Sweet spot');
    expect(at('90 min zone 2', 60).name).toBe('1h Z2');
  });
  it('longer keeps the intervals and adds easy riding before the cool-down', () => {
    const w = at(FOUR_BY_EIGHT, 90);
    expect(w.name).toBe('4×8 min Threshold');
    expect(w.blocks[w.blocks.length - 2]).toMatchObject({ name: 'Endurance extension', steps: [{ low: 62, high: 72 }] });
    expect(w.blocks[w.blocks.length - 1].name).toBe('Cooldown');
  });
  it('leaves the original alone, so the full length can come back', () => {
    const c = written(FOUR_BY_EIGHT);
    const before = JSON.stringify(c.blocks);
    resizeBlocks(c.blocks, 45 * 60);
    expect(JSON.stringify(c.blocks)).toBe(before);
    expect(instantiate(customTemplate(c), 45, 0, null, undefined, []).blocks).toEqual(c.blocks);
  });
  it('labels the sets that are left', () => {
    const labels = [...new Set(at('3 sets of 10 x 30/30 with 5 min between sets', 45).blocks.map((b) => b.name))];
    expect(labels).toEqual(['Warmup', 'Set 1/3', 'Between sets', 'Set 2/3', 'Set 3/3', 'Cooldown']);
  });
  it('cuts every library workout to a short slot (tests keep their protocol)', () => {
    for (const t of WORKOUTS)
      for (let l = 0; l < t.levels; l++)
        for (const min of [30, 45, 60]) {
          const secs = totalSeconds(atLength(t, min).build(min, l).blocks);
          if (t.category === 'test') expect(atLength(t, min)).toBe(t);
          else expect(secs / 60, `${t.id} L${l} at ${min}`).toBeLessThanOrEqual(min + 1);
        }
  });
});

describe('“I have less time”', () => {
  const asOf = '2026-12-28';
  it('gives the 45 minutes you picked on a threshold day (it used to stay at 1h01)', () => {
    const r = planWeek(input(asOf, pin('threshold', 45, true))).days[0].ride!;
    expect(r.durationMin).toBe(45);
    expect(r.name).toBe('Threshold 2×8');
    expect(r.exact).toBe(true);
    expect(r.why.join(' ')).toContain('Cut to 45m');
  });
  it('Easier / Harder / Shorter afterwards stay inside that time', () => {
    const r = planWeek(input(asOf, pin('threshold', 45, true))).days[0].ride!;
    const alts = workoutAlternatives(r, undefined, 72);
    expect(alts.find((a) => a.label === 'Shorter')!.workout.durationMin).toBeLessThan(45);
    for (const a of alts) {
      expect(a.workout.durationMin, a.label).toBeLessThanOrEqual(/more$/.test(a.hint) ? 76 : 46);
      expect(a.exact).toBe(true);
    }
  });
  it('workouts picked before this keep the length they had', () => {
    expect(planWeek(input(asOf, pin('threshold', 45))).days[0].ride!.durationMin).toBe(61);
    registerCustomWorkouts([written(FOUR_BY_EIGHT)]);
    // the saved minutes of your own workout were never used, and can be out of date after an edit
    expect(planWeek(input(asOf, pin('custom-t', 90))).days[0].ride!.durationMin).toBe(69);
    expect(planWeek(input(asOf, pin('custom-t', 90, true))).days[0].ride!.durationMin).toBe(90);
    registerCustomWorkouts([]);
  });
});

describe('“Tired” and “Sore”', () => {
  it('never make today’s ride longer, on any day of the week and at any weekly hours', () => {
    for (const hours of [8, 12])
      for (let i = 0; i < 14; i++) {
        const asOf = addDays('2026-12-01', i);
        const min = (feel: CheckIn['feel'] | null) => {
          const x = input(asOf, null, feel);
          return planWeek({ ...x, week: { ...x.week, hours } }).days[0].ride?.durationMin ?? 0;
        };
        const usual = min(null);
        for (const feel of ['tired', 'sore'] as const) expect(min(feel), `${asOf} ${feel} at ${hours} h`).toBeLessThanOrEqual(usual);
      }
  });
});
