// Macro (season) periodization: allocates weeks from the plan start to the goal event
// into phases, inserts recovery weeks according to the loading pattern, and sets the
// per-week volume factor, focus and strength phase.
import { addDays, diffDays, fmtShort, mondayOf } from './dates';
import type {
  CalendarEvent,
  PlannedRace,
  EventType,
  GoalSettings,
  ISODate,
  MacroPlan,
  MacroWeek,
  Phase,
  PlanStructure,
  Wellness,
  StrengthPhase,
  WeekType,
} from './types';
import type { TrainingCamp } from './types';
import { campMinutes, campSession } from './camps';
import { isHardSession } from './trends';
import type { Activity } from './types';
import { eventProfile } from './goals';

export const EVENT_LABELS: Record<EventType, string> = {
  road_race: 'Road race',
  crit: 'Criterium',
  gran_fondo: 'Gran fondo / century',
  gravel: 'Gravel race',
  tt: 'Time trial',
  hill_climb: 'Hill climb',
  mtb_xc: 'MTB cross-country',
  cx: 'Cyclocross',
  stage_race: 'Stage race',
  ultra: 'Ultra-endurance',
  tri_sprint: 'Sprint triathlon',
  tri_olympic: 'Olympic-distance triathlon',
  tri_70_3: 'Half Ironman (70.3)',
  tri_ironman: 'Ironman',
  run_5k: '5 km run',
  run_10k: '10 km run',
  run_half: 'Half marathon',
  run_marathon: 'Marathon',
  run_ultra: 'Ultra / trail run',
  fitness: 'General fitness (no event)',
  maintain: 'Maintain fitness (minimum effort)',
};

/** Race / event lengths offered in the app (minutes), down to a single short lap like a qualifying run. */
export const RACE_LENGTHS = [3, 5, 10, 15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720, 900, 1440];
/** The lengths to offer, including the current value if it isn't one of them. */
export const raceLengthOptions = (cur?: number | null) => [...new Set([...RACE_LENGTHS, ...(cur && cur > 0 ? [Math.round(cur)] : [])])].sort((a, b) => a - b);

export const PHASE_LABELS: Record<Phase, string> = {
  prep: 'Prep',
  base: 'Base',
  build: 'Build',
  peak: 'Peak',
  taper: 'Taper',
  race: 'Race',
  accumulation: 'Accumulation',
  transmutation: 'Transmutation',
  realization: 'Realization',
  intensity: 'Intensity',
  volume: 'Volume',
  specific: 'Specific',
  maintain: 'Maintain',
  transition: 'Transition',
};

const FOCUS: Record<Phase, string> = {
  prep: 'General preparation — easy aerobic volume, skills, strength foundation',
  base: 'Aerobic base — Zone 2 volume, tempo/sweet spot, heavy strength',
  build: 'Build — threshold + VO2max work, strength → power',
  peak: 'Peak — race-specific intensity, slightly less volume, strength maintenance',
  taper: 'Taper — cut volume 40-60%, keep intensity and frequency',
  race: 'Race week — short sharp efforts, openers, race',
  accumulation: 'Accumulation — high aerobic volume + threshold, heavy strength',
  transmutation: 'Transmutation — concentrated VO2max block, then absorb',
  realization: 'Realization — race-specific sharpening',
  intensity: 'Reverse: intensity first — VO2max/threshold on lower volume',
  volume: 'Reverse: volume — longer rides, sweet spot, durability',
  specific: 'Specific — race simulation and durability',
  maintain: 'Maintain — balanced mix in rolling cycles',
  transition: 'Transition — unstructured, active recovery',
};

export function taperDaysFor(type: EventType, durationH: number): number {
  const ev = eventProfile(type);
  if (ev) return ev.taperDays;
  switch (type) {
    case 'crit':
    case 'mtb_xc':
    case 'cx':
      return 7;
    case 'ultra':
      return 14;
    case 'gran_fondo':
    case 'gravel':
      return durationH > 5 ? 14 : 10;
    case 'fitness':
    case 'maintain':
      return 0;
    default:
      return 10;
  }
}

/** No event to build toward: general fitness or maintaining. */
export const isNoEvent = (t: EventType | null | undefined) => t === 'fitness' || t === 'maintain';

const LONG_EVENTS: EventType[] = ['gran_fondo', 'gravel', 'ultra', 'stage_race', 'tri_70_3', 'tri_ironman', 'run_marathon', 'run_ultra'];

export interface StructureContext {
  asOf?: ISODate;
  birthYear?: number | null;
  wellness?: Wellness[];
}

/**
 * Resolve Auto periodization and loading pattern. It only looks at things that change slowly
 * (usual weekly hours, the event, age, whether you record HRV), so the choice doesn't flip
 * from week to week as the race gets closer.
 */
export function resolveStructure(goal: Pick<GoalSettings, 'model' | 'loadPattern' | 'typicalWeeklyHours' | 'eventType' | 'eventDurationHours'>, ctx: StructureContext = {}): PlanStructure {
  const hours = goal.typicalWeeklyHours || 8;
  const why: string[] = [];
  const asOf = ctx.asOf;
  const hrvNights = asOf && ctx.wellness ? ctx.wellness.filter((w) => w.hrv != null && w.date <= asOf && diffDays(asOf, w.date) < 28).length : 0;
  const age = ctx.birthYear && asOf ? Number(asOf.slice(0, 4)) - ctx.birthYear : null;
  const autoModel = !goal.model || goal.model === 'auto';
  const autoLoad = !goal.loadPattern || goal.loadPattern === 'auto';

  let model: PlanStructure['model'];
  let hrvFlex = goal.model === 'hrv_flex';
  if (!autoModel) model = goal.model === 'block' || goal.model === 'reverse' ? goal.model : 'linear';
  else {
    const long = LONG_EVENTS.includes(goal.eventType) || goal.eventDurationHours >= 4;
    if (!isNoEvent(goal.eventType) && hours >= 10) {
      model = 'block';
      why.push(`Block periodization: at ${hours} h a week you can absorb concentrated blocks, which give trained riders the biggest gains.`);
    } else if (!isNoEvent(goal.eventType) && long && hours < 7) {
      model = 'reverse';
      why.push(`Reverse periodization: a long event on under 7 h a week — intensity first while hours are short, then volume and long race-like rides as the event nears.`);
    } else {
      model = 'linear';
      why.push(`Traditional (base → build → peak): the best fit for ${hours} h a week${goal.eventType === 'fitness' ? ' and general fitness' : ''}.`);
    }
    if (hrvNights >= 20) {
      hrvFlex = true;
      why.push('HRV-guided on top: you record HRV most nights, so hard days turn easy when it drops below your normal range.');
    }
  }

  let loadPattern: PlanStructure['loadPattern'];
  if (!autoLoad) loadPattern = goal.loadPattern as PlanStructure['loadPattern'];
  else if (age != null && age >= 45 && hours >= 6) {
    loadPattern = '2:1';
    why.push(`2:1 loading (two build weeks, one recovery): recovery takes longer from about 45, so recovery weeks come more often.`);
  } else if (hours < 6) {
    loadPattern = '4:1';
    why.push(`4:1 loading: under 6 h a week builds fatigue slowly, so recovery weeks can be further apart.`);
  } else {
    loadPattern = '3:1';
    why.push('3:1 loading (three build weeks, one recovery): the standard that suits most riders.');
  }
  return { model, hrvFlex, loadPattern, autoModel, autoLoad, why };
}

const cycleLength = (p: PlanStructure['loadPattern']) => (p === '2:1' ? 3 : p === '4:1' ? 5 : 4);

/** Split n weeks into k ≈ equal cycles (each ends with a recovery week). */
function cycles(n: number, cycleLen: number): number[] {
  if (n <= 1) return n === 1 ? [1] : [];
  const k = Math.max(1, Math.min(Math.round(n / cycleLen), Math.floor(n / 2)));
  const base = Math.floor(n / k);
  const extra = n % k;
  return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
}

interface Seg {
  phase: Phase;
  weeks: number;
}

function allocate(goal: { model: PlanStructure['model'] }, n: number, taperWeeks: number): Seg[] {
  const remaining = n - 1 - taperWeeks; // minus race week
  const tail: Seg[] = [];
  if (taperWeeks) tail.push({ phase: 'taper', weeks: taperWeeks });
  tail.push({ phase: 'race', weeks: 1 });
  if (remaining <= 0) return tail.slice(-n);

  const peakWeeks = remaining >= 18 ? 3 : remaining >= 5 ? 2 : remaining >= 3 ? 1 : 0;
  let rem = remaining - peakWeeks;

  if (goal.model === 'block') {
    // Alternating 4-week accumulation → transmutation blocks that always open with
    // accumulation and finish with transmutation right before realization.
    const prep = rem > 32 ? rem - 32 : 0;
    rem -= prep;
    let n4 = Math.floor(rem / 4);
    const leftover = rem % 4;
    const segs: Seg[] = [];
    if (n4 === 0) {
      segs.push({ phase: 'accumulation', weeks: rem });
    } else {
      // Even number of blocks → A,T,A,T…; odd → first accumulation is a double block
      let firstAcc = leftover;
      if (n4 % 2 === 1) {
        if (n4 === 1) {
          segs.push(...(leftover ? [{ phase: 'accumulation' as Phase, weeks: leftover }] : []), { phase: 'transmutation', weeks: 4 });
          n4 = 0;
        } else {
          firstAcc += 4;
          n4 -= 1;
        }
      }
      for (let i = 0; i < n4; i++) {
        const acc = i % 2 === 0;
        segs.push({ phase: acc ? 'accumulation' : 'transmutation', weeks: 4 + (i === 0 ? firstAcc : 0) });
      }
    }
    return mergeAdjacent([
      ...(prep ? [{ phase: 'prep' as Phase, weeks: prep }] : []),
      ...segs,
      ...(peakWeeks ? [{ phase: 'realization' as Phase, weeks: peakWeeks }] : []),
      ...tail,
    ]);
  }

  if (goal.model === 'reverse') {
    const prep = rem > 24 ? rem - 24 : 0;
    rem -= prep;
    const intensity = Math.round(rem * 0.45);
    const volume = rem - intensity;
    return mergeAdjacent([
      ...(prep ? [{ phase: 'prep' as Phase, weeks: prep }] : []),
      { phase: 'intensity', weeks: intensity },
      { phase: 'volume', weeks: volume },
      ...(peakWeeks ? [{ phase: 'specific' as Phase, weeks: peakWeeks }] : []),
      ...tail,
    ]);
  }

  // linear / hrv_flex
  let build: number;
  let base: number;
  let prep = 0;
  if (rem <= 6) {
    build = rem;
    base = 0;
  } else if (rem <= 12) {
    build = Math.max(4, Math.ceil(rem / 2));
    base = rem - build;
  } else {
    build = 8;
    base = Math.min(16, rem - 8);
    prep = rem - build - base;
  }
  return mergeAdjacent([
    ...(prep ? [{ phase: 'prep' as Phase, weeks: prep }] : []),
    ...(base ? [{ phase: 'base' as Phase, weeks: base }] : []),
    ...(build ? [{ phase: 'build' as Phase, weeks: build }] : []),
    ...(peakWeeks ? [{ phase: 'peak' as Phase, weeks: peakWeeks }] : []),
    ...tail,
  ]);
}

function mergeAdjacent(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    if (s.weeks <= 0) continue;
    const last = out[out.length - 1];
    if (last && last.phase === s.phase) last.weeks += s.weeks;
    else out.push({ ...s });
  }
  return out;
}

const VOLUME: Partial<Record<Phase, number[]>> = {
  prep: [0.7, 0.75, 0.8],
  base: [0.85, 0.92, 1, 1],
  accumulation: [0.88, 0.95, 1, 1],
  volume: [0.88, 0.95, 1, 1],
  build: [0.9, 0.95, 1, 1],
  transmutation: [0.9, 0.95, 1, 1],
  intensity: [0.8, 0.85, 0.9, 0.9],
  maintain: [0.85, 0.9, 0.95, 0.95],
};

const TSS_PER_HOUR: Record<Phase, number> = {
  prep: 45,
  base: 50,
  build: 58,
  peak: 60,
  taper: 55,
  race: 55,
  accumulation: 50,
  transmutation: 60,
  realization: 60,
  intensity: 60,
  volume: 52,
  specific: 58,
  maintain: 55,
  transition: 35,
};

export function strengthPhaseFor(phase: Phase, weekType: WeekType, weekInPhase: number, phaseWeeks: number, firstPhase: boolean): StrengthPhase {
  if (weekType === 'recovery') return 'DL';
  switch (phase) {
    case 'prep':
      return 'AA';
    case 'base':
    case 'accumulation':
    case 'intensity':
      return firstPhase && weekInPhase <= 2 ? 'AA' : 'MS';
    case 'build':
    case 'volume':
      return weekInPhase <= Math.ceil(phaseWeeks / 2) ? 'SP' : 'MT';
    case 'transmutation':
      return 'SP';
    case 'peak':
    case 'realization':
    case 'specific':
    case 'maintain':
      return 'MT';
    case 'taper':
    case 'race':
      return 'TP';
    default:
      return 'MT';
  }
}

export const APP_RACE_PREFIX = 'race-';
export const isAppRace = (e: CalendarEvent) => e.id.startsWith(APP_RACE_PREFIX);

/** Weeks mostly covered by date-range time off (4+ days) count as away weeks for the season plan. */
export function awayWeeksFromRanges(ranges: { start: ISODate; end: ISODate }[] = []): ISODate[] {
  const days = new Map<ISODate, number>();
  for (const r of ranges) {
    if (diffDays(r.end, r.start) < 0 || diffDays(r.end, r.start) > 120) continue;
    for (let d = r.start; diffDays(r.end, d) >= 0; d = addDays(d, 1)) days.set(mondayOf(d), (days.get(mondayOf(d)) ?? 0) + 1);
  }
  return [...days].filter(([, n]) => n >= 4).map(([m]) => m);
}

/** Weeks and date ranges you can't train, as holiday days on the calendar (the planner leaves them empty). */
export function withAwayWeeks(events: CalendarEvent[], awayWeeks: ISODate[] = [], ranges: { id: string; start: ISODate; end: ISODate; note?: string }[] = []): CalendarEvent[] {
  if (!awayWeeks.length && !ranges.length) return events;
  const extra = awayWeeks.map<CalendarEvent>((d) => {
    const m = mondayOf(d);
    return { id: `away-${m}`, date: m, endDate: addDays(m, 6), category: 'HOLIDAY', name: 'Away — no training' };
  });
  for (const r of ranges) extra.push({ id: `off-${r.id}`, date: r.start, endDate: r.end, category: 'HOLIDAY', name: r.note ? `Off — ${r.note}` : 'Off — no training' });
  return [...events, ...extra];
}

/** Races you added in the app, as calendar events (skipping any already on your intervals.icu calendar that day). */
export function withAppRaces(events: CalendarEvent[], races: PlannedRace[] = []): CalendarEvent[] {
  const extra = races
    .filter((r) => !events.some((e) => e.date === r.date && e.category.startsWith('RACE_')))
    .map<CalendarEvent>((r) => ({ id: `${APP_RACE_PREFIX}${r.id}`, date: r.date, category: `RACE_${r.priority}`, name: r.name, plannedSec: r.durationMin * 60 }));
  return extra.length ? [...events, ...extra] : events;
}

/**
 * What the season builds toward: your goal event until it's past, then your next A race, then your next
 * B race (a smaller build with a short taper), and with no races left, general fitness.
 */
export function resolveGoalDate(goal: GoalSettings, events: CalendarEvent[], asOf: ISODate): { date: ISODate | null; name: string; priority?: 'A' | 'B' } {
  // Maintaining: no build toward races, whatever's on the calendar
  if (goal.eventType === 'maintain') return { date: null, name: 'Maintain fitness' };
  if (goal.eventDate && goal.eventType !== 'fitness' && diffDays(goal.eventDate, asOf) >= 0) return { date: goal.eventDate, name: goal.eventName || 'Goal event', priority: 'A' };
  const next = (cat: string, pred: (e: CalendarEvent) => boolean) =>
    events.filter((e) => e.category === cat && diffDays(e.date, asOf) >= 0 && pred(e)).sort((x, y) => x.date.localeCompare(y.date))[0];
  const usable = (e: CalendarEvent) => isAppRace(e) || Boolean(goal.useCalendarRaces);
  // An A race you add in the app always becomes the season goal (build → peak → taper)
  const mine = next('RACE_A', isAppRace);
  if (mine) return { date: mine.date, name: mine.name || 'A race', priority: 'A' };
  if (goal.eventType === 'fitness') return { date: null, name: goal.eventName || 'General fitness' };
  const a = next('RACE_A', usable);
  if (a) return { date: a.date, name: a.name || 'A race', priority: 'A' };
  const b = next('RACE_B', usable);
  if (b) return { date: b.date, name: b.name || 'B race', priority: 'B' };
  return { date: null, name: goal.eventName || 'General fitness' };
}

/** The most recent goal-level race already done (your goal event or an A race) since the plan started. */
function lastGoalRace(goal: GoalSettings, events: CalendarEvent[], asOf: ISODate): { date: ISODate; name: string } | null {
  const since = goal.planStart ?? '0000-01-01';
  const past: { date: ISODate; name: string }[] = [];
  if (goal.eventDate && !isNoEvent(goal.eventType) && goal.eventDate < asOf && goal.eventDate >= since) past.push({ date: goal.eventDate, name: goal.eventName || 'your goal event' });
  for (const e of events)
    if (e.category === 'RACE_A' && e.date < asOf && e.date >= since && (isAppRace(e) || goal.useCalendarRaces)) past.push({ date: e.date, name: e.name || 'your A race' });
  return past.sort((x, y) => y.date.localeCompare(x.date))[0] ?? null;
}

export interface DetectedRest {
  /** Monday of the plan week it counts as */
  start: ISODate;
  tss: number;
  usual: number;
  hard: number;
  /** the 7 days in a row that were the rest (any days — they can span two calendar weeks) */
  from?: ISODate;
  to?: ISODate;
}

/**
 * Past rest weeks in practice, from any 7 days in a row (they don't have to be a Monday–Sunday week):
 * load under 60 % of the three weeks before, or under 75 % with no hard sessions (an easy week at
 * near-normal volume still lets you absorb a block — intensity drives most of the fatigue).
 * Each counts as the plan week holding most of those 7 days — or, when that's the week you're in,
 * the week before, so the rest of this week builds again. Only recent weeks (default 6).
 */
export function detectRestWeeks(activities: Activity[], asOf: ISODate, lookback = 6): DetectedRest[] {
  const days = dailyLoads(activities, addDays(asOf, -7 * (lookback + 4)), addDays(asOf, -1));
  const thisMonday = mondayOf(asOf);
  const out: DetectedRest[] = [];
  for (const r of restStretchesFrom(days)) {
    // the Monday holding 4+ of the best 7 days
    let week = mondayOf(addDays(r.bestFrom, 3));
    if (week >= thisMonday) week = addDays(thisMonday, -7);
    if (out.some((o) => o.start === week)) continue;
    out.push({ start: week, tss: r.tss, usual: r.usual, hard: r.hard, from: r.bestFrom, to: addDays(r.bestFrom, 6) });
  }
  return out;
}

/** "Dec 10 – Dec 16": a detected rest's 7 days (its plan week when the days aren't known). */
export function restDates(d: { start: ISODate; from?: ISODate; to?: ISODate }): string {
  const from = d.from ?? d.start;
  const to = d.to ?? addDays(d.start, 6);
  return `${fmtShort(from)} – ${fmtShort(to)}`;
}

/** One day's training load and hard sessions. */
export interface DayLoad {
  date: ISODate;
  load: number;
  hard: number;
}

/** Every day from `from` to `to` (inclusive): summed activity TSS and hard sessions. */
export function dailyLoads(activities: Activity[], from: ISODate, to: ISODate): DayLoad[] {
  const by = new Map<ISODate, DayLoad>();
  const out: DayLoad[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = { date: d, load: 0, hard: 0 };
    by.set(d, x);
    out.push(x);
  }
  for (const a of activities) {
    const x = by.get(a.date);
    if (!x) continue;
    x.load += a.tss ?? 0;
    if (isHardSession(a)) x.hard++;
  }
  return out;
}

/** A run of rest: overlapping 7-day windows that each pass the rest rule, with the clearest one's numbers. */
export interface RestStretch {
  from: ISODate;
  to: ISODate;
  /** first day of the clearest 7-day window (lowest load vs usual) */
  bestFrom: ISODate;
  tss: number;
  usual: number;
  hard: number;
}

/**
 * The rest rule on rolling 7-day windows (days oldest first, no gaps): a window is rest when its load is
 * under 60 % of the 21 days before it (as a weekly average), or under 75 % with no hard sessions. Windows
 * that overlap or touch merge into one stretch.
 */
export function restStretchesFrom(days: DayLoad[]): RestStretch[] {
  const out: RestStretch[] = [];
  const sum = (i: number, n: number, k: 'load' | 'hard') => days.slice(i, i + n).reduce((s, d) => s + d[k], 0);
  for (let i = 21; i + 7 <= days.length; i++) {
    const usual = sum(i - 21, 21, 'load') / 3;
    if (usual < REST_MIN_LOAD) continue;
    const load = sum(i, 7, 'load');
    const hard = sum(i, 7, 'hard');
    if (!(load <= 0.6 * usual || (load <= 0.75 * usual && hard === 0))) continue;
    const from = days[i].date;
    const to = days[i + 6].date;
    const last = out.at(-1);
    const w = { bestFrom: from, tss: Math.round(load), usual: Math.round(usual), hard };
    if (last && from <= addDays(last.to, 1)) {
      last.to = to;
      if (load / usual < last.tss / Math.max(1, last.usual)) Object.assign(last, w);
    } else out.push({ from, to, ...w });
  }
  return out;
}

/**
 * The last real recovery from daily loads: a rest stretch by the rule above, or 7 days in a row of time
 * off (under REST_MIN_LOAD) — whichever ended more recently. "Not training lately" only when the last
 * 14 days were both under that floor, so a rest week after normal training isn't mistaken for it.
 */
export function lastRestFromDays(days: DayLoad[], asOf: ISODate): LastRest {
  const rest = restStretchesFrom(days).at(-1);
  const sum7 = (i: number) => days.slice(i, i + 7).reduce((s, d) => s + d.load, 0);
  let brk: { from: ISODate; to: ISODate; load: number } | null = null;
  for (let i = days.length - 7; i >= 0; i--) {
    const l = sum7(i);
    if (l < REST_MIN_LOAD) {
      brk = { from: days[i].date, to: days[i + 6].date, load: l };
      break;
    }
  }
  const useBreak = !!brk && (!rest || brk.to > rest.to);
  const from = useBreak ? brk!.from : (rest?.bestFrom ?? null);
  const to = useBreak ? brk!.to : rest ? addDays(rest.bestFrom, 6) : null;
  const n = days.length;
  const after = to ? days.filter((d) => d.date > to) : days;
  return {
    week: from,
    end: to,
    kind: useBreak ? 'break' : rest ? 'rest' : null,
    pct: !useBreak && rest ? Math.round((rest.tss / Math.max(1, rest.usual)) * 100) : null,
    tss: useBreak ? Math.round(brk!.load) : rest ? rest.tss : null,
    weeksAgo: from ? Math.round(diffDays(asOf, from) / 7) : null,
    span: Math.max(0, Math.floor((n - 21) / 7)),
    inactive: n >= 14 && sum7(n - 7) < REST_MIN_LOAD && sum7(n - 14) < REST_MIN_LOAD,
    avgSince: after.length >= 7 ? Math.round((after.reduce((s, d) => s + d.load, 0) / after.length) * 7) : 0,
  };
}

/** Completed Monday weeks from `from` (a Monday) to the week before asOf: summed activity TSS + hard sessions. */
export function activityWeeks(activities: Activity[], from: ISODate, asOf: ISODate): WeekLoad[] {
  const out: WeekLoad[] = [];
  for (let m = mondayOf(from); m < mondayOf(asOf); m = addDays(m, 7)) {
    const acts = activities.filter((a) => a.date >= m && a.date <= addDays(m, 6));
    out.push({ week: m, load: acts.reduce((s, a) => s + (a.tss ?? 0), 0), hard: acts.filter(isHardSession).length });
  }
  return out;
}

/** Weekly totals for completed Monday weeks (oldest first): training load and how many hard sessions. */
export interface WeekLoad {
  week: ISODate;
  load: number;
  /** hard sessions that week (null = not known: then only the load rule applies) */
  hard: number | null;
}

/**
 * The rest weeks in a run of weekly totals — the one rule the planner and every "last rest week" display
 * use: load under 60 % of the previous three weeks' average, or under 75 % with no hard sessions.
 */
export function restWeeksFrom(weeks: WeekLoad[]): DetectedRest[] {
  const out: DetectedRest[] = [];
  for (let i = 3; i < weeks.length; i++) {
    const w = weeks[i];
    const usual = (weeks[i - 1].load + weeks[i - 2].load + weeks[i - 3].load) / 3;
    if (usual < REST_MIN_LOAD) continue; // too little history (or training) to tell
    if (w.load <= 0.6 * usual || (w.load <= 0.75 * usual && w.hard === 0)) out.push({ start: w.week, tss: Math.round(w.load), usual: Math.round(usual), hard: w.hard ?? 0 });
  }
  return out;
}

/** How far back "last rest week" looks: the same 120 days of history the app loads. */
export const REST_LOOKBACK_DAYS = 120;

/** The last rest week, by the planner's own rule (any 7 days in a row) on the last REST_LOOKBACK_DAYS. */
export function lastRestFromActivities(activities: Activity[], asOf: ISODate): LastRest {
  return lastRestFromDays(dailyLoads(activities, addDays(asOf, -REST_LOOKBACK_DAYS), addDays(asOf, -1)), asOf);
}

/** Below this weekly load there's too little training to call anything a rest week (the planner's own floor). */
export const REST_MIN_LOAD = 150;
/** Average weekly load since the last rest week below which a rest week isn't needed yet (~6 h of moderate riding). */
export const REST_DUE_LOAD = 300;

export interface LastRest {
  /** first day of the last rest week or break (null = none found in the history) */
  week: ISODate | null;
  /** its last day (weekly data: the Sunday) */
  end?: ISODate | null;
  /** 'rest' = a rest week by the planner's rule; 'break' = barely trained that week (time off) */
  kind: 'rest' | 'break' | null;
  /** a rest week's load as a share of the three weeks before */
  pct: number | null;
  /** that week's load (TSS) */
  tss: number | null;
  weeksAgo: number | null;
  /** how many completed weeks were looked at */
  span: number;
  /** the last completed week was a break: not training lately, so nothing is overdue */
  inactive: boolean;
  /** average weekly load (TSS) since that week (or over the whole history if none) */
  avgSince: number;
}

/**
 * The last week that gave real recovery: a rest week by the planner's rule (detectRestWeeks), or a week
 * of time off where load stayed under REST_MIN_LOAD — whichever is more recent.
 */
export function lastRestWeek(weeks: WeekLoad[], asOf: ISODate): LastRest {
  const rest = restWeeksFrom(weeks).at(-1);
  const brk = [...weeks].reverse().find((w) => w.load < REST_MIN_LOAD);
  const useBreak = brk && (!rest || brk.week > rest.start);
  const week = useBreak ? brk.week : (rest?.start ?? null);
  return {
    week,
    kind: useBreak ? 'break' : rest ? 'rest' : null,
    pct: !useBreak && rest ? Math.round((rest.tss / Math.max(1, rest.usual)) * 100) : null,
    tss: useBreak ? Math.round(brk.load) : rest ? rest.tss : null,
    weeksAgo: week ? Math.round(diffDays(mondayOf(asOf), week) / 7) : null,
    end: week ? addDays(week, 6) : null,
    span: Math.max(0, weeks.length - 3),
    // two light weeks in a row; one light week after normal training is a rest week, not inactivity
    inactive: weeks.length >= 2 && weeks[weeks.length - 1].load < REST_MIN_LOAD && weeks[weeks.length - 2].load < REST_MIN_LOAD,
    avgSince: (() => {
      const since = week ? weeks.filter((w) => w.week > week) : weeks;
      return since.length ? Math.round(since.reduce((s, w) => s + w.load, 0) / since.length) : 0;
    })(),
  };
}

/** Overdue: 6+ weeks of steady training, at a load high enough to need a rest week, with no rest week or break. */
export function restOverdue(l: LastRest | null): boolean {
  if (!l || l.inactive || l.avgSince < REST_DUE_LOAD) return false;
  return l.week ? (l.weeksAgo ?? 0) >= 6 : l.span >= 6;
}

export function buildMacroPlan(goal: GoalSettings, events: CalendarEvent[], asOf: ISODate, activities?: Activity[], ctx: StructureContext = {}): MacroPlan {
  const { date: goalDate, name, priority } = resolveGoalDate(goal, events, asOf);
  const structure = resolveStructure(goal, { ...ctx, asOf });
  const cycleLen = cycleLength(structure.loadPattern);
  const currentMonday = mondayOf(addDays(asOf, 1));
  let start = mondayOf(goal.planStart ?? currentMonday);
  // Once a goal race is behind you, the next block starts the week after it (with a recovery week first)
  const prevRace = lastGoalRace(goal, events, asOf);
  const afterPrev = prevRace ? addDays(mondayOf(prevRace.date), 7) : null;
  if (afterPrev && afterPrev > start && afterPrev <= currentMonday) start = afterPrev;
  const summary: string[] = [];

  let segs: Seg[];
  let taperDays = 0;
  if (!goalDate && goal.eventType === 'maintain') {
    // Maintaining: the same steady week, indefinitely (no build, no recovery weeks needed at this load)
    start = currentMonday;
    segs = [{ phase: 'maintain', weeks: 52 }];
    summary.push('Maintaining fitness: the same steady week indefinitely, about 40% of your recent training with the intensity kept. Fitness holds for months like this; add a goal event any time to build again.');
  } else if (!goalDate) {
    // Rolling cycles anchored at plan start: base 8 → build 8, repeating
    if (diffDays(start, currentMonday) > 0) start = currentMonday;
    const elapsed = Math.max(0, Math.floor(diffDays(currentMonday, start) / 7));
    const cycleStart = elapsed - (elapsed % 16);
    start = addDays(start, cycleStart * 7);
    segs = [
      { phase: 'base', weeks: 8 },
      { phase: 'build', weeks: 8 },
      { phase: 'base', weeks: 8 },
      { phase: 'build', weeks: 8 },
    ];
    summary.push('No goal event — rolling 16-week cycles (8 base → 8 build) with regular recovery weeks. Set a goal date to get peak and taper phases.');
  } else {
    const raceMonday = mondayOf(goalDate);
    if (diffDays(raceMonday, start) < 0) start = currentMonday;
    if (diffDays(raceMonday, start) < 0) start = raceMonday;
    const n = Math.floor(diffDays(raceMonday, start) / 7) + 1;
    // A race added in the app while the goal type is "general fitness": taper like a road race of that length
    const goalRace = events.find((e) => e.date === goalDate && isAppRace(e) && e.category === 'RACE_A');
    taperDays =
      goal.eventType === 'fitness' && goalRace
        ? taperDaysFor('road_race', (goalRace.plannedSec ?? 7200) / 3600)
        : taperDaysFor(goal.eventType, goal.eventDurationHours);
    // A B race is a smaller target: a short taper, not a full one
    if (priority === 'B') taperDays = Math.min(taperDays, 4);
    const raceOffset = (diffDays(goalDate, raceMonday) + 7) % 7;
    const taperWeeks = n >= 2 && taperDays - raceOffset > 2 ? 1 : 0;
    segs = allocate(structure, n, taperWeeks);
    const weeksLeft = Math.floor(diffDays(raceMonday, currentMonday) / 7) + 1;
    summary.push(
      `${weeksLeft} week${weeksLeft === 1 ? '' : 's'} to ${name} (${fmtShort(goalDate)}). Plan: ${segs
        .map((s) => `${s.weeks} ${PHASE_LABELS[s.phase].toLowerCase()}`)
        .join(' · ')}. Taper ≈ ${taperDays} days.`,
    );
  }

  // Expand segments into weeks
  const weeks: MacroWeek[] = [];
  let idx = 0;
  segs.forEach((seg, segIdx) => {
    const types: WeekType[] = [];
    const steps: number[] = [];
    const noRecovery = ['peak', 'taper', 'race', 'realization', 'specific'].includes(seg.phase) || goal.eventType === 'maintain';
    if (noRecovery) {
      for (let i = 0; i < seg.weeks; i++) {
        types.push(seg.phase === 'taper' ? 'taper' : seg.phase === 'race' ? 'race' : 'load');
        steps.push(i + 1);
      }
    } else if (seg.phase === 'transmutation') {
      for (const len of cycles(seg.weeks, cycleLen)) {
        for (let i = 0; i < len; i++) {
          const last = i === len - 1 && len > 1;
          types.push(i === 0 ? 'hit_block' : last ? 'recovery' : 'load');
          steps.push(last ? 0 : i + 1);
        }
      }
    } else {
      for (const len of cycles(seg.weeks, cycleLen)) {
        for (let i = 0; i < len; i++) {
          const last = i === len - 1 && len > 1;
          types.push(last ? 'recovery' : 'load');
          steps.push(last ? 0 : i + 1);
        }
      }
    }
    for (let i = 0; i < seg.weeks; i++) {
      const weekType = types[i];
      let loadStep = steps[i];
      let volumeFactor: number;
      if (weekType === 'recovery') volumeFactor = 0.6;
      else if (weekType === 'hit_block') volumeFactor = 0.85;
      else if (weekType === 'taper') volumeFactor = taperDays >= 14 ? 0.7 : 0.65;
      else if (weekType === 'race') volumeFactor = 0.45;
      else if (['peak', 'realization', 'specific'].includes(seg.phase)) volumeFactor = i === 0 ? 0.9 : 0.85;
      else {
        const arr = VOLUME[seg.phase] ?? [0.9];
        volumeFactor = arr[Math.min(arr.length - 1, Math.max(0, loadStep - 1))];
      }
      const wStart = addDays(start, idx * 7);
      const wEnd = addDays(wStart, 6);
      const races = events.filter(
        (e) => ['RACE_A', 'RACE_B', 'RACE_C'].includes(e.category) && diffDays(e.date, wStart) >= 0 && diffDays(wEnd, e.date) >= 0,
      );
      if (goalDate && diffDays(goalDate, wStart) >= 0 && diffDays(wEnd, goalDate) >= 0 && !races.some((r) => r.date === goalDate)) {
        races.push({ id: 'goal', date: goalDate, category: priority === 'B' ? 'RACE_B' : 'RACE_A', name });
      }
      let focus = FOCUS[seg.phase];
      // Maintaining: the same week every week (the hours are already cut to a maintenance dose)
      const maintaining = goal.eventType === 'maintain';
      if (maintaining) {
        loadStep = 2;
        volumeFactor = 1;
        focus = 'Maintain fitness — the same steady week: short, with the intensity kept';
      }
      if (weekType === 'recovery') focus = 'Recovery week — ~40% less volume, light intensity, absorb the block';
      if (weekType === 'hit_block') focus = 'HIT block — 4-5 VO2max sessions this week, everything else very easy';
      weeks.push({
        index: idx,
        start: wStart,
        phase: seg.phase,
        weekType,
        weekInPhase: i + 1,
        phaseWeeks: seg.weeks,
        loadStep,
        volumeFactor,
        focus,
        strengthPhase: strengthPhaseFor(seg.phase, weekType, i + 1, seg.weeks, segIdx === 0),
        races,
        estTssPerHour: weekType === 'recovery' ? 42 : TSS_PER_HOUR[seg.phase],
      });
      idx++;
    }
  });

  // The week after a goal race you've done: recovery, then the next block builds from there
  if (prevRace && afterPrev && weeks[0]?.start === afterPrev && weeks[0].weekType !== 'taper' && weeks[0].weekType !== 'race') {
    weeks[0] = { ...weeks[0], weekType: 'recovery', loadStep: 0, volumeFactor: 0.6, estTssPerHour: 42, strengthPhase: 'DL', focus: `Recovery after ${prevRace.name} — easy riding while you absorb the race and the block before it` };
    summary.push(`${prevRace.name} is done — the plan now builds toward ${goalDate ? name : 'general fitness'}, starting with a recovery week.`);
  }
  const away = [...(goal.awayWeeks ?? []), ...awayWeeksFromRanges(goal.offRanges)];
  // Past loading weeks that were rest weeks in practice count as rest weeks (the loading cycle restarts
  // from them, so an unplanned easy week isn't followed by another planned one soon after)
  const mine = new Set([...(goal.restWeeks ?? []), ...away].map(mondayOf));
  const ignored = new Set(goal.ignoreDetectedRest ?? []);
  const detected = (activities ? detectRestWeeks(activities, asOf) : []).filter((d) => {
    const w = weeks.find((x) => x.start === d.start);
    return w && !ignored.has(d.start) && !mine.has(d.start) && w.weekType === 'load' && !w.camp && RESTABLE.includes(w.phase);
  });
  applyRestWeeks(weeks, [...(goal.restWeeks ?? []), ...away, ...detected.map((d) => d.start)], cycleLen, segs[0]?.phase ?? null, away);
  for (const d of detected) {
    const i = weeks.findIndex((w) => w.start === d.start);
    if (i >= 0)
      weeks[i] = { ...weeks[i], userRest: undefined, detectedRest: { tss: d.tss, usual: d.usual, hard: d.hard, from: d.from, to: d.to }, focus: `${restDates(d)} was a rest week in practice (${d.tss} TSS vs ~${d.usual} usual${d.hard ? '' : ', no hard sessions'}) — counted as one, so the loading cycle restarted from it` };
  }
  applySkipRest(weeks, new Set(goal.skipRestWeeks ?? []), cycleLen, segs[0]?.phase ?? null);
  applyCamps(weeks, goal.camps ?? [], goal.typicalWeeklyHours || 8, cycleLen, segs[0]?.phase ?? null);
  for (const c of (goal.camps ?? []).filter((x) => diffDays(x.end, asOf) >= 0))
    summary.push(`${c.name} (${c.start} → ${c.end}): camp weeks are big Zone 2 loading weeks; a planned recovery week just before is moved, and the week after is a recovery week so the gains land — the loading cycle restarts from there.`);
  return { weeks, goalDate, taperDays, summary, structure };
}

/**
 * Training camps reshape the season around them:
 *  * camp weeks become loading weeks (a camp is the load — a scheduled recovery week there is cancelled);
 *  * a scheduled recovery week right before the camp becomes a loading week (two easy days before the
 *    camp are enough to arrive fresh; a whole easy week would just cost fitness);
 *  * the week after the camp is a recovery week (supercompensation happens after the block), and the
 *    loading cycle restarts from it.
 */
export function applyCamps(weeks: MacroWeek[], camps: TrainingCamp[], typicalHours: number, cycleLen: number, firstPhase: Phase | null): void {
  for (const c of camps) {
    const idx = weeks.map((w, i) => (diffDays(c.end, w.start) >= 0 && diffDays(addDays(w.start, 6), c.start) >= 0 ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const perDay = campMinutes(c, typicalHours);
    const n = diffDays(c.end, c.start) + 1;
    for (const i of idx) {
      const w = weeks[i];
      let days = 0;
      let minutes = 0;
      for (let k = 0; k < 7; k++) {
        const d = addDays(w.start, k);
        if (d < c.start || d > c.end) continue;
        days++;
        minutes += campSession({ name: c.name, index: diffDays(d, c.start), length: n, minutes: perDay }).minutes;
      }
      weeks[i] = {
        ...w,
        weekType: w.weekType === 'recovery' || w.weekType === 'hit_block' ? 'load' : w.weekType,
        userRest: undefined,
        userAway: undefined,
        loadStep: Math.max(1, w.loadStep),
        volumeFactor: Math.max(w.volumeFactor, 1),
        estTssPerHour: 52,
        strengthPhase: 'DL',
        camp: { name: c.name, days, minutes },
        focus: `Training camp — ${c.name}: long Zone 2 days, every 4th day easier, fuel 60-90 g carbs/h`,
      };
    }
    // a scheduled recovery week right before the camp → loading week
    const before = idx[0] - 1;
    if (before >= 0 && weeks[before].weekType === 'recovery' && !weeks[before].userRest && !weeks[before].camp) {
      const b = weeks[before];
      const arr = VOLUME[b.phase] ?? [0.9];
      weeks[before] = { ...b, weekType: 'load', loadStep: Math.max(1, b.loadStep), volumeFactor: arr[Math.min(arr.length - 1, 1)], estTssPerHour: TSS_PER_HOUR[b.phase], strengthPhase: strengthPhaseFor(b.phase, 'load', b.weekInPhase, b.phaseWeeks, b.phase === firstPhase), focus: `${FOCUS[b.phase]} (recovery moved to after ${c.name} — arrive fit, with two easy days before)` };
    }
    // recovery week after the camp (unless the recovery days fit inside the camp's last week)
    const post = mondayOf(addDays(c.end, 3));
    const pi = weeks.findIndex((w) => w.start === post);
    if (pi < 0 || weeks[pi].camp) continue;
    applyRestWeeks(weeks, [post], cycleLen, firstPhase);
    if (weeks[pi].weekType === 'recovery')
      weeks[pi] = { ...weeks[pi], userRest: undefined, postCamp: c.name, focus: `Recovery after ${c.name} — easy riding while the camp’s fitness gains land; normal training resumes after` };
  }
}

/**
 * Planned recovery weeks you chose to train through: that week becomes a loading week and the recovery
 * moves to the week after (unless you skip that one too), then the loading cycle carries on from there.
 */
export function applySkipRest(weeks: MacroWeek[], skip: Set<ISODate>, cycleLen: number, firstPhase: Phase | null): void {
  if (!skip.size) return;
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (!skip.has(w.start) || !canSkipRest(w)) continue;
    let run = 0;
    for (let j = i - 1; j >= 0 && weeks[j].weekType === 'load'; j--) run++;
    const arr = VOLUME[w.phase] ?? [0.9];
    const long = run + 1 >= cycleLen;
    weeks[i] = {
      ...w,
      weekType: 'load',
      loadStep: run + 1,
      volumeFactor: arr[Math.min(arr.length - 1, run)],
      estTssPerHour: TSS_PER_HOUR[w.phase],
      strengthPhase: strengthPhaseFor(w.phase, 'load', w.weekInPhase, w.phaseWeeks, w.phase === firstPhase),
      skippedRest: true,
      focus: `${FOCUS[w.phase]} (you’re training through the planned recovery week${long ? ` — that’s ${run + 1} loading weeks in a row, so keep an eye on fatigue` : ''})`,
    };
    const n = weeks[i + 1];
    if (n && n.weekType === 'load' && !n.camp && !skip.has(n.start) && RESTABLE.includes(n.phase) && !n.races.some((r) => r.category === 'RACE_A')) {
      applyRestWeeks(weeks, [n.start], cycleLen, firstPhase);
      weeks[i + 1] = { ...weeks[i + 1], userRest: undefined, focus: 'Recovery week (moved from last week, which you trained through) — ~40% less volume, light intensity' };
    }
  }
}

/** A recovery week the plan scheduled that you can choose to train through. */
export function canSkipRest(w: MacroWeek): boolean {
  return w.weekType === 'recovery' && !w.userRest && !w.userAway && !w.postCamp && !w.detectedRest && RESTABLE.includes(w.phase);
}

/** Phases where a chosen rest week is allowed (not peak/taper/race weeks). */
const RESTABLE: Phase[] = ['prep', 'base', 'accumulation', 'intensity', 'build', 'volume', 'transmutation', 'maintain', 'transition'];

export function canChooseRest(w: MacroWeek): boolean {
  if (w.camp) return false; // a camp week is a training week
  return Boolean(w.userRest) || (RESTABLE.includes(w.phase) && w.weekType !== 'recovery' && !w.races.some((r) => r.category === 'RACE_A'));
}

/**
 * Turn the weeks you picked into rest weeks. A rest week restarts the loading cycle, so the
 * next recovery week moves to a full cycle after it (no two easy weeks close together, and
 * no over-long loading run), until the schedule lines up with the plan again.
 */
export function applyRestWeeks(weeks: MacroWeek[], restWeeks: ISODate[], cycleLen: number, firstPhase: Phase | null, awayWeeks: ISODate[] = []): void {
  const chosen = new Set(restWeeks.map((d) => mondayOf(d)));
  const away = new Set(awayWeeks.map((d) => mondayOf(d)));
  if (!chosen.size) return;
  const maxLoad = Math.max(1, cycleLen - 1);
  // A scheduled recovery week right before one of your rest/away weeks is redundant: make it a
  // loading week instead (unless that would stretch the loading run too far)
  for (let i = 1; i < weeks.length; i++) {
    const prev = weeks[i - 1];
    if (!chosen.has(weeks[i].start) || chosen.has(prev.start) || prev.weekType !== 'recovery' || !RESTABLE.includes(prev.phase)) continue;
    let run = 0;
    for (let j = i - 2; j >= 0 && weeks[j].weekType === 'load' && !chosen.has(weeks[j].start); j--) run++;
    if (run + 1 > maxLoad + 1) continue;
    const arr = VOLUME[prev.phase] ?? [0.9];
    weeks[i - 1] = {
      ...prev,
      weekType: 'load',
      loadStep: run + 1,
      volumeFactor: arr[Math.min(arr.length - 1, run)],
      estTssPerHour: TSS_PER_HOUR[prev.phase],
      strengthPhase: strengthPhaseFor(prev.phase, 'load', prev.weekInPhase, prev.phaseWeeks, prev.phase === firstPhase),
      focus: `${FOCUS[prev.phase]} (recovery moved to your week off next week)`,
    };
  }
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (!chosen.has(w.start) || !RESTABLE.includes(w.phase) || w.races.some((r) => r.category === 'RACE_A')) continue;
    weeks[i] = {
      ...w,
      weekType: 'recovery',
      loadStep: 0,
      volumeFactor: 0.6,
      estTssPerHour: 42,
      strengthPhase: 'DL',
      userRest: true,
      focus: 'Rest week (your choice) — ~40% less volume, easy riding only, no hard sessions',
    };
    if (away.has(w.start)) weeks[i] = { ...weeks[i], userAway: true, volumeFactor: 0, estTssPerHour: 0, focus: 'Away — no training planned this week. Expect to come back a little fresher and a little less fit.' };
    // Restart the loading cycle after it: load, load, …, recovery, until it lines up with the
    // plan again (or hits a HIT block, peak/taper, or another rest week you chose)
    for (let j = i + 1, pos = 1; j < weeks.length; j++, pos++) {
      const n = weeks[j];
      if (chosen.has(n.start) || n.weekType === 'hit_block' || !RESTABLE.includes(n.phase)) break;
      const wantRecovery = pos % (maxLoad + 1) === 0;
      if (wantRecovery && n.weekType === 'recovery') break; // back in step with the plan
      if (wantRecovery) {
        weeks[j] = { ...n, weekType: 'recovery', loadStep: 0, volumeFactor: 0.6, estTssPerHour: 42, strengthPhase: 'DL', focus: 'Recovery week — ~40% less volume, light intensity, absorb the block' };
      } else {
        const step = pos % (maxLoad + 1);
        const arr = VOLUME[n.phase] ?? [0.9];
        const wasRecovery = n.weekType === 'recovery';
        weeks[j] = {
          ...n,
          weekType: 'load',
          loadStep: step,
          volumeFactor: arr[Math.min(arr.length - 1, step - 1)],
          estTssPerHour: TSS_PER_HOUR[n.phase],
          strengthPhase: strengthPhaseFor(n.phase, 'load', n.weekInPhase, n.phaseWeeks, n.phase === firstPhase),
          focus: wasRecovery ? `${FOCUS[n.phase]} (recovery moved — you just had a rest week)` : n.focus,
        };
      }
    }
  }
}

export function macroWeekFor(plan: MacroPlan, date: ISODate): MacroWeek | null {
  return plan.weeks.find((w) => diffDays(date, w.start) >= 0 && diffDays(date, w.start) < 7) ?? null;
}
