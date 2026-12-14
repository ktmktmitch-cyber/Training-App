import { describe, expect, it } from 'vitest';
import { describeWeek } from '../src/engine/describeWeek';
import type { Block } from '../src/engine/types';

const steps = (bs: Block[]) => bs.flatMap((b) => Array.from({ length: b.reps }, () => b.steps.map((s) => `${s.durationSec / 60}@${s.low}`)).flat());

// a week pasted with its line breaks lost, short day names mid-line, headings before the sessions and a group's version after
const WEEK = `M- off Tu- 4x15 Z3 (surges for vets) 10 WU 4x12 mins z3 \t5 mins rest 10 CD  We- 1 hr 
Th- 6x4 mins @100% (z4-5) 10 WU 3x4 w 3 mins rest in between  5 mins rest 3x4 w 3 mins rest in between 10CD note: 3,2,3,2,3,5,3,2,3,2,3, 
 Fr- 1 hr  Sat- 3 hrs w/ Sam Sun- 3 hrs w/ Sam  ——————————— Tuesday for vets:  10 WU 4x12 mins z3 \t:30 z6 \t4:30 z2/3 5 mins z1/rest 10 CD`;

describe('a coach’s pasted week', () => {
  const w = describeWeek(WEEK, 280);
  const day = (n: number) => w.days.find((d) => d.dow === n)!;
  it('finds every day, including mid-line “Tu-” and “We-”', () => {
    expect(w.days.map((d) => d.dow)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(day(0).rest).toBe(true);
    expect(day(2).workout!.name).toBe('1h Endurance');
    expect(day(6).workout!.name).toBe('3h Endurance');
  });
  it('a heading before the warm-up isn’t extra intervals; the written session is', () => {
    expect(day(1).workout!.name).toBe('4×12 min Z3');
    expect(steps(day(1).workout!.blocks)).toEqual(['10@50', '12@78', '5@50', '12@78', '5@50', '12@78', '5@50', '12@78', '10@45']);
  });
  it('two sets with their rest between, the heading’s intensity, the note ignored', () => {
    expect(day(3).workout!.name).toBe('6×4 min @ 100%');
    expect(steps(day(3).workout!.blocks)).toEqual(['10@50', '4@100', '3@50', '4@100', '3@50', '4@100', '5@50', '4@100', '3@50', '4@100', '3@50', '4@100', '10@45']);
  });
  it('“Tuesday for vets:” is Tuesday’s version for the vets, with surges inside each 12 min', () => {
    const v = day(1).variants[0];
    expect(v.names).toEqual(['Vets']);
    expect(v.workout.name).toBe('4×12 min Z3 with 30s Z6 surges');
    const s = steps(v.workout.blocks);
    expect(s.slice(0, 7)).toEqual(['10@50', '0.5@122', '4.5@70', '0.5@122', '4.5@70', '2@78', '5@45']);
    expect(s.filter((x) => x === '0.5@122')).toHaveLength(8);
    expect(day(6).text).not.toMatch(/vets/i);
  });
});
