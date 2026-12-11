// What a rider actually did, as a workout: "2×20 min Tempo", "5×4 min VO2max + 3 sprints", "2h45 Endurance".
//
// Sources, best first:
//  1. Laps / intervals from intervals.icu (/activity/{id}/intervals) — used when they look like a real
//     structured workout: not auto-laps (every lap the same length with no change in power) and at least
//     one lap is steady (low within-lap variability) at a work intensity.
//  2. The power stream, segmented by intensity (when laps are missing or meaningless).
//  3. The activity summary alone (intervals.icu's interval summary + time in zones) — no extra requests,
//     used for calendar cells and riders whose details haven't been loaded.
// intervals.icu labels every lap "WORK" (warm-up and cool-down too), so segments are classified here
// from their power relative to FTP, then repeats are grouped into sets.
import type { Activity } from './types';

export interface Seg {
  secs: number;
  watts: number | null;
  /** within-segment variability (intervals.icu w5s_variability), if known */
  variability?: number | null;
  hr?: number | null;
}

export interface EffortSet {
  reps: number;
  secs: number;
  watts: number;
  pct: number;
  zone: string;
  label: string;
  /** short kicks inside each rep (micro-surges: e.g. 10 s hard every minute of a sweet spot block) */
  surges?: number;
}

export interface Detected {
  /** short name for calendar cells, e.g. "2×20 min Tempo" */
  name: string;
  kind: 'intervals' | 'endurance' | 'recovery' | 'variable' | 'sprints' | 'other';
  sets: EffortSet[];
  source: 'laps' | 'stream' | 'summary' | 'none';
  /** one line on how it was worked out */
  basis: string;
}

const ZONES: [number, string, string][] = [
  [55, 'Z1', 'Recovery'],
  [76, 'Z2', 'Endurance'],
  [88, 'Z3', 'Tempo'],
  [95, 'SS', 'Sweet spot'],
  [106, 'Z4', 'Threshold'],
  [121, 'Z5', 'VO2max'],
  [151, 'Z6', 'Anaerobic'],
  [Infinity, 'Z7', 'Sprint'],
];
export function zoneOf(pct: number): { zone: string; label: string } {
  const z = ZONES.find(([hi]) => pct < hi)!;
  return { zone: z[1], label: z[2] };
}

/** 19m43s → "20 min", 4m02s → "4 min", 1m30 → "90 s", 22 s → "20 s" */
export function fmtEffort(secs: number): string {
  if (secs >= 90 * 60) {
    const m = Math.round(secs / 300) * 5;
    return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  }
  if (secs >= 5 * 60) return `${Math.round(secs / 60)} min`;
  if (secs >= 120) return `${Math.round(secs / 30) / 2} min`.replace('.5 min', '½ min');
  if (secs >= 60) return `${Math.round(secs / 15) * 15} s`;
  return `${Math.max(5, Math.round(secs / 5) * 5)} s`;
}

/** Is this segment a work effort (not warm-up, recovery or steady endurance)? */
function isWork(s: Seg, ftp: number): boolean {
  if (!s.watts || !ftp) return false;
  const pct = (s.watts / ftp) * 100;
  return (pct >= 76 && s.secs >= 6 * 60) || (pct >= 88 && s.secs >= 120) || (pct >= 105 && s.secs >= 30) || (pct >= 140 && s.secs >= 8);
}

const similar = (a: { secs: number; pct: number }, b: { secs: number; pct: number }) =>
  Math.abs(a.secs - b.secs) <= Math.max(20, 0.2 * Math.max(a.secs, b.secs)) && Math.abs(a.pct - b.pct) <= Math.max(8, 0.08 * a.pct);

/**
 * Blocks of micro-surges (e.g. 50 s at sweet spot + a 10 s kick, repeated) arrive as many short pieces:
 * a run of short pieces that never drops to easy riding, lasts 5+ min and has 2+ kicks becomes one effort
 * at the block's average intensity, with its kicks counted.
 */
export function collapseSurges(segs: Seg[], ftp: number): (Seg & { surges?: number })[] {
  const pct = (s: Seg) => ((s.watts ?? 0) / ftp) * 100;
  const out: (Seg & { surges?: number })[] = [];
  let run: Seg[] = [];
  const flush = () => {
    const total = run.reduce((t, x) => t + x.secs, 0);
    const kicks = run.filter((x) => pct(x) >= 105 && x.secs < 30);
    if (total >= 300 && kicks.length >= 2 && kicks.length < run.length) {
      out.push({ secs: total, watts: Math.round(run.reduce((t, x) => t + (x.watts ?? 0) * x.secs, 0) / total), surges: kicks.length });
    } else out.push(...run);
    run = [];
  };
  for (const sg of segs) {
    if (sg.watts && sg.secs < 90 && pct(sg) >= 70) run.push(sg);
    else {
      flush();
      out.push(sg);
    }
  }
  flush();
  return out;
}

/** Work segments → sets of similar repeats, in order ("2×20 min Z3", then "3×15 s Z7"). Pass ordered = false for an unordered list (no micro-surge blocks). */
export function groupSets(segs: Seg[], ftp: number, ordered = true): EffortSet[] {
  const work = (ordered && ftp ? collapseSurges(segs, ftp) : segs)
    .filter((s) => isWork(s, ftp))
    .map((s) => ({ secs: s.secs, watts: s.watts as number, pct: ((s.watts as number) / ftp) * 100, surges: (s as { surges?: number }).surges }));
  const sets: { items: typeof work }[] = [];
  for (const w of work) {
    const cur = sets[sets.length - 1];
    if (cur && similar(cur.items[0], w)) cur.items.push(w);
    else sets.push({ items: [w] });
  }
  // a repeat of an earlier set type further on (e.g. sprints scattered through a ride) joins it
  const merged: { items: typeof work }[] = [];
  for (const s of sets) {
    const prev = merged.find((m) => s.items[0].secs < 60 && m.items[0].secs < 60 && similar(m.items[0], s.items[0]));
    if (prev) prev.items.push(...s.items);
    else merged.push(s);
  }
  return merged.map(({ items }) => {
    const secs = items.reduce((a, x) => a + x.secs, 0) / items.length;
    const watts = Math.round(items.reduce((a, x) => a + x.watts * x.secs, 0) / items.reduce((a, x) => a + x.secs, 0));
    const pct = Math.round((watts / ftp) * 100);
    const surges = items.reduce((t, x) => t + (x.surges ?? 0), 0);
    return { reps: items.length, secs: Math.round(secs), watts, pct, ...zoneOf(pct), ...(surges ? { surges: Math.round(surges / items.length) } : {}) };
  });
}

function setName(s: EffortSet): string {
  if (s.secs < 60 && s.pct >= 140) return `${s.reps} sprint${s.reps === 1 ? '' : 's'}`;
  return `${s.reps > 1 ? `${s.reps}×` : ''}${fmtEffort(s.secs)} ${s.label}${s.surges ? ' + surges' : ''}`;
}

function fmtDur(sec: number): string {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m} min`;
}

/** Name what was done from work sets + the ride as a whole. */
export function describeEfforts(sets: EffortSet[], a: Pick<Activity, 'movingSec' | 'intensity' | 'vi' | 'type'>, source: Detected['source'], basis: string): Detected {
  const main = sets.filter((s) => !(s.secs < 60 && s.pct >= 140));
  const sprints = sets.filter((s) => s.secs < 60 && s.pct >= 140);
  const sprintN = sprints.reduce((t, s) => t + s.reps, 0);
  const ifv = a.intensity ?? null;
  const dur = fmtDur(a.movingSec);
  // lots of separate efforts that don't repeat, at a high intensity → a race / hard group ride
  const scattered = main.length >= 4 && main.every((s) => s.reps <= 2);
  if ((scattered && (ifv ?? 0) >= 0.8) || ((a.vi ?? 1) >= 1.2 && (ifv ?? 0) >= 0.85)) {
    return { name: `Hard / variable ride ${dur}`, kind: 'variable', sets, source, basis };
  }
  const workSecs = main.reduce((t, x) => t + x.reps * x.secs, 0);
  const structured = main.some((x) => x.reps >= 2) || workSecs >= 0.1 * a.movingSec;
  if (main.length && !structured) {
    const n = main.reduce((t, x) => t + x.reps, 0) + sprintN;
    return { name: `${dur} Endurance + ${n} effort${n === 1 ? '' : 's'}`, kind: 'endurance', sets, source, basis };
  }
  if (main.length) {
    const top = main.slice(0, 2).map(setName).join(' + ');
    const more = main.length > 2 ? ` +${main.length - 2}` : '';
    return { name: `${top}${more}${sprintN ? ` + ${sprintN} sprint${sprintN === 1 ? '' : 's'}` : ''}`, kind: 'intervals', sets, source, basis };
  }
  if (sprintN) return { name: `${dur} Endurance + ${sprintN} sprint${sprintN === 1 ? '' : 's'}`, kind: 'sprints', sets, source, basis };
  if (ifv != null && ifv < 0.56) return { name: `${dur} Recovery`, kind: 'recovery', sets, source, basis };
  return { name: `${dur} Endurance`, kind: 'endurance', sets, source, basis };
}

/** Laps that are really auto-laps (every km/5 km/10 min) or a single lap say nothing about the workout. */
export function lapsLookStructured(laps: Seg[], ftp: number): boolean {
  const real = laps.filter((l) => l.secs >= 5);
  if (real.length < 2 || !ftp) return false;
  const secs = real.map((l) => l.secs);
  const mean = secs.reduce((a, b) => a + b, 0) / secs.length;
  const cvSecs = Math.sqrt(secs.reduce((a, b) => a + (b - mean) ** 2, 0) / secs.length) / mean;
  const w = real.map((l) => l.watts ?? 0);
  const wMean = w.reduce((a, b) => a + b, 0) / w.length;
  const cvW = wMean ? Math.sqrt(w.reduce((a, b) => a + (b - wMean) ** 2, 0) / w.length) / wMean : 0;
  if (real.length >= 4 && cvSecs < 0.12 && cvW < 0.12) return false; // equal laps, no power contrast: auto-laps
  // at least one steady lap at a work intensity
  return real.some((l) => isWork(l, ftp) && (l.variability == null || l.variability <= 0.12)) || collapseSurges(real, ftp).some((l) => 'surges' in l && l.surges);
}

/** Segment a power stream by intensity: 10 s smoothing, bands (easy / tempo / threshold+ / sprint), short blips merged. */
export function segmentStream(watts: number[], ftp: number): Seg[] {
  if (watts.length < 60 || !ftp) return [];
  const sm: number[] = [];
  let acc = 0;
  for (let i = 0; i < watts.length; i++) {
    acc += watts[i] ?? 0;
    if (i >= 10) acc -= watts[i - 10] ?? 0;
    sm.push(acc / Math.min(i + 1, 10));
  }
  const band = (w: number) => {
    const p = (w / ftp) * 100;
    return p >= 140 ? 4 : p >= 100 ? 3 : p >= 88 ? 2 : p >= 76 ? 1 : 0;
  };
  // runs of the same band
  let runs: { band: number; start: number; end: number }[] = [];
  for (let i = 0; i < sm.length; i++) {
    const b = band(sm[i]);
    const r = runs[runs.length - 1];
    if (r && r.band === b) r.end = i + 1;
    else runs.push({ band: b, start: i, end: i + 1 });
  }
  // merge blips (< 20 s, or < 8 s for sprints) into the neighbour they interrupt
  for (let pass = 0; pass < 3; pass++) {
    const out: typeof runs = [];
    for (const r of runs) {
      const len = r.end - r.start;
      const prev = out[out.length - 1];
      if (prev && (len < (r.band === 4 ? 8 : 20) || prev.band === r.band)) prev.end = r.end;
      else out.push({ ...r });
    }
    runs = out;
  }
  // adjacent work bands of one effort (e.g. 100 % sliding to 95 %) become one segment
  const merged: typeof runs = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (prev && prev.band >= 2 && r.band >= 2 && r.band <= 3 && prev.band <= 3) prev.end = r.end;
    else merged.push({ ...r });
  }
  return merged.map((r) => {
    const slice = watts.slice(r.start, r.end);
    return { secs: r.end - r.start, watts: Math.round(slice.reduce((a, b) => a + (b ?? 0), 0) / Math.max(1, slice.length)) };
  });
}

/** From the activity alone (no extra requests): intervals.icu's interval summary + intensity. */
export function detectFromSummary(a: Activity, ftpFallback: number | null): Detected {
  const ftp = a.ftp ?? ftpFallback ?? 0;
  if (a.isStrength) return { name: 'Strength', kind: 'other', sets: [], source: 'none', basis: '' };
  if (!a.isRide || !ftp || !(a.normalizedPower || a.avgPower || a.efforts)) {
    return { name: `${fmtDur(a.movingSec)} ${a.isRide ? 'Ride' : a.type === 'VirtualRun' ? 'Run' : a.type}`, kind: 'other', sets: [], source: 'none', basis: 'No power data.' };
  }
  // team-data rides carry no interval summary or IF: too little to say what the ride was
  if (a.efforts === undefined && a.intensity == null) return { name: `${fmtDur(a.movingSec)} Ride`, kind: 'other', sets: [], source: 'none', basis: 'Only totals available.' };
  const efforts = a.efforts ?? [];
  // micro-surges in the summary: many short steady efforts and about as many short kicks (e.g. 36×50 s + 36×10 s)
  const steady = efforts.find((e) => e.reps >= 5 && e.secs < 90 && e.watts / ftp >= 0.76 && e.watts / ftp < 1.05);
  const kick = efforts.find((e) => e.reps >= 5 && e.secs < 30 && e.watts / ftp >= 1.15 && steady && Math.abs(e.reps - steady.reps) <= Math.max(2, steady.reps * 0.3));
  if (steady && kick) {
    const secs = steady.reps * steady.secs + kick.reps * kick.secs;
    const watts = Math.round((steady.reps * steady.secs * steady.watts + kick.reps * kick.secs * kick.watts) / secs);
    const pct = Math.round((watts / ftp) * 100);
    const z = zoneOf(pct);
    const rest = efforts.filter((e) => e !== steady && e !== kick).flatMap((e) => Array.from({ length: e.reps }, () => ({ secs: e.secs, watts: e.watts })));
    const sets = [{ reps: 1, secs, watts, pct, ...z, surges: kick.reps }, ...groupSets(rest, ftp, false)];
    return describeEfforts(sets, a, 'summary', `From intervals.icu’s interval summary (FTP ${ftp} W).`);
  }
  const segs: Seg[] = efforts.flatMap((e) => Array.from({ length: e.reps }, () => ({ secs: e.secs, watts: e.watts })));
  return describeEfforts(groupSets(segs, ftp, false), a, 'summary', `From intervals.icu’s interval summary (FTP ${ftp} W).`);
}

/** With laps (and the stream as a fallback) for the detailed view. */
export function detectWorkout(a: Activity, ftpFallback: number | null, laps: Seg[] | null, watts: number[] | null): Detected {
  const ftp = a.ftp ?? ftpFallback ?? 0;
  if (!a.isRide || !ftp) return detectFromSummary(a, ftpFallback);
  if (laps && lapsLookStructured(laps, ftp)) {
    return describeEfforts(groupSets(laps, ftp), a, 'laps', `From your laps (${laps.length}), at FTP ${ftp} W.`);
  }
  if (watts && watts.length >= 60) {
    const segs = segmentStream(watts, ftp);
    return describeEfforts(groupSets(segs, ftp), a, 'stream', `${laps && laps.length > 1 ? 'Laps didn’t match the efforts, so detected' : 'Detected'} from power (FTP ${ftp} W).`);
  }
  return detectFromSummary(a, ftpFallback);
}
