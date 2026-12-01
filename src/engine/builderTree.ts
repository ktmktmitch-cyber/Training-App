// The workout builder's structure: blocks (a few steps repeated N times) that can sit inside repeat groups,
// which can nest — e.g. 3 × [ 3 × (4:30 Z2-3 + 0:30 Z6), 5 min easy ]. Workouts are exported as plain
// blocks (what intervals.icu / Garmin take), so a group is written out its number of times when saving;
// the tree is kept alongside so the workout reopens nested.
import type { Block } from './types';

export type Unit = { kind: 'block'; id: string; block: Block } | { kind: 'group'; id: string; name?: string; reps: number; units: Unit[] };

export const uid = () => Math.random().toString(36).slice(2, 10);

/** The plain blocks a tree stands for (groups written out). */
export function flatten(units: Unit[]): Block[] {
  return units.flatMap((u) => (u.kind === 'block' ? [u.block] : Array.from({ length: Math.max(1, u.reps) }, () => flatten(u.units)).flat()));
}

const same = (a: Block, b: Block) => a.reps === b.reps && JSON.stringify(a.steps) === JSON.stringify(b.steps);

/**
 * Plain blocks → a tree, regrouping runs that repeat: [R, rest, R, rest, R, rest] → 3 × [R, rest]. Lets a
 * written-out workout (e.g. built from "3x (3x (…) 5 min reco)") reopen as the nested set it is.
 */
export function fromBlocks(blocks: Block[]): Unit[] {
  const out: Unit[] = [];
  let i = 0;
  while (i < blocks.length) {
    let best: { k: number; n: number } | null = null;
    for (let k = 2; k <= Math.floor((blocks.length - i) / 2); k++) {
      let n = 1;
      while (i + (n + 1) * k <= blocks.length && blocks.slice(i + n * k, i + (n + 1) * k).every((b, j) => same(b, blocks[i + j]))) n++;
      if (n >= 2 && (!best || n * k > best.n * best.k)) best = { k, n };
    }
    if (best) {
      out.push({ kind: 'group', id: uid(), name: 'Set', reps: best.n, units: blocks.slice(i, i + best.k).map((b) => ({ kind: 'block', id: uid(), block: structuredClone(b) })) });
      i += best.n * best.k;
    } else {
      out.push({ kind: 'block', id: uid(), block: structuredClone(blocks[i]) });
      i++;
    }
  }
  return out;
}

/** A deep copy with fresh ids (for paste / duplicate). */
export function cloneUnit(u: Unit): Unit {
  return u.kind === 'block' ? { kind: 'block', id: uid(), block: structuredClone(u.block) } : { ...u, id: uid(), units: u.units.map(cloneUnit) };
}
