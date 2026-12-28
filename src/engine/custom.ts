// Your own workouts: built step by step in the Library, saved with your synced settings, and turned
// into normal library templates so they work everywhere a library workout does (put on a day,
// pick on a day card, send to intervals.icu / Garmin, export, coach sends, review).
import type { Block, Intensity, WorkoutCategory } from './types';
import type { Sport } from './runswim';
import { ALL_WORKOUTS, blocksLoad, WORKOUT_BY_ID, type WorkoutTemplate } from './workouts';
import { CATEGORY_ZONE, TEMPLATE_ZONE, workoutZoneMinutes, zoneScore, type ProgZone } from './progression';

export interface CustomWorkout {
  id: string; // 'custom-…'
  name: string;
  sport: Sport;
  blocks: Block[];
  notes?: string;
  updatedAt: number;
  /** made for one go (e.g. from a description): usable on a day or sent to teammates, but not listed in your library */
  oneOff?: boolean;
  /** made by a coach as part of a planned week (shown as the coach's plan, not your own pick) */
  coachPlan?: boolean;
  /** the builder's nested layout (repeat groups), so it reopens the way it was built; blocks are its flattened form */
  tree?: import('./builderTree').Unit[];
  /** you changed it in the builder: never rebuilt from its description */
  edited?: boolean;
  /** built from its description by this parser version (rebuilt when the parser improves) */
  parsedWith?: number;
  /** a backup ("if you can't …") swapped in for the day's main workout: what to swap back to (id null = the workout on your calendar) */
  backupOf?: { id: string | null; name: string; durationMin: number; level?: number; exact?: boolean };
}

export const CUSTOM_PREFIX = 'custom-';
export const newCustomId = () => `${CUSTOM_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Category and intensity from what the workout actually contains. */
export function classify(blocks: Block[]): { category: WorkoutCategory; intensity: Intensity; key: boolean } {
  const steps = blocks.flatMap((b) => Array.from({ length: b.reps }, () => b.steps).flat());
  const total = steps.reduce((a, s) => a + s.durationSec, 0) || 1;
  const time = (lo: number) => steps.filter((s) => (s.low + s.high) / 2 >= lo).reduce((a, s) => a + s.durationSec, 0);
  const peak = Math.max(0, ...steps.filter((s) => s.durationSec >= 10).map((s) => (s.low + s.high) / 2));
  const { ifactor } = blocksLoad(blocks);
  let category: WorkoutCategory;
  if (peak >= 150 && time(150) < 120) category = 'sprint';
  else if (time(121) >= 120) category = 'anaerobic';
  else if (time(106) >= 300) category = 'vo2max';
  else if (time(95) >= 480) category = 'threshold';
  else if (time(84) >= 600) category = 'sweetspot';
  else if (time(76) >= 600) category = 'tempo';
  else if (ifactor < 0.6 && total <= 3600) category = 'recovery';
  else category = 'endurance';
  const intensity: Intensity = ['sprint', 'anaerobic', 'vo2max', 'threshold'].includes(category) ? 'hard' : ['sweetspot', 'tempo'].includes(category) ? 'moderate' : 'easy';
  return { category, intensity, key: intensity !== 'easy' };
}

export function customTemplate(c: CustomWorkout): WorkoutTemplate {
  const { seconds } = blocksLoad(c.blocks);
  const min = Math.max(1, Math.round(seconds / 60));
  const cls = classify(c.blocks);
  return {
    id: c.id,
    name: c.name,
    category: cls.category,
    intensity: cls.intensity,
    key: cls.key,
    minMin: min,
    maxMin: min,
    levels: 1,
    purpose: c.notes?.trim() || 'Your own workout.',
    tags: c.oneOff ? ['custom', 'oneoff'] : ['custom'],
    sport: c.sport === 'ride' ? undefined : c.sport,
    build: () => ({ name: c.name, blocks: c.blocks }),
  };
}

/** Make your workouts available as library templates (replacing any previously registered). */
export function registerCustomWorkouts(list: CustomWorkout[]): void {
  for (let i = ALL_WORKOUTS.length - 1; i >= 0; i--) if (ALL_WORKOUTS[i].id.startsWith(CUSTOM_PREFIX)) ALL_WORKOUTS.splice(i, 1);
  for (const k of Object.keys(WORKOUT_BY_ID)) if (k.startsWith(CUSTOM_PREFIX)) delete WORKOUT_BY_ID[k];
  for (const k of Object.keys(TEMPLATE_ZONE)) if (k.startsWith(CUSTOM_PREFIX)) delete TEMPLATE_ZONE[k];
  for (const c of list) {
    if (!c.blocks.length) continue;
    const t = customTemplate(c);
    if (!c.oneOff) ALL_WORKOUTS.unshift(t); // one-offs open and schedule like any workout, but stay out of the lists
    WORKOUT_BY_ID[t.id] = t;
    // its training zone (from what's in it), so it gets a level and an Achievable / Productive / Stretch… rating
    TEMPLATE_ZONE[t.id] = (c.sport ?? 'ride') === 'ride' ? CATEGORY_ZONE[t.category] ?? null : null;
  }
}

/** One-off workouts you no longer use: older than 3 days and not on any day from today on. */
export function staleOneOffs(list: CustomWorkout[], scheduledFrom: Record<string, { workoutId: string }>, today: string, now = Date.now()): string[] {
  const used = new Set(Object.entries(scheduledFrom).filter(([d]) => d >= today).map(([, s]) => s.workoutId));
  // the main workout a scheduled backup can swap back to
  for (const c of list) if (used.has(c.id) && c.backupOf?.id) used.add(c.backupOf.id);
  return list.filter((c) => c.oneOff && !used.has(c.id) && now - c.updatedAt > 3 * 86400_000).map((c) => c.id);
}

/** Level (1-10) of any set of blocks in the zone they mainly train — for workouts that arrive on your calendar. */
export function blocksZoneLevel(blocks: Block[]): { zone: ProgZone; level: number } | null {
  if (!blocks.length || !blocks.every((b) => b.steps.every((s) => s.high > 0))) return null;
  const zone = CATEGORY_ZONE[classify(blocks).category];
  if (!zone) return null;
  return { zone, level: Math.round(Math.max(1, zoneScore(zone, workoutZoneMinutes(blocks)[zone])) * 10) / 10 };
}

/** "If you can’t: 4×6 min Threshold (4x6 mins z4, 4 mins rest)" in a workout's notes → the backup to swap to. */
export function backupFromNotes(notes: string | null | undefined): { name: string; text: string } | null {
  const m = (notes ?? '').match(/If you can[’']t:\s*(.+)$/m);
  if (!m) return null;
  const line = m[1].trim();
  const nm = line.match(/^(.+?)\s*\((.+)\)\s*$/);
  return nm ? { name: nm[1].trim(), text: nm[2].trim() } : { name: line, text: line };
}
