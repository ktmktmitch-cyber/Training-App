import { addDays } from './dates';
import type { PlanSnapshot } from './compliance';
import { ewma } from './stats';
import type { Activity, ISODate, PlannedDay } from './types';

export interface LoadStart {
  ctl: number;
  atl: number;
  /** the first day to add load for (values are the evening before) */
  from: ISODate;
  /** load already done on this day (it counts as the larger of done and planned) */
  today?: { date: ISODate; load: number };
}

export interface WeekTotals {
  /** done + still planned, for the whole Mon–Sun week */
  tss: number;
  minutes: number;
  /** done so far (days before today, and today once you've trained) */
  doneTss: number;
  doneMinutes: number;
  /** done minus what was planned for those days (null when nothing was planned to compare with) */
  vsPlanTss: number | null;
  /** fitness / fatigue / form at the end of Sunday, and where fitness starts from */
  end: { ctl: number; atl: number; tsb: number } | null;
  startCtl: number | null;
}

const planTss = (d?: PlannedDay) => (d ? (d.ride?.tss ?? 0) + (d.extras ?? []).reduce((a, x) => a + x.tss, 0) : 0);
const planMin = (d?: PlannedDay) => (d ? (d.ride?.durationMin ?? 0) + (d.extras ?? []).reduce((a, x) => a + x.durationMin, 0) : 0);

/**
 * A Mon–Sun week's totals: what you did on the days gone (and today once done), the plan for the rest,
 * and fitness/fatigue/form at the end of Sunday. Rides and other training count; lifting doesn't.
 */
export function weekTotals(args: { monday: ISODate; asOf: ISODate; activities: Activity[]; days: PlannedDay[]; snapshots: Record<ISODate, PlanSnapshot>; start?: LoadStart }): WeekTotals {
  const { monday, asOf, activities, days, snapshots, start } = args;
  const sunday = addDays(monday, 6);
  const plan = (d: ISODate) => days.find((x) => x.date === d);
  const done = (d: ISODate) => {
    const xs = activities.filter((a) => a.date === d && !a.isStrength);
    return { tss: xs.reduce((t, a) => t + (a.tss ?? 0), 0), min: xs.reduce((t, a) => t + a.movingSec / 60, 0), any: xs.length > 0 };
  };
  let tss = 0;
  let minutes = 0;
  let doneTss = 0;
  let doneMinutes = 0;
  let planned = 0;
  let compared = false;
  for (let d = monday; d <= sunday; d = addDays(d, 1)) {
    const x = done(d);
    if (d < asOf || (d === asOf && x.any)) {
      tss += x.tss;
      minutes += x.min;
      doneTss += x.tss;
      doneMinutes += x.min;
      const was = d < asOf ? snapshots[d]?.tss : planTss(plan(d));
      if (was != null) {
        planned += was;
        compared = true;
      }
      // today: whichever is more of what's done and what's still planned
      if (d === asOf && planTss(plan(d)) > x.tss) {
        tss += planTss(plan(d)) - x.tss;
        minutes += Math.max(0, planMin(plan(d)) - x.min);
      }
    } else {
      tss += planTss(plan(d));
      minutes += planMin(plan(d));
    }
  }
  let end: WeekTotals['end'] = null;
  if (start) {
    let c = start.ctl;
    let a = start.atl;
    for (let d = start.from; d <= sunday; d = addDays(d, 1)) {
      const p = planTss(plan(d));
      const l = start.today?.date === d ? Math.max(start.today.load, p) : d < asOf ? done(d).tss : p;
      c = ewma(c, l, 42);
      a = ewma(a, l, 7);
    }
    end = { ctl: c, atl: a, tsb: c - a };
  }
  return {
    tss: Math.round(tss),
    minutes: Math.round(minutes),
    doneTss: Math.round(doneTss),
    doneMinutes: Math.round(doneMinutes),
    vsPlanTss: compared ? Math.round(doneTss - planned) : null,
    end,
    startCtl: start ? start.ctl : null,
  };
}
