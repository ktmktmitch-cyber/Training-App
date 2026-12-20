import { describe, expect, it, vi, beforeEach } from 'vitest';
import { gzipSync } from 'node:zlib';
import { readFileSync, existsSync } from 'node:fs';

const pushed: { athleteId: string; ev: { external_id: string; description: string } }[] = [];
vi.mock('../src/lib/intervals', async (orig) => {
  const real = await orig<typeof import('../src/lib/intervals')>();
  return {
    ...real,
    pushEvents: vi.fn(async (conn: { athleteId: string }, evs: { external_id: string; description: string }[]) => {
      if (conn.athleteId === 'i3') throw new Error('403 forbidden');
      pushed.push({ athleteId: conn.athleteId, ev: evs[0] });
      return 1;
    }),
  };
});

import { decodeTeam, encodeTeam, parseTeamNote, pickTeamNote, publishTeam, riderFromLive, shortNames, TEAM_NOTE_PREFIX, type TeamNote } from '../src/lib/teamNote';
import type { TeamData } from '../src/engine/team';
import type { Activity, CalendarEvent } from '../src/engine/types';

const rider = (id: string, name: string, state = 'ok') => ({ id, rider: name, state, hidden_strava: 0, hours_this_week: 1, hours_last_week: 2, hours_month: 3, hours_ytd: 4, miles_ytd: 5, fitness: 50, form: -5, eftp_watts: 250, eftp_wkg: 3.5, prs: [], weeks: [], trend: [], recent_rides: [], p5s: null, p1m: null, p3m: null, p12m: null, p20m: null, p5s_pr: false, p1m_pr: false, p3m_pr: false, p12m_pr: false, p20m_pr: false });
const team = (ids: string[]): TeamData => ({ updated: 'Sun Dec 20, 4:05 PM', today: '2026-12-20', riders: ids.map((id) => rider(id, `Rider ${id}`)), feed: [] });
const note = (coachId: string, ids: string[], savedAt: number, source: 'action' | 'app' = 'app'): TeamNote => ({ coachId, coachName: `Coach ${coachId}`, source, savedAt, feed: null, team: team(ids) });
const NOW = Date.parse('2026-12-20T20:00:00Z');

describe('team note encoding', () => {
  it('round-trips the team through gzip + base64', async () => {
    const t = team(['i1', 'i2']);
    const back = await decodeTeam(await encodeTeam(t));
    expect(back.riders.map((r) => r.id)).toEqual(['i1', 'i2']);
    expect(back.updated).toBe(t.updated);
  });

  it('reads the note the GitHub Action writes (Python gzip)', async () => {
    const real = '/home/user/team-dashboard/data/team.json';
    const data = existsSync(real) ? JSON.parse(readFileSync(real, 'utf8')) : team(['i1']);
    const gz = gzipSync(Buffer.from(JSON.stringify(data))).toString('base64');
    const e: CalendarEvent = {
      id: '1',
      date: '2099-12-30',
      category: 'NOTE',
      name: 'Training App team (used by the app — please keep)',
      externalId: `${TEAM_NOTE_PREFIX}i9`,
      description: JSON.stringify({ app: 'trainingapp-team', v: 1, coach: { id: 'i9', name: 'Coach' }, source: 'action', savedAt: NOW, feed: 'https://x.github.io/team-dashboard/cal/', gz }),
    };
    const n = await parseTeamNote(e);
    expect(n?.coachId).toBe('i9');
    expect(n?.source).toBe('action');
    expect(n?.feed).toBe('https://x.github.io/team-dashboard/cal/');
    expect(n?.team.riders.length).toBe(data.riders.length);
  });

  it('ignores other notes and broken ones', async () => {
    const base = { id: '1', date: '2099-12-30', category: 'NOTE' as const, name: 'x' };
    expect(await parseTeamNote({ ...base, externalId: 'trainingapp-settings', description: '{}' })).toBeNull();
    expect(await parseTeamNote({ ...base, externalId: `${TEAM_NOTE_PREFIX}i1`, description: 'not json' })).toBeNull();
    expect(await parseTeamNote({ ...base, externalId: `${TEAM_NOTE_PREFIX}i1`, description: JSON.stringify({ app: 'trainingapp-team', coach: { id: 'i1' }, gz: '!!!' }) })).toBeNull();
  });
});

describe('which team a rider sees', () => {
  it('only teams whose roster includes you, and not stale ones', () => {
    const notes = [note('c1', ['c1', 'i5'], NOW - 3600_000), note('c2', ['c2', 'i6'], NOW), note('c3', ['c3', 'i5'], NOW - 30 * 86400_000)];
    expect(pickTeamNote(notes, 'i5', null, NOW)?.coachId).toBe('c1');
    expect(pickTeamNote(notes, 'i7', null, NOW)).toBeNull();
  });

  it('a coach sees their own team; others the biggest, unless they picked one', () => {
    const main = note('c1', ['c1', 'i5', 'i6', 'i7'], NOW - 7200_000);
    const coCoach = note('c2', ['c2', 'i5'], NOW);
    expect(pickTeamNote([main, coCoach], 'i5', null, NOW)?.coachId).toBe('c1');
    expect(pickTeamNote([main, coCoach], 'c2', null, NOW)?.coachId).toBe('c2');
    expect(pickTeamNote([main, coCoach], 'i5', 'c2', NOW)?.coachId).toBe('c2');
  });
});

describe('coach publishing', () => {
  beforeEach(() => {
    pushed.length = 0;
  });

  it('writes to each rider it can, then the coach, under one id', async () => {
    const t = team(['c1', 'i2', 'i3']);
    t.riders.push(rider('i4', 'Blocked', 'blocked'));
    const res = await publishTeam({ base: 'x', apiKey: 'k', athleteId: '0' }, { id: 'c1', name: 'Coach' }, t);
    expect(res.ok).toBe(1);
    expect(res.failed).toEqual(['Rider i3']);
    expect(pushed.map((p) => p.athleteId)).toEqual(['i2', '0']);
    expect(new Set(pushed.map((p) => p.ev.external_id))).toEqual(new Set([`${TEAM_NOTE_PREFIX}c1`]));
  });

  it('writes nothing to the coach when no rider got it', async () => {
    const res = await publishTeam({ base: 'x', apiKey: 'k', athleteId: '0' }, { id: 'c1', name: 'Coach' }, team(['c1', 'i3']));
    expect(res.ok).toBe(0);
    expect(pushed).toEqual([]);
  });
});

describe('building rows', () => {
  it('short names add a last initial only on a clash', () => {
    expect(shortNames([{ id: 'a', name: 'Sam Smith' }, { id: 'b', name: 'Sam Jones' }, { id: 'c', name: 'Alex Kim' }])).toEqual({ a: 'Sam S.', b: 'Sam J.', c: 'Alex' });
  });

  it('uses real ride distances and fills 26 weeks of load', () => {
    const acts: Activity[] = [
      { id: 'a1', date: '2026-12-15', type: 'Ride', isRide: true, name: 'Ride', movingSec: 3600, tss: 60, distanceM: 32186.9 } as Activity,
      { id: 'a2', date: '2026-12-16', type: 'Ride', isRide: true, name: 'Ride 2', movingSec: 7200, tss: 100, distanceM: 64373.8 } as Activity,
    ];
    const r = riderFromLive('i1', 'Kyle', acts, [], null, '2026-12-20');
    expect(r.miles_ytd).toBe(60);
    expect(r.hours_this_week).toBe(3);
    expect(r.weekly_load).toHaveLength(26);
    expect(r.recent_rides[0].miles).toBe(40);
  });
});
