import { describe, expect, it } from 'vitest';
import type { Activity, PlannedDay } from '../src/engine/types';
import { weekTotals } from '../src/engine/weekTotals';

const act = (date: string, tss: number, min: number, isStrength = false) => ({ id: date + tss, date, name: 'x', type: 'Ride', movingSec: min * 60, tss, isRide: !isStrength, isStrength }) as unknown as Activity;
const day = (date: string, tss: number, min: number) => ({ date, ride: { tss, durationMin: min } }) as unknown as PlannedDay;

describe('week totals', () => {
  // Monday Dec 7; today Wednesday Dec 9
  const monday = '2026-12-07';
  const asOf = '2026-12-09';
  const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'].map((d) => day(d, 60, 60));
  const snapshots = { '2026-12-07': { date: '2026-12-07', name: 'a', templateId: 'e', durationMin: 60, tss: 50, key: false }, '2026-12-08': { date: '2026-12-08', name: 'b', templateId: 'e', durationMin: 90, tss: 80, key: true } };

  it('adds what you did to what is still planned, and says if you were over or under', () => {
    const t = weekTotals({ monday, asOf, activities: [act('2026-12-07', 70, 75), act('2026-12-08', 100, 100), act('2026-12-08', 0, 45, true)], days, snapshots });
    expect(t.doneTss).toBe(170);
    expect(t.doneMinutes).toBe(175); // lifting doesn't count
    expect(t.vsPlanTss).toBe(40); // 170 done vs 130 planned
    expect(t.tss).toBe(170 + 5 * 60);
    expect(t.minutes).toBe(175 + 5 * 60);
  });

  it('today counts as the larger of what you did and what was planned', () => {
    const t = weekTotals({ monday, asOf, activities: [act('2026-12-09', 30, 30)], days, snapshots });
    expect(t.tss).toBe(5 * 60); // 30 done of today's 60 → still 60 for today
    const big = weekTotals({ monday, asOf, activities: [act('2026-12-09', 120, 150)], days, snapshots });
    expect(big.tss).toBe(120 + 4 * 60);
  });

  it('projects fitness, fatigue and form to the end of Sunday (more load → more fatigue)', () => {
    const start = { ctl: 50, atl: 50, from: asOf };
    const base = weekTotals({ monday, asOf, activities: [], days, snapshots, start })!.end!;
    expect(base.ctl).toBeGreaterThan(50);
    const more = weekTotals({ monday, asOf, activities: [], days: days.map((d) => day(d.date, 120, 120)), snapshots, start })!.end!;
    expect(more.atl).toBeGreaterThan(base.atl);
    expect(more.tsb).toBeLessThan(base.tsb);
    const done = weekTotals({ monday, asOf, activities: [act(asOf, 200, 180)], days, snapshots, start: { ...start, today: { date: asOf, load: 200 } } })!.end!;
    expect(done.atl).toBeGreaterThan(base.atl);
  });
});
