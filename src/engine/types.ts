import type { MobilityArea, MobilityFrequency, MobilitySession } from './mobility';
// Shared domain types for the training engine. Everything here is plain data so the
// engine stays pure and unit-testable (no React, no fetch).

export type ISODate = string; // YYYY-MM-DD (athlete-local calendar date)

// ---------- Data coming in ----------

/** One best effort on intervals.icu's power curve, with the ride it came from. */
export interface CurvePoint {
  secs: number;
  watts: number;
  activityId: string | null;
  activityName: string | null;
  date: ISODate | null;
}

/** intervals.icu mean-maximal power curve for a window (e.g. last 90 days). */
export interface PowerCurve {
  id: string; // '42d' | '90d' | '1y'
  label: string;
  start: ISODate | null;
  end: ISODate | null;
  weightKg: number | null;
  points: CurvePoint[];
}

export interface AthleteProfile {
  id: string;
  name: string;
  ftp: number | null; // watts
  eftp: number | null; // intervals.icu estimated FTP
  lthr: number | null;
  maxHr: number | null;
  restingHr: number | null;
  weightKg: number | null;
  powerZones: number[]; // upper bounds in % FTP, e.g. [55,75,90,105,120,150,999]
  hrZones: number[]; // upper bounds in bpm
  birthYear?: number | null;
  sex?: string | null;
  cp?: number | null; // critical power (W)
  wPrime?: number | null; // J
  pMax?: number | null; // W
  runThresholdMps?: number | null; // threshold running speed (m/s) from intervals.icu
  runLthr?: number | null;
  swimCssMps?: number | null; // critical swim speed (m/s)
}

export interface LiftSummary {
  exercises: { title: string; sets: number; top: { kg: number | null; reps: number | null } | null; e1rm: number | null; volumeKg: number }[];
  sets: number;
  volumeKg: number;
}

export interface Activity {
  id: string;
  date: ISODate;
  startTime?: string;
  name: string;
  type: string; // Ride, VirtualRide, Run, WeightTraining ...
  isRide: boolean;
  isStrength: boolean;
  movingSec: number;
  distanceM?: number | null;
  tss: number | null; // training load
  intensity: number | null; // IF 0..1.5
  normalizedPower: number | null;
  avgHr: number | null;
  // Seconds per power zone (Z1..Z7) and per HR zone, when available
  powerZoneSecs: number[] | null;
  hrZoneSecs: number[] | null;
  source: 'intervals' | 'strava' | 'demo' | 'hevy';
  /** lifting details logged in Hevy (exercises, top sets, volume) */
  lifts?: LiftSummary;
  /** you corrected the exercises (the watch's auto-detected sets were wrong) */
  liftsEdited?: boolean;
  limited?: boolean; // intervals.icu returned a stub (e.g. Strava-sourced activity)
  stravaId?: string;
  ssSecs?: number | null; // seconds in intervals.icu "sweet spot" band
  decoupling?: number | null; // aerobic decoupling Pw:HR (%)
  efficiencyFactor?: number | null; // NP / avg HR
  /** context you logged for this ride (caffeine, stimulant, indoor no fan…) — see rideContext.ts */
  context?: string[];
  rpe?: number | null; // 1..10
  feel?: number | null; // intervals.icu 1 (strong) .. 5 (weak)
  pairedEventId?: string | null;
  efforts?: { reps: number; secs: number; watts: number }[] | null; // intervals.icu detected intervals
  ftp?: number | null; // FTP at the time of the activity
  vi?: number | null; // variability index
  tempC?: number | null; // average temperature during the ride
  indoor?: boolean; // trainer / virtual ride
  avgPower?: number | null;
  pmFtp?: number | null; // intervals.icu per-ride power-model FTP estimate
  pmFtpSecs?: number | null; // duration of the effort that defines it
  pmFtpWatts?: number | null; // power of that effort
}

export interface Wellness {
  date: ISODate;
  hrv: number | null; // rMSSD (ms)
  rhr: number | null; // bpm
  sleepSec: number | null;
  sleepScore: number | null;
  ctl: number | null;
  atl: number | null;
  rampRate: number | null;
  soreness: number | null; // intervals.icu 1..4 (higher = worse)
  fatigue: number | null;
  stress: number | null;
  mood: number | null;
  motivation: number | null;
  eftp: number | null;
  wPrime?: number | null;
  pMax?: number | null;
  vo2max?: number | null; // device (Garmin) VO2max estimate
  weightKg?: number | null;
}

export type EventCategory = 'RACE_A' | 'RACE_B' | 'RACE_C' | 'WORKOUT' | 'NOTE' | 'HOLIDAY' | 'SICK' | 'INJURED' | string;

export interface CalendarEvent {
  id: string;
  date: ISODate;
  endDate?: ISODate;
  /** start time "HH:MM" when the event has one (team rides and meetings) */
  time?: string;
  category: EventCategory;
  name: string;
  type?: string;
  externalId?: string | null;
  plannedSec?: number | null;
  plannedTss?: number | null;
  description?: string | null;
  /** intervals.icu's structured steps for a planned workout (raw workout_doc; parsed with parseWorkoutDoc) */
  workoutDoc?: unknown;
  /** the activity intervals.icu paired this planned workout with */
  pairedActivityId?: string | null;
}

// ---------- User settings ----------

export type EventType =
  | 'road_race'
  | 'crit'
  | 'gran_fondo'
  | 'gravel'
  | 'tt'
  | 'hill_climb'
  | 'mtb_xc'
  | 'cx'
  | 'stage_race'
  | 'ultra'
  | 'tri_sprint'
  | 'tri_olympic'
  | 'tri_70_3'
  | 'tri_ironman'
  | 'run_5k'
  | 'run_10k'
  | 'run_half'
  | 'run_marathon'
  | 'run_ultra'
  | 'fitness'
  | 'maintain';

export type PeriodizationModel = 'auto' | 'linear' | 'block' | 'reverse' | 'hrv_flex';
export type IntensityModel = 'auto' | 'polarized' | 'pyramidal' | 'sweetspot';
export type LoadPattern = 'auto' | '2:1' | '3:1' | '4:1';

export interface GoalSettings {
  eventName: string;
  eventDate: ISODate | null;
  eventType: EventType;
  eventDurationHours: number; // expected race duration
  model: PeriodizationModel;
  intensity: IntensityModel;
  loadPattern: LoadPattern;
  typicalWeeklyHours: number; // for season projection
  planStart: ISODate | null; // null = from this week
  useCalendarRaces: boolean; // read RACE_A/B/C from intervals.icu
  /** an FTP you're aiming for (shown on Progress) */
  targetFtp?: number | null;
  /** an optional finishing time for the goal event (and triathlon splits) */
  goalTime?: GoalTime | null;
  /** best result (use the hours you have) or minimum effort (the least training that gets you there) */
  approach?: 'best' | 'minimum';
  /** your predicted finishing time, saved about once a week, to see how fast you're improving */
  goalLog?: { event: EventType; points: { date: ISODate; sec: number }[] } | null;
  restWeeks?: ISODate[]; // Mondays of weeks you chose to make rest weeks
  /** Mondays of planned recovery weeks you chose to train through (the recovery moves a week later) */
  skipRestWeeks?: ISODate[];
  /** Mondays of past weeks that looked like rest weeks but you don't want counted as one */
  ignoreDetectedRest?: ISODate[];
  awayWeeks?: ISODate[]; // Mondays of weeks you can't train at all (travel, vacation)
  offRanges?: { id: string; start: ISODate; end: ISODate; note?: string }[]; // exact days off (e.g. back mid-week)
  races?: PlannedRace[]; // races you added in the app
  /** how your races went: placing, notes and the ride, keyed by date|name */
  results?: RaceResult[];
  /** training camps (e.g. a winter base trip): high-volume Zone 2 days, an easy run-in and recovery after */
  camps?: TrainingCamp[];
}

/** Goal finishing time, all optional (seconds). */
export interface GoalTime {
  totalSec?: number | null;
  /** distance for cycling events and ultras (km) */
  distanceKm?: number | null;
  /** triathlon splits */
  splits?: { swim?: number | null; t1?: number | null; bike?: number | null; t2?: number | null; run?: number | null };
}

export type RacePriority = 'A' | 'B' | 'C';

export interface RaceResult {
  key: string;
  date: ISODate;
  name: string;
  place?: number | null;
  field?: number | null;
  /** 1 = awful … 5 = great */
  rating?: number | null;
  notes?: string;
  /** the intervals.icu activity that was the race */
  activityId?: string | null;
}

export interface PlannedRace {
  id: string;
  name: string;
  date: ISODate;
  priority: RacePriority;
  durationMin: number;
}

export type Equipment = 'gym' | 'barbell' | 'dumbbell' | 'bodyweight';
export type Experience = 'new' | 'intermediate' | 'advanced';
export type LiftPlacement = 'hard_days' | 'easy_days' | 'any';

export type StrengthGoal = 'build' | 'maintain';

export interface StrengthSettings {
  frequency: 0 | 1 | 2 | 3;
  equipment: Equipment;
  experience: Experience;
  placement: LiftPlacement;
  followPhaseCaps: boolean; // let the planner cap frequency in peak/taper
  /** build strength (progressive heavy blocks) or maintain it (1-2 short heavy sessions, fewer sets) — default build */
  goal?: StrengthGoal;
  includeMobility: boolean;
  mobility?: MobilityPrefs;
}

export interface MobilityPrefs {
  frequency: MobilityFrequency;
  minutes: number; // rest-day session length; after-ride sessions are shorter
  focus: MobilityArea[]; // tight spots to emphasise
  roller: boolean;
  band: boolean;
}

export type DayStatus = 'available' | 'off' | 'group' | 'pinned' | 'race' | 'scheduled' | 'camp';

export interface TrainingCamp {
  id: string;
  name: string;
  start: ISODate;
  end: ISODate;
  /** riding per day on a full camp day; null = worked out from your usual weekly hours */
  hoursPerDay: number | null;
  /** set by your coach for the team */
  fromCoach?: boolean;
}
export type GroupIntensity = 'social' | 'tempo' | 'hard' | 'race';

export interface DayConfig {
  status: DayStatus;
  maxMinutes: number | null; // null = no explicit cap
  group?: { durationMin: number; intensity: GroupIntensity; name?: string };
  pinned?: { workoutId: string; durationMin: number; level?: number; /** you set this length yourself: the workout is fitted to it (see resize.ts) */ exact?: boolean; movedFrom?: ISODate; fromCoach?: boolean; /** part of a week a coach planned (a coach adding a described week to their own plan) */ coachPlan?: boolean; /** today's plan kept as it was this morning (once you've ridden or the morning has passed) */ locked?: boolean };
  /** ignore the workout on your intervals.icu calendar for this day (you moved it to another day) */
  skipCalendar?: boolean;
  race?: { name: string; durationMin: number; priority: 'A' | 'B' | 'C' };
  /** a day of a training camp: which day it is and the full-day riding target */
  camp?: { name: string; index: number; length: number; minutes: number };
  /** a workout already on your intervals.icu calendar (from a coach, TrainerRoad, etc.) */
  scheduled?: { name: string; durationMin: number; tss: number | null; description?: string | null; type?: string | null; templateId?: string | null; level?: number | null; externalId?: string | null; blocks?: Block[] | null };
  /** a rest day written in a described week: put a "Rest day" note on your intervals.icu calendar */
  restNote?: boolean;
  /** the coach sent a rest day (a note on your intervals.icu calendar) */
  coachRest?: boolean;
  noLift?: boolean;
  /** when you'll ride that day ("HH:MM"): sent with the workout so it lands at that time on your calendars */
  startTime?: string;
  /** when you'll lift that day ("HH:MM") */
  strengthTime?: string;
  /** you moved your strength session to this day: lift here */
  liftHere?: boolean;
  /** an extra session on this day (e.g. a morning swim); 'none' also means no lifting */
  second?: SecondSession | null;
  /** riding indoors (trainer/rollers) or outdoors this day; missing = the week's setting */
  indoor?: boolean;
}

export type SecondSession = 'am_swim' | 'pm_swim' | 'am_run' | 'pm_run' | 'spin';

export interface WeekConfig {
  startDate: ISODate; // first day of the 7-day window
  hours: number; // hours available this week
  days: Record<ISODate, DayConfig>;
  /** how many days from startDate this config covers (default 7) */
  span?: number;
  /** longest ride this calendar week, in minutes (null = no limit; missing = your usual week's) */
  maxRideMin?: number | null;
  /** (a planning window) the longest ride allowed on each day, from the calendar weeks it covers */
  rideCaps?: Record<ISODate, number>;
  /** (a planning window) the hours set for each calendar week it covers, by Monday */
  hoursByWeek?: Record<ISODate, number>;
  /** riding indoors (true) or outdoors (false) this calendar week; null/missing = either (your preferences decide) */
  indoor?: boolean | null;
  /** (a planning window) the indoor/outdoor setting of the calendar week each day is in */
  indoorDays?: Record<ISODate, boolean>;
}

export type TargetMode = 'power' | 'hr';

export type SportMode = 'cycling' | 'running' | 'run_bike' | 'triathlon';

export interface PlannerPrefs {
  sport?: SportMode; // default cycling
  runPaceMps?: number | null; // your threshold run pace (overrides intervals.icu)
  swimCssMps?: number | null; // your CSS (overrides intervals.icu)
  longRideDay: 'sat' | 'sun' | 'auto';
  minRestDays: 0 | 1 | 2;
  targetMode: TargetMode;
  maxRampPerWeek: number; // CTL points per week
  indoorFriendly: boolean;
}

export interface CheckIn {
  date: ISODate;
  feel: 'great' | 'normal' | 'tired' | 'sore' | 'sick';
}

// ---------- Workouts ----------

export type WorkoutCategory =
  | 'rest'
  | 'recovery'
  | 'endurance'
  | 'tempo'
  | 'sweetspot'
  | 'threshold'
  | 'vo2max'
  | 'anaerobic'
  | 'sprint'
  | 'race_sim'
  | 'durability'
  | 'openers'
  | 'test'
  | 'group'
  | 'race';

export type Intensity = 'rest' | 'easy' | 'moderate' | 'hard';

export interface Step {
  durationSec: number;
  low: number; // % FTP
  high: number; // % FTP
  ramp?: boolean;
  cadence?: string; // e.g. "95-105rpm"
  label?: string;
}

export interface Block {
  name?: string;
  reps: number;
  steps: Step[];
}

export interface PlannedWorkout {
  templateId: string;
  name: string;
  category: WorkoutCategory;
  intensity: Intensity;
  durationMin: number;
  tss: number;
  ifactor: number;
  blocks: Block[]; // empty for unstructured (group ride, race)
  purpose: string;
  why: string[]; // rationale lines
  fueling: string;
  key: boolean; // counts as a key/quality session
  fixed?: 'group' | 'pinned' | 'race' | 'calendar' | 'camp';
  /** today's plan, kept as it was this morning (not the user's own pick) */
  locked?: boolean;
  indoorAlt?: string;
  progression?: { zone: string; workoutLevel: number; athleteLevel: number | null; difficulty: string | null };
  level?: number;
  /** fitted to a length you set (shorter or longer than the workout normally goes) */
  exact?: boolean;
  sport?: 'ride' | 'run' | 'swim'; // default ride
}

export interface StrengthExercise {
  name: string;
  sets: number;
  reps: string;
  load: string;
  rest: string;
  notes?: string;
}

export type StrengthPhase = 'AA' | 'MS' | 'SP' | 'MT' | 'DL' | 'TP';

export interface StrengthSession {
  phase: StrengthPhase;
  title: string;
  durationMin: number;
  focus: string;
  exercises: StrengthExercise[];
  timing: string; // e.g. "After the ride, ideally 6+ h later"
  why: string[];
}

export interface PlannedDay {
  date: ISODate;
  dow: number; // 0=Sun
  phase: Phase;
  weekType: WeekType;
  ride: PlannedWorkout | null;
  strength: StrengthSession | null;
  mobility?: MobilitySession | null;
  /** run / swim sessions (and brick runs) alongside or instead of the ride */
  extras?: PlannedWorkout[];
  /** on days with a coach / calendar workout: what the plan itself would have recommended */
  recommended?: PlannedWorkout | null;
  notes: string[];
  status: DayStatus;
  /** a rest day to show on your intervals.icu calendar (as a note) */
  restNote?: boolean;
  /** a rest day your coach sent */
  coachRest?: boolean;
}

// ---------- Periodization ----------

export type Phase =
  | 'prep'
  | 'base'
  | 'build'
  | 'peak'
  | 'taper'
  | 'race'
  | 'accumulation'
  | 'transmutation'
  | 'realization'
  | 'intensity'
  | 'volume'
  | 'specific'
  | 'maintain'
  | 'transition';

export type WeekType = 'load' | 'recovery' | 'taper' | 'race' | 'hit_block';

export interface MacroWeek {
  index: number;
  start: ISODate; // Monday
  phase: Phase;
  weekType: WeekType;
  weekInPhase: number; // 1-based
  phaseWeeks: number; // total weeks in this phase
  loadStep: number; // 1..n position inside the current loading run (for progression)
  preBreak?: boolean; // the days you're there before time off later that week (planned as the block's last loading week)
  volumeFactor: number; // fraction of available hours to use
  focus: string;
  strengthPhase: StrengthPhase;
  races: CalendarEvent[];
  estTssPerHour: number;
  userRest?: boolean; // a rest week you chose (vs one the plan scheduled)
  /** a past loading week your training made a rest week (counted as one, so the loading cycle restarted) */
  /** a past load week that was a rest in practice; from/to are the actual 7 days (can span two weeks) */
  detectedRest?: { tss: number; usual: number; hard: number; from?: ISODate; to?: ISODate };
  /** a planned recovery week you chose to train through */
  skippedRest?: boolean;
  userAway?: boolean; // a week you can't train at all
  /** a training camp falls in this week: its name, camp days this week and total camp riding (min) */
  camp?: { name: string; days: number; minutes: number };
  /** the recovery week that follows a training camp */
  postCamp?: string;
}

export interface MacroPlan {
  weeks: MacroWeek[];
  goalDate: ISODate | null;
  taperDays: number;
  summary: string[];
  /** the structure actually used (what Auto picked, or your choice) */
  structure?: PlanStructure;
}

/** Periodization and loading pattern after Auto is resolved. */
export interface PlanStructure {
  model: 'linear' | 'block' | 'reverse';
  hrvFlex: boolean;
  loadPattern: '2:1' | '3:1' | '4:1';
  autoModel: boolean;
  autoLoad: boolean;
  why: string[];
}

// ---------- Readiness & trends ----------

export type ReadinessStatus = 'green' | 'amber' | 'red' | 'unknown';

export interface ReadinessFlag {
  id: string;
  level: 'good' | 'info' | 'warn' | 'bad';
  title: string;
  detail: string;
}

export interface Readiness {
  status: ReadinessStatus;
  score: number | null;
  flags: ReadinessFlag[];
  hrv: {
    /** average of the 7 nights before last night (to compare last night against) */
    prior7?: number | null;
    today: number | null;
    avg7: number | null;
    baseline: number | null;
    low: number | null;
    high: number | null; // normal range in ms (from ln space)
    cv7: number | null;
    trend: 'up' | 'down' | 'flat' | null;
    status: 'balanced' | 'high' | 'unbalanced' | 'low' | 'poor' | null; // Garmin-style HRV status ('high' = above your range: good)
  };
  rhr: { today: number | null; avg7: number | null; baseline: number | null; sd: number | null; prior7?: number | null };
  tsb: number | null;
  ctl: number | null;
  atl: number | null;
  rampRate: number | null;
  sleepAvg3h: number | null;
  volumeModifier: number; // multiply week volume by this
  maxKeySessionsDelta: number; // e.g. -1
  firstDayEasy: boolean;
  easyDays: number; // number of leading days forced easy
  summary: string;
}

export interface WeeklyLoad {
  weekStart: ISODate;
  hours: number;
  tss: number;
  rides: number; runs?: number; swims?: number;
  strength: number;
}

export interface Trends {
  weekly: WeeklyLoad[];
  distribution28: { low: number; mid: number; high: number; source: 'power' | 'hr' | 'none' };
  longestRideMin28: number;
  avgWeeklyHours4: number;
  avgWeeklyTss4: number;
  hardSessions14: number;
  strengthSessions28: number;
  daysSinceStrength: number | null;
  /** dates of strength sessions in the last 7 days (to count lifts already done this week) */
  strengthDates7?: ISODate[];
  /** Every day with a logged lift in the loaded history (newest first) */
  strengthDates?: ISODate[];
  /** days in a row you trained up to yesterday (0 = yesterday was a rest day) */
  trainedInRow?: number;
  monotony7: number | null;
  strain7: number | null;
  daysSinceHard: number | null;
  ctl: number | null;
  atl: number | null;
  aerobic: {
    rides: { date: ISODate; decoupling: number; ef: number | null; minutes: number }[];
    median: number | null;
    efChange: number | null; // % change in efficiency factor, last 4 weeks vs the 4 before
    verdict: 'solid' | 'developing' | 'needs_work' | 'unknown';
  };
  notes: string[];
}

export interface WeekPlan {
  days: PlannedDay[];
  totalMin: number;
  totalTss: number;
  budgetMin: number;
  macroWeek: MacroWeek | null;
  readiness: Readiness;
  summary: string[];
  warnings: string[];
  projectedCtl: number | null;
  projectedTsb: number | null;
  /** fitness/fatigue at the end of the week (unrounded), to start the following week's projection from */
  projectedAtl?: number | null;
  /** what the week's fitness/fatigue projection started from */
  load?: LoadBasis;
}

/**
 * Where a week's fitness/fatigue projection starts: intervals.icu's fitness (CTL) and fatigue (ATL) the
 * evening before `from` — so days already done count exactly as intervals.icu has them — and the plan from
 * `from` on. `from` is today mid-week, or the week's first day for a week still to come.
 */
export interface LoadBasis {
  ctl: number;
  atl: number;
  from: ISODate;
  /** fitness the evening before the week's first day (for "CTL x → y" and the ramp-rate guard) */
  weekStartCtl: number;
  /** load already done today (counts instead of today's plan once it's more) */
  today?: { date: ISODate; load: number };
}
