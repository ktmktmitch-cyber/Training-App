// Fit a workout to a length you picked. Library workouts have a shortest version (a threshold session needs
// about an hour) and your own workouts have the length you wrote; this makes either one fit the time you have.
//  * shorter: easy riding goes first (Zone 2 filler, then some of the cool-down and warm-up), then the
//    intervals: long ones get a bit shorter, others lose repeats
//  * longer: easy riding is added before the cool-down, the same way library workouts are extended
import { fmtMinutes } from './dates';
import type { Sport } from './runswim';
import type { Block, Step } from './types';
import { blockSeconds, totalSeconds, type WorkoutTemplate } from './workouts';

const OWN_PREFIX = 'custom-';
/** Your own workouts (built, or made from a description) can be set to any length in this range. */
export const OWN_MIN = 15;
export const OWN_MAX = 420;
export const isOwnWorkout = (id: string) => id.startsWith(OWN_PREFIX);

const mid = (s: Step) => (s.low + s.high) / 2;
const isEasy = (s: Step) => mid(s) <= 76;
const easyBlock = (b: Block) => b.steps.every(isEasy);
const EXTENSION: Record<Sport, [number, number]> = { ride: [62, 72], run: [70, 80], swim: [70, 80] };

/** Take up to `secs` off a block's easy steps, longest first, leaving at least `floor` in the block. Returns what was cut. */
function trimEasy(b: Block, secs: number, floor: number): number {
  let left = Math.min(secs, Math.max(0, blockSeconds(b) - floor));
  const want = left;
  for (const s of [...b.steps].filter(isEasy).sort((x, y) => y.durationSec - x.durationSec)) {
    const cut = Math.min(left, Math.max(0, s.durationSec - 60));
    s.durationSec -= cut;
    left -= cut;
  }
  return want - left;
}

/** Blocks cut or extended to `targetSec` in total (the input is left as it is). */
export function resizeBlocks(input: Block[], targetSec: number, sport: Sport = 'ride'): Block[] {
  let blocks = structuredClone(input);
  const over = () => totalSeconds(blocks) - targetSec;
  if (!blocks.length || targetSec <= 0 || over() === 0) return blocks;
  const named = (b: Block | undefined, re: RegExp) => !!b && (re.test(b.name ?? '') || b.steps.some((s) => re.test(s.label ?? '')));
  const warm = named(blocks[0], /warm/i) || (blocks.length > 1 && blocks[0].reps === 1 && easyBlock(blocks[0]) && blockSeconds(blocks[0]) <= 1200) ? blocks[0] : null;
  const end = blocks[blocks.length - 1];
  const cool = blocks.length > 1 && end !== warm && (named(end, /cool/i) || (end.reps === 1 && easyBlock(end) && blockSeconds(end) <= 1200)) ? end : null;
  const isWork = (b: Block) => b !== warm && b !== cool && !easyBlock(b);
  const easyMain = () => blocks.filter((b) => b !== warm && b !== cool && b.reps === 1 && easyBlock(b));
  /** easy riding between two efforts: recovery, not filler */
  const between = (b: Block) => {
    const i = blocks.indexOf(b);
    return blocks.slice(0, i).some(isWork) && blocks.slice(i + 1).some(isWork);
  };

  if (over() < 0) {
    const extra = -over();
    const filler = easyMain().filter((b) => !between(b)).sort((a, b) => blockSeconds(b) - blockSeconds(a))[0];
    const steady = (b: Block | null | undefined) => b?.steps.filter((s) => isEasy(s) && !s.ramp).sort((x, y) => y.durationSec - x.durationSec)[0];
    const only = blocks.length === 1 && easyBlock(blocks[0]) && blocks[0].reps === 1 ? blocks[0].steps[0] : undefined;
    const grow = steady(filler) ?? only ?? (extra < 300 && cool?.reps === 1 ? steady(cool) : undefined);
    if (grow) grow.durationSec += extra;
    else {
      const [low, high] = EXTENSION[sport];
      blocks.splice(cool ? blocks.length - 1 : blocks.length, 0, { name: 'Endurance extension', reps: 1, steps: [{ durationSec: extra, low, high }] });
    }
    return blocks;
  }

  // 1. easy filler (shared out when it sits on both sides of the efforts); a recovery between efforts keeps 5 min
  const work = blocks.some(isWork);
  const filler = easyMain();
  const floorOf = (b: Block) => (work ? (between(b) ? 300 : 0) : 300);
  const room = filler.reduce((a, b) => a + Math.max(0, blockSeconds(b) - floorOf(b)), 0);
  const cutFiller = Math.min(over(), room);
  if (cutFiller > 0) {
    let left = cutFiller;
    filler.forEach((b, i) => {
      const own = Math.max(0, blockSeconds(b) - floorOf(b));
      const cut = i === filler.length - 1 ? Math.min(own, left) : Math.min(own, left, Math.round((cutFiller * own) / room / 60) * 60);
      const f = 1 - cut / blockSeconds(b);
      let gone = 0;
      b.steps.forEach((s, k) => {
        const c = k === b.steps.length - 1 ? cut - gone : Math.round(s.durationSec * (1 - f));
        s.durationSec -= c;
        gone += c;
      });
      left -= cut;
    });
    blocks = blocks.filter((b) => !filler.includes(b) || blockSeconds(b) >= 60);
  }

  // 2. some of the cool-down, then the warm-up
  const full = { warm: warm ? structuredClone(warm) : null, cool: cool ? structuredClone(cool) : null };
  if (over() > 0 && cool?.reps === 1) trimEasy(cool, over(), 300);
  if (over() > 0 && warm?.reps === 1) trimEasy(warm, over(), 600);

  // 3. the intervals
  while (over() > 0 && work) {
    const sets = blocks.filter(isWork);
    const steps = sets.flatMap((b) => b.steps.map((s) => ({ s, reps: b.reps }))).filter((x) => !isEasy(x.s));
    const workSec = steps.reduce((a, x) => a + x.reps * x.s.durationSec, 0);
    const f = (workSec - over()) / workSec;
    if (f >= 0.6 && steps.every((x) => x.s.durationSec >= 600)) {
      // long efforts: every one a bit shorter (whole minutes)
      for (const { s } of steps) s.durationSec = Math.floor((s.durationSec * f) / 60) * 60;
      break;
    }
    const big = sets.filter((b) => b.reps > 1).sort((a, b) => b.reps - a.reps)[0];
    if (big) big.reps--;
    else if (sets.length > 1) {
      // one effort (or set) fewer, with the recovery after it
      const i = blocks.indexOf(sets[0]);
      const next = blocks[i + 1];
      blocks.splice(i, next && next !== cool && easyBlock(next) && blocks.slice(i + 2).some(isWork) ? 2 : 1);
    } else break;
  }

  // 4. still too long (a very short slot): everything in proportion
  if (over() > 0) {
    const f = targetSec / totalSeconds(blocks);
    for (const b of blocks) for (const s of b.steps) s.durationSec = Math.max(5, Math.floor((s.durationSec * f) / (s.durationSec >= 120 ? 15 : 5)) * (s.durationSec >= 120 ? 15 : 5));
  }

  // 5. time left over from whole repeats goes back to the warm-up and cool-down, then to easy riding
  const giveBack = (b: Block | null, was: Block | null) => {
    if (!b || !was || b.reps !== 1 || !blocks.includes(b)) return;
    b.steps.forEach((s, i) => {
      const add = Math.min(-over(), was.steps[i].durationSec - s.durationSec);
      if (add > 0) s.durationSec += add;
    });
  };
  if (over() < 0) giveBack(warm, full.warm);
  if (over() < 0) giveBack(cool, full.cool);
  renumber(blocks);
  return over() < 0 ? resizeBlocks(blocks, targetSec, sport) : blocks;
}

/** "Set 1/3", "Set 3/3" after a set was dropped → "Set 1/2", "Set 2/2" (a set can be two blocks with one label). */
function renumber(blocks: Block[]): void {
  const labels = new Map<string, string[]>();
  for (const b of blocks) {
    const base = b.name?.match(/^(.*) \d+\/\d+$/)?.[1];
    if (base != null && !labels.get(base)?.includes(b.name!)) labels.set(base, [...(labels.get(base) ?? []), b.name!]);
  }
  for (const [base, ls] of labels)
    for (const b of blocks) {
      const i = ls.indexOf(b.name ?? '');
      if (i >= 0) b.name = ls.length > 1 ? `${base} ${i + 1}/${ls.length}` : base;
    }
}

/** The main efforts of a workout as [how many, seconds each], when they're all the same length. */
function mainSet(blocks: Block[]): { reps: number; secs: number } | null {
  const w = blocks.filter((b) => !/warm|cool/i.test(b.name ?? '')).flatMap((b) => b.steps.filter((s) => !isEasy(s)).map((s) => ({ reps: b.reps, secs: s.durationSec })));
  return w.length && w.every((x) => x.secs === w[0].secs) ? { reps: w.reduce((a, x) => a + x.reps, 0), secs: w[0].secs } : null;
}

/** "Threshold 3×8" cut to two repeats is "Threshold 2×8"; a name that can't be rewritten says it was fitted. */
function resizedName(name: string, before: Block[], after: Block[]): string {
  const total = (b: Block[]) => Math.round(totalSeconds(b) / 60);
  const a = mainSet(before);
  const b = mainSet(after);
  // a ride named after its length ("1h30 Endurance", "45 min Tempo") takes the new one
  const lead = name.match(/^(?:(\d+)h(\d{0,2})|(\d+) min) (?=\D)/);
  if (lead) {
    const min = lead[3] ? Number(lead[3]) : Number(lead[1]) * 60 + Number(lead[2] || 0);
    const label = (m: number) => `${m < 60 ? `${m} min` : fmtMinutes(m)} ${name.slice(lead[0].length)}`;
    if (a?.reps === 1 && a.secs === min * 60) return b ? label(Math.round(b.secs / 60)) : name;
    return Math.abs(min - total(before)) <= 1 ? label(total(after)) : name;
  }
  if (!/\d\s*×/.test(name) || (a && b && a.reps === b.reps && a.secs === b.secs)) return name;
  if (a && b && a.secs >= 60 && b.secs % 60 === 0) {
    const was = new RegExp(`(^|\\s)${a.reps}×${a.secs / 60}(?=\\s|$)`);
    if (was.test(name)) return name.replace(was, `$1${b.reps}×${b.secs / 60}`);
  }
  return JSON.stringify(before.filter((x) => !easyBlock(x))) === JSON.stringify(after.filter((x) => !easyBlock(x))) ? name : `${name} (cut to ${fmtMinutes(total(after))})`;
}

/**
 * The same workout at exactly the minutes you picked. Your own workouts go shorter or longer; a library workout
 * already scales itself, so it's only cut when its shortest version doesn't fit. Tests keep their protocol.
 */
export function atLength(t: WorkoutTemplate, minutes: number): WorkoutTemplate {
  const own = isOwnWorkout(t.id);
  if (t.category === 'test' && !own) return t;
  const min = Math.max(1, Math.round(minutes));
  const build = (_d: number, level: number) => {
    const base = t.build(Math.max(t.minMin, Math.min(t.maxMin, Math.round(min / 5) * 5)), level);
    const secs = totalSeconds(base.blocks);
    if (own ? Math.abs(secs - min * 60) < 30 : secs <= min * 60 + 60) return base;
    const blocks = resizeBlocks(base.blocks, min * 60, t.sport ?? 'ride');
    return { name: resizedName(base.name, base.blocks, blocks), blocks };
  };
  return { ...t, minMin: min, maxMin: min, build };
}
