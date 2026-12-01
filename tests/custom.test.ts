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

describe('one-off workouts (made from a description)', () => {
  const b: Block[] = [{ reps: 3, steps: [{ durationSec: 600, low: 90, high: 95 }, { durationSec: 300, low: 50, high: 55 }] }];
  it('open and schedule like library workouts but are not listed', async () => {
    const { staleOneOffs } = await import('../src/engine/custom');
    registerCustomWorkouts([{ id: 'custom-once', name: 'Once', sport: 'ride', blocks: b, updatedAt: 0, oneOff: true }, { id: 'custom-keep', name: 'Keep', sport: 'ride', blocks: b, updatedAt: 0 }]);
    expect(WORKOUT_BY_ID['custom-once']).toBeTruthy();
    expect(ALL_WORKOUTS.some((t) => t.id === 'custom-once')).toBe(false);
    expect(ALL_WORKOUTS.some((t) => t.id === 'custom-keep')).toBe(true);
    const list = [
      { id: 'custom-once', name: 'Once', sport: 'ride' as const, blocks: b, updatedAt: 0, oneOff: true },
      { id: 'custom-used', name: 'Used', sport: 'ride' as const, blocks: b, updatedAt: 0, oneOff: true },
      { id: 'custom-new', name: 'New', sport: 'ride' as const, blocks: b, updatedAt: Date.now(), oneOff: true },
      { id: 'custom-keep', name: 'Keep', sport: 'ride' as const, blocks: b, updatedAt: 0 },
    ];
    expect(staleOneOffs(list, { '2026-12-05': { workoutId: 'custom-used' }, '2026-11-01': { workoutId: 'custom-once' } }, '2026-12-01')).toEqual(['custom-once']);
    registerCustomWorkouts([]);
  });
});

import { DIFFICULTY_DESC, type Progression } from '../src/engine/progression';
import { blocksZoneLevel } from '../src/engine/custom';
describe('custom workouts get a level and a difficulty rating', () => {
  const thr: Block[] = [
    { name: 'Warmup', reps: 1, steps: [{ durationSec: 600, low: 50, high: 72, ramp: true }] },
    { reps: 6, steps: [{ durationSec: 300, low: 95, high: 103 }, { durationSec: 180, low: 45, high: 55 }] },
    { name: 'Cooldown', reps: 1, steps: [{ durationSec: 600, low: 45, high: 55 }] },
  ];
  const prog = (thrLevel: number) => ({ endurance: { level: 5, date: null, source: 'history' }, tempo: { level: 4, date: null, source: 'history' }, sweetspot: { level: 4, date: null, source: 'history' }, threshold: { level: thrLevel, date: null, source: 'history' }, vo2max: { level: 3, date: null, source: 'history' }, anaerobic: { level: 3, date: null, source: 'history' } }) as Progression;
  it('a custom threshold workout is rated against your threshold level', () => {
    registerCustomWorkouts([{ id: 'custom-thr', name: '6×5', sport: 'ride', blocks: thr, updatedAt: 0 }]);
    const zl = blocksZoneLevel(thr)!;
    expect(zl.zone).toBe('threshold');
    const easyForMe = instantiate(WORKOUT_BY_ID['custom-thr'], 70, 0, null, prog(zl.level + 3), []);
    expect(easyForMe.progression?.difficulty).toBe('recovery');
    const atLevel = instantiate(WORKOUT_BY_ID['custom-thr'], 70, 0, null, prog(zl.level), []);
    expect(atLevel.progression?.difficulty).toBe('productive');
    expect(atLevel.why.join(' ')).toContain(DIFFICULTY_DESC.productive);
    const hard = instantiate(WORKOUT_BY_ID['custom-thr'], 70, 0, null, prog(zl.level - 1.5), []);
    expect(hard.progression?.difficulty).toBe('stretch');
    registerCustomWorkouts([]);
  });
  it('easy rides and runs get no rating', () => {
    expect(blocksZoneLevel([{ reps: 1, steps: [{ durationSec: 3600, low: 62, high: 72 }] }])?.zone ?? 'endurance').toBe('endurance');
  });
});
