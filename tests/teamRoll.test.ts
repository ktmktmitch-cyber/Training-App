import { describe, expect, it } from 'vitest';
import { parseTeamData, rollTeamData, withLiveActivities } from '../src/engine/team';
import type { Activity } from '../src/engine/types';

const rider = (id: string, name: string, thisWk: number, lastWk: number) => ({
  id, rider: name, state: 'ok', hours_this_week: thisWk, hours_last_week: lastWk, hours_month: 30, hours_ytd: 300, miles_ytd: 5000,
  weeks: [
    { week: '2026-11-23', hours: 3, miles: 50, rides: 2 },
    { week: '2026-11-30', hours: lastWk, miles: 100, rides: 4 },
    { week: '2026-12-07', hours: thisWk, miles: 120, rides: 5 },
  ],
  recent_rides: [{ start: '2026-12-13T09:00:00', date: '2026-12-13', name: 'Long', type: 'Ride', hours: 3, miles: 50, load: 150 }],
});
// built late on Sunday night, read on Monday
const team = parseTeamData({ updated: 'Sun', today: '2026-12-13', feed: [], riders: [rider('a', 'Ann', 7.2, 9.1), rider('b', 'Bo', 5, 4)] });

describe('team data built in an earlier week', () => {
  it('rolls the weekly totals over on Monday', () => {
    const t = rollTeamData(team, '2026-12-14');
    expect(t.today).toBe('2026-12-14');
    expect(t.riders.map((r) => [r.hours_this_week, r.hours_last_week])).toEqual([[0, 7.2], [0, 5]]);
    expect(t.riders[0].weeks.map((w) => w.week)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(t.riders[0].hours_month).toBe(30);
  });
  it('a ride synced today counts for this week, not last', () => {
    const ride = { id: 'x', date: '2026-12-14', startTime: '2026-12-14T07:00:00', name: 'Morning', type: 'Ride', isRide: true, movingSec: 3600, tss: 50 } as unknown as Activity;
    const t = withLiveActivities(rollTeamData(team, '2026-12-14'), { a: [ride] });
    expect([t.riders[0].hours_this_week, t.riders[0].hours_last_week]).toEqual([1, 7.2]);
  });
  it('more than a week late: last week comes from the weekly history', () => {
    const t = rollTeamData(team, '2026-12-21');
    expect(t.riders[0].hours_last_week).toBe(0);
    expect(rollTeamData(team, '2026-12-08').riders[0].hours_this_week).toBe(7.2);
  });
  it('a new month or year resets those totals', () => {
    const t = rollTeamData({ ...team, today: '2026-12-31' }, '2027-01-01');
    expect([t.riders[0].hours_month, t.riders[0].hours_ytd, t.riders[0].hours_this_week]).toEqual([0, 0, 7.2]);
  });
});
