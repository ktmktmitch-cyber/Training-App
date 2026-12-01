import { describe, expect, it } from 'vitest';
import { cloneUnit, flatten, fromBlocks, type Unit } from '../src/engine/builderTree';
import { describeWorkout } from '../src/engine/describe';
import type { Block } from '../src/engine/types';

const st = (secs: number, low: number) => ({ durationSec: secs, low, high: low });
const b = (reps: number, ...steps: ReturnType<typeof st>[]): Block => ({ reps, steps });

describe('builder: nested repeat groups', () => {
  it('a group is written out its number of times (nesting inside nesting too)', () => {
    const inner: Unit = { kind: 'group', id: 'g2', reps: 2, units: [{ kind: 'block', id: 'a', block: b(1, st(60, 120)) }] };
    const tree: Unit[] = [
      { kind: 'block', id: 'w', block: b(1, st(600, 50)) },
      { kind: 'group', id: 'g', reps: 3, units: [{ kind: 'block', id: 'r', block: b(3, st(270, 70), st(30, 122)) }, { kind: 'block', id: 'e', block: b(1, st(300, 50)) }, inner] },
    ];
    const flat = flatten(tree);
    expect(flat).toHaveLength(1 + 3 * (2 + 2));
    expect(flat[1]).toMatchObject({ reps: 3 });
    expect(flat[2].steps[0].durationSec).toBe(300);
  });
  it('a written-out nested workout reopens as one repeat group', () => {
    const d = describeWorkout('15 minute warmup 3x (3x (4:30 z2-3 then 30s z6) 5 min reco) 10 min cool down', 290);
    const tree = fromBlocks(d.blocks);
    expect(tree.map((u) => u.kind)).toEqual(['block', 'group', 'block']);
    const g = tree[1] as Extract<Unit, { kind: 'group' }>;
    expect(g.reps).toBe(3);
    expect(g.units).toHaveLength(2);
    expect(flatten(tree)).toEqual(d.blocks);
  });
  it('plain workouts stay plain; copies get fresh ids', () => {
    const blocks = [b(1, st(600, 50)), b(5, st(240, 110), st(180, 50)), b(1, st(600, 45))];
    expect(fromBlocks(blocks).every((u) => u.kind === 'block')).toBe(true);
    const u = fromBlocks(blocks)[1];
    const c = cloneUnit(u);
    expect(c.id).not.toBe(u.id);
    expect(flatten([c])).toEqual(flatten([u]));
  });
});
