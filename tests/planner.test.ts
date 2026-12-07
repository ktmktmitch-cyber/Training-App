import { describe, expect, it } from 'vitest';
import { effectiveDayConfig as edc } from '../src/engine/planner';
describe('moving a coach workout', () => {
  const ev = { id: 'e1', date: '2026-11-26', category: 'WORKOUT', type: 'Ride', name: 'VO2max', plannedSec: 3600, externalId: 'tacoach-2026-11-26-vo2max-L2-abc' } as any;
  const week = { startDate: '2026-11-25', hours: 8, days: {} } as any;
  it('the coach day is scheduled until you move it away', () => {
    expect(edc('2026-11-26', week, [ev], null).status).toBe('scheduled');
    const moved = { ...week, days: { '2026-11-26': { status: 'available', maxMinutes: null, skipCalendar: true } } };
    expect(edc('2026-11-26', moved, [ev], null).status).toBe('available');
  });
});

import { goalPhase } from '../src/engine/strength';
describe('strength goal', () => {
  it('maintain swaps build blocks for the maintenance program', () => {
    expect(goalPhase('MS', 'maintain')).toBe('MT');
    expect(goalPhase('AA', 'maintain')).toBe('MT');
    expect(goalPhase('TP', 'maintain')).toBe('TP');
    expect(goalPhase('MS', 'build')).toBe('MS');
    expect(goalPhase('MS', undefined)).toBe('MS');
    expect(goalPhase('MT', 'build')).toBe('MS');
    expect(goalPhase('MT', undefined)).toBe('MS');
    expect(goalPhase('DL', 'build')).toBe('DL');
    expect(goalPhase('TP', 'build')).toBe('TP');
  });
});

import { groupSent } from '../src/components/CoachSchedule';
describe('coach: everyone view', () => {
  it('groups one send to many riders into one row, ignoring non-coach events', () => {
    const ev = (x: string, name: string, date = '2026-11-26') => ({ id: x, date, category: 'WORKOUT', name, externalId: x }) as any;
    const g = groupSent([
      { rider: { id: 'a', rider: 'A' } as any, events: [ev('tacoach-2026-11-26-vo2_4x4-L2-aaa1', 'VO2'), ev('trainingapp-2026-11-27-ride', 'Mine')] },
      { rider: { id: 'b', rider: 'B' } as any, events: [ev('tacoach-2026-11-26-vo2_4x4-L2-bbb2', 'VO2'), ev('tacoach-2026-11-28-tempo-L1-ccc3', 'Tempo', '2026-11-28')] },
    ]);
    expect(g.map((x) => [x.name, x.items.length])).toEqual([['VO2', 2], ['Tempo', 1]]);
  });
});

import { buildWindow, dayAt, writeWindow } from '../src/lib/store';
describe('availability by calendar week', () => {
  const usual = { hours: 8, days: { 3: { status: 'off' as const, maxMinutes: null } } }; // Wednesdays off
  it('keeps day changes as the window rolls forward, and reads old rolling-window entries', () => {
    const legacy: any = { '2026-11-24': { startDate: '2026-11-24', hours: 9, days: { '2026-11-28': { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'threshold', durationMin: 60 } } } } };
    expect(dayAt(legacy, '2026-11-28', usual)!.status).toBe('pinned');
    expect(dayAt(legacy, '2026-11-25', usual)!.status).toBe('off'); // usual Wednesday
    // edit next week from today's window: survives into a later window
    const w = buildWindow(legacy, '2026-11-26', 11, usual);
    w.days['2026-12-04'] = { status: 'off', maxMinutes: null };
    const saved = writeWindow(legacy, w, usual, false);
    expect(buildWindow(saved, '2026-12-01', 7, usual).days['2026-12-04'].status).toBe('off');
    expect(saved['2026-11-30'].days['2026-12-04'].status).toBe('off'); // stored under its calendar week
  });
  it('removing a day setting goes back to the usual week; hours are per calendar week', () => {
    let weeks: any = writeWindow({}, { startDate: '2026-11-30', hours: 12, days: { '2026-12-02': { status: 'group', maxMinutes: null } } }, usual, true);
    expect(weeks['2026-11-30'].hours).toBe(12);
    weeks = writeWindow(weeks, { startDate: '2026-11-30', hours: 12, days: {} }, usual, true);
    expect(dayAt(weeks, '2026-12-02', usual)!.status).toBe('off');
    // a window spanning two calendar weeks averages their hours by days
    expect(buildWindow(weeks, '2026-11-27', 7, usual).hours).toBe(10.5);
  });
});

import { campMinutes, campSession } from '../src/engine/planner';
describe('training camps', () => {
  it('camp days are mostly long Zone 2, every 4th easier, one tempo mid-camp', () => {
    const n = 7;
    const days = Array.from({ length: n }, (_, i) => campSession({ name: 'Camp', index: i, length: n, minutes: 240 }));
    expect(days.filter((d) => d.id === 'end_tempo')).toHaveLength(1);
    expect(days[3].minutes).toBeLessThan(150); // 4th day easier
    expect(days[6].minutes).toBeLessThan(150); // last day shorter
    expect(days.filter((d) => d.minutes === 240).length).toBeGreaterThanOrEqual(3);
    expect(days.every((d) => ['endurance', 'end_tempo', 'end_sprints'].includes(d.id))).toBe(true);
  });
  it('auto hours scale with your usual week (about double it over a camp week), within sane limits', () => {
    expect(campMinutes({ id: 'c', name: 'C', start: '', end: '', hoursPerDay: null }, 8)).toBe(165);
    expect(campMinutes({ id: 'c', name: 'C', start: '', end: '', hoursPerDay: null }, 20)).toBe(300);
    expect(campMinutes({ id: 'c', name: 'C', start: '', end: '', hoursPerDay: 4.5 }, 8)).toBe(270);
  });
});

import { buildMacroPlan as bmp } from '../src/engine/periodization';
import { addDays } from '../src/engine/dates';
import { projectSeason } from '../src/engine/projection';
import { defaultGoal as dg } from '../src/lib/defaults';
describe('training camps in the season plan', () => {
  const asOf = '2026-11-26';
  const base = { ...dg(asOf), eventType: 'road_race' as const, eventDate: '2027-06-01', planStart: '2026-11-23', loadPattern: '3:1' as const };
  const plain = bmp(base, [], asOf);
  // put the camp in a week the plan had as recovery, to check it's moved
  const rec = plain.weeks.find((w) => w.weekType === 'recovery' && w.start > '2026-12-07')!;
  const camp = { id: 'c1', name: 'Winter camp', start: rec.start, end: addDays(rec.start, 6), hoursPerDay: null };
  const withCamp = bmp({ ...base, camps: [camp] }, [], asOf);
  const at = (d: string) => withCamp.weeks.find((w) => w.start === d)!;
  it('camp week is a loading week, the week after is recovery, and the cycle restarts', () => {
    expect(at(rec.start).camp?.days).toBe(7);
    expect(at(rec.start).weekType).toBe('load');
    const after = at(addDays(rec.start, 7));
    expect(after.weekType).toBe('recovery');
    expect(after.postCamp).toBe('Winter camp');
    // the next two weeks load again before another recovery
    expect(at(addDays(rec.start, 14)).weekType).toBe('load');
  });
  it('a recovery week right before the camp becomes a loading week', () => {
    const camp2 = { ...camp, id: 'c2', start: addDays(rec.start, 7), end: addDays(rec.start, 13) }; // camp right after a planned recovery week
    const p = bmp({ ...base, camps: [camp2] }, [], asOf);
    expect(p.weeks.find((w) => w.start === rec.start)!.weekType).toBe('load');
  });
  it('the fitness projection rises through the camp', () => {
    const a = projectSeason(plain, 8, 40, 40, asOf).points;
    const b = projectSeason(withCamp, 8, 40, 40, asOf).points;
    const end = addDays(rec.start, 6);
    expect(b.find((x) => x.date === end)!.ctl).toBeGreaterThan(a.find((x) => x.date === end)!.ctl + 3);
  });
});

import { buildMacroPlan } from '../src/engine/periodization';
import { calendarPurpose, planWeek } from '../src/engine/planner';
import { assessReadiness } from '../src/engine/readiness';
import { computeTrends } from '../src/engine/trends';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from '../src/lib/defaults';
import { demoData } from '../src/lib/demo';
describe('workouts on your calendar that the app doesn’t know (e.g. a coach-sent custom workout)', () => {
  const AS_OF = '2026-12-01';
  const doc = {
    steps: [
      { ramp: true, text: 'Warm-up', power: { start: 50, end: 72, units: '%ftp' }, warmup: true, duration: 600 },
      { reps: 3, text: 'Intervals 3x', steps: [{ text: 'Work', power: { value: 100, units: '%ftp' }, duration: 240 }, { text: 'Recovery', power: { start: 50, end: 55, units: '%ftp' }, duration: 120 }] },
      { text: 'Easy', power: { start: 45, end: 55, units: '%ftp' }, duration: 360 },
      { reps: 3, text: 'Intervals 3x', steps: [{ text: 'Work', power: { value: 100, units: '%ftp' }, duration: 240 }, { text: 'Recovery', power: { start: 50, end: 55, units: '%ftp' }, duration: 120 }] },
      { text: 'Cool-down', power: { start: 45, end: 55, units: '%ftp' }, cooldown: true, duration: 600 },
    ],
  };
  const description = '6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%)\n\nWarmup\n- Warm-up 10m ramp 50-72%\n\nIntervals 3x\n- Work 4m 100%\n- Recovery 2m 50-55%\n\nFueling: Carb-rich meal 2-3 h before.';
  const ev = { id: 'e9', date: AS_OF, category: 'WORKOUT', type: 'Ride', name: '6×4', plannedSec: 3720, plannedTss: 68, description, workoutDoc: doc, externalId: 'tacoach-2026-12-01-custom-mx4v5agxwjof-L0-mx4v5km215s' } as any;
  it('shows its steps (chart and table) and only the written text as its description', () => {
    const demo = demoData(AS_OF);
    const g = defaultGoal(AS_OF);
    const p = planWeek({
      startDate: AS_OF, asOf: AS_OF, week: { startDate: AS_OF, hours: 8, days: {} }, goal: g, macro: buildMacroPlan(g, [], AS_OF), prefs: DEFAULT_PREFS, strength: DEFAULT_STRENGTH,
      readiness: assessReadiness(demo.wellness, AS_OF), trends: computeTrends(demo.activities, demo.wellness, AS_OF), profile: demo.profile, events: [ev],
    });
    const r = p.days.find((d) => d.date === AS_OF)!.ride!;
    expect(r.fixed).toBe('calendar');
    expect(r.blocks.map((b) => b.reps)).toEqual([1, 3, 1, 3, 1]);
    expect(r.blocks[1].steps[0]).toMatchObject({ durationSec: 240, low: 100, high: 100 });
    expect(r.category).toBe('threshold');
    expect(r.purpose).toBe('6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%)');
    expect(r.tss).toBe(68);
  });
  it('keeps plain descriptions when there are no steps', () => {
    expect(calendarPurpose('Ride easy with the group', false)).toBe('Ride easy with the group');
  });
});

import { isReplacedCoachNote } from '../src/engine/planner';
describe('switching back to a coach workout you had replaced', () => {
  const doc = { steps: [{ text: 'Warm-up', power: { start: 50, end: 72, units: '%ftp' }, warmup: true, duration: 600 }, { reps: 3, text: 'Intervals 3x', steps: [{ text: 'Work', power: { value: 100, units: '%ftp' }, duration: 240 }, { text: 'Recovery', power: { start: 50, end: 55, units: '%ftp' }, duration: 120 }] }, { text: 'Cool-down', power: { start: 45, end: 55, units: '%ftp' }, cooldown: true, duration: 600 }] };
  // what intervals.icu holds after you replaced it: a note (no planned time), same coach id
  const note = { id: 'n1', date: '2026-12-01', category: 'NOTE', type: null, name: 'Coach’s plan: 6×4 (you changed this day)', plannedSec: null, workoutDoc: doc, externalId: 'tacoach-2026-12-01-custom-abc-L0-xyz' } as any;
  const week = { startDate: '2026-11-30', hours: 8, days: {} } as any;
  it('with no change of yours on the day, it is the coach’s workout again (name, steps, length)', () => {
    expect(isReplacedCoachNote(note)).toBe(true);
    const c = edc('2026-12-01', week, [note], null);
    expect(c.status).toBe('scheduled');
    expect(c.scheduled?.name).toBe('6×4');
    expect(c.scheduled?.durationMin).toBe(38);
    expect(c.scheduled?.blocks?.length).toBe(3);
  });
  it('stays replaced while you have your own pick or chose the app’s recommendation', () => {
    expect(edc('2026-12-01', { ...week, days: { '2026-12-01': { status: 'available', maxMinutes: null, skipCalendar: true } } }, [note], null).status).toBe('available');
    expect(edc('2026-12-01', { ...week, days: { '2026-12-01': { status: 'pinned', maxMinutes: null, pinned: { workoutId: 'endurance', durationMin: 90 } } } }, [note], null).status).toBe('pinned');
  });
  it('ordinary notes are not workouts', () => {
    expect(isReplacedCoachNote({ ...note, name: 'Dentist' })).toBe(false);
    expect(isReplacedCoachNote({ ...note, externalId: 'x' })).toBe(false);
  });
});

import { parseIcuDescription } from '../src/engine/workoutDoc';
describe('steps from a workout description (when the structured steps are missing)', () => {
  const desc = '6x4 \t  10 mins warm up 3x\t   4 mins z4-5 (100%) \t   2 mins rest\n\nWarmup\n- Warm-up 10m ramp 50-72%\n\nIntervals 3x\n- Work 4m 100%\n- Recovery 2m 50-55%\n\nRecover\n- Easy 6m 45-55%\n\nIntervals 3x\n- Work 4m 100%\n- Recovery 2m 50-55%\n\nCooldown\n- Cool-down 10m 45-55%\n\nFueling: Carb-rich meal 2-3 h before.';
  it('reads the 6×4 exactly', () => {
    const b = parseIcuDescription(desc)!;
    expect(b.map((x) => `${x.reps}x${x.steps.map((s) => `${s.durationSec}@${s.low}-${s.high}${s.ramp ? 'r' : ''}`).join('/')}`)).toEqual([
      '1x600@50-72r', '3x240@100-100/120@50-55', '1x360@45-55', '3x240@100-100/120@50-55', '1x600@45-55',
    ]);
  });
  it('a replaced-coach note without structured steps still shows its steps and real length', () => {
    const note = { id: 'n', date: '2026-12-01', category: 'NOTE', type: null, name: 'Coach’s plan: 6×4 (you changed this day)', plannedSec: null, description: desc, externalId: 'tacoach-2026-12-01-custom-a-L0-b' } as any;
    const c = edc('2026-12-01', { startDate: '2026-11-30', hours: 8, days: {} } as any, [note], null);
    expect(c.scheduled?.blocks?.length).toBe(5);
    expect(c.scheduled?.durationMin).toBe(62);
  });
  it('plain text is not mistaken for steps', () => {
    expect(parseIcuDescription('Ride easy with the group, coffee stop')).toBeNull();
  });
});

describe('coach: everyone view with riders who changed their day', () => {
  it('a rider’s “you changed this day” note is the same send, marked as changed — not a separate one', () => {
    const ev = (x: string, name: string, category = 'WORKOUT') => ({ id: x, date: '2026-12-05', category, name, externalId: x }) as any;
    const g = groupSent([
      { rider: { id: 'a', rider: 'A' } as any, events: [ev('tacoach-2026-12-05-custom-abc-L0-aaa1', '3×12')] },
      { rider: { id: 'k', rider: 'Kyle' } as any, events: [ev('tacoach-2026-12-05-custom-abc-L0-kkk2', 'Coach’s plan: 3×12 (you changed this day)', 'NOTE')] },
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].name).toBe('3×12');
    expect(g[0].items.map((i) => [i.rider.rider, !!i.changed])).toEqual([['A', false], ['Kyle', true]]);
  });
});

describe('backup workouts sent by the coach', () => {
  it('a backup note rides with its main workout in the Everyone view', () => {
    const ev = (x: string, name: string, category = 'WORKOUT') => ({ id: x, date: '2026-12-08', category, name, externalId: x }) as any;
    const g = groupSent([{ rider: { id: 'a', rider: 'A' } as any, events: [ev('tacoach-2026-12-08-custom_x-L0-aaa1', '3h Endurance'), ev('tacoach-2026-12-08-backup-bbb2', 'Backup: 4×6 min Z4', 'NOTE')] }]);
    expect(g.map((x) => x.name)).toEqual(['3h Endurance']);
    expect(g[0].items[0].extra).toEqual(['tacoach-2026-12-08-backup-bbb2']);
  });
  it('the backup note carries steps the rider app can read back', async () => {
    const { blocksToIcuText } = await import('../src/engine/icuExport');
    const { parseIcuDescription } = await import('../src/engine/workoutDoc');
    const { describeWorkout } = await import('../src/engine/describe');
    const w = describeWorkout('4x6 mins z4, 4 mins rest', 290);
    const desc = [`If you can’t do “3h Endurance”: 4x6 mins z4, 4 mins rest`, blocksToIcuText(w.blocks, 'power')].join('\n\n');
    const back = parseIcuDescription(desc)!;
    // 4 × 6 min of work (the last rep has no rest after it, so it's written on its own)
    const work = back.flatMap((b) => Array.from({ length: b.reps }, () => b.steps.filter((s) => s.durationSec === 360 && s.low >= 90))).flat();
    expect(work.length).toBe(4);
  });
  it('a one-block workout is the main set, not a warm-up', async () => {
    const { blocksToIcuText } = await import('../src/engine/icuExport');
    const { describeWorkout } = await import('../src/engine/describe');
    expect(blocksToIcuText(describeWorkout('ride 3 hrs outside', 290).blocks, 'power')).toMatch(/^Main set/);
  });
});
