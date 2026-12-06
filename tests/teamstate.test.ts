import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import type { TeamRider } from '../src/engine/team';
import { riderTrainingState } from '../src/engine/teamState';

const asOf = '2026-11-24';
function rider(series: (i: number) => { fitness: number; fatigue: number }, over: Partial<TeamRider> = {}): TeamRider {
  const trend = Array.from({ length: 56 }, (_, i) => {
    const s = series(i);
    return { date: addDays(asOf, i - 55), fitness: s.fitness, fatigue: s.fatigue, form: s.fitness - s.fatigue };
  });
  return { id: 'x', rider: 'X', state: 'ok', hours_this_week: 5, hours_last_week: 6, hours_month: 20, hours_ytd: 200, miles_ytd: 3000, fitness: trend[55].fitness, form: trend[55].form, eftp_watts: 250, eftp_wkg: 3.5, prs: [], weeks: Array.from({ length: 8 }, (_, i) => ({ week: addDays(asOf, -7 * (8 - i) + 1), hours: 6, miles: 0, rides: 3 })), trend, recent_rides: [{ date: addDays(asOf, -1) } as never], hidden_strava: 0, ...over } as TeamRider;
}

describe('team training state', () => {
  it('improving: fitness rising over 4 weeks', () => {
    expect(riderTrainingState(rider((i) => ({ fitness: 30 + i * 0.3, fatigue: 30 + i * 0.3 + 8 })), asOf).key).toBe('improving');
  });
  it('detraining: fitness falling', () => {
    expect(riderTrainingState(rider((i) => ({ fitness: 50 - i * 0.4, fatigue: 50 - i * 0.4 - 10 })), asOf).key).toBe('detraining');
  });
  it('strained: fatigue far above fitness', () => {
    expect(riderTrainingState(rider((i) => ({ fitness: 40, fatigue: i > 50 ? 80 : 45 })), asOf).key).toBe('strained');
  });
  it('overreaching: deep fatigue for two weeks without fitness rising', () => {
    expect(riderTrainingState(rider((i) => ({ fitness: 60, fatigue: i > 40 ? 87 : 65 })), asOf).key).toBe('overreaching');
  });
  it('plateau: steady training, flat fitness, no PRs', () => {
    expect(riderTrainingState(rider(() => ({ fitness: 40, fatigue: 42 })), asOf).key).toBe('plateau');
  });
  it('maintaining when flat but with recent power PRs being older than 8 weeks is not the case', () => {
    const r = rider(() => ({ fitness: 40, fatigue: 42 }), { prs: [{ rider: 'X', duration: '20 min', watts: 260, wkg: 3.6, date: addDays(asOf, -40), ride: 'TT' }] });
    expect(riderTrainingState(r, asOf).key).toBe('maintaining');
  });
  it('recovering: short dip with positive form', () => {
    expect(riderTrainingState(rider((i) => ({ fitness: i > 48 ? 40 - (i - 48) * 0.5 : 40, fatigue: i > 48 ? 30 : 42 })), asOf).key).toBe('recovering');
  });
  it('inactive / no data', () => {
    expect(riderTrainingState(rider(() => ({ fitness: 0, fatigue: 0 }), { weeks: Array.from({ length: 8 }, (_, i) => ({ week: addDays(asOf, -7 * (8 - i) + 1), hours: 0, miles: 0, rides: 0 })), recent_rides: [] }), asOf).key).toBe('inactive');
    expect(riderTrainingState({ ...rider(() => ({ fitness: 0, fatigue: 0 })), trend: [], weeks: [], recent_rides: [] }, asOf).key).toBe('inactive');
  });
});

import { trainingStatus } from '../src/engine/status';
import type { Wellness } from '../src/engine/types';

describe('inactive and one calculation everywhere', () => {
  it('inactive after 7+ days without training, even with plenty of fitness left', () => {
    const r = rider((i) => ({ fitness: i < 45 ? 45 : 45 * Math.exp(-(i - 44) / 42), fatigue: i < 45 ? 45 : 45 * Math.exp(-(i - 44) / 7) }), { recent_rides: [{ date: addDays(asOf, -11) } as never] });
    const s = riderTrainingState(r, asOf);
    expect(s.key).toBe('inactive');
    expect(s.why).toMatch(/No training for 11 days/);
  });
  it('inactive when barely training (a couple of hours a month, low fitness)', () => {
    const r = rider(() => ({ fitness: 6, fatigue: 5 }), { weeks: Array.from({ length: 8 }, (_, i) => ({ week: addDays(asOf, -7 * (8 - i) + 1), hours: i === 7 ? 2 : 0, miles: 0, rides: 1 })) });
    expect(riderTrainingState(r, asOf).key).toBe('inactive');
  });
  it('a rest week of 5 days is not inactive', () => {
    const r = rider((i) => ({ fitness: 40, fatigue: i > 50 ? 25 : 42 }), { recent_rides: [{ date: addDays(asOf, -5) } as never] });
    expect(riderTrainingState(r, asOf).key).not.toBe('inactive');
  });
  it('today’s planned load (in intervals.icu’s value for today) doesn’t count until you’ve trained', () => {
    // fatigue jumps only on today's point (a planned workout), yesterday's form is normal
    const r = rider((i) => ({ fitness: 40, fatigue: i === 55 ? 95 : 42 }));
    expect(riderTrainingState(r, asOf).key).not.toBe('strained');
    expect(riderTrainingState({ ...r, recent_rides: [{ date: asOf } as never] }, asOf).key).toBe('strained');
  });
  it('the leaderboard and the Progress tab give the same state for the same data', () => {
    const shapes: ((i: number) => { fitness: number; fatigue: number })[] = [
      (i) => ({ fitness: 30 + i * 0.3, fatigue: 38 + i * 0.3 }),
      (i) => ({ fitness: 50 - i * 0.4, fatigue: 40 - i * 0.4 }),
      (i) => ({ fitness: 40, fatigue: i > 50 ? 80 : 45 }),
      (i) => ({ fitness: 60, fatigue: i > 40 ? 87 : 65 }),
      (i) => ({ fitness: i > 48 ? 40 - (i - 48) * 0.5 : 40, fatigue: i > 48 ? 30 : 42 }),
    ];
    for (const f of shapes) {
      const r = rider(f);
      const w = r.trend.map((p) => ({ date: p.date, ctl: p.fitness, atl: p.fatigue, eftp: null }) as unknown as Wellness);
      const acts = r.weeks.flatMap((wk) => [0, 2, 4].map((d) => ({ id: wk.week + d, date: addDays(wk.week, d), movingSec: 2 * 3600, tss: 80 }))).filter((a) => a.date <= addDays(asOf, -1));
      const mine = trainingStatus(w, { flags: [] } as never, asOf, null, acts as never);
      expect(mine.key).toBe(riderTrainingState(r, asOf).key);
    }
  });
});

describe('planned workouts in intervals.icu’s numbers', () => {
  it('a coach-sent workout on the snapshot day isn’t mistaken for training', () => {
    // last ride 18 days ago, then fatigue jumps on the data's last day (a planned workout, no activity)
    const r = rider((i) => ({ fitness: 3, fatigue: i === 55 ? 9.7 : 1.5 }), { recent_rides: [{ date: addDays(asOf, -18) } as never] });
    const s = riderTrainingState(r, addDays(asOf, 1));
    expect(s.key).toBe('inactive');
    expect(s.why).toMatch(/No training for 19 days/);
  });
});
