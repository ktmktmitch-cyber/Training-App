import type { Activity, PlannedWorkout, WorkoutCategory } from '../engine/types';

export type Tone = 'rest' | 'easy' | 'tempo' | 'threshold' | 'vo2' | 'strength';

const CATEGORY_TONE: Partial<Record<WorkoutCategory, Tone>> = {
  rest: 'rest',
  recovery: 'easy',
  endurance: 'easy',
  durability: 'easy',
  openers: 'easy',
  tempo: 'tempo',
  sweetspot: 'tempo',
  threshold: 'threshold',
  race_sim: 'threshold',
  test: 'threshold',
  vo2max: 'vo2',
  anaerobic: 'vo2',
  sprint: 'vo2',
  race: 'vo2',
};

/** The colour a workout wears everywhere: blue easy/Zone 2, green tempo, amber threshold, red VO2max. */
export function toneOf(r: PlannedWorkout | null | undefined, strength = false): Tone {
  if (!r) return strength ? 'strength' : 'rest';
  if (r.category === 'group') return r.intensity === 'hard' ? 'threshold' : r.intensity === 'moderate' ? 'tempo' : 'easy';
  return CATEGORY_TONE[r.category] ?? (r.intensity === 'hard' ? 'vo2' : r.intensity === 'moderate' ? 'tempo' : 'easy');
}

/** A ride you did, by how hard it was (IF). */
export function toneOfRide(a: Activity | undefined): Tone {
  if (!a) return 'rest';
  if (a.isStrength) return 'strength';
  // by time in zone when there's power: 8+ min above threshold reads as a VO2 day, and so on
  const z = a.powerZoneSecs;
  if (z && z.length >= 5) {
    const above = (z[4] ?? 0) + (z[5] ?? 0) + (z[6] ?? 0);
    if (above >= 480) return 'vo2';
    if ((z[3] ?? 0) >= 900) return 'threshold';
    if ((z[2] ?? 0) >= 1200) return 'tempo';
    return 'easy';
  }
  const f = a.intensity ?? 0.65;
  return f < 0.76 ? 'easy' : f < 0.86 ? 'tempo' : f < 0.96 ? 'threshold' : 'vo2';
}

