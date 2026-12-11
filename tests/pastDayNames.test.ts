import { describe, expect, it } from 'vitest';
import { genericRideName } from '../src/components/DoneWorkout';
import { snapshotWorkout } from '../src/components/WorkoutReview';
import { instantiate } from '../src/engine/planner';
import { WORKOUT_BY_ID } from '../src/engine/workouts';

describe('past day names', () => {
  it('rebuilds the app’s record of the day at its own level (so the review matches “Last 7 days”)', () => {
    const t = WORKOUT_BY_ID.ss_micro;
    const names = Array.from({ length: t.levels }, (_, l) => instantiate(t, 70, l, null, undefined, []).name);
    const pick = names.findIndex((n, i) => n !== names[0] && i > 0);
    const w = snapshotWorkout({ date: '2026-12-10', name: names[pick], templateId: 'ss_micro', durationMin: 71, tss: 81, key: true });
    expect(w?.name).toBe(names[pick]);
    expect(w?.blocks.length).toBeGreaterThan(0);
  });
  it('replaces device / workout names but keeps names you wrote', () => {
    expect(genericRideName('Endurance')).toBe(true);
    expect(genericRideName('Bloomington - Sweet Spot 3×15')).toBe(true);
    expect(genericRideName('Morning Ride')).toBe(true);
    expect(genericRideName('Banquet Ride')).toBe(false);
    expect(genericRideName('Squad ride with Carmelo')).toBe(false);
  });
});
