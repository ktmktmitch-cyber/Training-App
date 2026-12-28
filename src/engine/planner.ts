// Weekly planner: turns the macro week, your availability (hours, blocked days, group
// rides, pinned workouts, races), readiness and training history into a 7-day plan.
//
// Core rules (current consensus coaching practice):
//  * Keep hard days hard and easy days easy; avoid back-to-back hard days (except a
//    deliberate HIT block week).
//  * Number of quality sessions follows the phase (typically 2/week, 0 in recovery weeks).
//  * Group rides and races count as quality sessions.
//  * Long ride on the day with the most time (default weekend), progressed gradually.
//  * At least one full rest day; days after hard days are recovery/easy.
//  * Respect the CTL ramp-rate limit; readiness can trim volume and delay intensity.
import { eventProfile } from './goals';
import { addDays, diffDays, dow, dowLong, fmtMinutes, mondayOf, range } from './dates';
import { fuelingFor } from './fueling';
import { EXTERNAL_PREFIX } from './icuExport';
import { buildMobility, type MobilitySession } from './mobility';
import { longRideCap, weekProfile, type WeekProfile } from './profiles';
import { macroWeekFor, PHASE_LABELS, strengthPhaseFor } from './periodization';
import { atLength, isOwnWorkout, OWN_MAX } from './resize';
import { projectWeekLoad, round } from './stats';
import { planStrength } from './strength';
import type {
  AthleteProfile,
  CalendarEvent,
  DayConfig,
  GoalSettings,
  ISODate,
  MacroPlan,
  MacroWeek,
  PlannedDay,
  PlannedWorkout,
  PlannerPrefs,
  Readiness,
  MobilityPrefs,
  StrengthSettings,
  Trends,
  WeekConfig,
  WeekPlan,
  LoadBasis,
} from './types';
import type { LoadFocus } from './loadFocus';
import { DIFFICULTY_DESC, DIFFICULTY_LABEL, difficultyOf, PROG_LABEL, progressionCapable, TEMPLATE_ZONE, workoutLevel, type Difficulty, type ProgZone, type Progression } from './progression';
import { blocksLoad, getTemplate, GROUP_IF, tssFromIf, WORKOUT_BY_ID, type WorkoutTemplate } from './workouts';

export interface PlanInput {
  startDate: ISODate;
  asOf: ISODate;
  week: WeekConfig;
  goal: GoalSettings;
  macro: MacroPlan;
  prefs: PlannerPrefs;
  strength: StrengthSettings;
  readiness: Readiness;
  trends: Trends;
  profile: AthleteProfile;
  events: CalendarEvent[];
  progression?: Progression;
  loadFocus?: LoadFocus;
  carryOver?: { date: ISODate; templateId: string; name: string }[];
  limiter?: ProgZone | null; // from the power profile
  /** fitness/fatigue the evening before startDate + load actually done per day (see WeekPlan.load);
   * without it the projection starts from today's readiness values */
  load?: LoadBasis;
  /** riding minutes already done (or planned) in startDate's calendar week before startDate — the rest of
   *  that week is planned from what's left of its hours */
  priorMinutes?: number;
  /** hard sessions in the days just before startDate (done, or planned in an earlier window) */
  priorHard?: ISODate[];
}

const FALLBACK_WEEK: MacroWeek = {
  index: 0,
  start: '1970-01-05',
  phase: 'base',
  weekType: 'load',
  weekInPhase: 1,
  phaseWeeks: 1,
  loadStep: 1,
  volumeFactor: 0.9,
  focus: 'General training',
  strengthPhase: 'MS',
  races: [],
  estTssPerHour: 50,
};

export function defaultDayCap(date: ISODate, hours: number): number {
  const d = dow(date);
  if (d === 0 || d === 6) return Math.max(120, Math.round((hours * 60 * 0.4) / 15) * 15);
  return hours >= 12 ? 150 : hours >= 8 ? 120 : 90;
}

const RIDE_EVENT_TYPES = new Set(['Ride', 'VirtualRide', 'MountainBikeRide', 'GravelRide']);
const CAL_TYPES = new Set([...RIDE_EVENT_TYPES, 'Run', 'Swim']);

/** Coach workouts sent from this app carry the library workout in their id: tacoach-<date>-<templateId>-L<level>-<rand> */
export function parseCoachId(externalId: string | null | undefined): { templateId: string; level: number | null } | null {
  const m = (externalId ?? '').match(/^tacoach-\d{4}-\d{2}-\d{2}-([a-z0-9_]+?)(?:-L(\d+))?-[a-z0-9]+$/);
  return m && WORKOUT_BY_ID[m[1]] ? { templateId: m[1], level: m[2] != null ? Number(m[2]) : null } : null;
}

/** A rest day the coach sent (a "Rest day" note: tacoach-<date>-rest-…). */
export function isCoachRestEvent(e: CalendarEvent): boolean {
  return e.category === 'NOTE' && /^tacoach-\d{4}-\d{2}-\d{2}-rest-/.test(e.externalId ?? '');
}

/** A coach workout you replaced, kept on your calendar as a note ("Coach’s plan: … (you changed this day)"). */
export function isReplacedCoachNote(e: CalendarEvent): boolean {
  return e.category === 'NOTE' && (e.externalId ?? '').startsWith('tacoach-') && /^Coach’s plan: /.test(e.name);
}
export const coachWorkoutName = (n: string) => n.replace(/^Coach’s plan: /, '').replace(/ \(you changed this day\)$/, '');

/** A calendar workout's description without the step list and fueling line (those are shown as the chart and table). */
export function calendarPurpose(desc: string | null | undefined, hasSteps: boolean): string {
  if (!desc) return '';
  if (!hasSteps) return desc.trim();
  return desc
    .split(/\n\s*\n/)
    .filter((p) => !/^\s*-\s/m.test(p) && !/^\s*fueling:/i.test(p))
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n');
}

export function effectiveDayConfig(date: ISODate, week: WeekConfig, events: CalendarEvent[], goalDate: ISODate | null, campDay?: (d: ISODate) => DayConfig['camp'] | null): DayConfig {
  const user = week.days[date];
  if (user && user.status !== 'available') return user;
  const base: DayConfig = user ?? { status: 'available', maxMinutes: null };
  const evs = events.filter((e) => e.date === date || (e.endDate && diffDays(date, e.date) >= 0 && diffDays(e.endDate, date) >= 0));
  const race = evs.find((e) => ['RACE_A', 'RACE_B', 'RACE_C'].includes(e.category));
  if (race) {
    const priority = race.category === 'RACE_A' ? 'A' : race.category === 'RACE_B' ? 'B' : 'C';
    return { ...base, status: 'race', race: { name: race.name, durationMin: race.plannedSec ? Math.round(race.plannedSec / 60) : 120, priority } };
  }
  if (goalDate === date) return { ...base, status: 'race', race: { name: 'Goal event', durationMin: 180, priority: 'A' } };
  // A rest day from the coach (sending a workout for the day removes it)
  if (evs.some((e) => e.date === date && isCoachRestEvent(e)) && !user?.skipCalendar) return { ...base, status: 'off', coachRest: true };
  // A team ride from the coach (one you haven't said no to): your ride that day is the group ride —
  // unless it's the coach workout already on your calendar, which then stays as the workout
  const team = teamEventsOn(evs, date).find((t) => t.kind === 'ride' && !t.workoutName);
  if (team && !user?.skipCalendar && !base.group) {
    return { ...base, status: 'group', group: { durationMin: team.durationMin, intensity: team.intensity ?? 'social', name: `Team ride: ${team.title}` } };
  }
  // A ride already on the intervals.icu calendar (coach, TrainerRoad, …) — not one this app sent
  // (a coach workout you'd replaced is kept on the calendar as a note — with no change of yours on the day
  // any more, e.g. after "Coach's plan", it's the coach's workout again)
  const cal = evs.find((e) => (e.category === 'WORKOUT' || isReplacedCoachNote(e)) && (!e.type || CAL_TYPES.has(e.type)) && !(e.externalId ?? '').startsWith(`${EXTERNAL_PREFIX}-`) && e.date === date);
  if (cal && !user?.skipCalendar) {
    const coach = parseCoachId(cal.externalId);
    const calBlocks = parseWorkoutDoc(cal.workoutDoc, null) ?? parseIcuDescription(cal.description);
    // its steps are the truth when it has them (a planned time on the event can be stale — and then its
    // TSS is too, so intervals.icu's TSS is only used when its planned time matches the steps)
    const calSecs = (calBlocks ? calBlocks.reduce((a, b) => a + b.reps * b.steps.reduce((x, st) => x + st.durationSec, 0), 0) : null) ?? cal.plannedSec;
    return { ...base, status: 'scheduled', scheduled: { name: coachWorkoutName(cal.name), durationMin: calSecs ? Math.round(calSecs / 60) : 60, tss: cal.plannedTss != null && (!calBlocks || cal.plannedSec == null || Math.abs(cal.plannedSec - (calSecs ?? 0)) <= 120) ? cal.plannedTss : null, description: cal.description ?? null, type: cal.type ?? null, templateId: coach?.templateId ?? null, level: coach?.level ?? null, externalId: cal.externalId ?? null, blocks: calBlocks } };
  }
  if (evs.some((e) => ['SICK', 'INJURED', 'HOLIDAY'].includes(e.category))) return { ...base, status: 'off' };
  const camp = campDay?.(date);
  if (camp) return { ...base, status: 'camp', camp };
  return base;
}

export { campDayOf, campMinutes, campSession } from './camps';
import { campDayOf, campSession } from './camps';
import { blocksZoneLevel, classify } from './custom';
import { parseIcuDescription, parseWorkoutDoc } from './workoutDoc';
import { teamEventsOn } from './teamEvents';

function raceIf(min: number): number {
  if (min <= 5) return 1.3; // one flat-out lap (a qualifying run): well above FTP
  if (min <= 20) return 1.1;
  if (min <= 60) return 0.95;
  if (min <= 120) return 0.9;
  if (min <= 240) return 0.82;
  return 0.75;
}

interface Ctx {
  input: PlanInput;
  profile: WeekProfile;
  mw: MacroWeek;
  days: ISODate[];
  cfg: Record<ISODate, DayConfig>;
  cap: Record<ISODate, number>;
  rides: Record<ISODate, PlannedWorkout | null>;
  notes: Record<ISODate, string[]>;
  locked: Set<ISODate>; // days whose content is decided
  rest: Set<ISODate>;
  warnings: string[];
  summary: string[];
}

/** Build a concrete workout from a template, with load, fueling and progression info. */
export function instantiate(
  t: WorkoutTemplate,
  durationMin: number,
  level: number,
  weightKg: number | null,
  progression: Progression | undefined,
  why: string[],
  overrides: Partial<PlannedWorkout> = {},
): PlannedWorkout {
  const d = Math.max(t.minMin, Math.min(t.maxMin, Math.round(durationMin / 5) * 5));
  const lvl = Math.max(0, Math.min(t.levels - 1, level));
  const built = t.build(d, lvl);
  const load = blocksLoad(built.blocks);
  const wl = workoutLevel(t.id, built.blocks);
  const pl = wl && progression?.[wl.zone]?.source === 'history' ? progression[wl.zone].level : null;
  // Difficulty labels only for quality sessions (an easy Z2 ride isn't "achievable" or "recovery")
  const difficulty: Difficulty | null = wl && pl != null && t.key && progressionCapable(t) ? difficultyOf(wl.level, pl) : null;
  const progWhy =
    wl && pl != null && difficulty && TEMPLATE_ZONE[t.id] !== 'endurance'
      ? [`${DIFFICULTY_LABEL[difficulty!]} for you: workout level ${wl.level.toFixed(1)} vs your ${PROG_LABEL[wl.zone]} level ${pl.toFixed(1)}. ${DIFFICULTY_DESC[difficulty!]}`]
      : [];
  const w: PlannedWorkout = {
    templateId: t.id,
    name: built.name,
    category: t.category,
    intensity: t.intensity,
    durationMin: Math.round(load.seconds / 60),
    tss: load.tss,
    ifactor: load.ifactor,
    blocks: built.blocks,
    purpose: t.purpose,
    // rebuilt workouts (extended, trimmed) pass their old reasons back in: keep each line once
    why: [...new Set([...why, ...progWhy, ...(t.science ? [t.science] : [])])],
    fueling: '',
    key: t.key,
    level: lvl,
    sport: t.sport ?? 'ride',
    progression: wl ? { zone: wl.zone, workoutLevel: wl.level, athleteLevel: pl, difficulty } : undefined,
    ...overrides,
  };
  w.fueling = fuelingFor(w, weightKg);
  return w;
}

function makeWorkout(t: WorkoutTemplate, durationMin: number, level: number, ctx: Ctx, why: string[], overrides: Partial<PlannedWorkout> = {}): PlannedWorkout {
  return instantiate(t, durationMin, level, ctx.input.profile.weightKg, ctx.input.progression, why.filter((x) => !/ for you: workout level /.test(x)), overrides);
}

/** Template level whose workout level is closest to a target (overshooting is penalised). */
export function levelForTarget(t: WorkoutTemplate, durationMin: number, target: number): number {
  let best = 0;
  let bestD = Infinity;
  const d = Math.max(t.minMin, Math.min(t.maxMin, Math.round(durationMin / 5) * 5));
  for (let l = 0; l < t.levels; l++) {
    const wl = workoutLevel(t.id, t.build(d, l).blocks)?.level ?? 1;
    const dist = wl > target + 0.5 ? (wl - target) * 2 : Math.abs(wl - target);
    if (dist < bestD - 1e-9) {
      bestD = dist;
      best = l;
    }
  }
  return best;
}

export function isHard(w: PlannedWorkout | null | undefined): boolean {
  return !!w && (w.key || w.intensity === 'hard' || w.category === 'race');
}

/**
 * Template level for this week. With progression history (TrainerRoad-style), aim for a
 * "productive" workout level just above your current level for that energy system —
 * achievable in recovery weeks or when readiness is down, a stretch late in a block.
 * Without history, fall back to phase progress.
 */
/** Target workout level for this template this week, if progression history exists. */
function progressionTarget(t: WorkoutTemplate, ctx: Ctx): number | null {
  const { mw, input } = ctx;
  if (t.levels <= 1 || !progressionCapable(t)) return null;
  const zone = TEMPLATE_ZONE[t.id];
  const pl = zone && zone !== 'endurance' ? input.progression?.[zone] : undefined;
  if (!pl || pl.source !== 'history') return null;
  let delta: number;
  if (mw.weekType === 'recovery') delta = -1.5;
  else if (mw.weekType === 'taper' || mw.weekType === 'race') delta = -1;
  else if (['peak', 'realization', 'specific'].includes(mw.phase)) delta = 1;
  else if (mw.phase === 'prep') delta = -0.5;
  else delta = [0.3, 0.8, 1.2, 1.2][Math.max(0, Math.min(3, mw.loadStep - 1))];
  if (input.readiness.status === 'amber') delta -= 1;
  if (input.readiness.status === 'red') delta -= 2;
  return pl.level + delta;
}

function levelFor(t: WorkoutTemplate, ctx: Ctx, durationMin: number): number {
  const { mw, profile, input } = ctx;
  if (t.levels <= 1) return 0;
  const tgt = progressionTarget(t, ctx);
  if (tgt != null) {
    let lvl = levelForTarget(t, durationMin, tgt);
    if (profile.levelCap != null) lvl = Math.min(lvl, profile.levelCap);
    return lvl;
  }
  const progress = mw.phaseWeeks > 1 ? (mw.weekInPhase - 1) / (mw.phaseWeeks - 1) : 0.5;
  let lvl: number;
  if (mw.weekType === 'recovery') lvl = 0;
  else if (['peak', 'realization', 'specific'].includes(mw.phase)) lvl = Math.round(0.7 * (t.levels - 1) + progress * 0.3 * (t.levels - 1));
  else if (mw.phase === 'prep') lvl = Math.round(progress * 0.4 * (t.levels - 1));
  else lvl = Math.round(progress * (t.levels - 1));
  if (input.readiness.status === 'amber') lvl -= 1;
  if (input.readiness.status === 'red') lvl -= 2;
  if (input.trends.hardSessions14 === 0 && ['threshold', 'vo2max', 'anaerobic', 'race_sim'].includes(t.category)) lvl -= 1;
  if (profile.levelCap != null) lvl = Math.min(lvl, profile.levelCap);
  return Math.max(0, Math.min(t.levels - 1, lvl));
}

/**
 * A or B of your last lift before the plan's first day: your last lift done (or one still planned
 * earlier this week, when planning next week), read from the app's strength workout on that day.
 */
export function lastLiftVariant(input: PlanInput): 0 | 1 | null {
  const { startDate, asOf, trends, events } = input;
  const isLift = (name: string) => /^Strength — /.test(name);
  const done = trends.daysSinceStrength != null ? addDays(asOf, -trends.daysSinceStrength) : null;
  const planned = events.filter((e) => e.date >= asOf && e.date < startDate && isLift(e.name)).map((e) => e.date);
  const last = [...(done && done < startDate ? [done] : []), ...planned].sort().pop();
  if (!last) return null;
  const ab = (name: string) => (name.match(/ ([AB])$/)?.[1] === 'A' ? 0 : 1);
  const hasAB = (e: { name: string }) => isLift(e.name) && / [AB]$/.test(e.name);
  const own = events.find((e) => e.date === last && hasAB(e));
  if (own) return ab(own.name);
  // The day's session isn't on the calendar any more (e.g. it was cleared once the lift was logged):
  // count on from the last lift we can still name — every lift since then alternates A/B
  const doneDates = trends.strengthDates ?? [];
  const ref = events
    .filter((e) => e.date < last && hasAB(e) && (doneDates.includes(e.date) || e.date >= asOf))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .pop();
  if (!ref) return null;
  const since = new Set([...doneDates, ...planned].filter((x) => x > ref.date && x <= last)).size;
  return ((ab(ref.name) + since) % 2) as 0 | 1;
}

/** The longest long ride planned on a day you've marked indoor (minutes): longer goes outdoors. */
const INDOOR_LONG_MAX = 180;

export function planWeek(input: PlanInput): WeekPlan {
  const { startDate, week, goal, macro, prefs, readiness, trends } = input;
  const days = range(startDate, 7);
  const weekOf = (d: ISODate) => mondayOf(d);
  /** riding indoors (true) or outdoors (false) that day, from the day or its week; null = not set */
  const indoorOf = (d: ISODate): boolean | null => week.days[d]?.indoor ?? week.indoorDays?.[d] ?? week.indoor ?? null;
  // Time off you've set (date ranges and away weeks): those days get no share of the week's hours.
  const offRangeDay = (d: ISODate) =>
    (goal.offRanges ?? []).some((r) => d >= r.start && d <= r.end) || (goal.awayWeeks ?? []).some((m) => mondayOf(m) === weekOf(d));
  // A week that's only partly away is planned as a training week on the days you're there, not as an
  // empty away week. Days right before the break are the end of a loading block — the break itself is
  // the recovery, so they're planned like the block's hardest week (normal lifting too). Days after a
  // break ease back in (moderate volume, a lighter lift first).
  const trainingWeek = (base: MacroWeek, monday: ISODate): MacroWeek => {
    if (!base.userAway) return base;
    const weekDays = range(monday, 7);
    const off = weekDays.filter(offRangeDay).length;
    if (off === 0 || off === 7) return base;
    const preBreak = !offRangeDay(weekDays[0]);
    const loaded: MacroWeek = { ...base, weekType: 'load', userAway: undefined, userRest: undefined, estTssPerHour: base.estTssPerHour || 52 };
    return preBreak
      ? { ...loaded, loadStep: 3, volumeFactor: 1, preBreak: true, focus: 'Last loading days before your time off — the break is the recovery, so train normally (and hard) until then', strengthPhase: strengthPhaseFor(base.phase, 'load', base.weekInPhase, base.phaseWeeks, false) }
      : { ...loaded, loadStep: 1, volumeFactor: 0.85, strengthPhase: 'DL' };
  };
  const mw = trainingWeek(macroWeekFor(macro, startDate) ?? FALLBACK_WEEK, weekOf(startDate));
  const profile = weekProfile(mw, goal, week.hours);
  const ctx: Ctx = {
    input,
    profile,
    mw,
    days,
    cfg: {},
    cap: {},
    rides: {},
    notes: {},
    locked: new Set(),
    rest: new Set(),
    warnings: [],
    summary: [],
  };
  for (const d of days) {
    ctx.cfg[d] = effectiveDayConfig(d, week, input.events, macro.goalDate, campDayOf(goal.camps, week.hours));
    ctx.cap[d] = ctx.cfg[d].maxMinutes ?? defaultDayCap(d, week.hours);
    // your longest-ride limit for the week
    const weekCap = week.rideCaps?.[d] ?? week.maxRideMin ?? null;
    if (weekCap != null && weekCap > 0) ctx.cap[d] = Math.min(ctx.cap[d], weekCap);
    ctx.rides[d] = null;
    ctx.notes[d] = [];
  }

  // The window (7 days from startDate) can span two calendar weeks. Each week's part is planned from that
  // week's own hours and type (load / recovery / taper…): this week from what's left of its hours after
  // what you've already ridden (not cramming missed time in, not ignoring a big start), next week's days as
  // their share of next week.
  const groups = [...new Set(days.map(weekOf))].map((monday) => {
    const gDays = days.filter((d) => weekOf(d) === monday);
    const weekDays = range(monday, 7);
    const offInWeek = weekDays.filter(offRangeDay).length;
    const gmw = monday === weekOf(startDate) ? mw : trainingWeek(macroWeekFor(macro, monday) ?? mw, monday);
    const hours = week.hoursByWeek?.[monday] ?? week.hours;
    const full = hours * 60 * gmw.volumeFactor * readiness.volumeModifier;
    const share = full * (gDays.filter((d) => !offRangeDay(d)).length / 7);
    let minutes = share;
    if (monday === weekOf(startDate) && input.priorMinutes != null && gDays.length < 7) {
      const left = full * ((7 - offInWeek) / 7) - input.priorMinutes;
      minutes = Math.max(share * 0.5, Math.min(share * 1.25, left));
    }
    const availFrac = (7 - offInWeek) / 7;
    return { monday, days: gDays, mw: gmw, hours, minutes, availFrac, profile: gmw === mw && hours === week.hours ? profile : weekProfile(gmw, goal, hours) };
  });
  // Coming back from time off (4+ days): ease in — no quality session on the first two days back
  const backFromBreak = (d: ISODate) => {
    let off = 0;
    for (let x = addDays(d, -1); off < 10 && offRangeDay(x); x = addDays(x, -1)) off++;
    if (off >= 4) return true;
    if (offRangeDay(addDays(d, -1))) return false;
    off = 0;
    for (let x = addDays(d, -2); off < 10 && offRangeDay(x); x = addDays(x, -1)) off++;
    return off >= 4;
  };
  // The last day you ride before 5+ days off: the break is the recovery, so it can be a big day even
  // right after a hard one (the usual "easy day after a hard day" is for the next session's sake)
  const lastBeforeBreak = (d: ISODate) => {
    if (offRangeDay(d)) return false;
    let off = 0;
    for (let x = addDays(d, 1); off < 10 && offRangeDay(x); x = addDays(x, 1)) off++;
    return off >= 5;
  };
  const breakEve = new Set<ISODate>();
  let breakBonus = 0;
  const groupOf = (d: ISODate) => groups.find((g) => g.monday === weekOf(d))!;
  const budget = Math.round(groups.reduce((a, g) => a + g.minutes, 0));
  // hard sessions just before the window: done ones count toward this week's quality sessions and
  // keep new ones from landing right after them
  const priorHard = new Set(input.priorHard ?? []);
  const hardOn = (d: ISODate) => isHard(ctx.rides[d]) || priorHard.has(d);
  ctx.summary.push(
    `${PHASE_LABELS[mw.phase]} · week ${mw.weekInPhase}/${mw.phaseWeeks}${mw.weekType !== 'load' ? ` · ${mw.weekType.replace('_', ' ')} week` : ''}: ${mw.focus}.`,
  );
  if (profile.note) ctx.summary.push(profile.note);
  if (input.loadFocus?.shortage) ctx.summary.push(`Load focus: ${input.loadFocus.headline}`);

  // ---------- 1. fixed days ----------
  let fixedHard = 0;
  for (const d of days) {
    const c = ctx.cfg[d];
    if (c.status === 'off') {
      ctx.locked.add(d);
      ctx.rest.add(d);
      ctx.notes[d].push(c.coachRest ? 'Rest day from your coach.' : 'Unavailable — rest day.');
    } else if (c.status === 'group' && c.group) {
      const g = c.group;
      const ifac = GROUP_IF[g.intensity];
      const w: PlannedWorkout = {
        templateId: 'group',
        name: g.name || `Group ride (${g.intensity})`,
        category: 'group',
        intensity: g.intensity === 'social' ? 'easy' : g.intensity === 'tempo' ? 'moderate' : 'hard',
        durationMin: g.durationMin,
        tss: tssFromIf(g.durationMin, ifac),
        ifactor: ifac,
        blocks: [],
        purpose:
          g.intensity === 'social'
            ? 'Social group ride — keep it conversational and treat it as endurance.'
            : g.intensity === 'tempo'
              ? 'Steady group ride — mostly tempo. Sit in when you can; it counts as moderate load.'
              : 'Hard group ride — counts as one of this week’s quality sessions. Race the sprints/climbs you care about, recover in the wheels.',
        why: ['Fixed by you. The rest of the week is planned around it.'],
        fueling: '',
        key: g.intensity === 'hard' || g.intensity === 'race',
        fixed: 'group',
      };
      w.fueling = fuelingFor(w, input.profile.weightKg);
      ctx.rides[d] = w;
      ctx.locked.add(d);
      if (w.key) fixedHard++;
    } else if (c.status === 'scheduled' && c.scheduled?.templateId && WORKOUT_BY_ID[c.scheduled.templateId]) {
      // From your coach via this app: rebuild the real workout so its targets use YOUR FTP/zones and you can swap it
      const sc = c.scheduled;
      const t = getTemplate(sc.templateId!);
      const coachNote = sc.description?.match(/^Coach: (.+)$/m)?.[1];
      const w = makeWorkout(t, sc.durationMin, sc.level ?? levelFor(t, ctx, sc.durationMin), ctx, ['From your coach — targets use your own FTP and zones. Use Easier / Harder / Shorter or pick another workout to change it; your coach’s version is then replaced.', ...(coachNote ? [`Coach’s note: ${coachNote}`] : [])], { fixed: 'calendar' });
      ctx.rides[d] = w;
      ctx.locked.add(d);
      if (w.key) fixedHard++;
    } else if (c.status === 'scheduled' && c.scheduled) {
      const sc = c.scheduled;
      // The steps intervals.icu stored for it: show the chart and step table like any other workout
      const blocks = sc.blocks?.length ? sc.blocks : [];
      const powered = blocks.length > 0 && blocks.every((b) => b.steps.every((x) => x.high > 0));
      const bl = powered ? blocksLoad(blocks) : null;
      const ifac = bl ? bl.ifactor : sc.tss && sc.durationMin ? Math.min(1.1, Math.max(0.5, Math.sqrt(sc.tss / ((sc.durationMin / 60) * 100)))) : 0.72;
      const cls = powered ? classify(blocks) : null;
      const w: PlannedWorkout = {
        templateId: 'calendar',
        name: sc.name,
        category: cls?.category ?? (ifac >= 0.88 ? 'threshold' : ifac >= 0.8 ? 'sweetspot' : ifac >= 0.75 ? 'tempo' : 'endurance'),
        intensity: cls?.intensity ?? (ifac >= 0.82 ? 'hard' : ifac >= 0.75 ? 'moderate' : 'easy'),
        durationMin: bl ? Math.round(bl.seconds / 60) : sc.durationMin,
        tss: sc.tss ?? (bl ? bl.tss : tssFromIf(sc.durationMin, ifac)),
        ifactor: Math.round(ifac * 100) / 100,
        blocks,
        purpose: calendarPurpose(sc.description, blocks.length > 0) || 'Scheduled on your intervals.icu calendar.',
        why: [(sc.externalId ?? '').startsWith('tacoach-') ? 'From your coach — the rest of the week is planned around it. Pick another workout here to override it.' : 'Already on your intervals.icu calendar (e.g. from your coach), so the rest of the week is planned around it. Pick another workout here to override it.'],
        fueling: '',
        key: cls ? cls.key : ifac >= 0.82,
        fixed: 'calendar',
      };
      // its level and how hard it is for you (Achievable / Productive / Stretch …), like any library workout
      const zl = blocksZoneLevel(blocks);
      if (zl && zl.zone !== 'endurance') {
        const apl = input.progression?.[zl.zone]?.source === 'history' ? input.progression[zl.zone].level : null;
        const diff = apl != null ? difficultyOf(zl.level, apl) : null;
        w.progression = { zone: zl.zone, workoutLevel: zl.level, athleteLevel: apl, difficulty: diff };
        if (diff && apl != null) w.why.push(`${DIFFICULTY_LABEL[diff]} for you: workout level ${zl.level.toFixed(1)} vs your ${PROG_LABEL[zl.zone]} level ${apl.toFixed(1)}. ${DIFFICULTY_DESC[diff]}`);
      }
      w.fueling = fuelingFor(w, input.profile.weightKg);
      ctx.rides[d] = w;
      ctx.locked.add(d);
      if (w.key) fixedHard++;
    } else if (c.status === 'camp' && c.camp) {
      const sess = campSession(c.camp);
      const w = makeWorkout(getTemplate(sess.id), sess.minutes, 0, ctx, [`${c.camp.name} · day ${c.camp.index + 1} of ${c.camp.length}. ${sess.why}`], { fixed: 'camp' });
      ctx.rides[d] = w;
      ctx.locked.add(d);
    } else if (c.status === 'pinned' && c.pinned && WORKOUT_BY_ID[c.pinned.workoutId]) {
      const base = getTemplate(c.pinned.workoutId);
      const t = c.pinned.exact ? atLength(base, c.pinned.durationMin) : base;
      const lvl = c.pinned.level ?? levelFor(t, ctx, c.pinned.durationMin);
      const why = c.pinned.locked
        ? ['Today’s workout stays as it was planned, so it matches what’s on your watch. The rest of the week adapts around it.']
        : c.pinned.coachPlan
        ? ['From your coach — part of the week your coach planned. Targets use your own FTP and zones; the rest of the week is planned around it.']
        : c.pinned.fromCoach
        ? [`From your coach — you moved it here from ${dowLong(c.pinned.movedFrom ?? d)}. Targets use your own FTP and zones; the rest of the week is planned around it.`]
        : c.pinned.movedFrom
          ? [`Moved here from ${dowLong(c.pinned.movedFrom)} — the rest of the week is planned around it.`]
          : ['You picked this workout for this day.'];
      const cut = c.pinned.exact && c.pinned.durationMin < base.minMin && t !== base;
      if (cut) why.push(`Cut to ${fmtMinutes(c.pinned.durationMin)} to fit the time you set: easy riding goes first, then the intervals.`);
      const w = makeWorkout(t, c.pinned.durationMin, lvl, ctx, why, { fixed: 'pinned', ...(c.pinned.exact ? { exact: true } : {}), ...(c.pinned.locked ? { locked: true } : {}) });
      ctx.rides[d] = w;
      ctx.locked.add(d);
      if (isHard(w)) fixedHard++;
    } else if (c.status === 'race' && c.race) {
      const isGoal = d === macro.goalDate && c.race.name === 'Goal event';
      const ev = isGoal || c.race.priority === 'A' ? eventProfile(goal.eventType) : null;
      if (isGoal) ctx.cfg[d] = { ...c, race: { ...c.race, name: goal.eventName || ev?.label || 'Goal event', durationMin: Math.round((goal.eventDurationHours || 3) * 60) } };
      const race = ctx.cfg[d].race!;
      // A short race (a qualifying lap, a prologue) is mostly warm-up on the day: count it
      const warm = race.durationMin < 30 ? 30 : 0;
      const raceTss = tssFromIf(race.durationMin, raceIf(race.durationMin)) + (warm ? tssFromIf(warm, 0.65) : 0);
      const dayMin = race.durationMin + warm;
      const ifac = Math.round(Math.sqrt(raceTss / (dayMin / 60) / 100) * 100) / 100;
      const w: PlannedWorkout = {
        templateId: 'race',
        ...(ev?.kind === 'run' ? { sport: 'run' as const } : {}),
        name: `${race.priority} race: ${race.name}${ev && ev.kind !== 'bike' && !race.name.toLowerCase().includes(ev.label.toLowerCase()) ? ` (${ev.label})` : ''}`,
        category: 'race',
        intensity: 'hard',
        durationMin: dayMin,
        tss: raceTss,
        ifactor: ifac,
        blocks: [],
        purpose:
          (race.priority === 'A' ? 'Goal event. Trust the taper, pace and fuel to plan.' : race.priority === 'B' ? 'B race — race it, with a short mini-taper.' : 'C race — a hard training day with a number on.') +
          (warm ? ` The effort is only ${race.durationMin} min, so warm up well first: about ${warm} min easy with 2–3 short hard openers, finishing 5–10 min before your start.` : ''),
        why: [],
        fueling: '',
        key: true,
        fixed: 'race',
      };
      w.fueling = fuelingFor(w, input.profile.weightKg);
      ctx.rides[d] = w;
      ctx.locked.add(d);
      fixedHard++;
    }
  }

  // ---------- 1b. around training camps: arrive fresh, absorb it afterwards ----------
  for (const camp of goal.camps ?? []) {
    const free = (d: ISODate) => days.includes(d) && !ctx.locked.has(d) && ctx.cfg[d].status === 'available';
    const set = (d: ISODate, id: string | null, min: number, why: string) => {
      if (!free(d)) return;
      ctx.locked.add(d);
      ctx.cfg[d] = { ...ctx.cfg[d], noLift: true }; // no lifting while arriving fresh or absorbing the camp
      if (id) ctx.rides[d] = makeWorkout(getTemplate(id), Math.min(min, ctx.cap[d]), 0, ctx, [why]);
      else {
        ctx.rest.add(d);
        ctx.notes[d].push(why);
      }
    };
    set(addDays(camp.start, -2), 'endurance', 60, `Easy before ${camp.name} — arrive fresh for the volume.`);
    set(addDays(camp.start, -1), 'recovery', 40, `Day before ${camp.name}: short and easy (or rest if you’re travelling).`);
    set(addDays(camp.end, 1), null, 0, `Rest after ${camp.name} — the fitness from a camp arrives after you recover from it.`);
    set(addDays(camp.end, 2), 'recovery', 45, `Recovering from ${camp.name}: easy spin only.`);
    set(addDays(camp.end, 3), 'recovery', 60, `Recovering from ${camp.name}: easy spin only.`);
    set(addDays(camp.end, 4), 'endurance', 75, `Recovering from ${camp.name}: short easy Zone 2.`);
    set(addDays(camp.end, 5), 'endurance', 90, `Recovering from ${camp.name}: easy Zone 2 — normal training resumes tomorrow.`);
  }
  const campDays = days.filter((d) => ctx.cfg[d].status === 'camp');
  if (campDays.length) {
    const c = ctx.cfg[campDays[0]].camp!;
    ctx.summary.push(`${c.name}: ${campDays.length} camp day${campDays.length === 1 ? '' : 's'} this week, up to ${fmtMinutes(c.minutes)} of mostly Zone 2 a day (every 4th day easier). Eat 60-90 g carbs/h on the bike and sleep as much as you can.`);
  }

  // ---------- 2. race-week shaping (openers, pre-race rest, post-race recovery) ----------
  for (const d of days) {
    const c = ctx.cfg[d];
    if (c.status !== 'race' || !c.race || c.race.priority === 'C') continue;
    const before1 = addDays(d, -1);
    const before2 = addDays(d, -2);
    const after1 = addDays(d, 1);
    if (days.includes(before1) && !ctx.locked.has(before1)) {
      ctx.rides[before1] = makeWorkout(getTemplate('openers'), Math.min(60, ctx.cap[before1]), 0, ctx, [`Day before your ${c.race.priority} race.`]);
      ctx.locked.add(before1);
    }
    if (c.race.priority === 'A' && days.includes(before2) && !ctx.locked.has(before2)) {
      ctx.locked.add(before2);
      ctx.rest.add(before2);
      ctx.notes[before2].push('Two days before the race: rest (or a 30-min spin if you feel flat after full rest).');
    }
    if (c.race.priority === 'B' && days.includes(before2) && !ctx.locked.has(before2)) {
      ctx.rides[before2] = makeWorkout(getTemplate('endurance'), Math.min(60, ctx.cap[before2]), 0, ctx, ['Mini-taper before a B race.']);
      ctx.locked.add(before2);
    }
    if (days.includes(after1) && !ctx.locked.has(after1)) {
      if (ctx.cap[after1] >= 30) ctx.rides[after1] = makeWorkout(getTemplate('recovery'), Math.min(45, ctx.cap[after1]), 0, ctx, ['Day after racing: flush the legs.']);
      else {
        ctx.rest.add(after1);
        ctx.notes[after1].push('Day after racing: rest.');
      }
      ctx.locked.add(after1);
    }
  }

  // ---------- 3. readiness: force leading easy days ----------
  const easyLead = new Set(days.slice(0, readiness.easyDays));
  if (readiness.status === 'red' || (readiness.flags.some((f) => f.id === 'sick') && readiness.easyDays > 0)) {
    const d0 = days[0];
    if (!ctx.locked.has(d0)) {
      ctx.locked.add(d0);
      ctx.rest.add(d0);
      ctx.notes[d0].push('Rest — recovery markers are down. Re-check readiness tomorrow.');
    } else if (isHard(ctx.rides[d0])) {
      ctx.warnings.push(`Readiness is low but ${dowLong(d0)} has a hard fixed session — consider skipping it or riding easy.`);
    }
  }
  const sick = readiness.flags.some((f) => f.id === 'sick');
  if (sick) {
    for (const d of days.slice(0, readiness.easyDays)) {
      const w = ctx.rides[d];
      if (w && w.fixed === 'pinned') {
        ctx.rides[d] = null;
        ctx.rest.add(d);
        ctx.notes[d].push(`Your planned ${w.name} was replaced with rest because you’re unwell.`);
      } else if (!ctx.locked.has(d)) {
        ctx.locked.add(d);
        ctx.rest.add(d);
        ctx.notes[d].push('Rest while unwell.');
      }
    }
  }
  if (readiness.status === 'red' || sick) {
    for (const d of days.slice(1, 4)) {
      const w = ctx.rides[d];
      if (w && (w.fixed === 'group' || w.fixed === 'race') && isHard(w))
        ctx.warnings.push(`${dowLong(d)}: ${w.name} is hard and your recovery markers are down — skip it, or sit in and ride easy.`);
    }
  }

  // An easy day forced by readiness (a "Tired" or "Sore" check-in, low HRV…) is never a bigger day than the one
  // you'd have had fresh: its length is held to that plan's ride, trimmed like the rest of the week. Without this
  // an easy ride could soak up the time freed by a key session or rest day moving elsewhere.
  const easyMax: Record<ISODate, number> = {};
  const easyOpen = [...easyLead].filter((d) => !ctx.locked.has(d));
  if (easyOpen.length) {
    const fresh = planWeek({ ...input, readiness: { ...readiness, status: 'green', volumeModifier: 1, maxKeySessionsDelta: 0, firstDayEasy: false, easyDays: 0 } });
    for (const d of easyOpen) {
      const min = fresh.days.find((x) => x.date === d)?.ride?.durationMin ?? 0;
      easyMax[d] = min ? Math.max(Math.min(min, 30), Math.floor((min * readiness.volumeModifier) / 5) * 5) : 0;
      if (min) continue;
      // a rest day when fresh stays one
      ctx.locked.add(d);
      ctx.rest.add(d);
      ctx.notes[d].push('Rest day — adaptation happens when you recover.');
    }
  }
  /** the longest easy ride a day can get */
  const fillCap = (d: ISODate) => Math.min(ctx.cap[d], easyMax[d] ?? Infinity);

  // ---------- 4. long ride ----------
  const used = () => days.reduce((a, d) => a + (ctx.rides[d]?.durationMin ?? 0), 0);
  let longDay: ISODate | null = null;
  // The long ride's limits, shared by the first pick and the later extension with spare time:
  // the goal event's useful length, and ~25% above your recent longest ride (progress safely)
  const eventCap = longRideCap(goal.eventType, goal.eventDurationHours, mw.phase);
  const progressionCap = trends.longestRideMin28 > 0 ? Math.max(150, Math.round(trends.longestRideMin28 * 1.25 + 15)) : 180;
  // Long rides already on the calendar (a coach's 3 h ride, a long group ride, one you picked)
  // are the week's long ride(s): no extra one is planned, and intensity is kept away from them.
  const longFixed = new Set(days.filter((d) => ctx.rides[d]?.fixed && ctx.rides[d]?.fixed !== 'race' && (ctx.rides[d]?.durationMin ?? 0) >= 150));
  const groupLong = days.find((d) => longFixed.has(d));
  if (profile.longRide && !groupLong) {
    const free = days.filter((d) => !ctx.locked.has(d) && !easyLead.has(d) && ctx.cap[d] >= 90);
    const pref = prefs.longRideDay === 'sat' ? 6 : prefs.longRideDay === 'sun' ? 0 : null;
    const ranked = [...free].sort((a, b) => {
      const pa = pref != null && dow(a) === pref ? 1 : 0;
      const pb = pref != null && dow(b) === pref ? 1 : 0;
      if (pa !== pb) return pb - pa;
      // long Zone 2 belongs outdoors; an indoor day only gets it when no outdoor day has the time
      const oa = indoorOf(a) === true ? 0 : 1;
      const ob = indoorOf(b) === true ? 0 : 1;
      if (oa !== ob && Math.min(ctx.cap[a], ctx.cap[b]) >= 120) return ob - oa;
      if (ctx.cap[a] !== ctx.cap[b]) return ctx.cap[b] - ctx.cap[a];
      const wa = dow(a) === 0 || dow(a) === 6 ? 1 : 0;
      const wb = dow(b) === 0 || dow(b) === 6 ? 1 : 0;
      return wb - wa;
    });
    const share = profile.longRideShare + (input.loadFocus?.shortage === 'low' ? 0.05 : 0) + (trends.aerobic?.verdict === 'needs_work' && ['base', 'prep', 'accumulation', 'volume'].includes(mw.phase) ? 0.03 : 0);
    const target = Math.max(90, budget * share);
    const pick = (d: ISODate) => {
      const duration = Math.min(ctx.cap[d], eventCap, progressionCap, target, indoorOf(d) === true ? INDOOR_LONG_MAX : Infinity);
      const options = profile.longRide!.filter((id) => WORKOUT_BY_ID[id] && WORKOUT_BY_ID[id].minMin <= duration);
      return { duration, id: options.length ? options[mw.index % options.length] : 'endurance' };
    };
    // An easy long ride the day after a hard group ride is a classic weekend block; a hard
    // (durability/race-sim) long ride must not sit next to another hard day.
    longDay =
      ranked.find((d) => {
        const t = getTemplate(pick(d).id);
        return !t.key || (!isHard(ctx.rides[addDays(d, -1)]) && !isHard(ctx.rides[addDays(d, 1)]));
      }) ??
      ranked[0] ??
      null;
    if (longDay) {
      const { duration, id: pickedId } = pick(longDay);
      const id = getTemplate(pickedId).key && (isHard(ctx.rides[addDays(longDay, -1)]) || isHard(ctx.rides[addDays(longDay, 1)])) ? 'endurance' : pickedId;
      const t = getTemplate(id);
      const why = [
        `Long ride on ${dowLong(longDay)} — your day with the most time.`,
        progressionCap < target && progressionCap < ctx.cap[longDay] && progressionCap <= eventCap
          ? `Capped at ${fmtMinutes(progressionCap)} (~25% above your recent longest ride) to progress safely.`
          : eventCap < target && eventCap < ctx.cap[longDay]
            ? `Capped at ${fmtMinutes(eventCap)}: longer rides add little for your goal event in the ${PHASE_LABELS[mw.phase].toLowerCase()} phase — the extra time goes to other days.`
            : `About ${Math.round((duration / Math.max(1, budget)) * 100)}% of this week’s riding.`,
      ];
      ctx.rides[longDay] = makeWorkout(t, duration, levelFor(t, ctx, duration), ctx, why);
      ctx.locked.add(longDay);
    }
  } else if (groupLong) {
    ctx.summary.push(`Your ${dowLong(groupLong)} group ride doubles as this week’s long ride.`);
  }

  // ---------- 5. key sessions ----------
  const longIsHard = longDay ? isHard(ctx.rides[longDay]) : false;
  const isLong = (d: ISODate) => d === longDay || longFixed.has(d);
  // Quality sessions per calendar week: that week's target (its own type — none in a recovery week),
  // less hard sessions already done in it, less fixed hard sessions; a partial next week gets its share.
  const kByWeek = new Map<ISODate, number>();
  for (const g of groups) {
    let kg = g.profile.keySessions + readiness.maxKeySessionsDelta;
    // (before a break, the days you're there keep the full quality density: hard / easy / hard)
    if (g.availFrac < 1) kg = g.mw.preBreak ? Math.min(kg, Math.ceil((7 * g.availFrac) / 2)) : Math.round(kg * g.availFrac);
    if (g.days.length < 7) {
      if (g.monday === weekOf(startDate)) kg -= [...priorHard].filter((d) => d >= g.monday && d < startDate).length;
      else kg = Math.round((kg * g.days.length) / 7);
    }
    kg -= g.days.filter((d) => isHard(ctx.rides[d]) && d !== longDay).length;
    if (longIsHard && longDay && g.days.includes(longDay) && g.hours < 8) kg -= 1;
    if (g.hours < 4) kg = Math.min(kg, 1);
    kByWeek.set(g.monday, Math.max(0, kg));
  }
  let k = [...kByWeek.values()].reduce((a, b) => a + b, 0);
  const hardCap = profile.allowBackToBack ? 5 : 3;
  const alreadyHard = days.filter((d) => isHard(ctx.rides[d])).length;
  k = Math.max(0, Math.min(k, hardCap - alreadyHard));
  if (fixedHard > 0 && profile.keySessions + readiness.maxKeySessionsDelta - fixedHard <= 0 && profile.keySessions > 0)
    ctx.summary.push('Your group rides/races already provide this week’s intensity, so no extra interval sessions were added.');

  const candidates = days.filter((d) => !ctx.locked.has(d) && !easyLead.has(d) && ctx.cap[d] >= 50 && !backFromBreak(d));
  for (const d of days) if (!ctx.locked.has(d) && backFromBreak(d) && !offRangeDay(d)) ctx.notes[d].push('Back from time off: easy riding first, intensity returns in a couple of days.');
  const raceDays = days.filter((d) => ctx.cfg[d].status === 'race');
  const hardSet = (extra: ISODate[]) => new Set([...days.filter((d) => isHard(ctx.rides[d])), ...priorHard, ...extra]);
  const prevHard = trends.daysSinceHard === 0;

  let bestCombo: ISODate[] = [];
  let bestScore = -Infinity;
  let kk = Math.min(k, candidates.length);
  const fitsWeeks = (combo: ISODate[]) => groups.every((g) => combo.filter((d) => groupOf(d) === g).length <= (kByWeek.get(g.monday) ?? 0));
  const evalCombo = (combo: ISODate[]) => {
    const hs = hardSet(combo);
    let s = 0;
    for (const d of combo) {
      const prev = addDays(d, -1);
      const next = addDays(d, 1);
      // two hard days in a row only where the week's type allows it: otherwise one fewer quality
      // session beats stacking it next to another (a fixed one, one already done, or another pick)
      if (!profile.allowBackToBack && (hs.has(prev) || hs.has(next))) return -Infinity;
      if (hs.has(prev)) s -= 1;
      if (hs.has(next)) s -= 1;
      if (raceDays.includes(next)) s -= 100;
      // intensity the day before a long ride takes the legs out of it; the day after, it's done on tired legs
      if (isLong(prev)) s -= 3;
      if (isLong(next)) s -= 2;
      // keep away from hard days that are already set (done, from your coach, a race): the further the better
      let gap = 7;
      for (const h of hs) if (!combo.includes(h)) gap = Math.min(gap, Math.abs(diffDays(d, h)));
      s += Math.min(gap, 4) * 0.5;
      if (d === days[0] && prevHard) s -= 8;
      s += Math.min(ctx.cap[d], 120) / 60;
      if (dow(d) !== 0 && dow(d) !== 6) s += 0.5;
      // structured intervals are easiest to hit on the trainer; outdoor days are better spent long and steady
      if (indoorOf(d) === true) s += 0.75;
      else if (indoorOf(d) === false) s -= 0.25;
    }
    const sorted = [...combo].sort();
    for (let i = 1; i < sorted.length; i++) if (diffDays(sorted[i], sorted[i - 1]) >= 2) s += 2;
    return s;
  };
  const choose = (start: number, chosen: ISODate[]) => {
    if (chosen.length === kk) {
      if (!fitsWeeks(chosen)) return;
      const s = evalCombo(chosen);
      if (s > bestScore) {
        bestScore = s;
        bestCombo = [...chosen];
      }
      return;
    }
    for (let i = start; i < candidates.length; i++) choose(i + 1, [...chosen, candidates[i]]);
  };
  while (kk > 0) {
    choose(0, []);
    if (bestCombo.length) break;
    kk--;
  }
  const campWeek = days.some((d) => ctx.cfg[d].status === 'camp' || ctx.rides[d]?.why[0]?.includes(' camp'));
  if (kk < k && !campWeek)
    ctx.warnings.push(
      candidates.length >= k
        ? `${kk} of ${k} planned quality sessions this week: there’s no room for ${k - kk === 1 ? 'another' : 'more'} without putting two hard days back to back.`
        : `Only room for ${kk} of ${k} planned quality sessions with your availability.`,
    );

  bestCombo.sort();
  const usedTemplates = new Set<string>();
  const focus = input.loadFocus?.shortage ?? null;
  /** How close a session can get to your target level in the day's time (workout level − target; null = no history). */
  const reachGap = (id: string, d: ISODate): number | null => {
    const t = WORKOUT_BY_ID[id];
    if (!t) return null;
    const tg = progressionTarget(t, ctx);
    if (tg == null) return null;
    let best = -Infinity;
    for (const dur of [75, 90, 105, 120]) {
      const dd = Math.max(t.minMin, Math.min(dur, ctx.cap[d], t.maxMin));
      const wl = workoutLevel(t.id, t.build(dd, levelFor(t, ctx, dd)).blocks)?.level;
      if (wl != null) best = Math.max(best, wl - tg);
      if (dur >= ctx.cap[d]) break;
    }
    return best === -Infinity ? null : best;
  };
  const prefer = (id: string): number => {
    const z = TEMPLATE_ZONE[id];
    let s = 0;
    if (focus === 'anaerobic' && z === 'anaerobic') s += 2;
    if (focus === 'high' && (z === 'threshold' || z === 'vo2max' || z === 'sweetspot')) s += 1;
    // a low-aerobic (Zone 1-2) shortage is filled by easy volume (long ride, easy days), not by the
    // choice of interval session: tempo and sweet spot count as high aerobic load
    if (input.limiter && z === input.limiter) s += 1;
    return s;
  };
  // Missed key session from the last few days → reschedule it first (JOIN-style)
  const carry = (input.carryOver ?? []).find((c) => WORKOUT_BY_ID[c.templateId]?.key && mw.weekType !== 'recovery' && mw.weekType !== 'race');
  if (carry && bestCombo.length) ctx.summary.push(`You missed ${carry.name} on ${dowLong(carry.date)} — it’s been rescheduled as this week’s first quality session.`);
  bestCombo.forEach((d, i) => {
    // the session slot from that day's own week (its n-th quality session there)
    const gp = groupOf(d).profile;
    // hard sessions already set in that week (done, from your coach, a hard group ride, a race) fill
    // its slots first, so the next pick comes from the other slot instead of repeating the first
    const g0 = groupOf(d);
    const setHard = g0.days.filter((x) => !bestCombo.includes(x) && isHard(ctx.rides[x])).length + [...priorHard].filter((x) => x >= g0.monday && x < days[0]).length;
    const gi = bestCombo.filter((x) => x < d && groupOf(x) === g0).length + setHard;
    const slot = gp.slots[Math.min(gi, gp.slots.length - 1)] ?? profile.slots[Math.min(i, profile.slots.length - 1)] ?? ['sweetspot'];
    const rotated = slot.map((_, k) => slot[(mw.index + i + k) % slot.length]);
    // Only sessions that can reach a productive level for you in the day's time: the week's rotation picks
    // among those, and one that tops out too easy (e.g. a tempo mixer when your sweet spot level is high)
    // goes last. Without progression history every candidate counts.
    const gap = new Map(rotated.map((x) => [x, reachGap(x, d)]));
    const productive = (x: string) => (gap.get(x) ?? 0) >= -1;
    // and train something different from the week's other hard sessions where the slot allows it
    const weekZones = new Set(
      g0.days
        .filter((x) => x !== d && isHard(ctx.rides[x]))
        .map((x) => TEMPLATE_ZONE[ctx.rides[x]!.templateId])
        .concat(bestCombo.filter((x) => x < d && groupOf(x) === g0).map((x) => TEMPLATE_ZONE[ctx.rides[x]?.templateId ?? '']))
        .filter(Boolean),
    );
    const score = (x: string) => prefer(x) - (weekZones.has(TEMPLATE_ZONE[x]) ? 1.5 : 0);
    const byPref = [...rotated].sort((a, b) => score(b) - score(a));
    const ranked = [...byPref.filter(productive), ...byPref.filter((x) => !productive(x)).sort((a, b) => (gap.get(b) ?? -99) - (gap.get(a) ?? -99))];
    let id = ranked[0];
    if (i === 0 && carry) id = carry.templateId;
    if (!profile.allowBackToBack && usedTemplates.has(id)) id = ranked.find((x) => !usedTemplates.has(x)) ?? id;
    // a session that can't fit the day's time (e.g. your longest-ride limit): a same-slot one that does
    if (getTemplate(id).minMin > ctx.cap[d]) {
      const fits = (x: string) => !!WORKOUT_BY_ID[x] && getTemplate(x).minMin <= ctx.cap[d];
      id = ranked.find((x) => fits(x) && !usedTemplates.has(x)) ?? ranked.find(fits) ?? (['sweetspot', 'threshold', 'vo2'].find(fits) ?? id);
    }
    usedTemplates.add(id);
    const t = getTemplate(id);
    const cap = ctx.cap[d];
    let target = Math.min(cap, Math.max(t.minMin, 75));
    // Give the session enough time to reach a productive level for you (within the day's cap)
    const tgtLevel = progressionTarget(t, ctx);
    if (tgtLevel != null && week.hours >= 6) {
      for (const dur of [75, 90, 105, 120]) {
        if (dur > cap) break;
        target = Math.max(t.minMin, dur);
        const wl = workoutLevel(t.id, t.build(target, levelFor(t, ctx, target)).blocks)?.level ?? 0;
        if (wl >= tgtLevel - 0.5) break;
      }
    }
    const lvl = levelFor(t, ctx, target);
    const why = [
      // numbered within its own calendar week, counting hard sessions already done or set there
      `Quality session ${gi + 1} of ${setHard + bestCombo.filter((x) => groupOf(x) === g0).length} this week (${PHASE_LABELS[g0.mw.phase].toLowerCase()} phase).`,
    ];
    if (i === 0 && carry) why.push(`Rescheduled from ${dowLong(carry.date)}, when it was missed.`);
    else {
      const z = TEMPLATE_ZONE[id];
      if ((focus === 'anaerobic' && z === 'anaerobic') || (focus === 'high' && (z === 'threshold' || z === 'vo2max' || z === 'sweetspot')))
        why.push(`Chosen partly to fill your ${focus === 'high' ? 'high aerobic' : 'anaerobic'} load shortage.`);
      if (input.limiter && z === input.limiter) why.push(`Chosen partly to work on your limiter (${PROG_LABEL[z as keyof typeof PROG_LABEL] ?? z}).`);
    }
    const prev = addDays(d, -1);
    if (!isHard(ctx.rides[prev]) && !bestCombo.includes(prev)) why.push('Placed after an easy/rest day so you start it fresh.');
    if (cap < t.minMin) ctx.warnings.push(`${dowLong(d)} has less time (${cap} min) than ${t.name} needs (${t.minMin} min).`);
    ctx.rides[d] = makeWorkout(t, target, lvl, ctx, why);
    ctx.locked.add(d);
  });

  // ---------- 6. rest days ----------
  // Picked one at a time where recovery is most useful: after hard/long days, before key ones, on days
  // with the least time, breaking up long runs of training (counting the days you've already trained in a
  // row), and spread out rather than bunched. A second rest day when fatigue is high or recovery is lagging.
  const open = () => days.filter((d) => !ctx.locked.has(d));
  const formNow = (readiness.ctl ?? trends.ctl) != null && (readiness.atl ?? trends.atl) != null ? (readiness.ctl ?? trends.ctl)! - (readiness.atl ?? trends.atl)! : null;
  const deepFatigue = formNow != null && formNow < -25;
  // Only add rest when it pays off: readiness already trims volume for amber, so a whole extra rest day
  // is kept for real fatigue (very negative form, red readiness, or amber with clearly negative form).
  const needsRecovery = deepFatigue || readiness.status === 'red' || (readiness.status === 'amber' && formNow != null && formNow < -15);
  // A planned rest week within the next ~10 days already brings the recovery — keep training until then
  const restWeekSoon = [0, 7, 10].some((k) => {
    const w = macroWeekFor(macro, addDays(days[0], k));
    return !!w && w.weekType === 'recovery' && w !== mw;
  });
  const extraRest = needsRecovery && mw.weekType === 'load' && !(restWeekSoon && !deepFatigue) && days.length >= 6 ? 1 : 0;
  const restNeeded = Math.max(0, prefs.minRestDays + extraRest - ctx.rest.size);
  // days in a row of training up to (not including) d, with the rest days chosen so far
  const runBefore = (d: ISODate) => {
    let n = 0;
    for (let x = addDays(d, -1); ; x = addDays(x, -1)) {
      if (x < days[0]) return n + (trends.trainedInRow ?? 0);
      if (ctx.rest.has(x)) return n;
      n++;
    }
  };
  const restWhy = (d: ISODate): string => {
    const prev = addDays(d, -1);
    const run = runBefore(d);
    if (deepFatigue && formNow != null && d <= addDays(days[0], 2)) return `Rest day — fatigue is high (form ${Math.round(formNow)}); recovering now lets the next sessions count.`;
    if (run >= 5) return `Rest day — after ${run} days of training in a row.`;
    if (hardOn(prev)) return `Rest day — recover from ${dowLong(prev)}’s hard session.`;
    if (isLong(prev)) return `Rest day — after ${dowLong(prev)}’s long ride.`;
    if (isHard(ctx.rides[addDays(d, 1)])) return `Rest day — fresh legs for ${dowLong(addDays(d, 1))}’s key session.`;
    if (ctx.cap[d] < 60) return 'Rest day — you have the least time this day.';
    return 'Rest day — adaptation happens when you recover.';
  };
  const restScore = (d: ISODate) => {
    let s = 0;
    if (hardOn(addDays(d, -1)) || isLong(addDays(d, -1))) s += 3;
    if (isHard(ctx.rides[addDays(d, 1)])) s += 1.5;
    if (dow(d) === 1) s += 0.5;
    if (easyLead.has(d)) s += 1;
    s += (150 - Math.min(150, ctx.cap[d])) / 60;
    // too little time for a proper ride: better as a rest day than a token spin
    if (ctx.cap[d] < 45) s += 3;
    // break up long runs of training days
    s += Math.min(4, Math.max(0, runBefore(d) - 3));
    // high fatigue: rest sooner rather than later
    if (needsRecovery) s += Math.max(0, 2 - days.indexOf(d)) * (deepFatigue ? 1 : 0.5);
    // spread rest days out
    if (ctx.rest.has(addDays(d, -1)) || ctx.rest.has(addDays(d, 1))) s -= 2;
    // the day before 5+ days off: the break is the rest
    if (lastBeforeBreak(d)) s -= 10;
    // you'd rather ride the days you can get outside; a trainer day is the one to drop
    if (indoorOf(d) === false) s -= 4;
    else if (indoorOf(d) === true) s += 0.5;
    return s;
  };
  const pickRest = (n: number, reason: string | null) => {
    for (let k = 0; k < n; k++) {
      const ranked = open().sort((a, b) => restScore(b) - restScore(a));
      const d = ranked[0];
      if (!d) return;
      ctx.locked.add(d);
      ctx.notes[d].push(reason ?? restWhy(d));
      ctx.rest.add(d);
    }
  };
  pickRest(restNeeded, null);
  if (extraRest && ctx.rest.size > prefs.minRestDays)
    ctx.summary.push(deepFatigue ? 'An extra rest day this week: fatigue is high.' : 'An extra rest day this week: recovery is lagging.');

  // ---------- 7. endurance fill ----------
  let remaining = budget - used();
  let fillDays = open();
  // Fewer, longer easy rides beat many short ones: each easy day needs ~60 min (40 if time is very short)
  const minRide = week.hours < 5 ? 40 : 60;
  const maxDays = Math.max(0, Math.floor(remaining / minRide));
  // (the last day before a break isn't counted: it's a big day on its own time)
  const eveDays = fillDays.filter(lastBeforeBreak).length;
  if (fillDays.length - eveDays > maxDays) {
    pickRest(fillDays.length - eveDays - maxDays, 'Rest day — your time budget is better used on fewer, longer rides this week.');
    fillDays = open();
  }
  // Water-fill minutes up to each day's cap
  const alloc: Record<ISODate, number> = {};
  for (const d of fillDays) alloc[d] = 0;
  let pool = remaining;
  for (let iter = 0; iter < 10 && pool > 1; iter++) {
    const openDays = fillDays.filter((d) => alloc[d] < fillCap(d));
    if (!openDays.length) break;
    // outdoor days take a bigger share (longer steady Zone 2), indoor days a smaller one
    const weight = (d: ISODate) => (indoorOf(d) === false ? 1.4 : indoorOf(d) === true ? 0.75 : 1);
    const totalW = openDays.reduce((a, d) => a + weight(d), 0);
    const poolNow = pool;
    for (const d of openDays) {
      const share = (poolNow * weight(d)) / totalW;
      const add = Math.min(share, fillCap(d) - alloc[d]);
      alloc[d] += add;
      pool -= add;
    }
  }
  let varietyUsed = false;
  // Easy rides alternate between steady Zone 2 and Zone 2 Intervals, so a week with several of them
  // isn't all the same ride. Rides of 90 min+ always mix; once the week has several easy rides of an hour
  // or more (two if you ride easy days indoors, three otherwise) the hour-plus ones mix too.
  // A steady long ride already in the week counts as the first. The day after a hard session can be the
  // Zone 2 Intervals day only when readiness is green (it never goes above 75% FTP, but steady is gentler).
  const mixOk = mw.weekType !== 'race' && mw.weekType !== 'taper' && !!WORKOUT_BY_ID['end_intervals'];
  const hourPlusEasy = fillDays.filter((d) => Math.round(alloc[d] / 5) * 5 >= 60).length;
  const mixMin = hourPlusEasy >= (prefs.indoorFriendly ? 2 : 3) ? 60 : 90;
  const steadyLong = days.some((d) => isLong(d) && ctx.rides[d]?.templateId === 'endurance');
  let lastLongEasy: 'steady' | 'intervals' | null = steadyLong ? 'steady' : null;
  // One easy ride a week gets some variety: sprints when anaerobic work is short; Zone 2 intervals when
  // low-aerobic work is short or you train indoors (they're pure Zone 2); otherwise the week's rotation.
  // Days you've marked indoor or outdoor override the "easy rides indoors" preference: indoors, Zone 2
  // Intervals keep a trainer ride interesting; outdoors, easy rides stay steady Zone 2.
  const varietyFor = (focus: string | null | undefined, d: ISODate): string | null => {
    const io = indoorOf(d);
    if (focus === 'anaerobic') return 'end_sprints';
    if (io === false) {
      const pick = focus === 'low' ? null : profile.variety.length ? profile.variety[mw.index % profile.variety.length] : null;
      return pick === 'end_intervals' ? null : pick;
    }
    if (focus === 'low' || io === true || (io == null && prefs.indoorFriendly)) return profile.variety.includes('end_intervals') ? 'end_intervals' : null;
    return profile.variety.length ? profile.variety[mw.index % profile.variety.length] : null;
  };
  for (const d of fillDays) {
    let mins = Math.round(alloc[d] / 5) * 5;
    // Only intensity calls for an easier next day: a long Zone 2 ride doesn't need a recovery spin after it
    const afterHard = hardOn(addDays(d, -1));
    const afterLong = !afterHard && isLong(addDays(d, -1));
    const sandwiched = afterHard && isHard(ctx.rides[addDays(d, 1)]);
    if (mins < 30) {
      ctx.locked.add(d);
      ctx.rest.add(d);
      ctx.notes[d].push('Rest day.');
      continue;
    }
    let t: WorkoutTemplate;
    const why: string[] = [];
    const bigDay = lastBeforeBreak(d) && readiness.status !== 'red' && mw.weekType !== 'race' && mw.weekType !== 'taper' && Math.min(fillCap(d), 180) >= 120;
    if (bigDay) {
      // a long Zone 2 ride with tempo late on, using the time you have that day (up to 3 h)
      const target = Math.max(mins, Math.min(fillCap(d), 180));
      breakBonus += target - mins;
      mins = target;
      t = getTemplate('long_tempo_finish');
      breakEve.add(d);
      why.push(
        'Last ride before your time off: a big aerobic day with tempo in the last hour. The break is the recovery, so the extra fatigue clears while you’re off. Long Zone 2 still works well on legs tired from yesterday; hard intervals wouldn’t.',
      );
    } else if (mins < 45 || (afterHard && (readiness.status === 'red' || (sandwiched && mins <= 75)))) {
      t = getTemplate('recovery');
      mins = Math.min(mins, 60);
      why.push(
        !afterHard
          ? 'Short, easy spin — keeps the legs moving without adding fatigue.'
          : readiness.status === 'red'
            ? 'Easy day after a hard one — recovery is lagging, so keep it very light.'
            : 'Easy spin between two hard days — fresh legs for tomorrow.',
      );
    } else if (!varietyUsed && !afterHard && !hardOn(addDays(d, 1)) && mins >= 60 && varietyFor(focus, d) && !(varietyFor(focus, d) === 'end_intervals' && lastLongEasy === 'intervals' && indoorOf(d) !== true)) {
      t = getTemplate(varietyFor(focus, d)!);
      varietyUsed = true;
      if (mins >= mixMin) lastLongEasy = t.id === 'end_intervals' ? 'intervals' : 'steady';
      why.push(
        t.id === 'end_intervals'
          ? 'Zone 2 split into changing blocks (upper and lower Zone 2, cadence changes) so an indoor ride doesn’t drag. Same easy aerobic work as steady Zone 2.'
          : 'Easy aerobic ride with a little neuromuscular work for variety.',
      );
    } else if (mixOk && indoorOf(d) === true && mins >= 60 && (!afterHard || readiness.status === 'green')) {
      t = getTemplate('end_intervals');
      lastLongEasy = 'intervals';
      why.push('Indoors: Zone 2 split into changing blocks of upper and lower Zone 2 and cadence, so the trainer doesn’t drag. The same easy aerobic work as steady Zone 2.');
    } else if (mixOk && indoorOf(d) !== false && mins >= mixMin && (!afterHard || readiness.status === 'green') && lastLongEasy === 'steady') {
      t = getTemplate('end_intervals');
      lastLongEasy = 'intervals';
      why.push('Zone 2 Intervals to mix up the week’s easy rides: changing blocks of upper and lower Zone 2 and cadence, the same easy aerobic work as steady Zone 2.');
    } else {
      t = getTemplate('endurance');
      if (mins >= mixMin) lastLongEasy = 'steady';
      why.push(
        afterHard
          ? readiness.status === 'amber'
            ? 'Easy endurance after a hard day — recovery is a bit behind, so keep it low Zone 2 and cut it short if your legs feel heavy.'
            : 'Easy endurance after a hard day — keep it truly Zone 2.'
          : afterLong
            ? 'Zone 2 after the long ride — steady and easy; no need for a recovery spin after aerobic work.'
            : indoorOf(d) === false
              ? 'Outdoors: steady Zone 2 — stay below LT1 (you can talk in full sentences) and keep it smooth on the climbs.'
              : 'Aerobic volume — stay below LT1 (you can talk in full sentences).',
      );
    }
    ctx.rides[d] = makeWorkout(t, Math.max(t.minMin, mins), levelFor(t, ctx, mins), ctx, why);
    ctx.locked.add(d);
  }

  // Leftover time: extend key sessions with Z2, then the long ride
  remaining = budget + breakBonus - used();
  if (remaining > 20) {
    const extendable = [...bestCombo, ...(longDay ? [longDay] : [])];
    for (const d of extendable) {
      const w = ctx.rides[d];
      if (!w || remaining <= 20) continue;
      const t = getTemplate(w.templateId);
      const room = Math.min(ctx.cap[d], t.maxMin) - w.durationMin;
      if (room < 15) continue;
      const add = Math.min(room, remaining);
      const longCap = d === longDay ? Math.min(eventCap, progressionCap, indoorOf(d) === true ? INDOOR_LONG_MAX : Infinity) : Infinity;
      const newDur = Math.min(w.durationMin + add, longCap);
      if (newDur - w.durationMin < 15) continue;
      const nw = makeWorkout(t, newDur, w.level ?? levelFor(t, ctx, newDur), ctx, w.why);
      remaining -= nw.durationMin - w.durationMin;
      ctx.rides[d] = nw;
    }
  }
  remaining = budget + breakBonus - used();
  if (remaining > 45 && mw.weekType === 'load')
    ctx.summary.push(`About ${fmtMinutes(remaining)} of your available time is left unused — more volume isn’t needed for this week’s goals.`);

  // Over budget (fixed sessions too long): trim easy rides
  if (remaining < -15) {
    for (const d of days) {
      const w = ctx.rides[d];
      if (!w || w.fixed || w.key || breakEve.has(d) || remaining >= -15) continue;
      const t = getTemplate(w.templateId);
      const cut = Math.min(w.durationMin - t.minMin, -remaining);
      if (cut >= 10) {
        ctx.rides[d] = makeWorkout(t, w.durationMin - cut, 0, ctx, w.why);
        remaining += cut;
      }
    }
    if (remaining < -15 && !campWeek) ctx.warnings.push('Your fixed sessions exceed the hours you set for this week.');
  }

  // ---------- 8. ramp-rate guard ----------
  const c0 = readiness.ctl ?? trends.ctl;
  const a0 = readiness.atl ?? trends.atl;
  // (without a basis: today's values, projected over the days from today)
  const loadBasis: LoadBasis | undefined =
    input.load ?? (c0 != null && a0 != null ? { ctl: c0, atl: a0, from: input.asOf > days[0] ? addDays(input.asOf, 1) : days[0], weekStartCtl: c0 } : undefined);
  let projectedCtl: number | null = null;
  let projectedTsb: number | null = null;
  let projectedAtl: number | null = null;
  if (loadBasis) {
    const project = () => projectWeekLoad(loadBasis, days.map((d) => ({ date: d, planned: ctx.rides[d]?.tss ?? 0 })));
    let proj = project();
    let guard = 0;
    while (proj.ctl - loadBasis.weekStartCtl > prefs.maxRampPerWeek && guard++ < 8) {
      let changed = false;
      for (const d of days) {
        const w = ctx.rides[d];
        if (!w || w.fixed || w.key || breakEve.has(d) || d < loadBasis.from) continue;
        const t = getTemplate(w.templateId);
        if (w.durationMin - 15 >= t.minMin) {
          ctx.rides[d] = makeWorkout(t, w.durationMin - 15, w.level ?? levelFor(t, ctx, w.durationMin - 15), ctx, w.why);
          changed = true;
        }
      }
      if (!changed) break;
      proj = project();
    }
    if (guard > 0) ctx.summary.push(`Easy rides trimmed to keep fitness (CTL) ramp ≤ ${prefs.maxRampPerWeek}/week.`);
    // Form guard: keep form out of the high-risk zone (below −30) on every day of the window. Deep
    // fatigue there raises illness/injury risk and blunts the quality sessions without adding fitness.
    // Easy rides are shortened first (longest first), the long ride last since it's the most valuable.
    const FORM_FLOOR = -27;
    const startTsb = loadBasis.ctl - loadBasis.atl;
    let formGuard = 0;
    while (proj.minTsb < FORM_FLOOR && proj.minTsb < startTsb && formGuard++ < 40) {
      const easy = days
        .filter((d) => d >= loadBasis.from && ctx.rides[d] && !ctx.rides[d]!.fixed && !ctx.rides[d]!.key && !isHard(ctx.rides[d]) && !breakEve.has(d))
        .filter((d) => ctx.rides[d]!.durationMin - 15 >= Math.max(getTemplate(ctx.rides[d]!.templateId).minMin, d === longDay ? 120 : 45))
        .sort((a, b) => (a === longDay ? 1 : 0) - (b === longDay ? 1 : 0) || ctx.rides[b]!.durationMin - ctx.rides[a]!.durationMin);
      const d = easy[0];
      if (!d) break;
      const w = ctx.rides[d]!;
      const t = getTemplate(w.templateId);
      ctx.rides[d] = makeWorkout(t, w.durationMin - 15, w.level ?? levelFor(t, ctx, w.durationMin - 15), ctx, w.why);
      proj = project();
    }
    if (formGuard > 0)
      ctx.summary.push(
        proj.minTsb < FORM_FLOOR
          ? 'Easy rides shortened to limit fatigue, but your fixed sessions still take form into the high-risk zone — consider an easier day.'
          : 'Easy rides shortened so form stays out of the high-risk zone (below −30) — enough load to build fitness without digging a hole.',
      );
    projectedCtl = round(proj.ctl, 1);
    projectedTsb = round(proj.tsb, 1);
    projectedAtl = proj.atl;
  }

  // ---------- 9. assemble days + strength ----------
  const planned: PlannedDay[] = days.map((d) => {
    const dmw = macroWeekFor(macro, d) ?? mw;
    return {
      date: d,
      dow: dow(d),
      phase: dmw.phase,
      weekType: dmw.weekType,
      ride: ctx.rides[d],
      strength: null,
      mobility: null,
      notes: ctx.notes[d],
      status: ctx.cfg[d].status,
      ...(ctx.cfg[d].status === 'off' && ctx.cfg[d].restNote && !ctx.cfg[d].coachRest ? { restNote: true } : {}),
      ...(ctx.cfg[d].coachRest ? { coachRest: true } : {}),
    };
  });

  const strengthRes = planStrength({
    days: planned,
    settings: input.strength,
    trends,
    readiness,
    dayCfg: (d) => ctx.cfg[d],
    aRaceDates: [
      ...days.filter((d) => ctx.cfg[d].race?.priority === 'A'),
      ...(macro.goalDate ? [macro.goalDate] : []),
      ...input.events.filter((e) => e.category === 'RACE_A').map((e) => e.date),
    ],
    raceDates: raceDays,
    basePhase: mw.strengthPhase,
    lastVariant: lastLiftVariant(input),
  });
  for (const p of planned) {
    p.strength = strengthRes.sessions[p.date] ?? null;
    p.mobility = mobilityFor(p, mobilityPrefs(input.strength));
  }
  ctx.summary.push(...strengthRes.notes);

  const totalMin = planned.reduce((a, p) => a + (p.ride?.durationMin ?? 0), 0);
  const totalTss = planned.reduce((a, p) => a + (p.ride?.tss ?? 0), 0);
  // (the Week page shows each calendar week's totals, quality days and projected form under the summary)

  return {
    days: planned,
    totalMin,
    totalTss,
    budgetMin: budget,
    macroWeek: mw,
    readiness,
    summary: ctx.summary,
    warnings: ctx.warnings,
    projectedCtl,
    projectedTsb,
    projectedAtl,
    load: loadBasis,
  };
}

export interface Alternative {
  label: string;
  hint: string;
  templateId: string;
  level: number;
  durationMin: number;
  /** keep to exactly these minutes (the ride it replaces was fitted to a length you set) */
  exact?: boolean;
  workout: PlannedWorkout;
}

/**
 * Smart swaps for a planned ride (inspired by JOIN's "replace workout", Garmin's
 * alternative suggestions and TrainerRoad's easier/harder alternates).
 */
export function workoutAlternatives(w: PlannedWorkout, progression: Progression | undefined, weightKg: number | null): Alternative[] {
  if (w.fixed === 'group' || (w.fixed === 'calendar' && !WORKOUT_BY_ID[w.templateId]) || w.category === 'race' || !WORKOUT_BY_ID[w.templateId] || (w.sport ?? 'ride') !== 'ride') return [];
  const t = getTemplate(w.templateId);
  const zone = TEMPLATE_ZONE[t.id];
  const pl = zone && zone !== 'endurance' && progressionCapable(t) && progression?.[zone]?.source === 'history' ? progression[zone].level : null;
  const cur = w.level ?? 0;
  const out: Alternative[] = [];
  const curLoad = w.progression?.workoutLevel ?? w.tss;
  // a ride you set the length of stays in that time; your own workouts can be cut or extended freely
  const own = isOwnWorkout(t.id);
  const shorter = w.exact || own ? Math.max(20, w.durationMin - (w.durationMin > 60 ? 30 : 15)) : Math.max(t.minMin, w.durationMin - 30);
  const add = (label: string, hint: string, tid: string, level: number, dur: number) => {
    const exact = !!w.exact || (own && tid === t.id);
    const tt = exact ? atLength(getTemplate(tid), dur) : getTemplate(tid);
    const lvl = Math.max(0, Math.min(tt.levels - 1, level));
    const wk = instantiate(tt, dur, lvl, weightKg, progression, ['Swapped in by you.']);
    if (out.some((o) => o.workout.name === wk.name && Math.abs(o.workout.durationMin - wk.durationMin) < 5)) return;
    if (wk.name === w.name && Math.abs(wk.durationMin - w.durationMin) < 5) return;
    const load = w.progression ? wk.progression?.workoutLevel ?? wk.tss : wk.tss;
    if (label === 'Easier' && !(load < curLoad)) return;
    if (label === 'Harder' && !(load > curLoad)) return;
    if (label === 'Shorter' && !(wk.durationMin < w.durationMin)) return;
    out.push({ label, hint, templateId: tid, level: lvl, durationMin: dur, ...(exact ? { exact } : {}), workout: wk });
  };
  if (t.key || t.intensity !== 'easy') {
    const easier = pl != null ? levelForTarget(t, w.durationMin, pl - 1) : cur - 2;
    const harder = pl != null ? levelForTarget(t, w.durationMin, pl + 1.8) : cur + 2;
    add('Easier', 'Achievable — for a tired day', t.id, Math.min(easier, cur - 1), w.durationMin);
    // (your own workout has one version: more time only adds easy riding, not a harder session)
    for (const extra of own ? [] : [0, 15, 30]) {
      const dur = Math.min(t.maxMin, w.durationMin + extra);
      const lvl = pl != null ? Math.max(levelForTarget(t, dur, pl + 1.8), cur + 1) : Math.max(harder, cur + 1);
      const before = out.length;
      add('Harder', extra ? `Stretch — needs ${extra} min more` : 'Stretch — when you feel great', t.id, lvl, dur);
      if (out.length > before) break;
    }
    add('Shorter', 'Same session, less time', t.id, cur, shorter);
    const SIMILAR: Record<string, string[]> = { sweetspot: ['tempo', 'over_under'], tempo: ['sweetspot'], durability: ['gravel_sim'], gravel_sim: ['durability'] };
    const same = [
      ...Object.keys(TEMPLATE_ZONE).filter((id) => id !== t.id && !id.startsWith('custom-') && TEMPLATE_ZONE[id] === zone && WORKOUT_BY_ID[id]?.key),
      ...(SIMILAR[t.id] ?? []),
    ].filter((id, i, arr) => arr.indexOf(id) === i && id !== t.id && WORKOUT_BY_ID[id].minMin <= w.durationMin + 5);
    for (const id of same.slice(0, 2)) {
      const tt = getTemplate(id);
      const lvl = pl != null ? levelForTarget(tt, w.durationMin, pl + 0.5) : Math.round(((tt.levels - 1) * cur) / Math.max(1, t.levels - 1));
      add(`Same focus: ${tt.name}`, `Different ${zone ? PROG_LABEL[zone].toLowerCase() : ''} session`, id, lvl, w.durationMin);
    }
    add('Endurance instead', 'Keep the time, drop the intensity', 'endurance', 0, w.durationMin);
  } else {
    add('Shorter', 'Less time, same purpose', t.id, cur, shorter);
    add('Longer', '+30 min of Zone 2', t.id, cur, Math.min(own ? OWN_MAX : t.maxMin, w.durationMin + 30));
    if (t.id !== 'end_sprints') add('Add sprints', 'Neuromuscular touch', 'end_sprints', 0, w.exact ? w.durationMin : Math.max(60, w.durationMin));
    if (t.id !== 'recovery') add('Recovery spin', `Very easy, ${w.exact ? Math.min(45, w.durationMin) : 45} min`, 'recovery', 0, w.exact ? Math.min(45, w.durationMin) : 45);
  }
  return out;
}

/** Mobility preferences, filling in defaults for older saved settings. */
export function mobilityPrefs(st: StrengthSettings): MobilityPrefs {
  const m = st.mobility;
  return {
    frequency: m?.frequency ?? (st.includeMobility === false ? 'off' : 'rest_days'),
    minutes: m?.minutes ?? 10,
    focus: m?.focus ?? [],
    roller: m?.roller ?? false,
    band: m?.band ?? false,
  };
}

/**
 * Which days get a mobility session, and which kind:
 *  - rest days get the full session; easy-ride days a shorter after-ride one
 *  - "most days" adds a short after-ride session on hard days too (not race days or lift days)
 *  - "every day" also adds one after lifting
 */
export function mobilityFor(p: PlannedDay, m: MobilityPrefs): MobilitySession | null {
  if (m.frequency === 'off' || p.status === 'race' || p.ride?.category === 'race') return null;
  const opts = (minutes: number) => ({ focus: m.focus, minutes, equipment: { roller: m.roller, band: m.band } });
  const short = Math.max(5, Math.round(m.minutes * 0.6));
  const easyRide = p.ride && (p.ride.category === 'recovery' || (p.ride.category === 'endurance' && !p.ride.key));
  if (!p.ride && !p.strength) return buildMobility('rest_day', p.date, opts(m.minutes));
  if (p.strength && m.frequency !== 'daily') return null; // the lifting warm-up covers it
  if (easyRide && !p.strength) return buildMobility('post_ride', p.date, opts(short));
  if (m.frequency === 'rest_days') return null;
  return buildMobility('post_ride', p.date, opts(p.strength ? 5 : short));
}
