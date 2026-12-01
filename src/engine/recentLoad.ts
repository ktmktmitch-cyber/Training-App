// Recent load → readiness. HRV and resting HR often lag a hard day (and a heavy lift barely moves
// them), so the score also reflects what you did in the last 48 h:
//  * hard interval sessions: glycogen and neuromuscular recovery take ~24-48 h after high-intensity
//    work (e.g. Hickson; Stephens et al. on HIIT recovery), so the day after is a worse day for quality;
//  * very big days relative to your fitness (TSS ≥ ~1.4-2 × CTL);
//  * lifting: soreness/strength loss after heavy or eccentric lower-body work peaks 24-72 h later
//    (DOMS); upper-body lifting matters little for riding.
// Yesterday counts fully, the day before half. The total is capped so the data-based markers still lead.
import { addDays } from './dates';
import type { Activity, ISODate } from './types';

const LEG = /squat|deadlift|\brdl\b|romanian|lunge|split squat|leg press|step[- ]?up|hip thrust|glute|hamstring|leg curl|leg extension|calf|box jump|jump|bulgarian|good morning|kettlebell swing|clean|snatch/i;

export interface RecentLoad {
  points: number;
  /** one line per day that counted */
  reasons: string[];
}

function dayLoad(acts: Activity[], ctl: number | null): { pts: number; why: string[] } {
  const why: string[] = [];
  let pts = 0;
  const endurance = acts.filter((a) => !a.isStrength);
  const tss = endurance.reduce((s, a) => s + (a.tss ?? 0), 0);
  let hard = 0;
  for (const a of endurance) {
    const z5 = a.powerZoneSecs ? a.powerZoneSecs.slice(4).reduce((s, x) => s + x, 0) : 0;
    const ifa = a.intensity ?? 0;
    const t = a.tss ?? 0;
    const level = (ifa >= 0.95 && t >= 70) || z5 >= 900 ? 2 : (ifa >= 0.85 && t >= 45) || z5 >= 360 ? 1 : 0;
    if (level > hard) hard = level;
  }
  if (hard === 2) {
    pts += 12;
    why.push('a very hard session');
  } else if (hard === 1) {
    pts += 8;
    why.push('a hard interval session');
  }
  if (ctl && ctl >= 15 && tss >= 2 * ctl && hard < 2) {
    pts += hard ? 4 : 8;
    why.push(`a very big day (${Math.round(tss)} TSS)`);
  } else if (ctl && ctl >= 15 && tss >= 1.4 * ctl && !hard) {
    pts += 4;
    why.push(`a long day (${Math.round(tss)} TSS)`);
  }
  const lifts = acts.filter((a) => a.isStrength);
  if (lifts.length) {
    const detailed = lifts.filter((a) => a.lifts?.exercises.length);
    const legSets = detailed.reduce((s, a) => s + a.lifts!.exercises.filter((e) => LEG.test(e.title)).reduce((x, e) => x + e.sets, 0), 0);
    if (detailed.length === lifts.length) {
      if (legSets >= 6) {
        pts += 6;
        why.push('a leg day');
      } else if (legSets > 0) {
        pts += 3;
        why.push('some leg work in the gym');
      } else {
        pts += 1;
        why.push('an upper-body lift');
      }
    } else {
      pts += 4;
      why.push('a strength session');
    }
  }
  return { pts, why };
}

/** Readiness points to take off for the last 48 h of training (0-15). */
export function recentLoad(activities: Activity[], asOf: ISODate, ctl: number | null): RecentLoad {
  const reasons: string[] = [];
  let points = 0;
  for (const [ago, weight, label] of [
    [1, 1, 'Yesterday'],
    [2, 0.5, 'Two days ago'],
  ] as const) {
    const d = addDays(asOf, -ago);
    const r = dayLoad(
      activities.filter((a) => a.date === d),
      ctl,
    );
    if (!r.pts) continue;
    points += r.pts * weight;
    reasons.push(`${label}: ${r.why.join(' + ')}`);
  }
  return { points: Math.min(15, Math.round(points)), reasons };
}
