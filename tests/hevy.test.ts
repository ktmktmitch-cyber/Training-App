import { describe, expect, it } from 'vitest';
import { buildStrengthSession } from '../src/engine/strength';
import { e1rm, matchTemplate, mergeHevy, parseReps, parseRest, routinePayload, summarizeLifts, type HevyTemplate, type HevyWorkout } from '../src/lib/hevy';

const T: HevyTemplate[] = [
  { id: 'sq', title: 'Squat (Barbell)' }, { id: 'rdl', title: 'Romanian Deadlift (Barbell)' }, { id: 'bss', title: 'Bulgarian Split Squat' },
  { id: 'pu', title: 'Pull Up' }, { id: 'bp', title: 'Bench Press (Barbell)' }, { id: 'ht', title: 'Hip Thrust (Barbell)' },
  { id: 'cr', title: 'Standing Calf Raise (Machine)' }, { id: 'dl', title: 'Deadlift (Barbell)' }, { id: 'bj', title: 'Box Jump' },
  { id: 'row', title: 'Bent Over Row (Barbell)' }, { id: 'db', title: 'Dead Bug' },
];

describe('Hevy', () => {
  it('maps the app’s exercises to Hevy exercises', () => {
    expect(matchTemplate('Back Squat', T)?.id).toBe('sq');
    expect(matchTemplate('Romanian Deadlift', T)?.id).toBe('rdl');
    expect(matchTemplate('Bulgarian Split Squat (DB)', T)?.id).toBe('bss');
    expect(matchTemplate('Pull-Up or Lat Pulldown', T)?.id).toBe('pu');
    expect(matchTemplate('Totally Unknown Move', T)).toBeNull();
  });
  it('turns reps and rest into Hevy sets', () => {
    expect(parseReps('4-6')).toMatchObject({ reps: null, rep_range: { start: 4, end: 6 } });
    expect(parseReps('6/leg')).toMatchObject({ reps: 6, note: 'each side' });
    expect(parseReps('30 s/side').duration_seconds).toBe(30);
    expect(parseRest('2-3 min')).toBe(150);
    expect(parseRest('90 s')).toBe(90);
  });
  it('builds a routine from a planned session, listing exercises it can’t find', () => {
    const s = buildStrengthSession('MS', 'barbell', 'intermediate', 0);
    const { routine, missing } = routinePayload(s, 'TA · Max Strength A', T, 7);
    expect(routine.folder_id).toBe(7);
    expect(routine.exercises.length).toBeGreaterThan(0);
    const sq = routine.exercises.find((e) => e.exercise_template_id === 'sq')!;
    expect(sq.sets.length).toBe(s.exercises.find((e) => e.name === 'Back Squat')!.sets);
    expect(sq.sets[0].rep_range).toEqual({ start: 4, end: 6 });
    expect(sq.notes).toMatch(/RPE 8/);
    expect(missing.every((m) => typeof m === 'string')).toBe(true);
  });
  const w: HevyWorkout = {
    id: 'w1', title: 'Leg day', start_time: '2026-11-28T17:00:00Z', end_time: '2026-11-28T17:50:00Z',
    exercises: [{ title: 'Squat (Barbell)', exercise_template_id: 'sq', sets: [{ type: 'warmup', weight_kg: 60, reps: 8 }, { type: 'normal', weight_kg: 100, reps: 5 }, { type: 'normal', weight_kg: 100, reps: 5 }] }],
  };
  it('summarises lifts (warm-ups excluded)', () => {
    const s = summarizeLifts(w);
    expect(s.sets).toBe(2);
    expect(s.volumeKg).toBe(1000);
    expect(s.exercises[0].e1rm).toBeCloseTo(e1rm(100, 5), 1);
  });
  it('adds Hevy sessions as strength, or attaches them to the watch-recorded session', () => {
    const added = mergeHevy([], [w]);
    expect(added[0]).toMatchObject({ isStrength: true, source: 'hevy', movingSec: 3000 });
    const d = added[0].date;
    const watch = { id: 'i9', date: d, startTime: added[0].startTime, name: 'Strength', type: 'WeightTraining', isRide: false, isStrength: true, movingSec: 3100, tss: 30, intensity: null, normalizedPower: null, avgHr: 110, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals' as const };
    const merged = mergeHevy([watch], [w]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('i9');
    expect(merged[0].lifts?.sets).toBe(2);
  });
});
