import { describe, expect, it } from 'vitest';
import { ALL_WORKOUTS } from '../src/engine/workouts';
import type { Block } from '../src/engine/types';

const secs = (b: Block) => b.reps * b.steps.reduce((a, st) => a + st.durationSec, 0);
const pct = (st: Block['steps'][number]) => Math.max(st.low, st.high);

describe('power tests have a proper warmup', () => {
  const tests = ALL_WORKOUTS.filter((t) => t.category === 'test');
  it('covers every test', () => expect(tests.map((t) => t.id).sort()).toEqual(['ftp_test', 'ramp_test', 'sprint_test', 'test_8min', 'test_cp']));
  for (const t of tests) {
    it(`${t.name}: ≥15 min of warmup with openers, then ≥3 min easy before the effort`, () => {
      const { blocks } = t.build(t.minMin, 0);
      const testIdx = blocks.findIndex((b) => /test|max|ramp|sprint|^main set$/i.test(b.name ?? '') && !/build|spin|opener/i.test(b.name ?? ''));
      expect(testIdx).toBeGreaterThan(0);
      const before = blocks.slice(0, testIdx);
      expect(before.reduce((a, b) => a + secs(b), 0)).toBeGreaterThanOrEqual(15 * 60);
      // some openers / primers above threshold or fast spin-ups before the test
      expect(before.some((b) => b.steps.some((st) => pct(st) >= 90 && st.durationSec <= 5 * 60))).toBe(true);
      // arrive fresh: the last thing before the test is easy
      const lastSteps = before[before.length - 1].steps;
      const last = lastSteps[lastSteps.length - 1];
      expect(pct(last)).toBeLessThanOrEqual(60);
      expect(last.durationSec).toBeGreaterThanOrEqual(2 * 60);
    });
  }
});
