import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../src/engine/dates';
import { buildMacroPlan, RACE_LENGTHS, raceLengthOptions } from '../src/engine/periodization';
import { planWeek } from '../src/engine/planner';
import { assessReadiness } from '../src/engine/readiness';
import { computeTrends } from '../src/engine/trends';
import type { PlannedRace } from '../src/engine/types';
import { addRiderRace, raceEvent, removeRiderRace } from '../src/lib/coach';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';

const conn = { base: 'https://intervals.icu/api/v1', apiKey: 'KEY', athleteId: '0' };
afterEach(() => vi.unstubAllGlobals());

const quals: PlannedRace = { id: 't1', name: 'Quals', date: '2027-03-20', priority: 'B', durationMin: 3 };

describe('race lengths', () => {
  it('go down to a single short lap and keep any current value', () => {
    expect(RACE_LENGTHS[0]).toBe(3);
    expect(raceLengthOptions(7)).toContain(7);
    expect(raceLengthOptions(60).filter((m) => m === 60)).toHaveLength(1);
  });
});

describe('coach: team races', () => {
  it('is an A/B/C race event with the app’s race id (so the rider’s app never doubles it)', () => {
    expect(raceEvent(quals)).toMatchObject({ category: 'RACE_B', start_date_local: '2027-03-20T00:00:00', name: 'Quals', moving_time: 180, external_id: 'trainingapp-race-t1' });
  });

  it('adds the race to the rider’s settings and calendar, and removes it from both', async () => {
    let doc: unknown = null;
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const body = init.body ? JSON.parse(String(init.body)) : null;
        calls.push({ url, method: init.method ?? 'GET', body });
        let res: unknown = [];
        if (url.includes('/events?')) res = doc ? [doc] : [];
        if (url.includes('/events/bulk?')) {
          const note = (body as { category: string; description: string; external_id: string }[]).find((e) => e.category === 'NOTE');
          if (note) doc = { id: 1, start_date_local: '2000-01-01T00:00:00', category: 'NOTE', name: 'Training App settings', description: note.description, external_id: note.external_id };
          res = body;
        }
        return new Response(JSON.stringify(res), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    await addRiderRace(conn, 'i77', quals);
    const pushes = calls.filter((c) => c.url.includes('/athlete/i77/events/bulk?'));
    expect(pushes.some((c) => (c.body as { external_id: string }[]).some((e) => e.external_id === 'trainingapp-race-t1'))).toBe(true);
    const settings = JSON.parse((doc as { description: string }).description).data.settings;
    expect(settings.goal.races).toEqual([quals]);

    calls.length = 0;
    await removeRiderRace(conn, 'i77', 't1');
    expect(JSON.parse((doc as { description: string }).description).data.settings.goal.races).toEqual([]);
    const del = calls.find((c) => c.url.includes('/athlete/i77/events/bulk-delete'));
    expect(del?.body).toEqual([{ external_id: 'trainingapp-race-t1' }]);
  });
});

describe('short races', () => {
  it('count the warm-up so a one-lap qualifier isn’t a near-zero day', () => {
    const asOf = '2026-11-22';
    const start = addDays(asOf, 1);
    const demo = demoData(asOf);
    const date = addDays(start, 5);
    const g = { ...defaultGoal(asOf), eventType: 'crit' as const, eventDate: '2027-04-24', eventDurationHours: 1, races: [] };
    const events = [...demo.events, { id: 'r', date, category: 'RACE_B', name: 'Quals', plannedSec: 180 }];
    const plan = planWeek({
      startDate: start,
      asOf,
      week: { startDate: start, hours: 8, days: {} },
      goal: g,
      macro: buildMacroPlan(g, events, asOf),
      prefs: DEFAULT_PREFS,
      strength: DEFAULT_STRENGTH,
      readiness: assessReadiness(demo.wellness, asOf),
      trends: computeTrends(demo.activities, demo.wellness, asOf),
      profile: demo.profile,
      events,
    });
    const ride = plan.days.find((d) => d.date === date)!.ride!;
    expect(ride.category).toBe('race');
    expect(ride.durationMin).toBe(33);
    expect(ride.tss).toBeGreaterThanOrEqual(25);
    expect(ride.purpose).toMatch(/warm up/);
  });
});
