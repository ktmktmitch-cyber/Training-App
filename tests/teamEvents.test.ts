import { describe, expect, it } from 'vitest';
import { addDays } from '../src/engine/dates';
import { effectiveDayConfig, parseCoachId } from '../src/engine/planner';
import {
  calendarFeedUrl,
  googleCalUrl,
  outlookCalUrl,
  parseTeamEvent,
  teamEventIcu,
  teamEventsIcs,
  withoutDeclined,
  type TeamEvent,
} from '../src/engine/teamEvents';
import type { CalendarEvent, WeekConfig } from '../src/engine/types';
import { normalizeEvent } from '../src/lib/intervals';

const DAY = '2026-12-12';
const ride: TeamEvent = { id: 'abc123', kind: 'ride', date: DAY, time: '09:00', durationMin: 150, title: 'Saturday hills', location: 'Kirkwood Hall, Bloomington', notes: 'Bring lights', intensity: 'tempo', routeUrl: 'https://example.com/r/1', workoutName: null };
const meeting: TeamEvent = { id: 'm1', kind: 'meeting', date: DAY, time: '18:30', durationMin: 60, title: 'Race plan', location: 'Room 101', notes: '', videoUrl: 'https://meet.example.com/x' };

/** What the rider's app reads back after the coach sends it to intervals.icu. */
const roundTrip = (ev: TeamEvent): CalendarEvent => {
  const icu = teamEventIcu(ev);
  return normalizeEvent({ id: 1, ...icu } as never);
};
const week: WeekConfig = { startDate: addDays(DAY, -3), hours: 10, days: {} };

describe('team events', () => {
  it('round-trips through the intervals.icu calendar note', () => {
    const e = roundTrip(ride);
    expect(e.time).toBe('09:00');
    expect(parseTeamEvent(e)).toEqual(ride);
    expect(parseTeamEvent(roundTrip(meeting))).toEqual(meeting);
    // not mistaken for a library workout the coach sent
    expect(parseCoachId(e.externalId)).toBeNull();
  });

  it('a team ride becomes the group ride in the rider’s week', () => {
    const c = effectiveDayConfig(DAY, week, [roundTrip(ride)], null);
    expect(c.status).toBe('group');
    expect(c.group).toEqual({ durationMin: 150, intensity: 'tempo', name: 'Team ride: Saturday hills' });
  });

  it('“Not going” takes it out of the week; a meeting never changes the plan', () => {
    const evs = withoutDeclined([roundTrip(ride)], { abc123: 'not' });
    expect(evs).toHaveLength(0);
    expect(effectiveDayConfig(DAY, week, evs, null).status).toBe('available');
    expect(effectiveDayConfig(DAY, week, [roundTrip(meeting)], null).status).toBe('available');
  });

  it('a team ride on the coach workout keeps the workout as the day’s ride', () => {
    const coachWorkout = { id: '2', date: DAY, category: 'WORKOUT', name: 'Sweet Spot 3x15', type: 'Ride', externalId: 'tacoach-2026-12-12-sweet_spot-L3-abc', plannedSec: 5400 } as CalendarEvent;
    const c = effectiveDayConfig(DAY, week, [coachWorkout, roundTrip({ ...ride, workoutName: 'Sweet Spot 3x15' })], null);
    expect(c.status).toBe('scheduled');
    expect(c.scheduled?.name).toBe('Sweet Spot 3x15');
  });

  it('your own change to the day wins over the team ride', () => {
    const own: WeekConfig = { ...week, days: { [DAY]: { status: 'off', maxMinutes: null } } };
    expect(effectiveDayConfig(DAY, own, [roundTrip(ride)], null).status).toBe('off');
  });

  it('calendar links carry the time and place', () => {
    const g = new URL(googleCalUrl(ride));
    expect(g.searchParams.get('dates')).toBe('20261212T090000/20261212T113000');
    expect(g.searchParams.get('location')).toBe('Kirkwood Hall, Bloomington');
    const o = new URL(outlookCalUrl(meeting));
    expect(o.searchParams.get('startdt')).toBe('2026-12-12T18:30:00');
    expect(o.searchParams.get('enddt')).toBe('2026-12-12T19:30:00');
    const ics = teamEventsIcs([ride]);
    expect(ics).toContain('DTSTART:20261212T090000');
    expect(ics).toContain('LOCATION:Kirkwood Hall\\, Bloomington');
    expect(ics.split('\r\n').every((l) => l.length <= 75)).toBe(true);
  });

  it('feed link sits next to the team dashboard', () => {
    expect(calendarFeedUrl('https://raw.githubusercontent.com/ktmktmitch-cyber/team-dashboard/main/data/team.json', 'i285485')).toBe('https://ktmktmitch-cyber.github.io/team-dashboard/cal/i285485.ics');
  });
});
