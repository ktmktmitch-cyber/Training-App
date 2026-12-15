import { describe, expect, it } from 'vitest';
import { getTemplate, totalSeconds } from '../src/engine/workouts';

describe('steady Endurance cool-down', () => {
  const t = getTemplate('endurance');
  it('a short Zone 2 ride puts the cool-down time into Zone 2 and just ends', () => {
    const w = t.build(45, 0);
    expect(w.blocks.map((b) => b.name)).not.toContain('Cooldown');
    expect(totalSeconds(w.blocks)).toBe(45 * 60);
    expect(totalSeconds(w.blocks.filter((b) => b.name === 'Endurance'))).toBe(40 * 60);
  });
  it('a long ride keeps an easy finish', () => {
    const w = t.build(120, 0);
    expect(w.blocks.map((b) => b.name)).toContain('Cooldown');
    expect(totalSeconds(w.blocks)).toBe(120 * 60);
  });
});
