import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import { affectedMornings } from '../src/engine/journal';
import { assessReadiness } from '../src/engine/readiness';
import type { Wellness } from '../src/engine/types';

const asOf = '2026-12-07';
const mk = (n: number, f: (i: number, date: string) => Partial<Wellness>): Wellness[] =>
  Array.from({ length: n }, (_, i) => {
    const date = addDays(asOf, -(n - 1 - i));
    return { date, hrv: 60, rhr: 50, sleepSec: 27000, sleepScore: 80, ctl: 50, atl: 50, rampRate: 0, soreness: null, fatigue: null, stress: null, mood: null, motivation: null, eftp: 280, ...f(i, date) } as Wellness;
  });

describe('readiness accuracy', () => {
  it('form comes from the last completed day, not today’s planned load', () => {
    // today's wellness has a big planned workout in ATL; yesterday was normal
    const w = mk(70, (i) => (i === 69 ? { atl: 95 } : {}));
    const r = assessReadiness(w, asOf, { activities: [] });
    expect(r.tsb).toBe(0);
    expect(r.flags.some((f) => f.id === 'tsb-very-low')).toBe(false);
    // once you've trained today, today's value counts
    const r2 = assessReadiness(w, asOf, { activities: [{ id: 'a', date: asOf, movingSec: 3600, tss: 150 } as never] });
    expect(r2.tsb).toBe(-45);
  });
  it('high HRV + low resting HR deep in a fatigue block is a caution, not “absorbing well”', () => {
    const base = (i: number) => (i >= 63 ? { hrv: 80, rhr: 44 } : { hrv: 58 + (i % 5), rhr: 49 + (i % 3) });
    const fresh = assessReadiness(mk(70, base), asOf);
    expect(fresh.flags.some((f) => f.id === 'hrv-high')).toBe(true);
    const tired = assessReadiness(mk(70, (i) => ({ ...base(i), ctl: 60, atl: 95 })), asOf);
    expect(tired.flags.some((f) => f.id === 'hrv-high-fatigued')).toBe(true);
    expect(tired.flags.some((f) => f.id === 'hrv-high')).toBe(false);
    expect(tired.hrv.status).toBe('unbalanced');
    expect(fresh.hrv.status).toBe('high');
    // productive fatigue (form −17, the Optimal zone) isn't a reason to doubt a high HRV
    const working = assessReadiness(mk(70, (i) => ({ ...base(i), ctl: 53, atl: 70 })), asOf);
    expect(working.flags.some((f) => f.id === 'hrv-high')).toBe(true);
    expect(working.flags.some((f) => f.id === 'hrv-high-fatigued')).toBe(false);
  });
  it('a habit stops being explained away: frequent drinking nights count in the baseline', () => {
    // drinks 3 nights a week; those mornings have low HRV
    const journal: Record<string, ['alcohol_light']> = {};
    for (let i = 1; i <= 70; i++) if (i % 7 < 3) journal[addDays(asOf, -i - 1)] = ['alcohol_light'];
    const effects = affectedMornings(journal);
    const w = mk(70, (_, d) => (effects[d] ? { hrv: 40, rhr: 56 } : { hrv: 62 + (d.charCodeAt(9) % 4), rhr: 49 }));
    const r = assessReadiness(w, asOf, { effects });
    expect(r.flags.some((f) => f.id === 'journal-habit')).toBe(true);
    // the baseline now includes those nights, so it's lower than the clean-nights-only value
    expect(r.hrv.baseline!).toBeLessThan(60);
    // an occasional drink stays excluded
    const once = affectedMornings({ [addDays(asOf, -20)]: ['alcohol_light'] });
    const r2 = assessReadiness(mk(70, (_, d) => (once[d] ? { hrv: 35 } : { hrv: 62 })), asOf, { effects: once });
    expect(r2.flags.some((f) => f.id === 'journal-habit')).toBe(false);
    expect(r2.hrv.baseline).toBe(62);
  });
  it('low HRV and high resting HR on the same morning count more than either alone', () => {
    const w = (hrvToday: number, rhrToday: number) => mk(70, (i) => (i === 69 ? { hrv: hrvToday, rhr: rhrToday } : { hrv: 58 + (i % 5), rhr: 49 + (i % 3) }));
    const both = assessReadiness(w(38, 62), asOf);
    const one = assessReadiness(w(38, 50), asOf);
    expect(both.flags.some((f) => f.id === 'convergent-today' || f.id === 'convergent')).toBe(true);
    expect(both.score!).toBeLessThan(one.score! - 10);
  });
});

describe("last night's HRV and resting HR", () => {
  const base = (i: number) => ({ hrv: 58 + (i % 5), rhr: 49 + (i % 3) });
  it('a low HRV last night lowers readiness more the lower it is', () => {
    const normal = assessReadiness(mk(70, base), asOf).score!;
    const bitLow = assessReadiness(mk(70, (i) => (i === 69 ? { ...base(i), hrv: 54 } : base(i))), asOf).score!;
    const low = assessReadiness(mk(70, (i) => (i === 69 ? { ...base(i), hrv: 48 } : base(i))), asOf).score!;
    const veryLow = assessReadiness(mk(70, (i) => (i === 69 ? { ...base(i), hrv: 38 } : base(i))), asOf).score!;
    expect(bitLow).toBeLessThan(normal);
    expect(low).toBeLessThan(bitLow);
    expect(veryLow).toBeLessThan(low);
    expect(normal - veryLow).toBeGreaterThanOrEqual(15);
  });
  it('a normal night after a low week softens the weekly penalty', () => {
    const lowWeek = (i: number) => (i >= 63 ? { hrv: 45, rhr: 50 } : base(i));
    const stillLow = assessReadiness(mk(70, lowWeek), asOf);
    const rebound = assessReadiness(mk(70, (i) => (i === 69 ? { hrv: 60, rhr: 50 } : lowWeek(i))), asOf);
    expect(rebound.score!).toBeGreaterThan(stillLow.score! + 8);
    expect(rebound.flags.find((f) => f.id === 'hrv-low' || f.id === 'hrv-below')?.detail).toMatch(/Last night/);
  });
  it('a high resting HR last night is graded', () => {
    const normal = assessReadiness(mk(70, base), asOf).score!;
    const up5 = assessReadiness(mk(70, (i) => (i === 69 ? { ...base(i), rhr: 55 } : base(i))), asOf).score!;
    const up10 = assessReadiness(mk(70, (i) => (i === 69 ? { ...base(i), rhr: 60 } : base(i))), asOf).score!;
    expect(up5).toBeLessThan(normal);
    expect(up10).toBeLessThan(up5);
  });
});
