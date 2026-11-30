// Strength sessions recorded on a Garmin watch: the activity's FIT file holds every set (exercise,
// reps, weight, active/rest). intervals.icu keeps that original file, so the app downloads it and
// reads the sets with Garmin's own FIT SDK (loaded only when needed).
import type { LiftSummary } from '../engine/types';
import { summarizeLifts, type HevyWorkout } from './hevy';

const title = (camel: string) =>
  camel
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/\bDb\b/g, 'Dumbbell');

interface FitSet {
  setType?: string;
  repetitions?: number | null;
  weight?: number | null;
  duration?: number | null;
  category?: string | string[] | number | number[];
  categorySubtype?: number | number[];
}
interface FitTitle {
  exerciseCategory?: string | number;
  exerciseName?: number;
  wktStepName?: string;
}

/** Exercise name for a set: your custom title from the workout if there is one, else Garmin's catalogue name. */
export function exerciseName(s: FitSet, titles: FitTitle[], types: Record<string, Record<number, string>>): string {
  const cat = Array.isArray(s.category) ? s.category[0] : s.category;
  const sub = Array.isArray(s.categorySubtype) ? s.categorySubtype[0] : s.categorySubtype;
  const custom = titles.find((t) => t.exerciseCategory === cat && t.exerciseName === sub && t.wktStepName);
  if (custom?.wktStepName) return custom.wktStepName;
  if (typeof cat !== 'string' || cat === 'unknown') return 'Exercise';
  const n = sub != null ? types[`${cat}ExerciseName`]?.[sub] : undefined;
  return n ? title(n) : title(cat);
}

/** Parse a Garmin strength FIT file into exercises with their sets. Null when the file has no sets. */
export async function liftsFromFit(bytes: Uint8Array): Promise<LiftSummary | null> {
  const { Decoder, Stream, Profile } = await import('@garmin/fitsdk');
  const d = new Decoder(Stream.fromByteArray(Array.from(bytes)));
  if (!d.isFIT()) return null;
  const { messages } = d.read();
  const sets = ((messages as Record<string, unknown>).setMesgs ?? []) as FitSet[];
  const titles = ((messages as Record<string, unknown>).exerciseTitleMesgs ?? []) as FitTitle[];
  const active = sets.filter((s) => s.setType === 'active' || s.setType === undefined);
  if (!active.length) return null;
  const types = Profile.types as unknown as Record<string, Record<number, string>>;
  // consecutive sets of the same exercise → one exercise
  const exercises: HevyWorkout['exercises'] = [];
  for (const s of active) {
    const name = exerciseName(s, titles, types);
    const set = { type: 'normal' as const, weight_kg: s.weight != null && s.weight > 0 ? Math.round(s.weight * 10) / 10 : null, reps: s.repetitions ?? null, duration_seconds: s.duration != null ? Math.round(s.duration) : null };
    const last = exercises[exercises.length - 1];
    if (last && last.title === name) last.sets.push(set);
    else exercises.push({ title: name, exercise_template_id: '', sets: [set] });
  }
  return summarizeLifts({ id: '', title: '', start_time: '', end_time: '', exercises });
}
