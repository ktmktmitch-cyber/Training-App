import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { teamEventsOn, withoutDeclined, type Rsvp, type TeamEvent } from '../engine/teamEvents';
import { addDays, diffDays, dow, mondayOf, range, today } from '../engine/dates';
import { ewma } from '../engine/stats';
import { computeCompliance, missedKeySessions, type ComplianceDay, type PlanSnapshot } from '../engine/compliance';
import { allExternalIdsFor, dayToIcuEvents, ICU_TYPE, workoutDescription, EXTERNAL_PREFIX } from '../engine/icuExport';
import { affectedMornings, tagImpacts, type Journal, type MorningEffect, type TagImpact, type TagKey } from '../engine/journal';
import { computeLoadFocus, type LoadFocus } from '../engine/loadFocus';
import { analyzePerformance, type PerformanceAnalysis } from '../engine/performance';
import { type Staleness } from '../engine/staleness';
import { isHardSession } from '../engine/trends';
import { heatAdaptation, type HeatAdaptation } from '../engine/heat';
import { CUSTOM_PREFIX, registerCustomWorkouts, staleOneOffs, type CustomWorkout } from '../engine/custom';
import { WORKOUT_BY_ID } from '../engine/workouts';
import { DESCRIBE_VERSION, describeWorkout } from '../engine/describe';
import { liftsFromFit } from './fitStrength';
import { lastRestFor, stalenessFor, vo2For, vo2HistoryFor } from './analysis';
import { fetchActivityFile } from './intervals';
import { clearHevy, getHevyKey, hevyUser, loadHevyStore, mergeHevy, setHevyKey, syncHevy, type HevyStore } from './hevy';
import { applyRideContext, withJournalContext, type RideContext, type RideTag } from '../engine/rideContext';
import { type Vo2Estimate } from '../engine/vo2max';
import { powerProfile, type PowerProfile } from '../engine/powerProfile';
import { computeProgression, type Feedback, type Progression } from '../engine/progression';
import { trainingStatus, type TrainingStatus } from '../engine/status';
import { buildMacroPlan, macroWeekFor, withAppRaces, withAwayWeeks, type LastRest } from '../engine/periodization';
import { deviceName, flatten, mergeDocs, readDoc, restamp, syncRaces, trim, unflatten, writeDoc, type SyncState } from './cloudSync';
import { coachWorkoutName, isHard, isReplacedCoachNote, planWeek } from '../engine/planner';
import { applySecondSessions, applySports, bikeHoursFor } from '../engine/multisport';
import { checkGoalTime, goalRacePace, logPrediction } from '../engine/goalTime';
import { effortCap, type EffortCap } from '../engine/effort';
import { targetsLabel, type ExportTargets } from '../engine/targets';
import { assessReadiness } from '../engine/readiness';
import { computeTrends } from '../engine/trends';
import type {
  Activity,
  AthleteProfile,
  CalendarEvent,
  CheckIn,
  DayConfig,
  PlannedRace,
  PlannedWorkout,
  PowerCurve,
  GoalSettings,
  ISODate,
  MacroPlan,
  PlannerPrefs,
  Readiness,
  StrengthSettings,
  Trends,
  WeekConfig,
  WeekPlan,
  Wellness,
  LiftSummary,
  LoadBasis,
} from '../engine/types';
import { useAuth, type PublicUser, type ServerInfo } from './auth';
import { DEFAULT_PREFS, DEFAULT_STRENGTH, defaultGoal } from './defaults';
import { demoData, demoJournal, demoSnapshots } from './demo';
import { fetchAll, fetchEvents, pushEvents, testConnection, type Connection } from './intervals';
import { load, save } from './storage';
import { mergeActivities, stravaActivities, stravaStatus, type StravaStatus } from './strava';

export interface ConnectionSettings {
  mode: 'auto' | 'proxy' | 'direct';
  apiKey: string;
  athleteId: string;
  appPassword: string;
  useStrava: boolean;
}

export interface AppSettings {
  connection: ConnectionSettings;
  demo: boolean;
  goal: GoalSettings;
  strength: StrengthSettings;
  prefs: PlannerPrefs;
  ftpOverride: number | null;
  usualHours: number;
  /** longest ride in a usual week, minutes (null/missing = no limit) */
  usualMaxRideMin?: number | null;
  usualDays: Partial<Record<number, DayConfig>>;
  startOffset: 0 | 1; // plan from today (0) or tomorrow (1)
  teamUrl: string; // team-dashboard data/team.json
  /** workouts you built yourself (Library → Build a workout) */
  customWorkouts?: CustomWorkout[];
  /** strength activities whose exercises you corrected (by activity id) — used instead of what the watch detected */
  liftEdits?: Record<string, LiftSummary>;
  cloudSync?: boolean; // sync settings across devices via intervals.icu (default on)
  shareJournalWithCoach?: boolean; // let coaches see your journal in their Team tab (default off)
  /** your replies to team rides and meetings, by event id ("not" takes a team ride out of your week) */
  teamRsvp?: Record<string, Rsvp>;
  /** coach: team rides and meetings you've sent, and to whom (rider ids) */
  sentTeamEvents?: (TeamEvent & { to: string[] })[];
}

export interface DataState {
  profile: AthleteProfile | null;
  activities: Activity[];
  wellness: Wellness[];
  events: CalendarEvent[];
  powerCurves?: PowerCurve[];
  source: 'demo' | 'intervals' | 'none';
  lastSync: string | null;
  info: string | null;
}

export type { ServerInfo } from './auth';

// ---------- Availability ----------
// Availability is kept per calendar week (Mon–Sun, keyed by its Monday): its hours and any day you set.
// Older versions saved rolling 7-day windows under other start dates; those are still read (newest
// first) for any day a calendar week doesn't have, so nothing set earlier is lost.
export interface UsualWeek {
  hours: number;
  maxRideMin?: number | null;
  days: Partial<Record<number, DayConfig>>;
}

/** The day setting for a date: your calendar-week entry, else an older rolling-window entry, else your usual week. */
/**
 * A day handed back to the plan (or to your coach): what you'd set for the day itself — its time cap, ride and
 * lift start times, second session, where you lift — stays; the workout overrides go, as if the day were untouched.
 */
export function dayWithoutOverrides(cur: DayConfig | undefined, usualDay: DayConfig | undefined): DayConfig {
  const base: DayConfig = usualDay ? { ...usualDay } : { status: 'available', maxMinutes: null };
  if (!cur) return base;
  const own = { maxMinutes: cur.maxMinutes, startTime: cur.startTime, strengthTime: cur.strengthTime, second: cur.second, noLift: cur.noLift, liftHere: cur.liftHere };
  for (const [k, v] of Object.entries(own)) if (v !== undefined) (base as unknown as Record<string, unknown>)[k] = v;
  return base;
}

/** When you'll ride: a time set on the day itself, else a team ride's start, else your usual start time. */
export function rideTimeOn(c: DayConfig | undefined, usualDay: DayConfig | undefined, teamTime: string | null): string | null {
  const own = c?.startTime && c.startTime !== usualDay?.startTime ? c.startTime : null;
  return own ?? teamTime ?? c?.startTime ?? null;
}

export function dayAt(weeks: Record<ISODate, WeekConfig>, d: ISODate, usual: UsualWeek): DayConfig | undefined {
  const cal = weeks[mondayOf(d)]?.days[d];
  if (cal) return cal;
  const legacy = Object.values(weeks)
    .filter((w) => w.startDate !== mondayOf(w.startDate) && w.startDate <= d && diffDays(d, w.startDate) < 7 && w.days[d])
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  if (legacy) return legacy.days[d];
  const u = usual.days[dow(d)];
  return u ? { ...u } : undefined;
}

export function weekHoursAt(weeks: Record<ISODate, WeekConfig>, monday: ISODate, usual: UsualWeek): number {
  if (weeks[monday]?.hours != null) return weeks[monday].hours;
  const legacy = Object.values(weeks)
    .filter((w) => w.startDate !== mondayOf(w.startDate) && Math.abs(diffDays(w.startDate, monday)) < 7)
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  return legacy?.hours ?? usual.hours;
}

/** The longest ride for the calendar week starting `monday` (that week's own setting, else your usual week's). */
export function weekMaxRideAt(weeks: Record<ISODate, WeekConfig>, monday: ISODate, usual: UsualWeek): number | null {
  const w = weeks[monday];
  if (w && w.maxRideMin !== undefined) return w.maxRideMin;
  return usual.maxRideMin ?? null;
}

/** Indoor (true) / outdoor (false) for the calendar week starting `monday`; null = either. */
export function weekIndoorAt(weeks: Record<ISODate, WeekConfig>, monday: ISODate): boolean | null {
  return weeks[monday]?.indoor ?? null;
}

/** A window of `span` days from `start`, with hours as the day-weighted average of the calendar weeks it covers. */
export function buildWindow(weeks: Record<ISODate, WeekConfig>, start: ISODate, span: number, usual: UsualWeek): WeekConfig {
  const days: Record<ISODate, DayConfig> = {};
  const dates = range(start, span);
  for (const d of dates) {
    const c = dayAt(weeks, d, usual);
    if (c) days[d] = c;
  }
  const first7 = dates.slice(0, 7);
  const hours = Math.round((first7.reduce((a, d) => a + weekHoursAt(weeks, mondayOf(d), usual), 0) / first7.length) * 2) / 2;
  const rideCaps: Record<ISODate, number> = {};
  const hoursByWeek: Record<ISODate, number> = {};
  for (const d of first7) hoursByWeek[mondayOf(d)] = weekHoursAt(weeks, mondayOf(d), usual);
  const indoorDays: Record<ISODate, boolean> = {};
  for (const d of dates) {
    const m = weekMaxRideAt(weeks, mondayOf(d), usual);
    if (m != null) rideCaps[d] = m;
    const io = weekIndoorAt(weeks, mondayOf(d));
    if (io != null) indoorDays[d] = io;
  }
  return { startDate: start, hours, days, span, hoursByWeek, ...(Object.keys(rideCaps).length ? { rideCaps } : {}), ...(Object.keys(indoorDays).length ? { indoorDays } : {}) };
}

/** Save a window/calendar week back as calendar weeks. Days missing from `w.days` go back to your usual week. */
export function writeWindow(weeks: Record<ISODate, WeekConfig>, w: WeekConfig, usual: UsualWeek, setHours: boolean): Record<ISODate, WeekConfig> {
  const out = { ...weeks };
  const touch = (m: ISODate) => (out[m] = out[m] ? { ...out[m], days: { ...out[m].days } } : { startDate: m, hours: weekHoursAt(weeks, m, usual), days: {} });
  for (const d of range(w.startDate, w.span ?? 7)) {
    const m = mondayOf(d);
    touch(m);
    const c = w.days[d] ?? (usual.days[dow(d)] ? { ...usual.days[dow(d)]! } : { status: 'available' as const, maxMinutes: null });
    out[m].days[d] = c;
  }
  if (setHours) {
    touch(mondayOf(w.startDate));
    out[mondayOf(w.startDate)].hours = w.hours;
    if (w.maxRideMin !== undefined) out[mondayOf(w.startDate)].maxRideMin = w.maxRideMin;
    if (w.indoor !== undefined) out[mondayOf(w.startDate)].indoor = w.indoor;
  }
  return out;
}

/** localStorage keys, namespaced per signed-in user ('local' keeps the original single-user keys). */
function keysFor(ns: string) {
  const p = ns === 'local' ? 'ta.' : `ta.${ns}.`;
  return {
    settings: `${p}settings.v1`,
    weeks: `${p}weeks.v1`,
    checkins: `${p}checkins.v1`,
    data: `${p}data.v1`,
    feedback: `${p}feedback.v1`,
    history: `${p}history.v1`,
    journal: `${p}journal.v1`,
    stamps: `${p}syncstamps.v1`,
    scheduled: `${p}scheduled.v1`,
    pushed: `${p}pushed.v1`,
    rideContext: `${p}ridecontext.v1`,
  };
}
type Keys = ReturnType<typeof keysFor>;

/** What follows a signed-in user across devices (stored on the server with their account). */
export interface CloudStatus {
  state: 'off' | 'syncing' | 'on' | 'error';
  at: string | null;
  error: string | null;
}

interface RemoteState {
  settings?: Partial<AppSettings>;
  weeks?: Record<ISODate, WeekConfig>;
  checkins?: Record<ISODate, CheckIn>;
  feedback?: Record<string, Feedback>;
  history?: Record<ISODate, PlanSnapshot>;
  journal?: Journal;
  scheduled?: Record<ISODate, Scheduled>;
  rideContext?: RideContext;
}

export interface Scheduled {
  workoutId: string;
  durationMin: number;
  level: number;
  /** you set this length yourself (see DayConfig.pinned.exact) */
  exact?: boolean;
}

function initialSettings(K: Keys, remote: RemoteState | null, _signedIn: boolean, _guest: boolean): AppSettings {
  const t = today();
  const stored = remote?.settings ?? load<Partial<AppSettings> | null>(K.settings, null);
  const base: AppSettings = {
    connection: { mode: 'auto', apiKey: '', athleteId: '', appPassword: '', useStrava: false },
    demo: false, // no example data: pages ask you to connect intervals.icu
    goal: defaultGoal(t),
    strength: DEFAULT_STRENGTH,
    prefs: DEFAULT_PREFS,
    ftpOverride: null,
    usualHours: 8,
    usualDays: {},
    startOffset: 0,
    teamUrl: '',
  };
  if (!stored) return base;
  const merged: AppSettings = {
    ...base,
    ...stored,
    connection: { ...base.connection, ...stored.connection },
    goal: { ...base.goal, ...stored.goal },
    strength: { ...base.strength, ...stored.strength },
    prefs: { ...base.prefs, ...stored.prefs },
  };
  return { ...merged, demo: false };
}

const K_FITLIFTS = 'ta.fitlifts.v1';
const EMPTY_DATA: DataState = { profile: null, activities: [], wellness: [], events: [], source: 'none', lastSync: null, info: null };

interface Ctx {
  settings: AppSettings;
  updateSettings: (fn: (s: AppSettings) => AppSettings) => void;
  data: DataState;
  server: ServerInfo | null;
  strava: StravaStatus | null;
  syncing: boolean;
  syncError: string | null;
  sync: () => Promise<void>;
  test: () => Promise<string>;
  /** how to reach intervals.icu (key, proxy or signed-in server) */
  icuConnection: () => Connection;
  /** minimum effort / maintain: the most hours a week the plan uses, and why (null = all your hours) */
  effort: EffortCap | null;
  asOf: ISODate;
  startDate: ISODate;
  week: WeekConfig;
  setWeek: (w: WeekConfig) => void;
  saveAsUsual: (w: WeekConfig) => void;
  resetWeek: (monday?: ISODate) => void;
  /** a calendar week (Mon–Sun) with its hours and day settings, for editing */
  calWeek: (monday: ISODate) => WeekConfig;
  /** the plan for the 7 days after the current plan (so all of next week is visible) */
  nextPlan: WeekPlan | null;
  checkIn: CheckIn | null;
  setCheckIn: (c: CheckIn | null) => void;
  profile: AthleteProfile | null;
  ftp: number;
  macro: MacroPlan;
  readiness: Readiness;
  trends: Trends;
  plan: WeekPlan;
  push: (plan: WeekPlan) => Promise<string>;
  hevy: { connected: boolean; store: HevyStore; syncing: boolean; error: string | null; sync: () => Promise<void>; connect: (key: string) => Promise<void>; disconnect: () => void };
  /** automatic sending of the week to intervals.icu */
  autoPush: { state: 'idle' | 'saving' | 'saved' | 'error'; at: number | null; error: string | null };
  canPush: boolean;
  progression: Progression;
  loadFocus: LoadFocus;
  status: TrainingStatus;
  compliance: ComplianceDay[];
  power: PowerProfile | null;
  powerCurves: PowerCurve[];
  heat: HeatAdaptation;
  cloud: CloudStatus;
  cloudSyncNow: () => Promise<void>;
  /** intervals.icu calendar + races added in the app */
  events: CalendarEvent[];
  /** what the app planned for past days (for planned-vs-done) */
  snapshots: Record<ISODate, PlanSnapshot>;
  feedback: Record<string, Feedback>;
  setFeedback: (activityId: string, f: Feedback | null) => void;
  journal: Journal;
  setJournalTags: (date: ISODate, tags: TagKey[]) => void;
  effects: Record<ISODate, MorningEffect>;
  impacts: TagImpact[];
  performance: PerformanceAnalysis;
  scheduled: Record<ISODate, Scheduled>;
  /** what you logged about each ride (caffeine, stimulant, indoor no fan…), by activity id */
  rideContext: RideContext;
  setRideContext: (activityId: string, tags: RideTag[]) => void;
  schedule: (date: ISODate, s: Scheduled | null) => void;
  pushWorkout: (date: ISODate, w: PlannedWorkout, targets?: ExportTargets) => Promise<string>;
  /** Default export targets: power from your eFTP (falls back to FTP), HR from your LTHR. */
  exportDefaults: ExportTargets;
  getConnection: () => Connection;
  account: PublicUser | null;
  guest: boolean;
  vo2: Vo2Estimate;
  vo2History: { date: ISODate; vo2: number }[];
  staleness: Staleness;
  lastRest: LastRest;
}

const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

export function AppProvider({ children, demoMode = false }: { children: ReactNode; demoMode?: boolean }) {
  const auth = useAuth();
  // Demo mode: an example rider in its own storage — no account, no keys, nothing of yours loaded
  const account = demoMode ? null : auth.user;
  const guest = !demoMode && !account && auth.guest;
  const [K] = useState<Keys>(() => keysFor(demoMode ? 'demo' : account ? `u.${account.id}` : guest ? 'guest' : 'local'));
  const [remote] = useState<RemoteState | null>(() => (account ? (auth.remoteState as RemoteState | null) : null));
  const [settings, setSettings] = useState<AppSettings>(() => {
    const s = initialSettings(K, remote, Boolean(account), guest);
    return demoMode ? { ...s, demo: true, cloudSync: false, connection: { ...s.connection, apiKey: '', athleteId: '', appPassword: '', useStrava: false } } : s;
  });
  const [weeks, setWeeks] = useState<Record<ISODate, WeekConfig>>(() => remote?.weeks ?? load(K.weeks, {}));
  const [checkins, setCheckins] = useState<Record<ISODate, CheckIn>>(() => remote?.checkins ?? load(K.checkins, {}));
  const [stored, setStored] = useState<DataState>(() => load(K.data, EMPTY_DATA));
  const server: ServerInfo | null = auth.server;
  const [strava, setStrava] = useState<StravaStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [asOf, setAsOf] = useState(today());
  const [feedback, setFeedbackState] = useState<Record<string, Feedback>>(() => remote?.feedback ?? load(K.feedback, {}));
  const [history, setHistory] = useState<Record<ISODate, PlanSnapshot>>(() => remote?.history ?? load(K.history, {}));
  const [journalState, setJournalState] = useState<Journal>(() => remote?.journal ?? load(K.journal, {}));
  const [scheduled, setScheduled] = useState<Record<ISODate, Scheduled>>(() => remote?.scheduled ?? load(K.scheduled, {}));
  useEffect(() => save(K.journal, journalState), [journalState]);
  useEffect(() => save(K.scheduled, scheduled), [scheduled]);
  const [rideContext, setRideContextState] = useState<RideContext>(() => remote?.rideContext ?? load(K.rideContext, {}));
  useEffect(() => save(K.rideContext, rideContext), [K, rideContext]);
  const setRideContext = useCallback(
    (id: string, tags: RideTag[]) =>
      setRideContextState((all) => {
        const n = { ...all };
        if (tags.length) n[id] = tags;
        else delete n[id];
        return n;
      }),
    [],
  );
  const setJournalTags = useCallback(
    (date: ISODate, tags: TagKey[]) =>
      setJournalState((j) => {
        const n = { ...j };
        if (tags.length) n[date] = tags;
        else delete n[date];
        return n;
      }),
    [],
  );
  const schedule = useCallback(
    (date: ISODate, sch: Scheduled | null) =>
      setScheduled((all) => {
        const n = { ...all };
        if (sch) n[date] = sch;
        else delete n[date];
        return n;
      }),
    [],
  );
  useEffect(() => save(K.feedback, feedback), [feedback]);
  useEffect(() => save(K.history, history), [history]);
  const setFeedback = useCallback(
    (id: string, f: Feedback | null) =>
      setFeedbackState((all) => {
        const n = { ...all };
        if (f) n[id] = f;
        else delete n[id];
        return n;
      }),
    [],
  );

  useEffect(() => save(K.settings, settings), [K, settings]);
  useEffect(() => save(K.weeks, weeks), [K, weeks]);
  useEffect(() => save(K.checkins, checkins), [K, checkins]);

  // Signed-in users: everything personal follows them to other devices
  const { saveRemote } = auth;
  useEffect(() => {
    if (!account) return;
    saveRemote({
      settings: { ...settings, connection: { ...settings.connection, apiKey: '', appPassword: '' } },
      weeks,
      checkins,
      feedback,
      history,
      journal: journalState,
      scheduled,
      rideContext,
    });
  }, [account, saveRemote, settings, weeks, checkins, feedback, history, journalState, scheduled, rideContext]);

  // Refresh "today" when the tab regains focus (app left open overnight)
  useEffect(() => {
    const f = () => setAsOf(today());
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);

  // Strava status (server feature)
  useEffect(() => {
    const pw = settings.connection.appPassword;
    if (pw) document.cookie = `app_pw=${encodeURIComponent(pw)}; path=/; max-age=31536000; SameSite=Lax`;
    if (server?.strava) stravaStatus(pw).then(setStrava);
  }, [settings.connection.appPassword, server]);

  const updateSettings = useCallback((fn: (s: AppSettings) => AppSettings) => setSettings((s) => fn(s)), []);
  // One-off workouts (made from a description) are dropped once nothing in your plan uses them
  useEffect(() => {
    // in use: added from the Library, or picked on a day of the week (swapped, moved or resized there)
    const inUse: Record<string, { workoutId: string }> = {};
    for (const w of Object.values(weeks)) for (const [d, c] of Object.entries(w.days)) if (c.status === 'pinned' && c.pinned?.workoutId.startsWith(CUSTOM_PREFIX)) inUse[d] = c.pinned;
    const stale = staleOneOffs(settings.customWorkouts ?? [], { ...inUse, ...scheduled }, asOf);
    if (stale.length) setSettings((s) => ({ ...s, customWorkouts: (s.customWorkouts ?? []).filter((c) => !stale.includes(c.id)) }));
  }, [settings.customWorkouts, scheduled, weeks, asOf]);

  const demo = useMemo(() => demoData(asOf), [asOf]);
  // Hevy: your logged lifts join your activities (attached to the watch-recorded session when there is one)
  const [hevyStore, setHevyStore] = useState<HevyStore>(() => (demoMode ? { workouts: [], lastSync: null } : loadHevyStore()));
  const [hevyKey, setHevyKeyState] = useState(() => (demoMode ? '' : getHevyKey()));
  const [hevyState, setHevyState] = useState<{ syncing: boolean; error: string | null }>({ syncing: false, error: null });
  const baseData: DataState = settings.demo
    ? { ...demo, source: 'demo', lastSync: null, info: demoMode ? null : 'Demo data — connect intervals.icu in Settings to use your own.' }
    : stored;
  // Garmin strength sessions: sets read from the activity's FIT file (cached per activity; false = no sets)
  const [fitLifts, setFitLifts] = useState<Record<string, LiftSummary | false>>(() => load(K_FITLIFTS, {}));
  const data: DataState = useMemo(() => {
    let acts = hevyKey && hevyStore.workouts.length ? mergeHevy(baseData.activities, hevyStore.workouts) : baseData.activities;
    if (Object.keys(fitLifts).length) acts = acts.map((a) => (!a.lifts && fitLifts[a.id] ? { ...a, lifts: fitLifts[a.id] as LiftSummary } : a));
    // exercises you corrected win over what the watch detected (and over Hevy's copy)
    const edits = settings.liftEdits;
    if (edits && Object.keys(edits).length) acts = acts.map((a) => (edits[a.id] ? { ...a, lifts: edits[a.id], liftsEdited: true } : a));
    return acts === baseData.activities ? baseData : { ...baseData, activities: acts };
  }, [baseData, hevyKey, hevyStore, fitLifts, settings.liftEdits]);
  const hevySync = useCallback(async () => {
    const key = getHevyKey();
    if (!key) return;
    setHevyState({ syncing: true, error: null });
    try {
      setHevyStore(await syncHevy(key, addDays(asOf, -120)));
      setHevyState({ syncing: false, error: null });
    } catch (e) {
      setHevyState({ syncing: false, error: (e as Error).message });
    }
  }, [asOf]);
  const hevyConnect = useCallback(
    async (key: string) => {
      await hevyUser(key.trim()); // throws if the key is wrong
      setHevyKey(key);
      setHevyKeyState(key.trim());
      await hevySync();
    },
    [hevySync],
  );
  const hevyDisconnect = useCallback(() => {
    clearHevy();
    setHevyKeyState('');
    setHevyStore({ workouts: [], lastSync: null });
  }, []);
  // refresh Hevy when the app opens (at most every 30 min)
  useEffect(() => {
    if (hevyKey && (!hevyStore.lastSync || Date.now() - new Date(hevyStore.lastSync).getTime() > 30 * 60_000)) hevySync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hevyKey]);

  const connection = useCallback((): Connection => {
    // Signed in: the server holds your intervals.icu credentials and injects them
    if (account) return { base: 'api/icu', apiKey: '', athleteId: account.id };
    const c = settings.connection;
    const useProxy = c.mode === 'proxy' || (c.mode === 'auto' && server?.proxy);
    return {
      base: useProxy ? 'api/icu' : 'https://intervals.icu/api/v1',
      apiKey: c.apiKey.trim(),
      athleteId: c.athleteId.trim() || server?.serverAthleteId || '0',
      appPassword: c.appPassword || undefined,
    };
  }, [settings.connection, server, account]);

  const sync = useCallback(async () => {
    if (settings.demo) throw new Error('Demo mode: exit the demo to use your own intervals.icu data.');
    setSyncing(true);
    setSyncError(null);
    try {
      const conn = connection();
      if (!conn.apiKey && !server?.serverIcuKey && !account) throw new Error('Add your intervals.icu API key in Settings first.');
      const oldest = addDays(asOf, -120);
      const res = await fetchAll(conn, oldest, asOf, addDays(asOf, 365));
      let activities = res.activities;
      let info: string | null = null;
      if (settings.connection.useStrava && strava?.connected) {
        try {
          const after = Math.floor(new Date(`${oldest}T00:00:00`).getTime() / 1000);
          const st = await stravaActivities(after, res.profile, settings.connection.appPassword || undefined);
          const m = mergeActivities(activities, st);
          activities = m.merged;
          info = `Strava filled ${m.filled} stub(s) and added ${m.added} activit${m.added === 1 ? 'y' : 'ies'}.`;
        } catch (e) {
          info = `Strava fetch failed: ${(e as Error).message}`;
        }
      } // Strava-hidden activities are explained by the missing-data notes on each page
      const next: DataState = { ...res, activities, source: 'intervals', lastSync: new Date().toISOString(), info };
      setStored(next);
      save(K.data, next);
      setSettings((s) => ({ ...s, demo: false }));
    } catch (e) {
      setSyncError((e as Error).message);
      throw e;
    } finally {
      setSyncing(false);
    }
  }, [connection, server, account, asOf, settings.connection.useStrava, settings.connection.appPassword, strava, settings.demo]);

  const test = useCallback(async () => testConnection(connection()), [connection]);

  // Auto-sync when the app opens — and whenever you come back to it — if the data is over 3 h old, so
  // the plan (and what's sent to intervals.icu) never works from a stale calendar
  const lastSyncRef = useRef(stored.lastSync);
  lastSyncRef.current = stored.lastSync;
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const canSyncRef = useRef(false);
  canSyncRef.current = !!(settings.connection.apiKey || server?.serverIcuKey || account);
  useEffect(() => {
    if (settings.demo) return;
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      const ls = lastSyncRef.current;
      const age = ls ? Date.now() - new Date(ls).getTime() : Infinity;
      if (age > 3 * 3600_000 && canSyncRef.current) syncRef.current().catch(() => {});
    };
    check();
    // a saved calendar from before coach notes kept their steps: re-read it once
    if (stored.events?.some((e) => isReplacedCoachNote(e) && !e.workoutDoc) && canSyncRef.current) syncRef.current().catch(() => {});
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, settings.demo]);

  // ---------- Sync across devices via a hidden note on intervals.icu (no server needed) ----------
  const hasKey = Boolean(settings.connection.apiKey || server?.serverIcuKey);
  const cloudOn = !account && !guest && !settings.demo && hasKey && settings.cloudSync !== false;
  const [cloud, setCloud] = useState<CloudStatus>({ state: 'off', at: null, error: null });
  const syncState: SyncState = useMemo(
    () => ({ settings: settings as unknown as Record<string, unknown>, weeks, checkins, feedback, history, journal: journalState, scheduled, rideContext }),
    [settings, weeks, checkins, feedback, history, journalState, scheduled, rideContext],
  );
  const flat = useMemo(() => flatten(syncState), [syncState]);
  const prevFlat = useRef<Record<string, string> | null>(null);
  const stampsRef = useRef<Record<string, number>>(load(K.stamps, {}));
  const applying = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const flatRef = useRef(flat);
  flatRef.current = flat;

  // Stamp every item that changed on this device
  useEffect(() => {
    if (prevFlat.current && !applying.current) {
      stampsRef.current = restamp(prevFlat.current, flat, stampsRef.current);
      save(K.stamps, stampsRef.current);
    }
    applying.current = false;
    prevFlat.current = flat;
  }, [flat, K]);

  const applyItems = useCallback((items: Record<string, string>) => {
    const st = unflatten(items);
    applying.current = true;
    const rs = (st.settings ?? {}) as Partial<AppSettings>;
    setSettings((cur) => ({
      ...cur,
      ...rs,
      goal: { ...cur.goal, ...(rs.goal ?? {}) },
      strength: { ...cur.strength, ...(rs.strength ?? {}) },
      prefs: { ...cur.prefs, ...(rs.prefs ?? {}) },
      connection: cur.connection,
      demo: cur.demo,
      cloudSync: cur.cloudSync,
    }));
    setWeeks((st.weeks ?? {}) as Record<ISODate, WeekConfig>);
    setCheckins((st.checkins ?? {}) as Record<ISODate, CheckIn>);
    setFeedbackState((st.feedback ?? {}) as Record<string, Feedback>);
    setHistory((st.history ?? {}) as Record<ISODate, PlanSnapshot>);
    setJournalState((st.journal ?? {}) as Journal);
    setScheduled((st.scheduled ?? {}) as Record<ISODate, Scheduled>);
    setRideContextState((st.rideContext ?? {}) as RideContext);
  }, []);

  /** Pull the note, merge it with this device, and save back if this device had newer changes. */
  const cloudSyncNow = useCallback(
    async (opts: { write?: boolean } = {}) => {
      if (!cloudOn || busyRef.current) return;
      busyRef.current = true;
      setCloud((c) => ({ ...c, state: 'syncing', error: null }));
      try {
        const conn = connection();
        const doc = await readDoc(conn);
        const local = { items: flatRef.current, stamps: stampsRef.current };
        const merged = doc ? mergeDocs(local, { items: flatten(doc.data), stamps: doc.stamps ?? {} }) : { items: local.items, stamps: local.stamps, changedLocal: false, changedRemote: true };
        stampsRef.current = merged.stamps;
        save(K.stamps, merged.stamps);
        if (merged.changedLocal) applyItems(merged.items);
        if (merged.changedRemote && (opts.write ?? true)) {
          // Anything never stamped (e.g. settings set before syncing existed) counts as changed now,
          // so a brand-new device takes these values instead of its own defaults
          const now = Date.now();
          for (const k of Object.keys(merged.items)) if (!merged.stamps[k]) merged.stamps[k] = now;
          stampsRef.current = merged.stamps;
          save(K.stamps, merged.stamps);
          const t = trim(merged.items, merged.stamps, asOf);
          await writeDoc(conn, { app: 'trainingapp', v: 1, savedAt: Date.now(), device: deviceName(), stamps: t.stamps, data: unflatten(t.items) });
        }
        // Races you added → real A/B/C races on the intervals.icu calendar
        const races = ((unflatten(merged.items).settings?.goal as GoalSettings | undefined)?.races ?? []) as PlannedRace[];
        await syncRaces(conn, races, await fetchEvents(conn, asOf, addDays(asOf, 730))).catch(() => 0);
        setCloud({ state: 'on', at: new Date().toISOString(), error: null });
      } catch (e) {
        setCloud((c) => ({ ...c, state: 'error', error: (e as Error).message }));
      } finally {
        busyRef.current = false;
      }
    },
    [cloudOn, connection, applyItems, asOf, K],
  );

  // Load when sync turns on (app opened with a key), and whenever the app comes back into view
  useEffect(() => {
    if (!cloudOn) {
      setCloud({ state: 'off', at: null, error: null });
      return;
    }
    cloudSyncNow();
    const onVis = () => document.visibilityState === 'visible' && cloudSyncNow();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudOn]);

  // After a data sync (button or automatic), check for settings changes from other devices too
  useEffect(() => {
    if (cloudOn && stored.lastSync) cloudSyncNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored.lastSync]);

  // Save a few seconds after you change something
  useEffect(() => {
    if (!cloudOn || applying.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => cloudSyncNow(), 3000);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat]);

  // The week always starts today (today's workout is part of the plan and goes to intervals.icu/Garmin)
  const startDate = asOf;

  // Your own workouts join the library before anything plans or renders with it
  useMemo(() => registerCustomWorkouts(settings.customWorkouts ?? []), [settings.customWorkouts]);
  const usual = useMemo<UsualWeek>(() => ({ hours: settings.usualHours, days: settings.usualDays, maxRideMin: settings.usualMaxRideMin ?? null }), [settings.usualHours, settings.usualDays, settings.usualMaxRideMin]);
  /** A calendar week (Mon–Sun) as you'd edit it. */
  const calWeek = useCallback((monday: ISODate) => ({ ...buildWindow(weeks, monday, 7, usual), hours: weekHoursAt(weeks, monday, usual), maxRideMin: weekMaxRideAt(weeks, monday, usual), indoor: weekIndoorAt(weeks, monday) }), [weeks, usual]);
  // The planning window: today through the end of next week (planned as two 7-day windows)
  const horizon = 7 + diffDays(addDays(mondayOf(startDate), 13), addDays(startDate, 6));
  const baseWeek = useMemo(() => buildWindow(weeks, startDate, Math.max(7, horizon), usual), [weeks, startDate, horizon, usual]);
  // Workouts a coach planned as a week (shown as the coach's plan, not your own pick)
  const coachPlanIds = useMemo(() => new Set((settings.customWorkouts ?? []).filter((c) => c.coachPlan).map((c) => c.id)), [settings.customWorkouts]);
  // Workouts saved from a description by an older parser are rebuilt from their text (one-offs only — ones
  // you saved to your library may have been edited by hand)
  useEffect(() => {
    const old = (settings.customWorkouts ?? []).filter((c) => c.oneOff && !c.edited && c.notes && (c.parsedWith ?? 0) < DESCRIBE_VERSION);
    if (!old.length) return;
    updateSettings((st) => ({
      ...st,
      customWorkouts: (st.customWorkouts ?? []).map((c) => {
        if (!c.oneOff || c.edited || !c.notes || (c.parsedWith ?? 0) >= DESCRIBE_VERSION) return c;
        const d = describeWorkout(c.notes, ftp);
        // (a week's workouts keep the title the coach wrote; others take the rebuilt name)
        return d.blocks.length ? { ...c, blocks: d.blocks, name: c.coachPlan ? c.name : d.name, tree: undefined, parsedWith: DESCRIBE_VERSION } : { ...c, parsedWith: DESCRIBE_VERSION };
      }),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.customWorkouts]);
  // Weeks added before that was recorded: their one-off workouts were all saved together in one go
  useEffect(() => {
    const list = settings.customWorkouts ?? [];
    const batch = new Map<number, number>();
    for (const c of list) if (c.oneOff && !c.coachPlan) batch.set(c.updatedAt, (batch.get(c.updatedAt) ?? 0) + 1);
    const ts = new Set([...batch].filter(([, n]) => n >= 2).map(([t]) => t));
    if (ts.size) updateSettings((st) => ({ ...st, customWorkouts: (st.customWorkouts ?? []).map((c) => (c.oneOff && !c.coachPlan && ts.has(c.updatedAt) ? { ...c, coachPlan: true } : c)) }));
  }, [settings.customWorkouts, updateSettings]);
  const week = useMemo<WeekConfig>(() => {
    const days = { ...baseWeek.days };
    for (const d of range(startDate, baseWeek.span ?? 7)) {
      const sc = scheduled[d];
      // A workout added from the Library (or dropped on the day) replaces the day's earlier pick too — changing
      // the day in the week clears it, so it's always the newer choice
      if (sc && (!days[d] || days[d].status === 'available' || (days[d].status === 'pinned' && !days[d].pinned?.locked)))
        days[d] = { ...(days[d] ?? { maxMinutes: null }), status: 'pinned', pinned: { workoutId: sc.workoutId, durationMin: sc.durationMin, level: sc.level, ...(sc.exact ? { exact: true } : {}), ...(coachPlanIds.has(sc.workoutId) ? { coachPlan: true } : {}) } };
    }
    return { ...baseWeek, days };
  }, [baseWeek, scheduled, startDate, coachPlanIds]);
  /** Save day changes (from the week or a calendar week). Hours are saved only for a Monday-start calendar week. */
  const setWeek = useCallback(
    (w: WeekConfig) => {
      // A workout picked (or resized) in the week is newer than one added from the Library, which would otherwise
      // keep winning on that day. Days saved along with the change keep theirs: their pick is the same as before.
      const same = (a: DayConfig | undefined, b: DayConfig | undefined) => JSON.stringify(a?.pinned) === JSON.stringify(b?.pinned);
      const repicked = range(w.startDate, w.span ?? 7).filter((d) => scheduled[d] && w.days[d]?.status === 'pinned' && !same(w.days[d], week.days[d]) && !same(w.days[d], dayAt(weeks, d, usual)));
      if (repicked.length) setScheduled((all) => Object.fromEntries(Object.entries(all).filter(([d]) => !repicked.includes(d))));
      setWeeks((all) => writeWindow(all, w, usual, w.startDate === mondayOf(w.startDate)));
    },
    [usual, scheduled, week, weeks],
  );
  /** Back to your usual week for the calendar week starting `monday` (default: this week). */
  const resetWeek = useCallback(
    (monday?: ISODate) =>
      setWeeks((all) => {
        const m = monday ?? mondayOf(startDate);
        const n = { ...all };
        delete n[m];
        // and any older rolling-window entries for those days
        for (const k of Object.keys(n)) if (k !== mondayOf(k) && diffDays(addDays(m, 6), k) >= 0 && diffDays(k, m) > -7) delete n[k];
        return n;
      }),
    [startDate],
  );
  const saveAsUsual = useCallback(
    (w: WeekConfig) => {
      setSettings((s) => {
        const usual: Partial<Record<number, DayConfig>> = {};
        for (const d of range(w.startDate, 7)) {
          const c = w.days[d];
          const was = s.usualDays[dow(d)];
          // your usual start times stay (a one-off time set on a single day stays with that week)
          const keep = {
            ...(c?.status !== 'off' && was?.startTime && (c?.startTime === was.startTime || c?.status === 'group') ? { startTime: was.startTime } : {}),
            ...(c?.status !== 'off' && was?.strengthTime && c?.strengthTime === was.strengthTime ? { strengthTime: was.strengthTime } : {}),
          };
          // Keep recurring things (blocked days, group rides, time caps); not one-off pins/races
          if (c && (c.status === 'off' || c.status === 'group' || c.maxMinutes != null || c.noLift || c.second)) {
            // (one-off things — a picked workout, a lift time, a ride time on a normal day — stay with that week)
            const { pinned: _p, skipCalendar: _s, restNote: _r, strengthTime: _st, startTime, ...rest } = c;
            usual[dow(d)] =
              c.status === 'pinned' || c.status === 'race'
                ? { status: 'available', maxMinutes: c.maxMinutes, ...keep }
                : { ...rest, ...keep, ...(c.status === 'group' && startTime ? { startTime } : {}) };
          } else if (Object.keys(keep).length) usual[dow(d)] = { status: 'available', maxMinutes: null, ...keep };
        }
        return { ...s, usualHours: w.hours, usualDays: usual, ...(w.maxRideMin !== undefined ? { usualMaxRideMin: w.maxRideMin } : {}) };
      });
    },
    [],
  );

  const journal = useMemo(() => (settings.demo ? { ...demoJournal(asOf), ...journalState } : journalState), [settings.demo, asOf, journalState]);
  const effects = useMemo(() => affectedMornings(journal), [journal]);
  const checkIn = checkins[asOf] ?? null;
  // A journal "sick" entry counts as a sick check-in unless you've checked in today
  const effectiveCheckIn = useMemo<CheckIn | null>(
    () => checkIn ?? (effects[asOf]?.tags.includes('illness') ? { date: asOf, feel: 'sick' } : null),
    [checkIn, effects, asOf],
  );
  const setCheckIn = useCallback(
    (c: CheckIn | null) =>
      setCheckins((all) => {
        const n = { ...all };
        if (c) n[c.date] = c;
        else delete n[asOf];
        return n;
      }),
    [asOf],
  );

  const profile = data.profile;
  const ftp = settings.ftpOverride ?? profile?.ftp ?? profile?.eftp ?? 250;
  const effProfile = useMemo<AthleteProfile | null>(() => (profile ? { ...profile, ftp } : null), [profile, ftp]);
  const exportDefaults = useMemo<ExportTargets>(
    () => ({ mode: 'power', ftp: Math.round(profile?.eftp ?? ftp), lthr: profile?.lthr ?? null }),
    [profile, ftp],
  );

  const events = useMemo(
    () => withAwayWeeks(withAppRaces(withoutDeclined(data.events, settings.teamRsvp), settings.goal.races), settings.goal.awayWeeks, settings.goal.offRanges),
    [data.events, settings.teamRsvp, settings.goal.races, settings.goal.awayWeeks, settings.goal.offRanges],
  );
  const macro = useMemo(
    () => buildMacroPlan(settings.goal, events, asOf, data.activities, { birthYear: profile?.birthYear, wellness: data.wellness }),
    [settings.goal, events, asOf, data.activities, profile?.birthYear, data.wellness],
  );
  // HRV-guided readiness when you chose it, or when Auto turned it on
  const readinessModel = macro.structure?.hrvFlex ? 'hrv_flex' : settings.goal.model;
  const readiness = useMemo(
    () => assessReadiness(data.wellness, asOf, { checkIn: effectiveCheckIn, model: readinessModel, effects, activities: data.activities }),
    [data.wellness, asOf, effectiveCheckIn, readinessModel, effects, data.activities],
  );
  // Activities with the context you logged (indoor/no fan, caffeine, stimulant…) for the heart-rate based analyses
  // …plus "drank the night before" from your journal on rides you haven't tagged yourself
  const rideCtx = useMemo(() => withJournalContext(data.activities, rideContext, journalState, data.wellness), [data.activities, rideContext, journalState, data.wellness]);
  const tagged = useMemo(() => applyRideContext(data.activities, rideCtx), [data.activities, rideCtx]);
  const trends = useMemo(() => computeTrends(tagged, data.wellness, asOf), [tagged, data.wellness, asOf]);
  const progression = useMemo(() => computeProgression(data.activities, feedback, asOf), [data.activities, feedback, asOf]);
  const loadFocus = useMemo(() => {
    const mw = macroWeekFor(macro, startDate);
    return computeLoadFocus(data.activities, asOf, mw?.phase ?? 'base', settings.goal.eventType);
  }, [data.activities, asOf, macro, startDate, settings.goal.eventType]);
  const performance = useMemo(() => analyzePerformance(tagged, data.wellness, effProfile, asOf), [tagged, data.wellness, effProfile, asOf]);
  const impacts = useMemo(() => tagImpacts(journal, data.wellness, asOf), [journal, data.wellness, asOf]);
  const heat = useMemo(() => heatAdaptation(tagged, performance.model, asOf), [tagged, performance.model, asOf]);
  const status = useMemo(() => trainingStatus(data.wellness, readiness, asOf, performance.improvement, data.activities), [data.wellness, readiness, asOf, performance.improvement, data.activities]);
  // (the same calculations as a picked rider's Progress view — see analysis.ts)
  const vo2History = useMemo(() => vo2HistoryFor(data.wellness, asOf), [data.wellness, asOf]);
  const vo2 = useMemo(() => vo2For(performance, data.wellness, effProfile, vo2History), [performance, data.wellness, effProfile, vo2History]);
  const lastRest = useMemo(() => lastRestFor(data.activities, asOf), [data.activities, asOf]);
  const staleness = useMemo(() => stalenessFor(data.activities, data.wellness, asOf, performance, readiness), [data.activities, data.wellness, asOf, performance, readiness]);
  const snapshots = useMemo(() => (settings.demo ? demoSnapshots(asOf) : history), [settings.demo, asOf, history]);
  const compliance = useMemo(
    () => computeCompliance(range(addDays(asOf, -7), 8), asOf, events, data.activities, snapshots),
    [asOf, events, data.activities, snapshots],
  );
  const carryOver = useMemo(() => missedKeySessions(compliance, asOf), [compliance, asOf]);
  const powerCurves = useMemo(() => data.powerCurves ?? [], [data.powerCurves]);
  const power = useMemo(() => powerProfile(effProfile, powerCurves), [effProfile, powerCurves]);
  const limiter = power ? ({ sprint: 'anaerobic', anaerobic: 'anaerobic', vo2: 'vo2max', threshold: 'threshold' } as const)[power.limiter] : null;
  const sport = settings.prefs.sport ?? 'cycling';
  // "Form at week end": intervals.icu's fitness/fatigue as of yesterday evening (so the days already done
  // count exactly as intervals.icu has them — not today's values, which already include this week's rides
  // and can include today's planned workout), then the plan from today to the end of the week.
  const loadBasis = useMemo((): LoadBasis | undefined => {
    const from = startDate > asOf ? startDate : asOf;
    const eve = addDays(from, -1);
    const known = data.wellness.filter((w) => w.ctl != null && w.atl != null && w.date <= eve && w.date < asOf);
    const at = (d: ISODate) => known.filter((w) => w.date <= d).pop();
    const base = at(eve);
    if (!base || diffDays(eve, base.date) > 3) return undefined;
    const doneLoad = (d: ISODate) => data.activities.filter((x) => x.date === d).reduce((t, x) => t + (x.tss ?? 0), 0);
    // roll forward over a day or two missing from wellness with the load done on them
    let ctl = base.ctl as number;
    let atl = base.atl as number;
    for (let d = addDays(base.date, 1); d <= eve; d = addDays(d, 1)) {
      ctl = ewma(ctl, doneLoad(d), 42);
      atl = ewma(atl, doneLoad(d), 7);
    }
    const wk = at(addDays(startDate, -1));
    return { ctl, atl, from, weekStartCtl: wk && startDate <= from ? (wk.ctl as number) : ctl, today: from === asOf ? { date: asOf, load: doneLoad(asOf) } : undefined };
  }, [data.wellness, data.activities, startDate, asOf]);
  // Minimum effort / maintain: the most hours a week the plan uses (null = all the hours you have)
  const recentWeeklyHours = useMemo(() => {
    const since = addDays(asOf, -56);
    const acts = data.activities.filter((a) => !a.isStrength && a.date >= since && a.date < asOf);
    if (acts.length < 3) return null; // too little history to go on
    return Math.round((acts.reduce((t, a) => t + a.movingSec, 0) / 3600 / 8) * 10) / 10;
  }, [data.activities, asOf]);
  const goalCheck = useMemo(
    () => checkGoalTime({ goal: settings.goal, runThresholdMps: settings.prefs.runPaceMps ?? effProfile?.runThresholdMps ?? null, swimCssMps: settings.prefs.swimCssMps ?? effProfile?.swimCssMps ?? null, activities: data.activities, asOf }),
    [settings.goal, settings.prefs.runPaceMps, settings.prefs.swimCssMps, effProfile, data.activities, asOf],
  );
  const effort = useMemo(() => effortCap(settings.goal, { recentWeeklyHours, check: goalCheck }), [settings.goal, recentWeeklyHours, goalCheck]);
  // Save your predicted time about once a week, to see how fast you're improving (not in demo mode)
  useEffect(() => {
    if (settings.demo || !goalCheck?.predictedSum) return;
    const next = logPrediction(settings.goal.goalLog, settings.goal.eventType, goalCheck.predictedSum, asOf);
    if (next) updateSettings((s) => ({ ...s, goal: { ...s.goal, goalLog: next } }));
  }, [goalCheck?.predictedSum, asOf, settings.demo]); // eslint-disable-line react-hooks/exhaustive-deps
  const capH = useCallback((h: number) => (effort ? Math.min(h, effort.hours) : h), [effort]);
  // For a mixed-sport plan the bike share of each week's hours
  const bikeWeek = useCallback(
    (w: WeekConfig): WeekConfig => ({
      ...w,
      hours: bikeHoursFor(sport, capH(w.hours), settings.goal.eventType),
      ...(w.hoursByWeek ? { hoursByWeek: Object.fromEntries(Object.entries(w.hoursByWeek).map(([m, h]) => [m, bikeHoursFor(sport, capH(h), settings.goal.eventType)])) } : {}),
    }),
    [sport, settings.goal.eventType, capH],
  );
  // Riding already done this calendar week before the plan starts (the rest of the week is planned from
  // what's left of its hours), and the hard sessions of the last 6 days (a ride the plan had as a quality
  // session and you rode most of counts, as does any ride hard by its zones)
  const priorMinutes = useMemo(
    () => Math.round(data.activities.filter((a) => a.isRide && a.date >= mondayOf(startDate) && a.date < startDate).reduce((t, a) => t + a.movingSec, 0) / 60),
    [data.activities, startDate],
  );
  const priorHard = useMemo(() => {
    const out: ISODate[] = [];
    for (let d = addDays(startDate, -6); d < startDate; d = addDays(d, 1)) {
      const rides = data.activities.filter((a) => a.date === d && !a.isStrength);
      const snap = snapshots[d];
      const rodeMost = snap?.key && rides.reduce((t, a) => t + a.movingSec, 0) / 60 >= snap.durationMin * 0.5;
      if (rides.some(isHardSession) || rodeMost) out.push(d);
    }
    return out;
  }, [data.activities, snapshots, startDate]);
  // Today's workout once it has settled (see todaySettled): planned as a kept pin, unless you or your coach set the day
  // what you've set for today; changing it re-plans today even once it has settled
  const todayIndoor = week.days[asOf]?.indoor ?? week.indoorDays?.[asOf] ?? week.indoor ?? null;
  const todayCfg = `${week.days[asOf]?.status ?? 'available'}|${week.days[asOf]?.maxMinutes ?? ''}|${week.rideCaps?.[asOf] ?? week.maxRideMin ?? ''}|${week.hours}${todayIndoor == null ? '' : todayIndoor ? '|in' : '|out'}`;
  const todayLimit = Math.min(week.days[asOf]?.maxMinutes ?? Infinity, week.rideCaps?.[asOf] ?? week.maxRideMin ?? Infinity);
  /** the kept workout no longer matches what you've set for today (or no longer fits in it) */
  const todayStale = (s: PlanSnapshot | undefined) => !!s && ((s.cfg != null && s.cfg !== todayCfg) || s.durationMin > todayLimit + 5);
  const todayLock = history[asOf]?.locked && !todayStale(history[asOf]) ? history[asOf] : null;
  const lockKey = todayLock ? `${todayLock.templateId}|${todayLock.durationMin}|${todayLock.level ?? ''}` : '';
  const planWeekCfg = useMemo<WeekConfig>(() => {
    // (a sick check-in still changes today)
    if (!todayLock || !WORKOUT_BY_ID[todayLock.templateId] || readiness.flags.some((f) => f.id === 'sick')) return week;
    const c = week.days[asOf];
    if (c && c.status !== 'available') return week;
    const coachOrCal = events.some((e) => e.date === asOf && e.category === 'WORKOUT' && !(e.externalId ?? '').startsWith('trainingapp'));
    if (coachOrCal && !c?.skipCalendar) return week;
    const pinned = { workoutId: todayLock.templateId, durationMin: todayLock.durationMin, ...(todayLock.level != null ? { level: todayLock.level } : {}), locked: true };
    return { ...week, days: { ...week.days, [asOf]: { ...(c ?? { maxMinutes: null }), status: 'pinned', pinned } } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, asOf, events, lockKey, readiness.flags]);
  const planInput = useMemo(
    () => ({
        load: loadBasis,
        priorMinutes,
        priorHard,
        startDate,
        asOf,
        week: sport === 'run_bike' || sport === 'triathlon' ? bikeWeek(planWeekCfg) : planWeekCfg,
        goal: settings.goal,
        macro,
        prefs: settings.prefs,
        strength: settings.strength,
        readiness,
        trends,
        profile: effProfile ?? {
          id: 'none',
          name: 'Athlete',
          ftp,
          eftp: null,
          lthr: null,
          maxHr: null,
          restingHr: null,
          weightKg: null,
          powerZones: [55, 75, 90, 105, 120, 150, 999],
          hrZones: [],
        },
        events,
        progression,
        loadFocus,
        carryOver,
        limiter,
      }),
    [loadBasis, priorMinutes, priorHard, startDate, asOf, planWeekCfg, settings.goal, macro, settings.prefs, settings.strength, readiness, trends, effProfile, ftp, events, progression, loadFocus, carryOver, limiter],
  );
  const basePlan = useMemo(() => planWeek(planInput), [planInput]);
  // What "↺ Recommended" gives on a day you changed (or that has your coach's / a calendar workout): the plan
  // re-made with just that day reset — exactly what the button does — so the name it shows is what you get
  const recByDate = useMemo(() => {
    const out: Record<ISODate, PlannedWorkout | null> = {};
    for (const d of basePlan.days) {
      if ((d.ride?.fixed !== 'calendar' && d.ride?.fixed !== 'pinned') || d.ride.locked) continue;
      const cfg = planInput.week.days[d.date];
      // (the same change the button makes: the day open for the plan, without your pick or a calendar workout)
      const onCal = planInput.events.some((e) => e.date === d.date && ((e.category === 'WORKOUT' && !(e.externalId ?? '').startsWith(`${EXTERNAL_PREFIX}-`)) || isReplacedCoachNote(e)));
      const open = { ...(cfg ?? { maxMinutes: null }), status: 'available' as const, pinned: undefined, group: undefined, skipCalendar: onCal || undefined };
      // (today, once settled, goes back to the workout it was keeping)
      const kept = d.date === asOf && todayLock && WORKOUT_BY_ID[todayLock.templateId] && !onCal
        ? { ...open, status: 'pinned' as const, pinned: { workoutId: todayLock.templateId, durationMin: todayLock.durationMin, ...(todayLock.level != null ? { level: todayLock.level } : {}), locked: true } }
        : open;
      const days = { ...planInput.week.days, [d.date]: kept };
      out[d.date] = planWeek({ ...planInput, week: { ...planInput.week, days } }).days.find((x) => x.date === d.date)?.ride ?? null;
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basePlan, planInput, asOf, lockKey]);
  const runThr = settings.prefs.runPaceMps ?? effProfile?.runThresholdMps ?? null;
  const goalPace = useMemo(() => goalRacePace(settings.goal, runThr), [settings.goal, runThr]);
  const sportsPlan = useMemo(
    () =>
      applySports({
        plan: { ...basePlan, days: basePlan.days.map((d) => (d.date in recByDate ? { ...d, recommended: recByDate[d.date] } : d)) },
        sport,
        hours: capH(week.hours),
        macroWeek: basePlan.macroWeek,
        readiness,
        activities: data.activities,
        asOf,
        weightKg: effProfile?.weightKg ?? null,
        minRestDays: settings.prefs.minRestDays,
        event: settings.goal.eventType,
        goalPace,
      }),
    [basePlan, recByDate, sport, week.hours, capH, readiness, data.activities, asOf, effProfile, settings.prefs.minRestDays, settings.goal.eventType, goalPace],
  );
  const plan = useMemo(() => {
    const p = applySecondSessions(sportsPlan, (d) => week.days[d], effProfile?.weightKg ?? null, readiness);
    return effort && effort.hours < week.hours ? { ...p, summary: [`${effort.why} (You have ${week.hours} h available this week.)`, ...p.summary] } : effort && settings.goal.eventType === 'maintain' ? { ...p, summary: [effort.why, ...p.summary] } : p;
  }, [sportsPlan, week.days, week.hours, effProfile, readiness, effort, settings.goal.eventType]);

  // The following 7 days, so the whole of next week is always visible (and editable). Today's recovery
  // markers don't reach that far, so it's planned from neutral readiness; it re-plans as the days come.
  const nextPlan = useMemo(() => {
    const start2 = addDays(startDate, 7);
    if (!effProfile || diffDays(addDays(mondayOf(startDate), 13), start2) < 0) return null;
    const neutral: Readiness = { ...readiness, volumeModifier: 1, maxKeySessionsDelta: 0, firstDayEasy: false, easyDays: 0, flags: readiness.flags.filter((f) => f.id !== 'sick'), status: readiness.status === 'unknown' ? 'unknown' : 'green' };
    const win2 = buildWindow(weeks, start2, 7, usual);
    const w2: WeekConfig = { ...week, startDate: start2, span: 7, hours: win2.hours, hoursByWeek: win2.hoursByWeek };
    // what this plan already has in start2's calendar week, and its hard days just before start2
    const before = plan.days.filter((d) => d.date >= mondayOf(start2) && d.date < start2);
    const input2 = { ...planInput, startDate: start2, week: sport === 'run_bike' || sport === 'triathlon' ? bikeWeek(w2) : w2, readiness: neutral, carryOver: [],
      priorMinutes: before.reduce((t, d) => t + (d.ride?.durationMin ?? 0), 0),
      priorHard: plan.days.filter((d) => d.date >= addDays(start2, -6) && d.date < start2 && isHard(d.ride)).map((d) => d.date),
      // next week starts where this week is projected to end
      load: plan.projectedCtl != null && plan.projectedAtl != null ? { ctl: plan.projectedCtl, atl: plan.projectedAtl, from: start2, weekStartCtl: plan.projectedCtl } : undefined };
    const p2 = planWeek(input2);
    const sp = applySports({ plan: p2, sport, hours: capH(w2.hours), macroWeek: p2.macroWeek, readiness: neutral, activities: data.activities, asOf, weightKg: effProfile?.weightKg ?? null, minRestDays: settings.prefs.minRestDays, event: settings.goal.eventType, goalPace });
    return applySecondSessions(sp, (d) => week.days[d], effProfile?.weightKg ?? null, neutral);
  }, [plan.days, bikeWeek, plan.projectedCtl, plan.projectedAtl, startDate, effProfile, readiness, week, weeks, usual, planInput, sport, settings.goal.eventType, data.activities, asOf, settings.prefs.minRestDays, goalPace, capH]);

  // Today, once you've ridden: what you did is set, so the plan's later re-planning doesn't rewrite it
  const doneToday = useMemo(
    () => new Set(data.activities.filter((a) => a.date === asOf && !a.isStrength && a.movingSec > 600).map((a) => a.date)),
    [data.activities, asOf],
  );

  // Today's workout settles once you've ridden, your morning wellness is in, or it's past noon: after that the
  // plan's re-planning (a ride syncing, fatigue updating) changes the coming days but not today
  const todaySettled = useMemo(() => {
    if (doneToday.size) return true;
    const w = data.wellness.find((x) => x.date === asOf);
    if (w && (w.hrv != null || w.rhr != null || w.sleepSec != null)) return true;
    return asOf === today() && new Date().getHours() >= 12;
  }, [doneToday, data.wellness, asOf]);

  // Remember what was planned (today onward) so compliance works even without pushing to intervals.icu
  useEffect(() => {
    if (settings.demo) return;
    setHistory((h) => {
      const n: Record<ISODate, PlanSnapshot> = {};
      for (const [d, v] of Object.entries(h)) if (diffDays(asOf, d) <= 60 && d < asOf) n[d] = v;
      for (const d of plan.days) {
        const ws = [d.ride, ...(d.extras ?? [])].filter(Boolean) as PlannedWorkout[];
        if (d.date < asOf || !ws.length) continue;
        // a day you've already ridden keeps its snapshot, unless you picked its workout yourself
        const userPick = d.ride?.fixed === 'pinned' && !d.ride.locked;
        const cfgChanged = d.date === asOf && !doneToday.has(d.date) && todayStale(h[d.date]);
        if ((doneToday.has(d.date) || h[d.date]?.locked) && h[d.date] && !userPick && !cfgChanged) {
          n[d.date] = d.date === asOf && todaySettled ? { ...h[d.date], locked: true, cfg: h[d.date].cfg ?? todayCfg } : h[d.date];
          continue;
        }
        n[d.date] = { date: d.date, name: ws.map((w) => w.name).join(' + '), templateId: ws[0].templateId, durationMin: ws.reduce((a, w) => a + w.durationMin, 0), tss: ws.reduce((a, w) => a + w.tss, 0), key: ws.some((w) => w.key),
          ...(ws[0].level != null ? { level: ws[0].level } : {}),
          ...(d.date === asOf && todaySettled && WORKOUT_BY_ID[ws[0].templateId] ? { locked: true, cfg: todayCfg } : {}) };
      }
      return JSON.stringify(n) === JSON.stringify(h) ? h : n;
    });
  }, [plan, asOf, settings.demo, doneToday, todaySettled, todayCfg]);

  const canPush = !settings.demo && (Boolean(settings.connection.apiKey) || Boolean(server?.serverIcuKey) || Boolean(account));

  // Read the sets of recent Garmin strength sessions (a few at a time, once per session; cached)
  useEffect(() => {
    if (!canPush || stored.source !== 'intervals') return;
    const todo = stored.activities
      .filter((a) => a.isStrength && a.source === 'intervals' && !(a.id in fitLifts) && diffDays(asOf, a.date) <= 90 && a.movingSec >= 300)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 12);
    if (!todo.length) return;
    let cancelled = false;
    (async () => {
      const found: Record<string, LiftSummary | false> = {};
      for (const a of todo) {
        if (cancelled) return;
        try {
          const l = await liftsFromFit(await fetchActivityFile(connection(), a.id));
          found[a.id] = l ?? false;
        } catch {
          /* not a FIT file or not available — try again next time */
        }
      }
      if (!cancelled && Object.keys(found).length)
        setFitLifts((cur) => {
          const next = { ...cur, ...found };
          save(K_FITLIFTS, next);
          return next;
        });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPush, stored.activities]);

  const pushWorkout = useCallback(
    async (date: ISODate, w: PlannedWorkout, targets?: ExportTargets) => {
      const conn = connection();
      const ev = {
        category: 'WORKOUT' as const,
        start_date_local: `${date}T00:00:00`,
        type: ICU_TYPE[w.sport ?? 'ride'],
        name: w.name,
        description: workoutDescription(w, settings.prefs.targetMode, targets ? { targets, icuLthr: profile?.lthr ?? null } : undefined),
        moving_time: Math.round(w.durationMin * 60),
        icu_training_load: w.tss,
        external_id: `${EXTERNAL_PREFIX}-${date}-${(w.sport ?? 'ride') === 'ride' ? 'ride' : 'x0'}`,
      };
      await pushEvents(conn, [ev], []);
      return `Sent “${w.name}” to intervals.icu for ${date}${targets ? ` (${targetsLabel(targets)})` : ''}. It will sync to Garmin if “Upload planned workouts” is on.`;
    },
    [connection, settings.prefs.targetMode, profile],
  );

  /** What your intervals.icu calendar should hold for this plan's days (and which app events to remove). */
  const buildPush = useCallback(
    (p: WeekPlan) => {
      const prof = effProfile!;
      // A day you've already trained today stays as it is (keeps the planned workout paired with your ride),
      // unless you picked that day's workout yourself: then the calendar follows your pick (same event, still paired)
      const done = doneToday;
      const days = p.days.filter((d) => !done.has(d.date) || d.ride?.fixed === 'pinned');
      // your ride at the time you picked — or, on a team ride day, at the team ride's start
      const teamTime = (date: ISODate) => teamEventsOn(events, date).find((t) => t.kind === 'ride' && t.time)?.time ?? null;
      const outgoing = days.flatMap((d) => {
        const c = dayAt(weeks, d.date, usual);
        return dayToIcuEvents(d, prof, settings.prefs.targetMode, rideTimeOn(c, usual.days[dow(d.date)], teamTime(d.date)), c?.strengthTime);
      });
      // your coach's workout that day moves to your start time too (coaches send workouts as all-day;
      // clearing your time puts it back to all-day)
      for (const d of days) {
        if (d.ride?.fixed !== 'calendar') continue;
        const t = rideTimeOn(dayAt(weeks, d.date, usual), usual.days[dow(d.date)], teamTime(d.date));
        for (const e of events.filter((x) => x.date === d.date && x.category === 'WORKOUT' && (x.externalId ?? '').startsWith('tacoach-'))) {
          if ((e.time ?? null) === t) continue;
          outgoing.push({
            category: 'WORKOUT',
            start_date_local: `${e.date}T${t ?? '00:00'}:00`,
            type: e.type ?? 'Ride',
            name: e.name,
            description: e.description ?? '',
            external_id: e.externalId as string,
          });
        }
      }
      const keep = new Set(outgoing.map((e) => e.external_id));
      // A coach workout you replaced stays on your calendar as a note (not a second workout for your Garmin)
      const replaced = days
        .filter((d) => d.ride?.fixed !== 'calendar')
        .flatMap((d) => events.filter((e) => e.date === d.date && e.category === 'WORKOUT' && (e.externalId ?? '').startsWith('tacoach-')));
      // (one that's already a note is left alone — re-sending it could bring back a note you deleted)
      // …and back to a real workout when it's the day's workout again (after "Coach's plan")
      for (const d of days) {
        if (d.ride?.fixed !== 'calendar') continue;
        const at = rideTimeOn(dayAt(weeks, d.date, usual), usual.days[dow(d.date)], teamTime(d.date));
        for (const e of events.filter((x) => x.date === d.date && isReplacedCoachNote(x)))
          outgoing.push({
            category: 'WORKOUT',
            start_date_local: `${e.date}T${at ?? '00:00'}:00`,
            type: e.type ?? 'Ride',
            name: coachWorkoutName(e.name),
            description: e.description ?? '',
            // no time or load: intervals.icu works both out from the workout's steps (its TSS uses normalised power)
            external_id: e.externalId as string,
          });
      }
      for (const e of replaced)
        outgoing.push({
          category: 'NOTE',
          start_date_local: `${e.date}T00:00:00`,
          type: e.type ?? 'Ride',
          name: `Coach’s plan: ${coachWorkoutName(e.name)} (you changed this day)`,
          description: e.description ?? '',
          moving_time: e.plannedSec ?? undefined,
          external_id: e.externalId as string,
        });
      // A lift you've logged keeps its planned session on the calendar (it names it A or B for the next one)
      const lifted = new Set(data.activities.filter((a) => a.isStrength).map((a) => a.date));
      const stale = days
        .flatMap((d) => allExternalIdsFor(d.date))
        .filter((id) => !keep.has(id) && !(id.endsWith('-strength') && lifted.has(id.slice(EXTERNAL_PREFIX.length + 1, EXTERNAL_PREFIX.length + 11))));
      return { outgoing, stale };
    },
    [effProfile, settings.prefs.targetMode, events, doneToday, weeks, usual, data.activities],
  );

  const [autoPush, setAutoPush] = useState<{ state: 'idle' | 'saving' | 'saved' | 'error'; at: number | null; error: string | null }>({ state: 'idle', at: null, error: null });
  const push = useCallback(
    async (p: WeekPlan) => {
      const { outgoing, stale } = buildPush(p);
      const n = await pushEvents(connection(), outgoing, stale);
      save(K.pushed, JSON.stringify({ outgoing, stale }));
      setAutoPush({ state: 'saved', at: Date.now(), error: null });
      return `Sent ${n} workout${n === 1 ? '' : 's'} to your intervals.icu calendar. They sync on to Garmin Connect if "Upload planned workouts" is on in intervals.icu.`;
    },
    [connection, buildPush, K],
  );

  // Keep your intervals.icu calendar matching the plan: whatever the week shows (your coach's workout,
  // the recommendation or your own pick) is sent a few seconds after it changes, and only when it
  // actually changed. Waits for fresh data (synced in the last 3 h) so it never acts on an old calendar.
  const fresh = !!stored.lastSync && Date.now() - new Date(stored.lastSync).getTime() < 3 * 3600_000;
  const pushSig = useMemo(() => {
    if (!canPush || !fresh || !effProfile || stored.source !== 'intervals' || syncing) return null;
    try {
      // this week and all of next week (what the Week tab shows) go to intervals.icu / Garmin
      return JSON.stringify(buildPush(nextPlan ? { ...plan, days: [...plan.days, ...nextPlan.days.filter((d) => !plan.days.some((x) => x.date === d.date))] } : plan));
    } catch {
      return null;
    }
  }, [canPush, fresh, effProfile, stored.source, syncing, buildPush, plan, nextPlan]);
  // A failed send retries by itself (30 s, 2 min, then every 5 min) and as soon as you're back online or
  // return to the app — there's no "send" button to press.
  const [retry, setRetry] = useState(0);
  const failures = useRef(0);
  useEffect(() => {
    if (autoPush.state !== 'error') return;
    const wait = [30_000, 120_000][failures.current - 1] ?? 300_000;
    const t = setTimeout(() => setRetry((n) => n + 1), wait);
    const again = () => document.visibilityState !== 'hidden' && setRetry((n) => n + 1);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      clearTimeout(t);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [autoPush.state, autoPush.at]);
  useEffect(() => {
    if (!pushSig || pushSig === load<string | null>(K.pushed, null)) return;
    const t = setTimeout(() => {
      setAutoPush((x) => ({ ...x, state: 'saving' }));
      const { outgoing, stale } = JSON.parse(pushSig) as ReturnType<typeof buildPush>;
      pushEvents(connection(), outgoing, stale)
        .then(() => {
          save(K.pushed, pushSig);
          failures.current = 0;
          setAutoPush({ state: 'saved', at: Date.now(), error: null });
          // a coach workout changed between workout and note: re-read the calendar so the app shows what's there now
          if (outgoing.some((e) => (e.external_id ?? '').startsWith('tacoach-'))) setTimeout(() => syncRef.current().catch(() => {}), 1500);
        })
        .catch((e) => {
          failures.current++;
          setAutoPush({ state: 'error', at: Date.now(), error: (e as Error).message });
        });
    }, 3000);
    return () => clearTimeout(t);
  }, [pushSig, K, connection, retry]);

  const value: Ctx = {
    settings,
    updateSettings,
    data,
    server,
    strava,
    syncing,
    syncError,
    sync,
    test,
    icuConnection: connection,
    effort,
    asOf,
    startDate,
    week,
    setWeek,
    saveAsUsual,
    resetWeek,
    calWeek,
    nextPlan,
    checkIn,
    setCheckIn,
    profile: effProfile,
    ftp,
    macro,
    readiness,
    trends,
    plan,
    push,
    hevy: { connected: !!hevyKey, store: hevyStore, syncing: hevyState.syncing, error: hevyState.error, sync: hevySync, connect: hevyConnect, disconnect: hevyDisconnect },
    canPush,
    autoPush,
    progression,
    loadFocus,
    status,
    compliance,
    power,
    powerCurves,
    feedback,
    setFeedback,
    journal,
    setJournalTags,
    effects,
    impacts,
    performance,
    scheduled,
    rideContext: rideCtx,
    setRideContext,
    schedule,
    pushWorkout,
    getConnection: connection,
    exportDefaults,
    heat,
    cloud,
    cloudSyncNow: () => cloudSyncNow(),
    events,
    snapshots,
    account,
    guest,
    vo2,
    vo2History,
    staleness,
    lastRest,
  };
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
