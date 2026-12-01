import { describe, expect, it } from 'vitest';
import { e1rm, liftsText, liftsToRows, rowsToLifts, withExercises } from '../src/engine/liftEdit';

describe('correcting strength exercises', () => {
  const rows = [
    { title: 'Back Squat', sets: 4, reps: 5, kg: 100 },
    { title: 'Bulgarian Split Squat', sets: 3, reps: 8, kg: 20 },
    { title: '', sets: 3, reps: 8, kg: null },
  ];
  it('builds the summary the app uses (sets, volume, estimated max)', () => {
    const l = rowsToLifts(rows);
    expect(l.exercises).toHaveLength(2);
    expect(l.sets).toBe(7);
    expect(l.volumeKg).toBe(4 * 5 * 100 + 3 * 8 * 20);
    expect(l.exercises[0].e1rm).toBe(e1rm(100, 5));
    expect(liftsToRows(l)).toEqual(rows.slice(0, 2));
  });
  it('writes a readable list into the intervals.icu description, keeping your own text', () => {
    const l = rowsToLifts(rows);
    const d1 = withExercises('Felt strong today', liftsText(l));
    expect(d1).toBe('Felt strong today\n\n[Exercises]\n- Back Squat: 4 × 5 @ 100 kg\n- Bulgarian Split Squat: 3 × 8 @ 20 kg\n[/Exercises]');
    const d2 = withExercises(d1, '- Deadlift: 3 × 5 @ 120 kg');
    expect(d2).toBe('Felt strong today\n\n[Exercises]\n- Deadlift: 3 × 5 @ 120 kg\n[/Exercises]');
    expect(withExercises(d2, null)).toBe('Felt strong today');
  });
});
