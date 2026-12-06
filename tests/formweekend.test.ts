import { describe, expect, it } from 'vitest';
import { projectWeekLoad } from '../src/engine/stats';

const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const plan = (loads: number[]) => week.map((date, i) => ({ date, planned: loads[i] }));

describe('form at week end', () => {
  it('matches intervals.icu: Saturday evening + Sunday’s planned 54 → its Sunday fitness/fatigue', () => {
    // real values from intervals.icu wellness: 12-05 ctl 51.0246 / atl 62.1600; 12-06 (54 planned) 51.0946 / 61.0738
    const p = projectWeekLoad({ ctl: 51.024563, atl: 62.160034, from: '2026-12-06' }, plan([93, 0, 70, 0, 133, 138, 54]));
    expect(p.ctl).toBeCloseTo(51.09457, 2);
    expect(p.atl).toBeCloseTo(61.073753, 2);
  });
  it('days already done are not counted again (they’re in the starting values)', () => {
    const a = projectWeekLoad({ ctl: 50, atl: 60, from: '2026-12-05' }, plan([0, 0, 0, 0, 0, 100, 60]));
    const b = projectWeekLoad({ ctl: 50, atl: 60, from: '2026-12-05' }, plan([500, 500, 500, 500, 500, 100, 60]));
    expect(a).toEqual(b);
  });
  it('today counts what you did once it’s more than the plan', () => {
    const base = { ctl: 50, atl: 50, from: '2026-12-06' };
    const planned = projectWeekLoad(base, plan([0, 0, 0, 0, 0, 0, 60]));
    expect(projectWeekLoad({ ...base, today: { date: '2026-12-06', load: 30 } }, plan([0, 0, 0, 0, 0, 0, 60]))).toEqual(planned);
    expect(projectWeekLoad({ ...base, today: { date: '2026-12-06', load: 120 } }, plan([0, 0, 0, 0, 0, 0, 60])).tsb).toBeLessThan(planned.tsb);
  });
});
