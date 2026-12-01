// intervals.icu's structured workout (workout_doc) → blocks. Used to show and review workouts that
// arrive on your calendar from elsewhere (coach sends, TrainerRoad, …).
import type { Block, Step } from './types';

export interface RawDocStep {
  duration?: number;
  reps?: number;
  steps?: RawDocStep[];
  ramp?: boolean;
  warmup?: boolean;
  cooldown?: boolean;
  text?: string;
  power?: { start?: number; end?: number; value?: number; units?: string };
  cadence?: { start?: number; end?: number; value?: number; units?: string };
}

/** intervals.icu's structured workout → our blocks (% FTP). Watts are converted with the given FTP; steps
 * without a power target (HR / pace / free) keep their duration with an open target. */
export function parseWorkoutDoc(raw: unknown, ftp: number | null): Block[] | null {
  const steps = (raw as { steps?: RawDocStep[] } | null)?.steps;
  if (!steps?.length) return null;
  const pct = (v: number | undefined, units: string | undefined) => (v == null ? null : units === 'w' || units === 'watts' ? (ftp ? (v / ftp) * 100 : null) : units === '%ftp' || !units ? v : null);
  const toStep = (s: RawDocStep): Step | null => {
    if (!s.duration) return null;
    const p = s.power;
    const lo = pct(p?.start ?? p?.value, p?.units);
    const hi = pct(p?.end ?? p?.value, p?.units);
    const c = s.cadence;
    const cad = c ? (c.start != null && c.end != null ? `${c.start}-${c.end}rpm` : c.value != null ? `${c.value}rpm` : undefined) : undefined;
    return { durationSec: s.duration, low: Math.round(lo ?? 0), high: Math.round(hi ?? lo ?? 0), ramp: !!s.ramp, cadence: cad, label: s.text || (s.warmup ? 'Warm-up' : s.cooldown ? 'Cool-down' : lo == null ? 'Free' : undefined) };
  };
  const out: Block[] = [];
  for (const s of steps) {
    if (s.steps?.length) {
      const inner = s.steps.map(toStep).filter((x): x is Step => !!x);
      if (inner.length) out.push({ name: s.text?.replace(/\s*\d+x$/i, '') || 'Set', reps: Math.max(1, s.reps ?? 1), steps: inner });
    } else {
      const st = toStep(s);
      if (st) out.push({ name: s.warmup ? 'Warmup' : s.cooldown ? 'Cooldown' : undefined, reps: 1, steps: [st] });
    }
  }
  return out.length ? out : null;
}
