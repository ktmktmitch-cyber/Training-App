// Goal finishing times for running, cycling and triathlon goal events (all optional).
//
// Running: your threshold pace (the pace you could hold for about an hour) predicts a race time for
// any distance with Riegel's formula, T2 = T1 × (D2 / D1)^1.06 (Riegel 1981; still the standard
// race-time predictor). Comparing that with your goal says whether you're on track and what
// threshold pace the goal needs. Triathlon runs come off the bike, so they're slower than an open
// race over the same distance: about 4% (sprint) to 22% (Ironman) for age-groupers.
// Swimming: CSS is roughly 1500 m race pace; other distances scale with the same exponent.
// Cycling: speed depends on the course, wind and drafting as much as on fitness, so a bike goal
// gets the average speed it needs and your fastest recent ride of a similar length for reference,
// not a prediction.
import { diffDays, fmtMinutes } from './dates';
import { eventProfile } from './goals';
import { formatPace } from './runswim';
import type { Activity, EventType, GoalSettings, GoalTime, ISODate } from './types';

export type Leg = 'swim' | 'bike' | 'run';
export type GoalStatus = 'on_track' | 'close' | 'behind' | 'unknown';

const RIEGEL = 1.06;
const KM: Partial<Record<EventType, { swim?: number; bike?: number; run?: number }>> = {
  run_5k: { run: 5 },
  run_10k: { run: 10 },
  run_half: { run: 21.0975 },
  run_marathon: { run: 42.195 },
  tri_sprint: { swim: 0.75, bike: 20, run: 5 },
  tri_olympic: { swim: 1.5, bike: 40, run: 10 },
  tri_70_3: { swim: 1.9, bike: 90, run: 21.0975 },
  tri_ironman: { swim: 3.8, bike: 180, run: 42.195 },
};
/** how much slower the run is off the bike than an open race over the same distance */
const TRI_RUN_FACTOR: Partial<Record<EventType, number>> = { tri_sprint: 1.04, tri_olympic: 1.06, tri_70_3: 1.1, tri_ironman: 1.22 };
/** typical total transition time (T1 + T2), seconds, when you don't give your own */
const TRI_TRANSITIONS: Partial<Record<EventType, number>> = { tri_sprint: 180, tri_olympic: 240, tri_70_3: 360, tri_ironman: 600 };

/** What kind of goal time this event takes: a single time (run or bike), splits (tri) or none. */
export function goalTimeKind(t: EventType): 'run' | 'bike' | 'tri' | null {
  if (t === 'fitness' || t === 'maintain') return null;
  const ev = eventProfile(t);
  return ev ? ev.kind : 'bike';
}

/** Leg distances in km (bike events and ultras use the distance you enter). */
export function legDistances(t: EventType, distanceKm?: number | null): { swim?: number; bike?: number; run?: number } {
  const known = KM[t];
  if (known) return known;
  const k = goalTimeKind(t);
  const d = distanceKm && distanceKm > 0 ? distanceKm : undefined;
  return k === 'run' ? { run: d } : k === 'bike' ? { bike: d } : {};
}

/** Riegel: a time over d1 km scaled to d2 km. */
export const riegel = (sec: number, d1: number, d2: number) => sec * Math.pow(d2 / d1, RIEGEL);

/** Predicted open race time over km from threshold speed (≈ a one-hour race). */
export function predictRunSec(thresholdMps: number, km: number): number {
  const kmInHour = (thresholdMps * 3600) / 1000;
  return riegel(3600, kmInHour, km);
}

/** The threshold speed (m/s) that predicts goalSec over km. */
export function thresholdForRun(goalSec: number, km: number): number {
  // invert predictRunSec: km = kmInHour × (goal/3600)^(1/1.06)
  const kmInHour = km / Math.pow(goalSec / 3600, 1 / RIEGEL);
  return (kmInHour * 1000) / 3600;
}

/** Predicted swim time over km from CSS (≈ 1500 m race pace). */
export function predictSwimSec(cssMps: number, km: number): number {
  return riegel(1500 / cssMps, 1.5, km);
}

/** "1:02:03" or "48:10". */
export function fmtClock(sec: number | null | undefined): string {
  if (sec == null || !isFinite(sec)) return '';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** Parse "1:02:03", "48:10" (min:sec), "2h30", "2h 30m" or "90" (minutes) to seconds. */
export function parseClock(s: string): number | null {
  const t = s.trim().toLowerCase();
  if (!t) return null;
  let m = t.match(/^(\d{1,3}):(\d{2}):(\d{2})$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  m = t.match(/^(\d{1,3}):(\d{2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(\d{1,2})\s*h\s*(?:(\d{1,2})\s*m?(?:in)?)?$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2] ?? 0) * 60;
  m = t.match(/^(\d{1,3})\s*m?(?:in)?$/);
  if (m) return Number(m[1]) * 60;
  return null;
}

const kmh = (km: number, sec: number) => (km / sec) * 3600;
const paceText = (leg: Leg, km: number, sec: number) => (leg === 'bike' ? `${kmh(km, sec).toFixed(1)} km/h` : `${formatPace((km * 1000) / sec, leg)}${leg === 'swim' ? '/100 m' : '/km'}`);

export interface LegCheck {
  leg: Leg;
  km: number | null;
  goalSec: number | null;
  /** goal pace (run/swim) or speed (bike) */
  goalPace: string | null;
  predictedSec: number | null;
  predictedPace: string | null;
  status: GoalStatus;
  /** one line on this leg */
  line: string;
}

export interface GoalCheck {
  kind: 'run' | 'bike' | 'tri';
  /** how much faster you need to get (fraction of time, worst leg with a goal and a prediction; < 0 = ahead) */
  gap: number | null;
  /** predicted time of the legs we can predict (run, or tri swim + run), for tracking progress */
  predictedSum: number | null;
  /** improvement needed per week to reach the goal by race day (fraction) */
  neededPerWeek: number | null;
  /** how fast your predicted time has been improving per week (fraction), from the saved predictions */
  progress: Progress | null;
  totalSec: number | null;
  /** the splits add up to this (tri, when swim, bike and run are all set) */
  splitsTotal: number | null;
  status: GoalStatus;
  headline: string;
  legs: LegCheck[];
  notes: string[];
  weeks: number | null;
}

export interface GoalCheckInput {
  goal: GoalSettings;
  runThresholdMps: number | null;
  swimCssMps: number | null;
  activities: Activity[];
  asOf: ISODate;
}

function statusFor(gap: number): GoalStatus {
  return gap <= 0 ? 'on_track' : gap <= 0.03 ? 'close' : 'behind';
}

/** How realistic a gap is in the time left (fractional speed gain needed per week). */
function realism(gap: number, weeks: number | null): string {
  if (gap <= 0) return '';
  if (weeks == null || weeks <= 0) return '';
  const perWeek = gap / weeks;
  if (perWeek <= 0.004) return `realistic in ${weeks} weeks with consistent training`;
  if (perWeek <= 0.008) return `ambitious for ${weeks} weeks`;
  return `very ambitious for ${weeks} weeks`;
}

/** Fastest average speed (km/h) of a ride lasting at least minSec in the last 8 weeks, for reference. */
export function fastestRide(activities: Activity[], asOf: ISODate, minSec: number): { kmh: number; date: ISODate; sec: number } | null {
  let best: { kmh: number; date: ISODate; sec: number } | null = null;
  for (const a of activities) {
    if (!a.isRide || /virtual/i.test(a.type) || !a.distanceM || a.movingSec < minSec) continue;
    const age = diffDays(asOf, a.date);
    if (age < 0 || age > 56) continue;
    const v = kmh(a.distanceM / 1000, a.movingSec);
    if (v > 60) continue; // bad data
    if (!best || v > best.kmh) best = { kmh: v, date: a.date, sec: a.movingSec };
  }
  return best;
}

function runLeg(t: EventType, km: number, goalSec: number | null, thr: number | null, weeks: number | null, tri: boolean): LegCheck {
  const factor = tri ? (TRI_RUN_FACTOR[t] ?? 1) : 1;
  const predictedSec = thr ? predictRunSec(thr, km) * factor : null;
  const base: LegCheck = {
    leg: 'run', km, goalSec,
    goalPace: goalSec ? paceText('run', km, goalSec) : null,
    predictedSec,
    predictedPace: predictedSec ? paceText('run', km, predictedSec) : null,
    status: 'unknown', line: '',
  };
  if (!thr) {
    base.line = goalSec ? `Goal pace ${base.goalPace}. Set your threshold run pace (Settings → Your sport) to see if you're on track.` : '';
    return base;
  }
  if (!goalSec) {
    base.line = `Your current fitness predicts about ${fmtClock(predictedSec)} (${base.predictedPace})${tri ? ' off the bike' : ''}.`;
    return base;
  }
  const gap = predictedSec! / goalSec - 1;
  base.status = statusFor(gap);
  const needThr = thresholdForRun(goalSec / factor, km);
  if (gap <= 0) base.line = `On track: your threshold pace predicts ${fmtClock(predictedSec)}${tri ? ' off the bike' : ''}, ${fmtClock(goalSec - predictedSec!)} inside your goal (${base.goalPace}).`;
  else {
    const r = realism(gap, weeks);
    base.line = `Predicted ${fmtClock(predictedSec)} vs goal ${fmtClock(goalSec)} (${base.goalPace}). The goal needs a threshold pace of about ${formatPace(needThr, 'run')}/km (now ${formatPace(thr, 'run')}/km)${r ? `: ${r}` : ''}.`;
  }
  return base;
}

function swimLeg(km: number, goalSec: number | null, css: number | null, weeks: number | null): LegCheck {
  const predictedSec = css ? predictSwimSec(css, km) : null;
  const base: LegCheck = {
    leg: 'swim', km, goalSec,
    goalPace: goalSec ? paceText('swim', km, goalSec) : null,
    predictedSec,
    predictedPace: predictedSec ? paceText('swim', km, predictedSec) : null,
    status: 'unknown', line: '',
  };
  if (!css) {
    base.line = goalSec ? `Goal pace ${base.goalPace}. Set your swim CSS (Settings → Your sport) to see if you're on track.` : '';
    return base;
  }
  if (!goalSec) {
    base.line = `Your CSS predicts about ${fmtClock(predictedSec)} (${base.predictedPace}) in the pool; open water with a wetsuit is often similar.`;
    return base;
  }
  const gap = predictedSec! / goalSec - 1;
  base.status = statusFor(gap);
  const r = realism(gap, weeks);
  base.line = gap <= 0 ? `On track: your CSS predicts ${fmtClock(predictedSec)} (${base.predictedPace}).` : `Predicted ${fmtClock(predictedSec)} vs goal ${fmtClock(goalSec)} (${base.goalPace})${r ? `: ${r}` : ''}.`;
  return base;
}

function bikeLeg(km: number | null, goalSec: number | null, activities: Activity[], asOf: ISODate, label: string | null): LegCheck {
  const base: LegCheck = { leg: 'bike', km, goalSec, goalPace: km && goalSec ? paceText('bike', km, goalSec) : null, predictedSec: null, predictedPace: null, status: 'unknown', line: '' };
  if (!goalSec) return base;
  const ref = fastestRide(activities, asOf, goalSec * 0.6);
  const refTxt = ref ? ` Your fastest outdoor ride of ${fmtMinutes(Math.round(ref.sec / 60))}+ in the last 8 weeks averaged ${ref.kmh.toFixed(1)} km/h (training rides are usually slower than racing).` : '';
  const caveat = ' Course, wind and drafting matter as much as fitness on the bike.';
  base.line = label
    ? `${label} about ${fmtClock(goalSec)}${km ? ` (${base.goalPace} for ${km} km)` : ''}.${caveat}${refTxt}`
    : km
      ? `Goal ${fmtClock(goalSec)} for ${km} km needs ${base.goalPace} on average.${caveat}${refTxt}`
      : `Goal ${fmtClock(goalSec)}. Add the distance to see the average speed it needs.`;
  return base;
}

/** Check a goal time against current fitness. null when there's no goal time for this event. */
export function checkGoalTime(inp: GoalCheckInput): GoalCheck | null {
  const g = inp.goal;
  const t = g.eventType;
  const kind = goalTimeKind(t);
  const gt: GoalTime = g.goalTime ?? {};
  if (!kind) return null;
  const sp = gt.splits ?? {};
  const hasSplit = kind === 'tri' && [sp.swim, sp.bike, sp.run].some((x) => x);
  if (!gt.totalSec && !hasSplit) return null;
  const weeks = g.eventDate ? Math.max(0, Math.floor(diffDays(g.eventDate, inp.asOf) / 7)) : null;
  const dist = legDistances(t, gt.distanceKm);
  const legs: LegCheck[] = [];
  const notes: string[] = [];
  let splitsTotal: number | null = null;
  let totalSec = gt.totalSec ?? null;

  if (kind === 'run') {
    if (!dist.run) {
      legs.push({ leg: 'run', km: null, goalSec: totalSec, goalPace: null, predictedSec: null, predictedPace: null, status: 'unknown', line: 'Add the race distance to get a goal pace and a prediction.' });
    } else legs.push(runLeg(t, dist.run, totalSec, inp.runThresholdMps, weeks, false));
  } else if (kind === 'bike') {
    legs.push(bikeLeg(dist.bike ?? null, totalSec, inp.activities, inp.asOf, null));
  } else {
    const trans = (sp.t1 ?? 0) + (sp.t2 ?? 0);
    const transOrTypical = sp.t1 != null || sp.t2 != null ? trans : (TRI_TRANSITIONS[t] ?? 0);
    if (sp.swim && sp.bike && sp.run) {
      splitsTotal = sp.swim + sp.bike + sp.run + trans;
      if (!totalSec) totalSec = splitsTotal;
      else if (Math.abs(splitsTotal - totalSec) > 60) notes.push(`Your splits add up to ${fmtClock(splitsTotal)}, not ${fmtClock(totalSec)}.`);
    }
    const swim = dist.swim ? swimLeg(dist.swim, sp.swim ?? null, inp.swimCssMps, weeks) : null;
    const run = dist.run ? runLeg(t, dist.run, sp.run ?? null, inp.runThresholdMps, weeks, true) : null;
    let bikeGoal = sp.bike ?? null;
    let bikeLabel: string | null = sp.bike ? 'Bike split goal:' : null;
    // Total only: the bike split that's left once your predicted swim and run are taken out
    if (!bikeGoal && totalSec && swim?.predictedSec && run?.predictedSec && !sp.swim && !sp.run) {
      const left = totalSec - swim.predictedSec - run.predictedSec - transOrTypical;
      if (left > 0) {
        bikeGoal = left;
        bikeLabel = `With your predicted swim (${fmtClock(swim.predictedSec)}) and run (${fmtClock(run.predictedSec)}) plus ~${Math.round(transOrTypical / 60)} min of transitions, the bike needs`;
      } else notes.push(`Your predicted swim and run alone come to ${fmtClock(swim.predictedSec + run.predictedSec)}, so ${fmtClock(totalSec)} needs faster swimming or running.`);
    }
    if (!bikeGoal && totalSec && !sp.swim && !sp.run && (!swim?.predictedSec || !run?.predictedSec)) {
      notes.push(`Set your ${!inp.swimCssMps && !inp.runThresholdMps ? 'swim CSS and threshold run pace' : !inp.swimCssMps ? 'swim CSS' : 'threshold run pace'} (Settings → Your sport) to see predicted splits and the bike split ${fmtClock(totalSec)} needs, or set your own splits.`);
    }
    if (swim) legs.push(swim);
    legs.push(bikeLeg(dist.bike ?? null, bikeGoal, inp.activities, inp.asOf, bikeLabel));
    if (run) legs.push(run);
  }

  const known = legs.filter((l) => l.status !== 'unknown');
  const order: GoalStatus[] = ['on_track', 'close', 'behind'];
  const status: GoalStatus = known.length ? known.reduce<GoalStatus>((w, l) => (order.indexOf(l.status) > order.indexOf(w) ? l.status : w), 'on_track') : 'unknown';
  const label = kind === 'tri' ? (known.length < legs.length && known.length ? 'swim and run' : '') : '';
  const headline =
    status === 'on_track' ? `On track${label ? ` (${label})` : ''}` :
    status === 'close' ? `Close${label ? ` (${label})` : ''}: a little to find` :
    status === 'behind' ? `Behind${label ? ` (${label})` : ''}: the goal needs more fitness than you have now` :
    kind === 'bike' ? 'Goal set' : 'Not enough data to check yet';
  const gaps = legs.filter((l) => l.goalSec && l.predictedSec).map((l) => l.predictedSec! / l.goalSec! - 1);
  const gap = gaps.length ? Math.max(...gaps) : null;
  const preds = legs.filter((l) => l.leg !== 'bike' && l.predictedSec);
  const predictedSum = preds.length ? Math.round(preds.reduce((t, l) => t + l.predictedSec!, 0)) : null;
  const neededPerWeek = gap != null && gap > 0 && weeks ? gap / Math.max(1, weeks) : gap != null && gap <= 0 ? 0 : null;
  const progress = progressRate(g.goalLog?.event === t ? g.goalLog.points : [], inp.asOf);
  if (progress && neededPerWeek != null && neededPerWeek > 0) {
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    notes.push(
      progress.perWeek >= neededPerWeek
        ? `Improving fast enough: your predicted time has dropped ${fmtClock(progress.deltaSec)} in ${progress.weeks} weeks (≈${pct(progress.perWeek)} a week; the goal needs ${pct(neededPerWeek)}).`
        : `Improving more slowly than the goal needs: ${progress.deltaSec > 0 ? `${fmtClock(progress.deltaSec)} faster` : 'no faster'} in ${progress.weeks} weeks (≈${pct(Math.max(0, progress.perWeek))} a week; the goal needs ${pct(neededPerWeek)}).`,
    );
  } else if (progress && progress.deltaSec > 0) notes.push(`Your predicted time has dropped ${fmtClock(progress.deltaSec)} in the last ${progress.weeks} weeks.`);
  return { kind, totalSec, splitsTotal, status, headline, legs, notes, weeks, gap, predictedSum, neededPerWeek, progress };
}

export interface Progress {
  /** fractional speed gain per week (time ratio); negative = getting slower */
  perWeek: number;
  weeks: number;
  /** seconds faster now than at the start of the window */
  deltaSec: number;
}

/** How fast your predicted time has been improving, from saved predictions over the last ~8 weeks (needs 3+ weeks). */
export function progressRate(points: { date: ISODate; sec: number }[], asOf: ISODate): Progress | null {
  const recent = points.filter((p) => diffDays(asOf, p.date) <= 63 && diffDays(asOf, p.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
  if (recent.length < 2) return null;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const weeks = Math.round(diffDays(last.date, first.date) / 7);
  if (weeks < 3) return null;
  return { perWeek: (first.sec / last.sec - 1) / weeks, weeks, deltaSec: Math.round(first.sec - last.sec) };
}

/** Add this week's predicted time to the log (at most one point every 6 days; restarts when the event changes). */
export function logPrediction(log: GoalSettings['goalLog'], event: EventType, sec: number, asOf: ISODate): GoalSettings['goalLog'] | null {
  const pts = log?.event === event ? log.points : [];
  const last = pts[pts.length - 1];
  if (last && diffDays(asOf, last.date) < 6) return null;
  return { event, points: [...pts.filter((p) => diffDays(asOf, p.date) <= 120), { date: asOf, sec: Math.round(sec) }] };
}

/**
 * Race pace for running workouts, as % of threshold speed: your goal pace when it's within reach,
 * otherwise a step toward it from what your fitness supports now (+3%), so race-pace reps stay
 * hard but doable and move toward the goal as your threshold improves.
 */
export function goalRacePace(goal: GoalSettings, thrMps: number | null): { pct: number; pace: string; note: string } | null {
  if (!thrMps) return null;
  const t = goal.eventType;
  const kind = goalTimeKind(t);
  if (kind !== 'run' && kind !== 'tri') return null;
  const gt = goal.goalTime ?? {};
  const km = legDistances(t, gt.distanceKm).run;
  const goalSec = kind === 'run' ? gt.totalSec : gt.splits?.run;
  if (!km || !goalSec) return null;
  const factor = kind === 'tri' ? (TRI_RUN_FACTOR[t] ?? 1) : 1;
  const goalMps = (km * 1000) / goalSec;
  const predMps = (km * 1000) / (predictRunSec(thrMps, km) * factor);
  const target = Math.min(goalMps, predMps * 1.03);
  const pct = Math.round(Math.max(70, Math.min(125, (target / thrMps) * 100)));
  const pace = `${formatPace(target, 'run')}/km`;
  const note = target < goalMps - 0.005 ? `Race-pace reps at ${pace}: a step toward your goal pace (${formatPace(goalMps, 'run')}/km) that moves up as your fitness does.` : `Race-pace reps at your goal pace, ${pace}.`;
  return { pct, pace, note };
}
