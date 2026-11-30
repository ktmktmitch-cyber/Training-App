// Hevy (strength-training log) — https://api.hevyapp.com, key from hevy.com → Settings → Developer
// (needs Hevy Pro). Hevy allows browser requests (CORS *), so the app talks to it directly.
//
//  * Hevy → app: your logged lifts count as strength sessions (planned vs done, days since lifting…),
//    with sets, volume and estimated maxes on the Strength page.
//  * App → Hevy: a planned strength session becomes a Hevy routine (in a "Training App" folder) that
//    you can follow set by set in Hevy — including its Garmin / Apple Watch apps.
// The key is stored on this device only (not in synced settings, which your coach can read).
import type { Activity, ISODate, LiftSummary, StrengthSession } from '../engine/types';
import { load, save } from './storage';

const BASE = 'https://api.hevyapp.com/v1';
const K_KEY = 'ta.hevy.key';
const K_DATA = 'ta.hevy.v1';
const K_ROUTINES = 'ta.hevy.routines';

export const getHevyKey = (): string => load<string>(K_KEY, '');
export const setHevyKey = (k: string) => save(K_KEY, k.trim());

export interface HevySet {
  type: 'warmup' | 'normal' | 'failure' | 'dropset';
  weight_kg: number | null;
  reps: number | null;
  distance_meters?: number | null;
  duration_seconds?: number | null;
  rpe?: number | null;
}
export interface HevyWorkout {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  updated_at?: string;
  exercises: { title: string; exercise_template_id: string; notes?: string | null; sets: HevySet[] }[];
}
export interface HevyTemplate {
  id: string;
  title: string;
  type?: string;
  primary_muscle_group?: string;
  is_custom?: boolean;
}
export interface HevyStore {
  workouts: HevyWorkout[];
  lastSync: string | null; // ISO
}

export class HevyError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function hevy<T>(key: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers: { accept: 'application/json', 'api-key': key, ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers as Record<string, string>) } });
  } catch (e) {
    throw new HevyError(0, `Couldn’t reach Hevy (${(e as Error).message}).`);
  }
  if (res.status === 401 || res.status === 403) throw new HevyError(res.status, 'Hevy rejected the API key. Check it at hevy.com → Settings → Developer (the API needs Hevy Pro).');
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = j.error || j.message || msg;
    } catch {
      /* not json */
    }
    throw new HevyError(res.status, `Hevy: ${msg}`);
  }
  const t = await res.text();
  return (t ? JSON.parse(t) : null) as T;
}

export const hevyUser = (key: string) => hevy<{ data?: { name?: string; id?: string } } & { name?: string }>(key, '/user/info');

/** Your Hevy workouts since `oldest` (pages of 10, newest first). */
export async function fetchHevyWorkouts(key: string, oldest: ISODate, maxPages = 30): Promise<HevyWorkout[]> {
  const out: HevyWorkout[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await hevy<{ page: number; page_count: number; workouts: HevyWorkout[] }>(key, `/workouts?page=${page}&pageSize=10`);
    out.push(...(r?.workouts ?? []));
    const last = r?.workouts?.[r.workouts.length - 1];
    if (!r || page >= r.page_count || !last || last.start_time.slice(0, 10) < oldest) break;
  }
  return out.filter((w) => w.start_time.slice(0, 10) >= oldest);
}

/** Changes since the last sync (updated or deleted workouts). */
export async function fetchHevyEvents(key: string, since: string, maxPages = 20): Promise<{ updated: HevyWorkout[]; deleted: string[] }> {
  const updated: HevyWorkout[] = [];
  const deleted: string[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = await hevy<{ page: number; page_count: number; events: ({ type: 'updated'; workout: HevyWorkout } | { type: 'deleted'; id: string })[] }>(key, `/workouts/events?page=${page}&pageSize=10&since=${encodeURIComponent(since)}`).catch((e: HevyError) => {
      if (e.status === 404) return null; // no events
      throw e;
    });
    for (const ev of r?.events ?? []) ev.type === 'updated' ? updated.push(ev.workout) : deleted.push(ev.id);
    if (!r || page >= r.page_count) break;
  }
  return { updated, deleted };
}

export const loadHevyStore = (): HevyStore => load<HevyStore>(K_DATA, { workouts: [], lastSync: null });

/** Full sync the first time (last ~4 months), then just the changes. */
export async function syncHevy(key: string, oldest: ISODate): Promise<HevyStore> {
  const cur = loadHevyStore();
  const started = new Date().toISOString();
  let workouts: HevyWorkout[];
  if (!cur.lastSync || !cur.workouts.length) workouts = await fetchHevyWorkouts(key, oldest);
  else {
    const { updated, deleted } = await fetchHevyEvents(key, cur.lastSync);
    const byId = new Map(cur.workouts.map((w) => [w.id, w]));
    for (const id of deleted) byId.delete(id);
    for (const w of updated) byId.set(w.id, w);
    workouts = [...byId.values()].filter((w) => w.start_time.slice(0, 10) >= oldest);
  }
  workouts.sort((a, b) => b.start_time.localeCompare(a.start_time));
  const store = { workouts, lastSync: started };
  save(K_DATA, store);
  return store;
}

export function clearHevy(): void {
  save(K_DATA, { workouts: [], lastSync: null });
  save(K_KEY, '');
  save(K_ROUTINES, {});
}

// ---------- Hevy workouts → activities ----------

const localDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const localStamp = (iso: string) => {
  const d = new Date(iso);
  return `${localDate(iso)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
};

/** Epley estimated one-rep max. */
export const e1rm = (kg: number, reps: number) => (reps <= 0 ? 0 : reps === 1 ? kg : kg * (1 + reps / 30));

export function summarizeLifts(w: HevyWorkout): LiftSummary {
  const exercises = w.exercises.map((e) => {
    const work = e.sets.filter((s) => s.type !== 'warmup');
    const volumeKg = work.reduce((a, s) => a + (s.weight_kg ?? 0) * (s.reps ?? 0), 0);
    const best = work.filter((s) => s.weight_kg && s.reps).sort((a, b) => e1rm(b.weight_kg!, b.reps!) - e1rm(a.weight_kg!, a.reps!))[0];
    return { title: e.title, sets: work.length, top: best ? { kg: best.weight_kg, reps: best.reps } : null, e1rm: best ? Math.round(e1rm(best.weight_kg!, best.reps!) * 10) / 10 : null, volumeKg: Math.round(volumeKg) };
  });
  return { exercises, sets: exercises.reduce((a, e) => a + e.sets, 0), volumeKg: exercises.reduce((a, e) => a + e.volumeKg, 0) };
}

/** A Hevy workout as an activity (strength). */
export function hevyToActivity(w: HevyWorkout): Activity {
  const secs = Math.max(0, (new Date(w.end_time).getTime() - new Date(w.start_time).getTime()) / 1000);
  return {
    id: `hevy-${w.id}`,
    date: localDate(w.start_time),
    startTime: localStamp(w.start_time),
    name: w.title || 'Strength',
    type: 'WeightTraining',
    isRide: false,
    isStrength: true,
    movingSec: Math.round(secs),
    tss: Math.round((secs / 3600) * 35), // rough: lifting ~30-40 TSS/h
    intensity: null,
    normalizedPower: null,
    avgHr: null,
    powerZoneSecs: null,
    hrZoneSecs: null,
    source: 'hevy',
    lifts: summarizeLifts(w),
  };
}

/**
 * Add Hevy sessions to your activities. If intervals.icu already has the session (e.g. recorded on your
 * watch too — strength on the same day within 90 minutes), the Hevy sets are attached to it instead.
 */
export function mergeHevy(activities: Activity[], workouts: HevyWorkout[]): Activity[] {
  if (!workouts.length) return activities;
  const out = [...activities];
  for (const w of workouts) {
    const h = hevyToActivity(w);
    const t = new Date(w.start_time).getTime();
    const i = out.findIndex((a) => a.isStrength && a.source !== 'hevy' && a.date === h.date && (!a.startTime || Math.abs(new Date(a.startTime).getTime() - new Date(h.startTime!).getTime()) < 90 * 60_000 || Math.abs(t - new Date(a.startTime).getTime()) < 90 * 60_000));
    if (i >= 0) out[i] = { ...out[i], lifts: h.lifts, name: out[i].name === 'Strength' || out[i].name === 'Weight Training' ? h.name : out[i].name };
    else out.push(h);
  }
  return out.sort((a, b) => (a.startTime ?? a.date).localeCompare(b.startTime ?? b.date));
}

// ---------- App sessions → Hevy routines ----------

/** Likely Hevy names for the app's exercises (matched against your Hevy exercise list). */
const HEVY_NAMES: Record<string, string[]> = {
  'Back Squat': ['Squat (Barbell)', 'Full Squat'],
  'Goblet Squat': ['Goblet Squat', 'Goblet Squat (Kettlebell)', 'Goblet Squat (Dumbbell)'],
  'Tempo Squat (3 s down, pause)': ['Squat (Bodyweight)', 'Bodyweight Squat', 'Air Squat'],
  'Leg Press': ['Leg Press (Machine)', 'Leg Press'],
  'Front Squat': ['Front Squat', 'Front Squat (Barbell)'],
  'DB Front-Rack Squat': ['Squat (Dumbbell)', 'Goblet Squat'],
  'Skater Squat': ['Skater Squat', 'Pistol Squat'],
  'Trap-Bar Deadlift': ['Trap Bar Deadlift', 'Deadlift (Trap bar)', 'Deadlift (Trap Bar)'],
  Deadlift: ['Deadlift (Barbell)', 'Deadlift'],
  'DB Romanian Deadlift': ['Romanian Deadlift (Dumbbell)'],
  'Single-Leg RDL (slow)': ['Single Leg Romanian Deadlift (Bodyweight)', 'Single Leg Romanian Deadlift'],
  'Romanian Deadlift': ['Romanian Deadlift (Barbell)', 'Romanian Deadlift'],
  'Single-Leg DB RDL': ['Single Leg Romanian Deadlift (Dumbbell)'],
  'Single-Leg Hip Thrust': ['Single Leg Hip Thrust', 'Hip Thrust (Bodyweight)'],
  'Bulgarian Split Squat (DB)': ['Bulgarian Split Squat', 'Bulgarian Split Squat (Dumbbell)'],
  'Bulgarian Split Squat (barbell)': ['Bulgarian Split Squat (Barbell)', 'Bulgarian Split Squat'],
  'Bulgarian Split Squat (3 s lowering)': ['Bulgarian Split Squat'],
  'Step-Up (knee-height box)': ['Step Up', 'Dumbbell Step Up'],
  'Barbell Step-Up': ['Step Up (Barbell)', 'Step Up'],
  'DB Step-Up': ['Dumbbell Step Up', 'Step Up'],
  'Step-Up (high box)': ['Step Up'],
  'Hip Thrust': ['Hip Thrust (Barbell)', 'Hip Thrust (Machine)', 'Hip Thrust'],
  'Barbell Hip Thrust': ['Hip Thrust (Barbell)'],
  'DB Hip Thrust': ['Hip Thrust (Dumbbell)', 'Hip Thrust'],
  'Single-Leg Glute Bridge': ['Single Leg Glute Bridge', 'Glute Bridge'],
  'Lying Leg Curl': ['Lying Leg Curl (Machine)', 'Lying Leg Curl'],
  'Nordic Curl (assisted)': ['Nordic Hamstrings Curls', 'Nordic Hamstring Curl', 'Nordic Curl'],
  'Standing Calf Raise': ['Standing Calf Raise (Machine)', 'Calf Raise (Standing)', 'Standing Calf Raise'],
  'Barbell Calf Raise': ['Standing Calf Raise (Barbell)', 'Calf Raise (Barbell)'],
  'Single-Leg DB Calf Raise': ['Single Leg Standing Calf Raise (Dumbbell)', 'Standing Calf Raise (Dumbbell)'],
  'Single-Leg Calf Raise': ['Single Leg Standing Calf Raise', 'Standing Calf Raise'],
  'Pull-Up or Lat Pulldown': ['Pull Up', 'Lat Pulldown (Cable)'],
  'Barbell Row': ['Bent Over Row (Barbell)', 'Barbell Row'],
  '1-Arm DB Row': ['Dumbbell Row', 'Single Arm Dumbbell Row'],
  'Inverted Row or Band Row': ['Inverted Row', 'Bent Over Row (Band)'],
  'DB Bench Press': ['Bench Press (Dumbbell)'],
  'Bench Press': ['Bench Press (Barbell)'],
  'DB Floor Press': ['Floor Press (Dumbbell)', 'Floor Press'],
  'Push-Up': ['Push Up'],
  'Cable Pallof Press': ['Pallof Press', 'Pallof Press (Cable)'],
  'Band Pallof Press': ['Pallof Press', 'Pallof Press (Band)'],
  'Suitcase Carry': ['Suitcase Carry', "Farmer's Walk"],
  'Side Plank': ['Side Plank'],
  'Ab-Wheel Rollout': ['Ab Wheel', 'Ab Wheel Rollout'],
  'Dead Bug': ['Dead Bug'],
  'Copenhagen Plank': ['Copenhagen Plank', 'Side Plank'],
  'Box Jump': ['Box Jump'],
  'Squat Jump (small)': ['Jump Squat', 'Squat Jump'],
  'Box Jump (low box)': ['Box Jump'],
  'Squat Jump': ['Jump Squat', 'Squat Jump'],
  'Broad Jump': ['Broad Jump', 'Jump Squat'],
  'KB Swing (explosive)': ['Kettlebell Swing'],
  'Lateral Bound': ['Lateral Bound', 'Lateral Jumps', 'Skater Jumps'],
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\bdb\b/g, 'dumbbell')
    .replace(/\bkb\b/g, 'kettlebell')
    .replace(/\bbb\b/g, 'barbell')
    .replace(/[-_/]/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const tokens = (s: string) => new Set(norm(s).split(' ').filter((t) => t && !['the', 'or', 'a', 's', 'slow', 'down', 'pause', 'lowering', 'explosive', 'assisted', 'high', 'low', 'box', 'small', 'knee', 'height'].includes(t)));

/** Best Hevy exercise for one of the app's exercises (null when nothing is close). */
export function matchTemplate(name: string, templates: HevyTemplate[]): HevyTemplate | null {
  const byTitle = new Map(templates.map((t) => [norm(t.title), t]));
  for (const c of HEVY_NAMES[name] ?? []) {
    const t = byTitle.get(norm(c));
    if (t) return t;
  }
  const want = tokens(name);
  let best: HevyTemplate | null = null;
  let bestScore = 0;
  for (const t of templates) {
    const have = tokens(t.title);
    const inter = [...want].filter((x) => have.has(x)).length;
    const score = inter / Math.max(1, new Set([...want, ...have]).size);
    if (score > bestScore) {
      best = t;
      bestScore = score;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

let templatesCache: HevyTemplate[] | null = null;
export async function fetchHevyTemplates(key: string): Promise<HevyTemplate[]> {
  if (templatesCache) return templatesCache;
  const out: HevyTemplate[] = [];
  for (let page = 1; page <= 60; page++) {
    const r = await hevy<{ page: number; page_count: number; exercise_templates: HevyTemplate[] }>(key, `/exercise_templates?page=${page}&pageSize=100`);
    out.push(...(r?.exercise_templates ?? []));
    if (!r || page >= r.page_count) break;
  }
  templatesCache = out;
  return out;
}

/** "4-6" → range, "6/leg" → 6, "30 s/side" → 30 s. */
export function parseReps(reps: string): { reps: number | null; rep_range: { start: number; end: number } | null; duration_seconds: number | null; note: string | null } {
  const t = reps.trim();
  const secs = t.match(/^(\d+)\s*s\b/);
  if (secs) return { reps: null, rep_range: null, duration_seconds: Number(secs[1]), note: /side|leg/.test(t) ? t : null };
  const range = t.match(/^(\d+)\s*-\s*(\d+)/);
  if (range) return { reps: null, rep_range: { start: Number(range[1]), end: Number(range[2]) }, duration_seconds: null, note: /leg|side/.test(t) ? 'each side' : null };
  const one = t.match(/^(\d+)/);
  if (one) return { reps: Number(one[1]), rep_range: null, duration_seconds: null, note: /leg|side/.test(t) ? 'each side' : null };
  return { reps: null, rep_range: null, duration_seconds: null, note: t };
}
export function parseRest(rest: string): number | null {
  const m = rest.match(/(\d+)(?:\s*-\s*(\d+))?\s*(min|s)/);
  if (!m) return null;
  const v = m[2] ? (Number(m[1]) + Number(m[2])) / 2 : Number(m[1]);
  return Math.round(m[3] === 'min' ? v * 60 : v);
}

export function routinePayload(s: StrengthSession, title: string, templates: HevyTemplate[], folderId: number | null) {
  const missing: string[] = [];
  const exercises = s.exercises.flatMap((e) => {
    const t = matchTemplate(e.name, templates);
    if (!t) {
      missing.push(e.name);
      return [];
    }
    const r = parseReps(e.reps);
    const notes = [e.load, r.note, e.notes].filter(Boolean).join(' · ');
    return [
      {
        exercise_template_id: t.id,
        superset_id: null,
        rest_seconds: parseRest(e.rest),
        notes: notes || null,
        sets: Array.from({ length: Math.max(1, e.sets) }, () => ({ type: 'normal' as const, weight_kg: null, reps: r.reps, distance_meters: null, duration_seconds: r.duration_seconds, custom_metric: null, rep_range: r.rep_range })),
      },
    ];
  });
  const notes = [s.focus, s.timing, missing.length ? `Not found in Hevy (add yourself): ${missing.join(', ')}` : ''].filter(Boolean).join('\n');
  return { routine: { title, folder_id: folderId, notes, exercises }, missing };
}

/** Send a planned session to Hevy as a routine (updates the same routine next time). */
export async function sendSessionToHevy(key: string, s: StrengthSession): Promise<{ title: string; missing: string[]; updated: boolean }> {
  const templates = await fetchHevyTemplates(key);
  const title = `TA · ${s.title}`;
  // folder
  const folders = await hevy<{ routine_folders: { id: number; title: string }[] }>(key, '/routine_folders?page=1&pageSize=10').catch(() => ({ routine_folders: [] }));
  let folder = folders.routine_folders?.find((f) => f.title === 'Training App')?.id ?? null;
  if (folder == null) {
    const r = await hevy<{ routine_folder?: { id: number } }>(key, '/routine_folders', { method: 'POST', body: JSON.stringify({ routine_folder: { title: 'Training App' } }) }).catch(() => null);
    folder = r?.routine_folder?.id ?? null;
  }
  const { routine, missing } = routinePayload(s, title, templates, folder);
  if (!routine.exercises.length) throw new HevyError(0, 'None of this session’s exercises were found in your Hevy exercise list.');
  const known = load<Record<string, string>>(K_ROUTINES, {});
  if (known[title]) {
    try {
      const { folder_id: _f, ...upd } = routine;
      await hevy(key, `/routines/${known[title]}`, { method: 'PUT', body: JSON.stringify({ routine: upd }) });
      return { title, missing, updated: true };
    } catch (e) {
      if ((e as HevyError).status !== 404) throw e; // deleted in Hevy → create again
    }
  }
  const r = await hevy<{ routine?: { id: string }[] | { id: string } }>(key, '/routines', { method: 'POST', body: JSON.stringify({ routine }) });
  const id = Array.isArray(r?.routine) ? r!.routine[0]?.id : (r?.routine as { id: string } | undefined)?.id;
  if (id) save(K_ROUTINES, { ...known, [title]: id });
  return { title, missing, updated: false };
}
