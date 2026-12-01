import { describe, expect, it } from 'vitest';
import { describeWeek, looksLikeWeek } from '../src/engine/describeWeek';
import { matchRiders } from '../src/components/WeekFromText';
import { totalSeconds } from '../src/engine/workouts';

const WEEK = `Mon- Rest

Tues- 6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%) \t   2 mins rest 6 mins recovery 3x\t   4 mins z4-5 (100%) \t   2 mins rest \t   10 mins cool down 
Wed- 1 hr recovery 
Thurs: 6x5 \t15 mins warm up 
\t6x5 mins z4 (HR 165-175) \t\t3 mins recovery between each 5 min set \t10 mins cool down  Sat- 3x12  \t15 mins warm up \t3x12 Z3 (HR 155-165) \t\t5 mins Z1 recovery in between each 12 min set \t10 mins cool down  Vets, Kyle and Tin, 3x12\t
15 mins warm up 
3x\t4:30 z2-3 \t:30 z6 5 mins reco 3x\t4:30 z2-3 \t:30 z6 5 mins reco 3x\t4:30 z2-3 \t:30 z6 10 mins cool down`;

const shape = (bs: { reps: number; steps: { durationSec: number; low: number }[] }[]) => bs.map((b) => `${b.reps}x${b.steps.map((s) => `${s.durationSec}@${s.low}`).join('/')}`);

describe('describeWeek', () => {
  const w = describeWeek(WEEK, 290);
  const day = (dow: number) => w.days.find((d) => d.dow === dow)!;
  it('finds the days', () => {
    expect(looksLikeWeek(WEEK)).toBe(true);
    expect(looksLikeWeek('5x4min at 110%')).toBe(false);
    expect(w.days.map((d) => d.dow)).toEqual([0, 1, 2, 3, 5]);
    expect(day(0).rest).toBe(true);
  });
  it('Tuesday: two sets of 3x4', () => {
    expect(shape(day(1).workout!.blocks)).toEqual(['1x600@50', '2x240@100/120@50', '1x240@100', '1x360@45', '2x240@100/120@50', '1x240@100', '1x600@45']);
  });
  it('Wednesday: 1 hr recovery', () => {
    expect(day(2).workout!.name).toBe('1h Recovery');
    expect(totalSeconds(day(2).workout!.blocks)).toBe(3600);
  });
  it('Thursday: 6x5 at Z4 with HR in the step name, 3 min between', () => {
    const b = day(3).workout!.blocks;
    expect(shape(b)).toEqual(['1x900@50', '5x300@95/180@45', '1x300@95', '1x600@45']);
    expect(b[1].steps[0].label).toMatch(/HR 165-175/);
    expect(day(3).workout!.skipped).toEqual([]);
  });
  it('Saturday: main 3x12 Z3 and a version for Vets, Kyle and Tin', () => {
    const s = day(5);
    expect(shape(s.workout!.blocks)).toEqual(['1x900@50', '2x720@78/300@45', '1x720@78', '1x600@45']);
    expect(s.variants).toHaveLength(1);
    expect(s.variants[0].names).toEqual(['Vets', 'Kyle', 'Tin']);
    const v = s.variants[0].workout;
    expect(shape(v.blocks)).toEqual(['1x900@50', '3x270@62/30@122', '1x300@50', '3x270@62/30@122', '1x300@50', '3x270@62/30@122', '1x600@45']);
    expect(v.assumed).toEqual([]);
  });
  it('matches names to riders by first name', () => {
    const r = (id: string, rider: string) => ({ id, rider, state: 'ok' }) as never;
    expect(matchRiders(['Vets', 'Kyle', 'Tin'], [r('a', 'Kyle Mitchell'), r('b', 'Tin Nguyen'), r('c', 'Ann')])).toEqual({ ids: ['a', 'b'], unmatched: ['Vets'] });
  });
});
