import { describe, expect, it } from 'vitest';
import { classify, customTemplate, registerCustomWorkouts } from '../src/engine/custom';
import { instantiate } from '../src/engine/planner';
import { ALL_WORKOUTS, WORKOUT_BY_ID } from '../src/engine/workouts';
import type { Block } from '../src/engine/types';

const s = (min: number, low: number, high = low) => ({ durationSec: min * 60, low, high });
const vo2: Block[] = [{ reps: 1, steps: [s(10, 50, 70)] }, { reps: 5, steps: [s(4, 110, 118), s(3, 50)] }, { reps: 1, steps: [s(10, 50)] }];

describe('custom workouts', () => {
  it('classifies what you built', () => {
    expect(classify(vo2).category).toBe('vo2max');
    expect(classify([{ reps: 2, steps: [s(20, 88, 93), s(5, 50)] }]).category).toBe('sweetspot');
    expect(classify([{ reps: 1, steps: [s(120, 65, 72)] }]).category).toBe('endurance');
    expect(classify([{ reps: 6, steps: [{ durationSec: 12, low: 180, high: 220 }, s(5, 50)] }]).category).toBe('sprint');
  });
  it('becomes a library workout you can use anywhere, and is replaced cleanly', () => {
    const base = ALL_WORKOUTS.length;
    registerCustomWorkouts([{ id: 'custom-a', name: 'My VO2', sport: 'ride', blocks: vo2, updatedAt: 1 }]);
    expect(ALL_WORKOUTS.length).toBe(base + 1);
    const t = WORKOUT_BY_ID['custom-a'];
    expect(t.name).toBe('My VO2');
    const w = instantiate(t, 90, 0, null, undefined, []);
    expect(w.durationMin).toBe(55);
    expect(w.blocks).toEqual(vo2);
    registerCustomWorkouts([]);
    expect(WORKOUT_BY_ID['custom-a']).toBeUndefined();
    expect(ALL_WORKOUTS.length).toBe(base);
  });
  it('keeps the sport', () => {
    expect(customTemplate({ id: 'custom-r', name: 'Run', sport: 'run', blocks: vo2, updatedAt: 1 }).sport).toBe('run');
  });
});
