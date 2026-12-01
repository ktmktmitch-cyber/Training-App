// Correcting the sets a watch auto-detected in a strength activity. Garmin sends intervals.icu the
// original file once, so edits made later in Garmin Connect never arrive — you fix them here instead.
import type { LiftSummary } from './types';

export interface LiftRow {
  title: string;
  sets: number;
  reps: number | null;
  kg: number | null;
}

/** Epley estimate of a one-rep max (only for sets of 1-12 reps, where it's reasonable). */
export const e1rm = (kg: number | null, reps: number | null) => (kg && reps && reps <= 12 ? Math.round(kg * (1 + (reps - 1) / 30)) : null);

export function rowsToLifts(rows: LiftRow[]): LiftSummary {
  const ex = rows
    .filter((r) => r.title.trim() && r.sets > 0)
    .map((r) => ({
      title: r.title.trim(),
      sets: r.sets,
      top: r.kg || r.reps ? { kg: r.kg, reps: r.reps } : null,
      e1rm: e1rm(r.kg, r.reps),
      volumeKg: r.sets * (r.reps ?? 0) * (r.kg ?? 0),
    }));
  return { exercises: ex, sets: ex.reduce((a, e) => a + e.sets, 0), volumeKg: ex.reduce((a, e) => a + e.volumeKg, 0) };
}

export function liftsToRows(l: LiftSummary | undefined): LiftRow[] {
  return (l?.exercises ?? []).map((e) => ({ title: e.title, sets: e.sets, reps: e.top?.reps ?? null, kg: e.top?.kg ?? null }));
}

/** Plain-text list for the activity description (and watch-style readability). */
export function liftsText(l: LiftSummary): string {
  return l.exercises.map((e) => `- ${e.title}: ${e.sets} × ${e.top?.reps ?? '?'}${e.top?.kg ? ` @ ${e.top.kg} kg` : ''}`).join('\n');
}

/** An activity description with its [Exercises] section replaced (or removed when text is null); the rest is kept. */
export function withExercises(description: string, text: string | null): string {
  const rest = description.replace(/\n*\[Exercises\][\s\S]*?\[\/Exercises\]\n*/g, '\n\n').trim();
  return [rest, text ? `[Exercises]\n${text}\n[/Exercises]` : ''].filter(Boolean).join('\n\n');
}
