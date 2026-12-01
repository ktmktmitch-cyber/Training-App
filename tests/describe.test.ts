import { describe, expect, it } from 'vitest';
import { describeWorkout, parseDuration, parseTarget } from '../src/engine/describe';
import { totalSeconds } from '../src/engine/workouts';

const FTP = 300;
const work = (d: ReturnType<typeof describeWorkout>) => d.blocks.filter((b) => b.steps.some((s) => (s.low + s.high) / 2 >= 85));

describe('parseDuration', () => {
  it('reads common duration styles', () => {
    expect(parseDuration('10 min')).toBe(600);
    expect(parseDuration('90s')).toBe(90);
    expect(parseDuration('1h30')).toBe(5400);
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration("2'")).toBe(120);
    expect(parseDuration('1.5 h')).toBe(5400);
    expect(parseDuration('10m')).toBe(600);
    expect(parseDuration('fast')).toBeNull();
  });
});

describe('parseTarget', () => {
  it('reads percent, watts, zones and words', () => {
    expect(parseTarget('at 110%', FTP)).toMatchObject({ low: 110, high: 110 });
    expect(parseTarget('50-75%', FTP)).toMatchObject({ low: 50, high: 75 });
    expect(parseTarget('@ 300-330w', FTP)).toMatchObject({ low: 100, high: 110 });
    expect(parseTarget('zone 2', FTP)).toMatchObject({ low: 62, high: 72 });
    expect(parseTarget('sweet spot', FTP)).toMatchObject({ low: 88, high: 93 });
    expect(parseTarget('vo2', FTP)?.low).toBeGreaterThan(105);
  });
});

describe('describeWorkout', () => {
  it('warm-up, repeats with rest, cool-down', () => {
    const d = describeWorkout('15 min warm up, 5x4min at 110% with 3 min rest, 10 min cool down', FTP);
    expect(d.blocks).toHaveLength(3);
    expect(d.blocks[0].steps[0].durationSec).toBe(900);
    expect(d.blocks[1]).toMatchObject({ reps: 5 });
    expect(d.blocks[1].steps[0]).toMatchObject({ durationSec: 240, low: 110, high: 110 });
    expect(d.blocks[1].steps[1].durationSec).toBe(180);
    expect(d.blocks[2].steps[0].durationSec).toBe(600);
    expect(d.skipped).toEqual([]);
    expect(d.name).toMatch(/5×4 min/);
  });

  it('sweet spot with recovery written separately, adds warm-up and cool-down', () => {
    const d = describeWorkout('3x15 sweet spot, 5 min easy between', FTP);
    const ws = work(d);
    expect(ws).toHaveLength(1);
    expect(ws[0].reps).toBe(3);
    expect(ws[0].steps[0]).toMatchObject({ durationSec: 900, low: 88, high: 93 });
    expect(d.blocks[0].name).toBe('Warmup');
    expect(d.blocks[d.blocks.length - 1].name).toBe('Cooldown');
  });

  it('puts sprints inside a zone 2 ride and keeps the total', () => {
    const d = describeWorkout('90 min zone 2 with 6x10s sprints', FTP);
    expect(totalSeconds(d.blocks)).toBeGreaterThan(85 * 60);
    expect(totalSeconds(d.blocks)).toBeLessThan(95 * 60);
    const sprint = d.blocks.find((b) => b.reps === 6)!;
    expect(sprint.steps[0]).toMatchObject({ durationSec: 10 });
    expect(sprint.steps[0].low).toBeGreaterThanOrEqual(150);
    // steady before and after the sprints, no extra warm-up block for short sprints
    expect(d.blocks.indexOf(sprint)).toBeGreaterThan(0);
    expect(d.blocks.indexOf(sprint)).toBeLessThan(d.blocks.length - 1);
    expect(d.blocks.some((b) => b.name === 'Warmup')).toBe(false);
  });

  it('sets of 30/30s', () => {
    const d = describeWorkout('3 sets of 10 x 30/30 at 120%', FTP);
    const sets = d.blocks.filter((b) => b.reps === 10);
    expect(sets).toHaveLength(3);
    expect(sets[0].steps[0]).toMatchObject({ durationSec: 30, low: 120 });
    expect(sets[0].steps[1].durationSec).toBe(30);
    expect(d.blocks.some((b) => b.name === 'Between sets')).toBe(true);
  });

  it('2x20 threshold with nothing else assumes recovery and warm-up', () => {
    const d = describeWorkout('2x20 threshold', FTP);
    const ws = work(d);
    expect(ws[0]).toMatchObject({ reps: 2 });
    expect(ws[0].steps[0]).toMatchObject({ durationSec: 1200, low: 95, high: 100 });
    expect(d.assumed.join(' ')).toMatch(/easy between/);
    expect(d.assumed.join(' ')).toMatch(/warm-up/);
  });

  it('watts targets', () => {
    const d = describeWorkout('4x8 min @ 300-320w', FTP);
    expect(work(d)[0].steps[0]).toMatchObject({ durationSec: 480, low: 100, high: 107 });
  });

  it('over-unders', () => {
    const d = describeWorkout('3x12min over-unders', FTP);
    const ou = d.blocks.filter((b) => /Over-under/.test(b.name ?? ''));
    expect(ou).toHaveLength(3);
    expect(ou[0].reps).toBe(4);
    expect(ou[0].steps.map((s) => s.label)).toEqual(['Under', 'Over']);
  });

  it('run with strides', () => {
    const d = describeWorkout('easy 45 min run with 6 strides', FTP);
    expect(d.sport).toBe('run');
    expect(d.blocks.some((b) => b.name === 'Strides' && b.reps === 6)).toBe(true);
    expect(totalSeconds(d.blocks)).toBeLessThan(50 * 60);
  });

  it('intervals.icu-style lines', () => {
    const d = describeWorkout('- 10m 50-75%\n- 3x5m 105%, 3m 55%\n- 10m 50%', FTP);
    expect(d.blocks[0].steps[0]).toMatchObject({ durationSec: 600, low: 50, high: 75 });
    expect(d.blocks.some((b) => b.reps === 3 && b.steps[0].low === 105)).toBe(true);
  });

  it('reports what it could not read', () => {
    const d = describeWorkout('20 min tempo, do something fun', FTP);
    expect(d.blocks[0].steps[0]).toMatchObject({ durationSec: 1200, low: 78 });
    expect(d.skipped).toEqual(['do something fun']);
  });
});

describe('describeWorkout extras', () => {
  it('swims in metres become time', () => {
    const d = describeWorkout('swim 400 easy, 8x50 hard with 15s rest', 300);
    expect(d.sport).toBe('swim');
    expect(d.skipped).toEqual([]);
    const reps = d.blocks.find((b) => b.reps === 8)!;
    expect(reps.steps[0].durationSec).toBe(55);
    expect(reps.steps[1].durationSec).toBe(15);
    expect(d.assumed.join(' ')).toMatch(/per 100 m/);
  });
  it('ramps', () => {
    const d = describeWorkout('20 min ramp from 60 to 90%', 300);
    expect(d.blocks[0].steps[0]).toMatchObject({ low: 60, high: 90, ramp: true });
  });
  it('recovery on its own line sets the repeat recovery', () => {
    const d = describeWorkout('3x15 sweet spot, 5 min easy between', 300);
    expect(d.blocks.find((b) => b.reps === 3)!.steps[1].durationSec).toBe(300);
    expect(d.assumed.join(' ')).not.toMatch(/between efforts/);
  });
});

describe('pasted text without line breaks', () => {
  const pasted = '6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%) \t   2 mins rest 6 mins recovery 3x\t   4 mins z4-5 (100%) \t   2 mins rest \t   10 mins cool down';
  const lines = `6x4\n10 mins warm up\n3x 4 mins z4-5 (100%)\n2 mins rest\n6 mins recovery\n3x 4 mins z4-5 (100%)\n2 mins rest\n10 mins cool down`;
  for (const [label, text] of [['run-on (tabs)', pasted], ['line by line', lines]]) {
    it(`two sets of 3x4 with a 6 min recovery — ${label}`, () => {
      const d = describeWorkout(text, 290);
      expect(d.name).toBe('6×4');
      expect(d.skipped).toEqual([]);
      const shape = d.blocks.map((b) => `${b.reps}x${b.steps.map((s) => `${s.durationSec}@${s.low}`).join('/')}`);
      expect(shape).toEqual(['1x600@50', '3x240@100/120@50', '1x360@45', '3x240@100/120@50', '1x600@45']);
      expect(totalSeconds(d.blocks)).toBe(62 * 60);
    });
  }
  it('splits a run-on line at each new item but keeps "with 3 min rest" together', () => {
    const d = describeWorkout('15 min warm up 5x4min at 110% with 3 min rest 10 min cool down', 300);
    expect(d.blocks.map((b) => b.reps)).toEqual([1, 5, 1]);
    expect(d.blocks[1].steps[1].durationSec).toBe(180);
    expect(d.assumed).toEqual([]);
  });
  it('zone ranges', () => {
    const d = describeWorkout('10 min easy 20 min z4-5 10 min easy', 300);
    expect(d.blocks[1].steps[0]).toMatchObject({ durationSec: 1200, low: 95, high: 118 });
  });
});
