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

/**
 * Steps from an intervals.icu-style text description ("Warmup\n- Warm-up 10m ramp 50-72%\n\nIntervals 3x\n- Work 4m 100%
 * - Recovery 2m 50-55%"), for calendar workouts whose structured steps aren't available.
 */
export function parseIcuDescription(desc: string | null | undefined): Block[] | null {
  if (!desc) return null;
  const out: Block[] = [];
  let header: { name: string; reps: number } | null = null;
  let cur: Block | null = null;
  const dur = (t: string) => {
    const m = t.match(/(?:^|\s)(?:(\d+)h)?(?:(\d+)m(?!\w))?(?:(\d+)s)?(?=\s|$)/);
    if (!m || (!m[1] && !m[2] && !m[3])) return null;
    return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  };
  for (const raw of desc.split('\n')) {
    const line = raw.trim();
    if (!line) {
      cur = null;
      header = null;
      continue;
    }
    const step = line.match(/^-\s+(.*)$/);
    if (!step) {
      const rep = line.match(/^(.*?)\s*(\d+)x$/i);
      header = rep ? { name: rep[1] || 'Set', reps: Number(rep[2]) } : { name: line, reps: 1 };
      cur = null;
      continue;
    }
    const body = step[1];
    const secs = dur(body);
    const pct = body.match(/(\d{2,3})(?:-(\d{2,3}))?%/);
    if (!secs || !pct) continue;
    const label = body.slice(0, body.search(/(?:^|\s)\d+[hms]/)).trim() || undefined;
    const s: Step = { durationSec: secs, low: Number(pct[1]), high: Number(pct[2] ?? pct[1]), ramp: /\bramp\b/.test(body), label };
    if (!cur) {
      cur = { name: header?.name, reps: header?.reps ?? 1, steps: [] };
      out.push(cur);
    }
    cur.steps.push(s);
    if ((header?.reps ?? 1) === 1) cur = null; // single steps under a plain header are separate blocks
  }
  return out.length ? out : null;
}
