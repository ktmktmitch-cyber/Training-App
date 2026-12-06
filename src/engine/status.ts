// Training Status: one label summarising whether your recent training is working. It is the same
// calculation as the team leaderboard's training state (see teamState.ts), from your own live data.
import { addDays, diffDays } from './dates';
import { round } from './stats';
import { computeTrainingState, STATE_META, type StateResult, type TeamStateKey } from './teamState';
import type { Activity, ISODate, Readiness, Wellness } from './types';

export type StatusKey = TeamStateKey;

export interface TrainingStatus {
  key: StatusKey;
  label: string;
  detail: string;
  tone: 'good' | 'neutral' | 'warn' | 'bad';
  ctlDelta28: number | null;
  eftpDelta28: number | null;
  /** the full state (badge symbol, basis…) as the leaderboard shows it */
  state: StateResult;
}

const TONE4 = { good: 'good', info: 'neutral', neutral: 'neutral', warn: 'warn', serious: 'bad', bad: 'bad' } as const;

export function toStatus(state: StateResult): TrainingStatus {
  return {
    key: state.key,
    label: state.label,
    detail: state.why,
    tone: TONE4[STATE_META[state.key].tone],
    ctlDelta28: state.ctlChange28 != null ? round(state.ctlChange28, 1) : null,
    eftpDelta28: state.eftpDelta28,
    state,
  };
}

const countsAsTraining = (a: Activity) => a.movingSec > 0 || (a.tss ?? 0) > 0;

export function trainingStatus(
  wellness: Wellness[],
  readiness: Readiness,
  asOf: ISODate,
  perf?: { verdict: 'improving' | 'stable' | 'declining' | 'unknown'; summary?: string } | null,
  activities: Activity[] = [],
): TrainingStatus {
  const upTo = wellness.filter((w) => diffDays(asOf, w.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
  const series = upTo.filter((w) => w.ctl != null && w.atl != null).map((w) => ({ date: w.date, ctl: w.ctl as number, atl: w.atl as number }));
  const done = activities.filter((a) => countsAsTraining(a) && a.date <= asOf).map((a) => a.date).sort();
  // eFTP change over 4 weeks (intervals.icu's estimate, from wellness)
  const eNow = [...upTo].reverse().find((w) => w.eftp)?.eftp ?? null;
  const ePrev = [...upTo].reverse().find((w) => w.eftp && w.date <= addDays(asOf, -28))?.eftp ?? null;
  const eftpDelta28 = eNow && ePrev ? round(((eNow - ePrev) / ePrev) * 100, 1) : null;
  const hours28 = activities.filter((a) => countsAsTraining(a) && diffDays(asOf, a.date) < 28 && diffDays(asOf, a.date) >= 0).reduce((t, a) => t + a.movingSec, 0) / 3600;
  const state = computeTrainingState({
    asOf,
    series,
    lastActivity: done[done.length - 1] ?? null,
    hours28,
    eftpDelta28,
    hrvLow: readiness.flags.some((f) => f.id === 'hrv-low' || f.id === 'hrv-below'),
    perf: perf?.verdict ?? null,
    hasPower: eNow != null || activities.some((a) => a.normalizedPower),
  });
  return toStatus(state);
}

/** intervals.icu-style form (TSB) zones. */
export const FORM_ZONES = [
  { from: 25, to: 200, label: 'Transition', tone: 'neutral' as const },
  { from: 5, to: 25, label: 'Fresh', tone: 'good' as const },
  { from: -10, to: 5, label: 'Grey zone', tone: 'neutral' as const },
  { from: -30, to: -10, label: 'Optimal', tone: 'good' as const },
  { from: -200, to: -30, label: 'High risk', tone: 'bad' as const },
];

export function formZone(tsb: number) {
  return FORM_ZONES.find((z) => tsb >= z.from && tsb < z.to) ?? FORM_ZONES[2];
}
