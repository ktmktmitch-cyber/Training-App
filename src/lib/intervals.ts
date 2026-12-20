// intervals.icu API client + normalisation into engine types.
// Works through the bundled Node proxy (/api/icu → intervals.icu, no CORS issues, key
// can live server-side) or directly from the browser with your API key.
import { addDays } from '../engine/dates';
import type { Activity, AthleteProfile, CalendarEvent, ISODate, PowerCurve, Wellness } from '../engine/types';
import type { IcuEvent } from '../engine/icuExport';

export interface Connection {
  base: string; // 'api/icu' (proxy) or 'https://intervals.icu/api/v1'
  apiKey: string; // may be empty when the server holds the key
  athleteId: string; // 'i12345' or '0' (= key owner)
  appPassword?: string;
}

/** Every kind of ride counts: road, gravel, mountain, track, cyclocross, indoor/virtual (Zwift, Peloton, MyWhoosh), e-bike, handcycle, velomobile. */
export const isRideType = (type: string | null | undefined): boolean => /ride|cycl|velomobile|handcycle|peloton|spin/i.test(type ?? '');

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// intervals.icu throttles bursts, and its "too many requests" replies carry no CORS headers, so the
// browser reports them as a network error. Keep at most a few requests in flight across the whole app
// (the Team page can otherwise fire ~25 at once) and retry transient failures with a short backoff.
const MAX_IN_FLIGHT = 3;
let inFlight = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const transient = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504);

async function call<T>(conn: Connection, path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await slot(() => callOnce<T>(conn, path, init));
    } catch (e) {
      if (attempt >= 2 || !transient(e)) throw e;
      await sleep(attempt === 0 ? 1000 : 3000);
    }
  }
}

async function callOnce<T>(conn: Connection, path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json', ...(init.headers as Record<string, string>) };
  if (conn.apiKey) headers.authorization = 'Basic ' + btoa(`API_KEY:${conn.apiKey}`);
  if (conn.appPassword) headers['x-app-password'] = conn.appPassword;
  if (!/^https?:/i.test(conn.base)) headers['x-ta'] = '1'; // bundled server: CSRF guard header
  if (init.body) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${conn.base}${path}`, { ...init, headers });
  } catch (e) {
    throw new ApiError(0, `Couldn’t reach intervals.icu (${(e as Error).message}) — it may be busy or your connection dropped. Try again in a moment.`);
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = j.error || j.message || msg;
    } catch {
      /* not json */
    }
    if (res.status === 401 || res.status === 403) msg = `intervals.icu rejected the credentials (${res.status}). Check your API key and athlete ID.`;
    throw new ApiError(res.status, msg);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

const aid = (c: Connection) => encodeURIComponent(c.athleteId || '0');

// ---------- raw shapes (subset) ----------
interface RawSport {
  types: string[];
  ftp: number | null;
  lthr: number | null;
  max_hr: number | null;
  power_zones: number[] | null;
  hr_zones: number[] | null;
  threshold_pace?: number | null;
  mmp_model?: { ftp?: number; criticalPower?: number; wPrime?: number; pMax?: number } | null;
}
interface RawAthlete {
  id: string;
  name?: string;
  firstname?: string;
  icu_resting_hr?: number | null;
  icu_weight?: number | null;
  weight?: number | null;
  icu_date_of_birth?: string | null;
  sex?: string | null;
  sportSettings?: RawSport[];
}
interface RawWellness {
  id: string;
  ctl?: number | null;
  atl?: number | null;
  rampRate?: number | null;
  hrv?: number | null;
  restingHR?: number | null;
  sleepSecs?: number | null;
  sleepScore?: number | null;
  soreness?: number | null;
  fatigue?: number | null;
  stress?: number | null;
  mood?: number | null;
  motivation?: number | null;
  sportInfo?: { type: string; eftp?: number | null; wPrime?: number | null; pMax?: number | null }[] | null;
  vo2max?: number | null;
  weight?: number | null;
}
interface RawActivity {
  id: string;
  start_date_local?: string;
  type?: string;
  name?: string;
  moving_time?: number | null;
  elapsed_time?: number | null;
  distance?: number | null;
  icu_training_load?: number | null;
  icu_intensity?: number | null;
  icu_weighted_avg_watts?: number | null;
  average_heartrate?: number | null;
  icu_zone_times?: { id: string; secs: number }[] | null;
  icu_hr_zone_times?: number[] | null;
  strava_id?: string | null;
  source?: string;
  _note?: string;
  decoupling?: number | null;
  icu_efficiency_factor?: number | null;
  icu_rpe?: number | null;
  feel?: number | null;
  paired_event_id?: number | string | null;
  interval_summary?: string[] | null;
  icu_ftp?: number | null;
  icu_variability_index?: number | null;
  average_temp?: number | null;
  average_weather_temp?: number | null;
  trainer?: boolean | null;
  icu_average_watts?: number | null;
  icu_pm_ftp?: number | null;
  icu_pm_ftp_secs?: number | null;
  icu_pm_ftp_watts?: number | null;
}
interface RawEvent {
  id: number | string;
  start_date_local: string;
  end_date_local?: string | null;
  category: string;
  name?: string | null;
  type?: string | null;
  external_id?: string | null;
  moving_time?: number | null;
  icu_training_load?: number | null;
  description?: string | null;
  workout_doc?: { steps?: RawDocStep[] } | null;
  paired_activity_id?: string | number | null;
}

export { parseWorkoutDoc } from '../engine/workoutDoc';
import { withExercises } from '../engine/liftEdit';
import type { RawDocStep } from '../engine/workoutDoc';

// ---------- normalisers ----------
export function normalizeAthlete(a: RawAthlete, latestEftp: number | null, latest?: Wellness | null): AthleteProfile {
  const ride = a.sportSettings?.find((s) => s.types?.includes('Ride')) ?? a.sportSettings?.[0];
  return {
    id: a.id,
    name: a.name || a.firstname || 'Athlete',
    ftp: ride?.ftp ?? null,
    eftp: latestEftp ?? ride?.mmp_model?.ftp ?? null,
    lthr: ride?.lthr ?? null,
    maxHr: ride?.max_hr ?? null,
    restingHr: a.icu_resting_hr ?? null,
    weightKg: a.icu_weight ?? a.weight ?? null,
    powerZones: ride?.power_zones ?? [55, 75, 90, 105, 120, 150, 999],
    hrZones: ride?.hr_zones ?? [],
    birthYear: a.icu_date_of_birth ? Number(a.icu_date_of_birth.slice(0, 4)) : null,
    sex: a.sex ?? null,
    cp: ride?.mmp_model?.criticalPower ?? null,
    wPrime: latest?.wPrime ?? ride?.mmp_model?.wPrime ?? null,
    pMax: latest?.pMax ?? ride?.mmp_model?.pMax ?? null,
    // intervals.icu stores threshold pace as a speed (m/s); ignore anything implausible
    runThresholdMps: plausible(a.sportSettings?.find((s) => s.types?.includes('Run'))?.threshold_pace, 2, 7),
    runLthr: a.sportSettings?.find((s) => s.types?.includes('Run'))?.lthr ?? null,
    swimCssMps: plausible(a.sportSettings?.find((s) => s.types?.includes('Swim'))?.threshold_pace, 0.5, 2.5),
  };
}

function plausible(v: number | null | undefined, lo: number, hi: number): number | null {
  return v != null && v >= lo && v <= hi ? v : null;
}

export function normalizeWellness(w: RawWellness): Wellness {
  return {
    date: w.id,
    hrv: w.hrv ?? null,
    rhr: w.restingHR ?? null,
    sleepSec: w.sleepSecs ?? null,
    sleepScore: w.sleepScore ?? null,
    ctl: w.ctl ?? null,
    atl: w.atl ?? null,
    rampRate: w.rampRate ?? null,
    soreness: w.soreness ?? null,
    fatigue: w.fatigue ?? null,
    stress: w.stress ?? null,
    mood: w.mood ?? null,
    motivation: w.motivation ?? null,
    eftp: w.sportInfo?.find((s) => s.type === 'Ride')?.eftp ?? null,
    wPrime: w.sportInfo?.find((s) => s.type === 'Ride')?.wPrime ?? null,
    pMax: w.sportInfo?.find((s) => s.type === 'Ride')?.pMax ?? null,
    vo2max: w.vo2max ?? null,
    weightKg: w.weight ?? null,
  };
}

/** Parse intervals.icu interval summaries like "5x 3m58s 323w" (power-based only). */
export function parseIntervalSummary(lines: string[] | null | undefined): { reps: number; secs: number; watts: number }[] | null {
  if (!lines?.length) return null;
  const out: { reps: number; secs: number; watts: number }[] = [];
  for (const l of lines) {
    const m = l.trim().match(/^(\d+)x\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?\s+(\d+)w$/);
    if (!m) continue;
    const secs = Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
    if (secs > 0) out.push({ reps: Number(m[1]), secs, watts: Number(m[5]) });
  }
  return out.length ? out : null;
}

export function normalizeActivity(a: RawActivity): Activity {
  const type = a.type ?? 'Other';
  const zones = a.icu_zone_times?.filter((z) => /^Z\d$/.test(z.id)).sort((x, y) => x.id.localeCompare(y.id));
  const ss = a.icu_zone_times?.find((z) => z.id === 'SS');
  return {
    id: String(a.id),
    date: (a.start_date_local ?? '').slice(0, 10),
    startTime: a.start_date_local,
    name: a.name ?? type,
    type,
    isRide: isRideType(type),
    isStrength: type === 'WeightTraining',
    movingSec: a.moving_time ?? a.elapsed_time ?? 0,
    distanceM: a.distance ?? null,
    tss: a.icu_training_load ?? null,
    intensity: a.icu_intensity != null ? a.icu_intensity / 100 : null,
    normalizedPower: a.icu_weighted_avg_watts ?? null,
    avgHr: a.average_heartrate ?? null,
    powerZoneSecs: zones?.length ? zones.map((z) => z.secs) : null,
    hrZoneSecs: a.icu_hr_zone_times ?? null,
    source: 'intervals',
    limited: Boolean(a._note) || (a.source === 'STRAVA' && !a.moving_time),
    stravaId: a.strava_id ? String(a.strava_id) : undefined,
    ssSecs: ss?.secs ?? null,
    decoupling: a.decoupling ?? null,
    efficiencyFactor: a.icu_efficiency_factor ?? null,
    rpe: a.icu_rpe ?? null,
    feel: a.feel ?? null,
    pairedEventId: a.paired_event_id != null ? String(a.paired_event_id) : null,
    efforts: parseIntervalSummary(a.interval_summary),
    ftp: a.icu_ftp ?? null,
    vi: a.icu_variability_index ?? null,
    tempC: a.average_weather_temp ?? a.average_temp ?? null,
    indoor: Boolean(a.trainer) || type === 'VirtualRide',
    avgPower: a.icu_average_watts ?? null,
    pmFtp: a.icu_pm_ftp ?? null,
    pmFtpSecs: a.icu_pm_ftp_secs ?? null,
    pmFtpWatts: a.icu_pm_ftp_watts ?? null,
  };
}

/**
 * intervals.icu end dates are exclusive (a one-day workout ends at midnight the next day).
 * Returns the last day the event covers, or undefined for a single-day event.
 */
export function lastDay(start: string, end: string | null | undefined): ISODate | undefined {
  if (!end) return undefined;
  const s = start.slice(0, 10);
  let d = end.slice(0, 10);
  if (d > s && end.length >= 19 && end.slice(11, 19) === '00:00:00') d = addDays(d, -1);
  return d > s ? d : undefined;
}

export function normalizeEvent(e: RawEvent): CalendarEvent {
  return {
    id: String(e.id),
    date: e.start_date_local.slice(0, 10),
    endDate: lastDay(e.start_date_local, e.end_date_local),
    ...(e.start_date_local.length >= 16 && e.start_date_local.slice(11, 16) !== '00:00' ? { time: e.start_date_local.slice(11, 16) } : {}),
    category: e.category,
    name: e.name ?? e.category,
    type: e.type ?? undefined,
    externalId: e.external_id ?? null,
    plannedSec: e.moving_time ?? null,
    plannedTss: e.icu_training_load ?? null,
    description: e.description ?? null,
    workoutDoc: (e.category === 'WORKOUT' || (e.category === 'NOTE' && (e.external_id ?? '').startsWith('tacoach-'))) && e.workout_doc?.steps?.length ? e.workout_doc : undefined,
    pairedActivityId: e.paired_activity_id != null ? String(e.paired_activity_id) : null,
  };
}

// ---------- API ----------
interface RawCurves {
  list?: { id: string; label?: string; start_date_local?: string; end_date_local?: string; weight?: number; secs?: number[]; watts?: number[]; values?: number[]; activity_id?: string[] }[];
  activities?: Record<string, { id: string; name?: string; start_date_local?: string }>;
}

/** Durations kept from the power curve (seconds). */
export const CURVE_SECS = [1, 5, 10, 15, 30, 60, 120, 180, 300, 480, 600, 1200, 1800, 3600, 5400, 7200];

export function normalizeCurves(raw: RawCurves | null): PowerCurve[] {
  const acts = raw?.activities ?? {};
  return (raw?.list ?? []).map((c) => {
    const secs = c.secs ?? [];
    const watts = c.watts ?? c.values ?? [];
    const points: PowerCurve['points'] = [];
    for (const want of CURVE_SECS) {
      const i = secs.indexOf(want);
      if (i < 0 || !watts[i]) continue;
      const id = c.activity_id?.[i] ?? null;
      const a = id ? acts[id] : undefined;
      points.push({ secs: want, watts: Math.round(watts[i]), activityId: id, activityName: a?.name ?? null, date: a?.start_date_local?.slice(0, 10) ?? null });
    }
    return { id: c.id, label: c.label ?? c.id, start: c.start_date_local?.slice(0, 10) ?? null, end: c.end_date_local?.slice(0, 10) ?? null, weightKg: c.weight ?? null, points };
  });
}

/** Best efforts (42 days, 90 days, 1 year). Never fails the sync — returns [] if unavailable. */
export async function fetchPowerCurves(conn: Connection): Promise<PowerCurve[]> {
  try {
    return normalizeCurves(await call<RawCurves>(conn, `/athlete/${aid(conn)}/power-curves?type=Ride&curves=42d,90d,1y`));
  } catch {
    return [];
  }
}

export async function fetchAll(conn: Connection, oldest: ISODate, newest: ISODate, futureEnd: ISODate) {
  const [athlete, wellnessRaw, activitiesRaw, eventsRaw, powerCurves] = await Promise.all([
    call<RawAthlete>(conn, `/athlete/${aid(conn)}`),
    call<RawWellness[]>(conn, `/athlete/${aid(conn)}/wellness?oldest=${oldest}&newest=${newest}`),
    call<RawActivity[]>(conn, `/athlete/${aid(conn)}/activities?oldest=${oldest}&newest=${newest}`),
    call<RawEvent[]>(conn, `/athlete/${aid(conn)}/events?oldest=${oldest}&newest=${futureEnd}`),
    fetchPowerCurves(conn),
  ]);
  const wellness = (wellnessRaw ?? []).map(normalizeWellness).sort((a, b) => a.date.localeCompare(b.date));
  const latestW = [...wellness].reverse().find((w) => w.eftp) ?? null;
  return {
    profile: normalizeAthlete(athlete, latestW?.eftp ?? null, latestW),
    wellness,
    activities: (activitiesRaw ?? []).map(normalizeActivity).filter((a) => a.date),
    events: (eventsRaw ?? []).map(normalizeEvent),
    powerCurves,
  };
}

/** Calendar events in a date range. */
export async function fetchEvents(conn: Connection, oldest: ISODate, newest: ISODate): Promise<CalendarEvent[]> {
  return ((await call<RawEvent[]>(conn, `/athlete/${aid(conn)}/events?oldest=${oldest}&newest=${newest}`)) ?? []).map(normalizeEvent);
}

/** Activities and calendar events for a date range (for browsing older months in the calendar). */
export async function fetchHistory(conn: Connection, oldest: ISODate, newest: ISODate) {
  const [activitiesRaw, eventsRaw] = await Promise.all([
    call<RawActivity[]>(conn, `/athlete/${aid(conn)}/activities?oldest=${oldest}&newest=${newest}`),
    call<RawEvent[]>(conn, `/athlete/${aid(conn)}/events?oldest=${oldest}&newest=${newest}`),
  ]);
  return { activities: (activitiesRaw ?? []).map(normalizeActivity).filter((a) => a.date), events: (eventsRaw ?? []).map(normalizeEvent) };
}

/** Prefix for workouts a coach schedules from the Team tab (kept distinct from the rider's own pushes). */
export const COACH_PREFIX = 'tacoach';

/** A teammate's profile and calendar (coach access needed on intervals.icu). */
export async function fetchRiderCalendar(conn: Connection, athleteId: string, oldest: ISODate, newest: ISODate) {
  const c = { ...conn, athleteId };
  const [athlete, eventsRaw] = await Promise.all([
    call<RawAthlete>(c, `/athlete/${aid(c)}`),
    call<RawEvent[]>(c, `/athlete/${aid(c)}/events?oldest=${oldest}&newest=${newest}`),
  ]);
  return { profile: normalizeAthlete(athlete, null, null), events: (eventsRaw ?? []).map(normalizeEvent).sort((a, b) => a.date.localeCompare(b.date)) };
}

/** One athlete's profile, wellness and activities (works for coached athletes with the coach's key). */
export async function fetchAthleteData(conn: Connection, athleteId: string, oldest: ISODate, newest: ISODate) {
  const c = { ...conn, athleteId };
  const [athlete, wellnessRaw, activitiesRaw] = await Promise.all([
    call<RawAthlete>(c, `/athlete/${aid(c)}`),
    call<RawWellness[]>(c, `/athlete/${aid(c)}/wellness?oldest=${oldest}&newest=${newest}`),
    call<RawActivity[]>(c, `/athlete/${aid(c)}/activities?oldest=${oldest}&newest=${newest}`),
  ]);
  const wellness = (wellnessRaw ?? []).map(normalizeWellness).sort((a, b) => a.date.localeCompare(b.date));
  const latestW = [...wellness].reverse().find((w) => w.eftp) ?? null;
  return {
    profile: normalizeAthlete(athlete, latestW?.eftp ?? null, latestW),
    wellness,
    activities: (activitiesRaw ?? []).map(normalizeActivity).filter((a) => a.date),
  };
}

export async function testConnection(conn: Connection): Promise<string> {
  const a = await call<RawAthlete>(conn, `/athlete/${aid(conn)}`);
  return a.name || a.firstname || a.id;
}

export async function pushEvents(conn: Connection, events: IcuEvent[], staleExternalIds: string[]): Promise<number> {
  if (staleExternalIds.length) {
    try {
      await call(conn, `/athlete/${aid(conn)}/events/bulk-delete`, {
        method: 'PUT',
        body: JSON.stringify(staleExternalIds.map((external_id) => ({ external_id }))),
      });
    } catch {
      // Nothing to delete is fine
    }
  }
  if (!events.length) return 0;
  const res = await call<unknown[]>(conn, `/athlete/${aid(conn)}/events/bulk?upsert=true`, {
    method: 'POST',
    body: JSON.stringify(events),
  });
  return Array.isArray(res) ? res.length : events.length;
}

/** An activity's laps / detected intervals (on-demand, for the workout review). */
export interface Lap {
  start: number; // seconds from the start
  secs: number; // moving time
  avgW: number | null;
  np: number | null;
  hr: number | null;
  cadence: number | null;
  /** within-lap power variability (intervals.icu w5s_variability): low = a steady effort */
  variability?: number | null;
}
export async function fetchActivityLaps(conn: Connection, activityId: string): Promise<Lap[]> {
  const r = await call<{ icu_intervals?: { start_time?: number; moving_time?: number; elapsed_time?: number; average_watts?: number | null; weighted_average_watts?: number | null; average_heartrate?: number | null; average_cadence?: number | null; w5s_variability?: number | null }[] }>(conn, `/activity/${activityId}/intervals`);
  return (r?.icu_intervals ?? []).map((x) => ({ start: x.start_time ?? 0, secs: x.moving_time ?? x.elapsed_time ?? 0, avgW: x.average_watts ?? null, np: x.weighted_average_watts ?? null, hr: x.average_heartrate ?? null, cadence: x.average_cadence ?? null, variability: x.w5s_variability ?? null }));
}
/** Second-by-second power / heart rate / cadence (fallback when a ride has no usable laps). */
export async function fetchActivityStreams(conn: Connection, activityId: string): Promise<{ time: number[]; watts: number[]; hr: number[]; cadence: number[] }> {
  const r = await call<{ type: string; data: (number | null)[] }[]>(conn, `/activity/${activityId}/streams?types=time,watts,heartrate,cadence`);
  const get = (t: string) => (r ?? []).find((s) => s.type === t)?.data.map((v) => v ?? 0) ?? [];
  return { time: get('time'), watts: get('watts'), hr: get('heartrate'), cadence: get('cadence') };
}

/** The activity's original file (FIT from Garmin), as bytes — gunzipped if intervals.icu stored it compressed. */
export async function fetchActivityFile(conn: Connection, activityId: string): Promise<Uint8Array> {
  const headers: Record<string, string> = {};
  if (conn.apiKey) headers.authorization = 'Basic ' + btoa(`API_KEY:${conn.apiKey}`);
  if (conn.appPassword) headers['x-app-password'] = conn.appPassword;
  if (!/^https?:/i.test(conn.base)) headers['x-ta'] = '1';
  for (let attempt = 0; ; attempt++) {
    try {
      return await slot(async () => {
        let res: Response;
        try {
          res = await fetch(`${conn.base}/activity/${encodeURIComponent(activityId)}/file`, { headers });
        } catch (e) {
          throw new ApiError(0, `Couldn’t reach intervals.icu (${(e as Error).message}).`);
        }
        if (!res.ok) throw new ApiError(res.status, res.statusText || `HTTP ${res.status}`);
        let bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
          const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          bytes = new Uint8Array(await new Response(ds).arrayBuffer());
        }
        return bytes;
      });
    } catch (e) {
      if (attempt >= 2 || !transient(e)) throw e;
      await sleep(attempt === 0 ? 1000 : 3000);
    }
  }
}

/** Write your corrected exercises into the activity's description on intervals.icu (in its own
 * [Exercises] section, replacing an earlier one; anything else you wrote there is kept). */
export async function writeActivityExercises(conn: Connection, activityId: string, text: string | null): Promise<void> {
  const a = await call<{ description?: string | null }>(conn, `/activity/${encodeURIComponent(activityId)}`);
  const description = withExercises(a.description ?? '', text);
  await call(conn, `/activity/${encodeURIComponent(activityId)}`, { method: 'PUT', body: JSON.stringify({ description }) });
}

export interface ManualActivity {
  /** local start, "YYYY-MM-DDTHH:mm:ss" */
  start_date_local: string;
  type: string;
  name: string;
  description?: string;
  moving_time: number;
  elapsed_time?: number;
  distance?: number;
  icu_training_load?: number;
  /** 1–10 */
  icu_rpe?: number;
  /** 1 (strong) … 5 (weak) */
  feel?: number;
  external_id?: string;
}

/** Log a workout done without a device (or that never synced) as a manual activity on intervals.icu.
 * Sent once — never retried automatically — so a slow network can't create duplicates. */
export async function createManualActivity(conn: Connection, a: ManualActivity): Promise<{ id: string }> {
  const r = await slot(() => callOnce<{ id?: string | number }>(conn, `/athlete/${aid(conn)}/activities/manual`, { method: 'POST', body: JSON.stringify(a) }));
  return { id: String(r?.id ?? '') };
}

/** The athletes this key's account coaches or follows (empty for a rider without athletes). */
export async function fetchCoachedAthletes(conn: Connection): Promise<{ id: string; name: string }[]> {
  const pick = (answer: unknown) => {
    const list = Array.isArray(answer) ? answer : ((answer as { athletes?: unknown[]; list?: unknown[] } | null)?.athletes ?? (answer as { list?: unknown[] } | null)?.list ?? []);
    const out: { id: string; name: string }[] = [];
    for (const a of list as Record<string, unknown>[]) {
      if (!a || typeof a !== 'object') continue;
      const raw = String(a.id ?? a.athlete_id ?? '');
      if (!raw) continue;
      const id = raw.startsWith('i') ? raw : `i${raw}`;
      const name = String(a.name ?? a.athlete_name ?? [a.firstname, a.lastname].filter(Boolean).join(' ')) || id;
      out.push({ id, name });
    }
    return out;
  };
  const c = { ...conn, athleteId: '0' };
  let found = pick(await call<unknown>(c, '/athletes').catch(() => null));
  if (!found.length) found = pick(await call<unknown>(c, '/athlete/0/athlete-summary.json').catch(() => null));
  return found;
}
