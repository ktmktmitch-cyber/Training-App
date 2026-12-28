// The Progress tab's analysis for any athlete — ONE set of calculations used for you (the store) and for
// a rider a coach picks (from their intervals.icu data and synced app settings), so both views match.
import { addDays, diffDays } from '../engine/dates';
import { affectedMornings, tagImpacts, type Journal, type MorningEffect, type TagImpact } from '../engine/journal';
import { computeLoadFocus, type LoadFocus } from '../engine/loadFocus';
import { analyzePerformance, type PerformanceAnalysis } from '../engine/performance';
import { computeStaleness, type Staleness } from '../engine/staleness';
import { computeTrends, isHardSession } from '../engine/trends';
import { heatAdaptation, type HeatAdaptation } from '../engine/heat';
import { applyRideContext, withJournalContext, type RideContext } from '../engine/rideContext';
import { estimateVo2, type Vo2Estimate } from '../engine/vo2max';
import { computeProgression, type Feedback, type Progression } from '../engine/progression';
import { trainingStatus, type TrainingStatus } from '../engine/status';
import { buildMacroPlan, lastRestFromActivities, macroWeekFor, withAppRaces, withAwayWeeks, type LastRest } from '../engine/periodization';
import { assessReadiness } from '../engine/readiness';
import type { Activity, AthleteProfile, CalendarEvent, CheckIn, GoalSettings, ISODate, PowerCurve, Readiness, Trends, Wellness } from '../engine/types';
import { defaultGoal } from './defaults';

/** VO2max estimate: your 5-min best (or CP/W′/Pmax) and weight, alongside Garmin's value. */
export function vo2For(performance: PerformanceAnalysis, wellness: Wellness[], effProfile: AthleteProfile | null, vo2History: { date: ISODate; vo2: number }[]): Vo2Estimate {
  const p5best = performance.bestEfforts.find((b) => b.secs === 300)?.recent ?? null;
  const latestW = [...wellness].reverse().find((w) => w.eftp && w.wPrime && w.pMax);
  return estimateVo2({
    p5: p5best,
    cp: latestW?.eftp ?? effProfile?.cp ?? null,
    wPrime: latestW?.wPrime ?? effProfile?.wPrime ?? null,
    pMax: latestW?.pMax ?? effProfile?.pMax ?? null,
    weightKg: effProfile?.weightKg ?? [...wellness].reverse().find((w) => w.weightKg)?.weightKg ?? null,
    garmin: vo2History.length ? vo2History[vo2History.length - 1].vo2 : null,
  });
}

export function vo2HistoryFor(wellness: Wellness[], asOf: ISODate) {
  return wellness.filter((w) => w.vo2max && diffDays(asOf, w.date) >= 0 && diffDays(asOf, w.date) <= 180).map((w) => ({ date: w.date, vo2: w.vo2max as number }));
}

/** The last rest week — the planner's detectRestWeeks rule on the same activities. */
export function lastRestFor(activities: Activity[], asOf: ISODate): LastRest {
  return lastRestFromActivities(activities, asOf);
}

/** Staleness: is the training still producing gains, or time to change the stimulus? */
export function stalenessFor(activities: Activity[], wellness: Wellness[], asOf: ISODate, performance: PerformanceAnalysis, readiness: Readiness): Staleness {
  const byDay = new Map<ISODate, number>();
  for (const a of activities) byDay.set(a.date, (byDay.get(a.date) ?? 0) + (a.tss ?? 0));
  const daily = Array.from({ length: 42 }, (_, i) => addDays(asOf, -i)).map((d) => ({ date: d, load: byDay.get(d) ?? 0 }));
  const tsb = wellness.filter((w) => w.ctl != null && w.atl != null).map((w) => ({ date: w.date, tsb: (w.ctl as number) - (w.atl as number) }));
  const rides = activities.filter((a) => !a.isStrength && diffDays(asOf, a.date) >= 0).sort((a, b) => b.date.localeCompare(a.date)); // any endurance session
  const hard = rides.find(isHardSession);
  const eftpF = performance.improvement.factors.find((f) => f.label.startsWith('eFTP'));
  const ctlF = performance.improvement.factors.find((f) => f.label.startsWith('Fitness'));
  return computeStaleness({
    asOf,
    daily,
    tsb,
    lastRide: rides[0]?.date ?? null,
    lastHard: hard?.date ?? null,
    prsLast8w: null,
    eftpChangePct: eftpF ? parseFloat(eftpF.value) : null,
    ctlChange28: ctlF ? parseFloat(ctlF.value) : null,
    hrvLow: readiness.flags.some((f) => f.id === 'hrv-low' || f.id === 'hrv-below'),
    rhrHigh: readiness.flags.some((f) => f.id === 'rhr-high'),
  });
}

export interface AthleteInput {
  asOf: ISODate;
  activities: Activity[];
  wellness: Wellness[];
  profile: AthleteProfile | null;
  powerCurves: PowerCurve[];
  events: CalendarEvent[];
  goal?: Partial<GoalSettings>;
  ftpOverride?: number | null;
  journal?: Journal;
  checkins?: Record<ISODate, CheckIn>;
  rideContext?: RideContext;
  feedback?: Record<string, Feedback>;
}

export interface ProgressAnalysis {
  asOf: ISODate;
  data: { activities: Activity[]; wellness: Wellness[] };
  profile: AthleteProfile | null;
  powerCurves: PowerCurve[];
  journal: Journal;
  effects: Record<ISODate, MorningEffect>;
  readiness: Readiness;
  trends: Trends;
  progression: Progression;
  loadFocus: LoadFocus;
  performance: PerformanceAnalysis;
  impacts: TagImpact[];
  heat: HeatAdaptation;
  status: TrainingStatus;
  vo2History: { date: ISODate; vo2: number }[];
  vo2: Vo2Estimate;
  staleness: Staleness;
  /** the last week that was a rest week in practice */
  lastRest: LastRest;
  /** planned training load for the coming days (for the fitness/fatigue projection) */
  upcoming: { date: ISODate; tss: number }[];
}

/** Everything the Progress tab shows, for one athlete. */
export function analyzeAthlete(inp: AthleteInput): ProgressAnalysis {
  const { asOf, activities, wellness } = inp;
  const goal: GoalSettings = { ...defaultGoal(asOf), ...(inp.goal ?? {}) } as GoalSettings;
  const journal = inp.journal ?? {};
  const effects = affectedMornings(journal);
  const checkIn = inp.checkins?.[asOf] ?? null;
  const effectiveCheckIn: CheckIn | null = checkIn ?? (effects[asOf]?.tags.includes('illness') ? { date: asOf, feel: 'sick' } : null);
  const profile = inp.profile;
  const ftp = inp.ftpOverride ?? profile?.ftp ?? profile?.eftp ?? 250;
  const effProfile = profile ? { ...profile, ftp } : null;
  const events = withAwayWeeks(withAppRaces(inp.events, goal.races), goal.awayWeeks, goal.offRanges);
  const macro = buildMacroPlan(goal, events, asOf, activities, { birthYear: profile?.birthYear, wellness });
  const readiness = assessReadiness(wellness, asOf, { checkIn: effectiveCheckIn, model: macro.structure?.hrvFlex ? 'hrv_flex' : goal.model, effects, activities });
  const rideCtx = withJournalContext(activities, inp.rideContext ?? {}, journal, wellness);
  const tagged = applyRideContext(activities, rideCtx);
  const trends = computeTrends(tagged, wellness, asOf);
  const progression = computeProgression(activities, inp.feedback ?? {}, asOf);
  const loadFocus = computeLoadFocus(activities, asOf, macroWeekFor(macro, asOf)?.phase ?? 'base', goal.eventType);
  const performance = analyzePerformance(tagged, wellness, effProfile, asOf);
  const impacts = tagImpacts(journal, wellness, asOf);
  const heat = heatAdaptation(tagged, performance.model, asOf);
  const status = trainingStatus(wellness, readiness, asOf, performance.improvement, activities);
  const vo2History = vo2HistoryFor(wellness, asOf);
  const vo2 = vo2For(performance, wellness, effProfile, vo2History);
  const staleness = stalenessFor(activities, wellness, asOf, performance, readiness);
  const lastRest = lastRestFor(activities, asOf);
  const upcoming = Array.from({ length: 7 }, (_, i) => addDays(asOf, i + 1)).map((date) => ({
    date,
    tss: inp.events.filter((e) => e.date === date && e.category === 'WORKOUT').reduce((s, e) => s + (e.plannedTss ?? 0), 0),
  }));
  return { asOf, data: { activities, wellness }, profile, powerCurves: inp.powerCurves, journal, effects, readiness, trends, progression, loadFocus, performance, impacts, heat, status, vo2History, vo2, staleness, lastRest, upcoming };
}
