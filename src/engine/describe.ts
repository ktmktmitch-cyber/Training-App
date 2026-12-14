// "Describe your workout": turn plain words into workout blocks the builder can edit.
// Understands the ways riders usually write sessions — durations (10 min, 90s, 1h30), repeats
// (5x4min, 3 sets of 10 x 30/30, 6 x 10s), recoveries ("with 3 min rest", "2' easy between"),
// intensities (% FTP, watts, zones Z1-Z7, words like sweet spot / threshold / VO2 / sprint,
// over-unders), warm-ups / cool-downs, runs and swims, and intervals.icu-style "- 10m 50%" lines.
import type { Sport } from './runswim';
import type { Block, Step } from './types';
import { blocksLoad, totalSeconds } from './workouts';

/** Bumped when the parser improves: workouts saved from a description are rebuilt from their text. */
export const DESCRIBE_VERSION = 6;

/** 270 s → "4:30", 300 s → "5 min", 30 s → "30s" (names keep the real length, never rounded). */
function fmtDur(secs: number): string {
  if (secs < 60) return `${secs}s`;
  return secs % 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `${secs / 60} min`;
}

export interface Described {
  name: string;
  sport: Sport;
  blocks: Block[];
  /** things the parser assumed (shown to you so you can adjust) */
  assumed: string[];
  /** parts it didn't understand */
  skipped: string[];
}

type Target = { low: number; high: number; label: string; ramp?: boolean };

const WORDS: [RegExp, Target][] = [
  [/\bover[- ]?unders?\b/, { low: 90, high: 110, label: 'Over-unders' }],
  [/\bsweet ?spot\b|\bss\b/, { low: 88, high: 93, label: 'Sweet spot' }],
  [/\bthreshold\b|\bftp\b(?! *%)|\blt\b/, { low: 95, high: 100, label: 'Threshold' }],
  [/\bvo2 ?(max)?\b|\bv02\b/, { low: 110, high: 118, label: 'VO2max' }],
  [/\banaerobic\b/, { low: 125, high: 135, label: 'Anaerobic' }],
  [/\bsprints?\b|\ball[- ]?out\b|\bmax effort\b/, { low: 150, high: 200, label: 'Sprint' }],
  [/\bstrides?\b/, { low: 115, high: 125, label: 'Strides' }],
  [/\btempo\b|\bmoderate\b|\bmedium\b/, { low: 78, high: 85, label: 'Tempo' }],
  [/\bhard\b|\bfast\b|\bstrong\b/, { low: 100, high: 108, label: 'Hard' }],
  [/\bendurance\b|\bbase\b|\baerobic\b|\bsteady\b/, { low: 62, high: 72, label: 'Endurance' }],
  [/\brecovery\b|\beasy\b|\bspin\b|\bcool ?down\b/, { low: 45, high: 55, label: 'Easy' }],
];
const ZONES: Record<string, Target> = {
  '1': { low: 45, high: 55, label: 'Z1' },
  '2': { low: 62, high: 72, label: 'Z2' },
  '3': { low: 78, high: 88, label: 'Z3' },
  '4': { low: 95, high: 103, label: 'Z4' },
  '5': { low: 108, high: 118, label: 'Z5' },
  '6': { low: 122, high: 140, label: 'Z6' },
  '7': { low: 150, high: 200, label: 'Z7' },
};

/** Coggan power-zone boundaries (% FTP) between Z1|Z2, Z2|Z3, … Z6|Z7. */
const ZONE_EDGES = [55, 75, 90, 105, 120, 150];

/** "10 min", "90s", "1h30", "1:30", "2'", "45 sec", "1.5 h" → seconds (null if none). */
export function parseDuration(s: string): number | null {
  const t = s.trim();
  let m = t.match(/^(\d+)\s*h(?:ours?|rs?)?\s*(\d+)\s*(?:m(?:in(?:ute)?s?)?)?$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60;
  m = t.match(/^(\d+):(\d{2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(\d+(?:\.\d+)?)\s*(h|hours?|hrs?|m|mins?|minutes?|'|s|secs?|seconds?|")$/);
  if (!m) return null;
  const v = Number(m[1]);
  const u = m[2];
  return Math.round(u.startsWith('h') ? v * 3600 : u === "'" || u.startsWith('m') ? v * 60 : v);
}

const DUR = String.raw`(\d+(?:\.\d+)?\s*h(?:ours?|rs?)?\s*\d+\s*(?:m(?:in(?:ute)?s?)?)?|\d+:\d{2}|\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m|'|seconds?|secs?|s|")(?![a-z]))`;
const durRe = new RegExp(DUR);

/** Intensity in a piece of text, using FTP for watts. */
export function parseTarget(s: string, ftp: number): Target | null {
  let m = s.match(/(\d{2,3})\s*(?:-|to|–)\s*(\d{2,3})\s*%/);
  if (m) return { low: Number(m[1]), high: Number(m[2]), label: `${m[1]}-${m[2]}%` };
  m = s.match(/(\d{2,3})\s*%/);
  if (m) return { low: Number(m[1]), high: Number(m[1]), label: `${m[1]}%` };
  m = s.match(/(\d{2,4})\s*(?:-|to|–)\s*(\d{2,4})\s*(?:w|watts)\b/);
  if (m && ftp) return { low: Math.round((Number(m[1]) / ftp) * 100), high: Math.round((Number(m[2]) / ftp) * 100), label: `${m[1]}-${m[2]} W` };
  m = s.match(/(\d{2,4})\s*(?:w|watts)\b/);
  if (m && ftp) return { low: Math.round((Number(m[1]) / ftp) * 100), high: Math.round((Number(m[1]) / ftp) * 100), label: `${m[1]} W` };
  m = s.match(/\b(?:z|zone\s*)([1-7])\s*(?:-|–|to|\/)\s*z?([1-7])\b/);
  if (m) {
    const [lo, hi] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
    // neighbouring zones ("z2-3") mean the border between them: ±5 % FTP around the boundary (Coggan zones)
    if (hi === lo + 1) {
      const edge = ZONE_EDGES[lo - 1];
      const half = edge >= 150 ? 10 : 5;
      return { low: edge - half, high: edge + half, label: `Z${lo}-${hi}` };
    }
    const [a, b] = [ZONES[String(lo)], ZONES[String(hi)]];
    return { low: a.low, high: b.high, label: `Z${lo}-${hi}` };
  }
  m = s.match(/\b(?:z|zone\s*)([1-7])\b/);
  if (m) return ZONES[m[1]];
  for (const [re, t] of WORDS) if (re.test(s)) return t;
  return null;
}

const st = (secs: number, t: Target, label?: string, extra: Partial<Step> = {}): Step => ({ durationSec: Math.round(secs), low: t.low, high: t.high, label, ...extra });
const EASY: Target = { low: 50, high: 55, label: 'Easy' };

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[×✕]/g, 'x')
    .replace(/[\t\u00a0]+/g, ' ')
    .replace(/(^|[\s(])(:\d{2})\b/g, '$10$2') // ":30" = 0:30
    .replace(/(\d)\s*x\s*(\d)/g, '$1x$2')
    .replace(/\bnotes?\s*:[^\n]*/g, '') // "note: 3,2,3,2…" is for the rider, not steps
    .replace(/(\d)(wu|cd)\b/g, '$1 $2')
    .replace(/\bwarm[- ]?up\b|\bwu\b/g, 'warmup')
    .replace(/\bcool[- ]?down\b|\bcd\b/g, 'cooldown')
    .replace(/\b(\d+)\s+(warmup|cooldown)\b/g, '$1 min $2') // "10 WU" = 10 min warm-up
    .replace(/\bminutes?\b/g, 'min')
    .replace(/\bseconds?\b/g, 'sec');
}

/**
 * Bracketed repeats, innermost first: "3x (4:30 z2-3 then 30s z6)" (one or two steps) becomes a normal repeat
 * "3x4:30 z2-3 30s z6"; a bracket holding more ("3x (3x (…) 5 min reco)") is written out that many times.
 */
function expandGroups(text: string): string {
  const open = /(\d+)\s*x\s*\(/g;
  for (let guard = 0; guard < 30; guard++) {
    let best: { start: number; inner: number; end: number; n: number } | null = null;
    for (const m of text.matchAll(open)) {
      const inner = m.index! + m[0].length;
      let depth = 1;
      let i = inner;
      for (; i < text.length && depth; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
      }
      if (depth) continue; // unbalanced: leave it
      const content = text.slice(inner, i - 1);
      if (/\d+\s*x\s*\(/.test(content)) continue; // not innermost yet
      best = { start: m.index!, inner, end: i, n: Number(m[1]) };
      break;
    }
    if (!best) return text;
    const content = text.slice(best.inner, best.end - 1).trim();
    const flatC = content.replace(/\bthen\b|[,;+]/g, ' ').replace(/\s+/g, ' ').trim();
    const steps = (flatC.match(new RegExp(DUR, 'g')) ?? []).length;
    const simple = steps <= 2 && !/\d\s*x\s*\d/.test(flatC);
    const n = Math.max(1, Math.min(best.n, 30));
    const out = simple ? `${n}x${flatC}` : Array.from({ length: n }, () => content).join(', ');
    text = `${text.slice(0, best.start)}${out}${text.slice(best.end)}`;
  }
  return text;
}

/** Split the description into parts (commas, new lines, "then", "followed by"). Brackets stay together. */
function parts(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (c === ',' || c === ';' || c === '\n' || c === '+')) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out
    .flatMap((p) => p.split(/\u2028|\u2029/))
    .flatMap((p) => p.split(/\b(?:then|followed by|and then|after that)\b/))
    .flatMap(splitRunOn)
    // a line that's the second step of the repeat on the line before ("3x 4:30 z2-3" ⏎ ":30 z6", or ⏎ "2 min rest")
    // belongs to that repeat, however the lines were broken (new lines, tabs, phone line separators)
    .reduce<string[]>((acc, p) => {
      const prev = acc[acc.length - 1];
      if (prev !== undefined && joinsRepeat(prev.trim(), p.trim())) acc[acc.length - 1] = `${prev.trim()} ${p.trim()}`;
      else acc.push(p);
      return acc;
    }, [])
    .flatMap((p) => {
      // "90 min zone 2 with 6x10s sprints" / "45 min easy with 6 strides": a steady block with efforts inside it
      const w = p.match(/^(.*?)\b(?:with|incl(?:uding)?|w\/)\b(.*)$/);
      if (w && durRe.test(w[1]) && !/\d\s*x/.test(w[1]) && /\d\s*x|\d+\s*(strides?|sprints?|efforts?|surges?|accelerations?)/.test(w[2])) return [w[1], INSIDE + w[2]];
      return [p];
    })
    .map((p) => p.trim().replace(/^[-•*]\s*/, '').replace(/^and\s+/, ''))
    .filter((p) => p && p !== INSIDE);
}
/** Pasted text often loses its line breaks ("10 mins warm up 3x 4 mins z4 2 mins rest …"): start a new part at each
 * duration or repeat that follows a finished item — but not after "3x", "with", "at", "of" … ("5x4min with 3 min rest"). */
const ITEM_START = new RegExp(`\\s+(?=\\d+\\s*x\\s*\\d|${DUR})`, 'g');
const JOINERS = /(?:\d\s*x|\b(?:with|w\/|at|@|of|for|from|to|by|plus|and|incl|including|on|off|every|after|before|over|under|than|about|around|each|per|between|-|–))$/;
/** "rest 3 min" joins, but "2 min rest | 6 min recovery" is two items */
const REST_WORD = /\b(?:r|rest|rec|reco|recovery|easy|off)$/;
const DUR_THEN_REST = new RegExp(`${DUR}\\s*(?:of\\s*)?(?:z1\\s*)?(?:r|rest|rec|reco|recovery|easy|off)$`);
const REST_TEXT = /\b(rest|recover|recovery|reco|rec|easy|off|between|float|spin)\b/;
const durAll = new RegExp(DUR, 'g');
/** In "3x 4:30 z2-3 :30 z6" or "5x4min 110% 3 min rest", the next shorter step still belongs to the repeat. */
function joinsRepeat(before: string, next: string): boolean {
  const r = before.match(new RegExp(`(\\d+)\\s*x\\s*${DUR}`)) ?? before.match(/(\d+)\s*x\s*(\d+)/);
  if (!r || (before.match(durAll) ?? []).length > 1) return false;
  if (/\d\s*\/\s*\d/.test(before)) return false; // on/off sets ("4x 30/30") carry their own rest
  if (recoveryIn(before.replace(/^\s*\d+\s*x\s*\S+/, '')) != null) return false; // has its recovery: "5 min rest" next is between sets
  if (/^\d+\s*x\s*\d/.test(next)) return false;
  const on = parseDuration(r[2]) ?? Number(r[2]) * 60;
  const nm = next.match(durRe);
  const d = nm ? parseDuration(nm[1]) : null;
  if (d == null || d > on * 1.5) return false;
  const seg = next.slice(nm!.index! + nm![0].length).split(durRe)[0];
  if (/\b(warmup|cooldown)\b/.test(`${next.slice(0, nm!.index!)} ${seg}`)) return false;
  return REST_TEXT.test(seg) || (parseTarget(seg, 0)?.high ?? 0) >= 76;
}
function splitRunOn(p: string): string[] {
  const out: string[] = [];
  let from = 0;
  let depth = 0;
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '(') depth++;
    else if (p[i] === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && /\s/.test(p[i]) && (i === 0 || !/\s/.test(p[i - 1]))) {
      ITEM_START.lastIndex = i;
      const m = ITEM_START.exec(p);
      if (!m || m.index !== i) continue;
      const before = p.slice(from, i).trim();
      // a new item only once the one before has a duration or repeat of its own
      // "3x4 w 3 mins rest in between" is finished (its recovery is written), whatever comes next
      const restDone = /between$/.test(before) && recoveryIn(before.replace(/^\s*\d+\s*x\s*\S+/, '')) != null;
      if (!before || (JOINERS.test(before) && !restDone) || (REST_WORD.test(before) && !DUR_THEN_REST.test(before)) || !(durRe.test(before) || /\d\s*x\s*\d/.test(before))) continue;
      if (joinsRepeat(before, p.slice(i).trim())) continue;
      out.push(before);
      from = i;
    }
  }
  out.push(p.slice(from));
  return out;
}
/** marks a part that belongs inside the steady block before it */
const INSIDE = '\u0001';

/** Recovery written next to a repeat: "with 3 min rest", "2 min easy between", "r 90s", "/ 2min off". */
function recoveryIn(s: string): number | null {
  const m =
    s.match(new RegExp(`${DUR}\\s*(?:of\\s*)?(?:rest|recovery|recover|easy|off|between|rec|r\\b|spin|float)`)) ??
    s.match(new RegExp(`(?:rest|recovery|recover|rec|r|off|easy|with)\\s*(?:of\\s*)?${DUR}`)) ??
    s.match(new RegExp(`(?:,|/|w/)\\s*${DUR}`));
  return m ? parseDuration(m[1]) : null;
}

/**
 * Surges inside each interval: "4x12 min z3 :30 z6 4:30 z2/3 5 min z1/rest" — every 12 min rep is 30 s Z6 + 4:30 Z2-3
 * cycles (the remainder at Z3), with 5 min easy between reps. Written out as plain steps.
 */
function expandSurges(text: string): { text: string; name: string | null } {
  const re = new RegExp(`(\\d+)\\s*x\\s*${DUR}\\s*(z[1-7])?\\s+${DUR}\\s*(z[1-7])\\s+${DUR}\\s*(z[1-7](?:\\s*[-/]\\s*z?[1-7])?)(?:\\s+${DUR}\\s*((?:z1\\s*\\/?\\s*)?(?:rest|recovery|easy|z1)))?`);
  const m = text.match(re);
  if (!m) return { text, name: null };
  const [reps, d1, d2, d3] = [Number(m[1]), parseDuration(m[2]), parseDuration(m[4]), parseDuration(m[6])];
  if (!d1 || !d2 || !d3 || d2 > 60 || d2 + d3 >= d1) return { text, name: null };
  const base = m[3] ?? m[7];
  const cycles = Math.floor(d1 / (d2 + d3));
  const rem = d1 - cycles * (d2 + d3);
  const one = [...Array.from({ length: cycles }, () => `${d2}s ${m[5]}, ${d3}s ${m[7]}`), ...(rem >= 30 ? [`${rem}s ${base}`] : [])].join(', ');
  const rest = m[8] ? `, ${parseDuration(m[8])}s easy rest, ` : ', ';
  const out = Array.from({ length: reps }, () => one).join(rest);
  return { text: `${text.slice(0, m.index!)}${out}${text.slice(m.index! + m[0].length)}`, name: `${reps}×${fmtDur(d1)} ${base.toUpperCase()} with ${fmtDur(d2)} ${m[5].toUpperCase()} surges` };
}

export function describeWorkout(input: string, ftp: number): Described {
  const assumed: string[] = [];
  const skipped: string[] = [];
  const blocks: Block[] = [];
  const surges = expandSurges(normalize(input));
  let text = expandGroups(surges.text);
  const sport: Sport = /\b(run|runs|running|jog|strides?|tempo run|track)\b/.test(text) && !/\b(ride|bike|cycling)\b/.test(text) ? 'run' : /\b(swim|swims|swimming|pool|laps)\b/.test(text) ? 'swim' : 'ride';
  // Swims are usually written in metres ("400 easy, 8x50 hard"): turn distances into time at about 1:50 / 100 m
  if (sport === 'swim') {
    let conv = false;
    text = text.replace(/(\d+)\s*(m|meters?|metres?|y|yds?|yards?)?(?![\d.:'"]|\s*(?:min|sec|s\b|h\b|x|%|w\b))/g, (all, n: string, u?: string) => {
      const v = Number(n);
      if (v < 25 || (u === 'm' && v < 25)) return all;
      conv = true;
      return `${Math.round(v * 1.1)}s `;
    });
    if (conv) assumed.push('swim distances turned into time at about 1:50 per 100 m (adjust to your pace)');
  }
  let mainName = '';
  let lastWork: Target | null = null;
  let recNote: string | null = null;
  /** the repeat just added had no recovery written in it: a "2 min rest" line right after it is its recovery */
  let recOpen = false;

  // efforts written inside a steady block ("90 min Z2 with 6x10s sprints") go in its middle; the total stays the same
  let inside: { steady: number; from: number } | null = null;
  const placeInside = () => {
    if (!inside) return;
    const { steady, from } = inside;
    inside = null;
    const sb = blocks[steady];
    const added = blocks.splice(from);
    if (!sb || sb.reps !== 1 || sb.steps.length !== 1 || !added.length) return void blocks.push(...added);
    const effort = blocksLoad(added).seconds;
    const rest = Math.max(300, sb.steps[0].durationSec - effort);
    const first = Math.round((rest * 0.6) / 60) * 60;
    blocks.splice(steady, 1, { ...sb, steps: [{ ...sb.steps[0], durationSec: first }] }, ...added, { ...sb, steps: [{ ...sb.steps[0], durationSec: rest - first }] });
  };

  const all = parts(text);
  // A bare "6x4" first line above a written-out session is its title, not another set of intervals
  let title = '';
  if (all.length > 1 && /^\d+\s*x\s*\d+(?:\s*(?:min|mins|m|'))?$/.test(all[0].trim()) && all.slice(1).some((x) => /\d\s*x\s*\d/.test(x))) {
    title = all.shift()!.trim().replace(/\s*x\s*/, '×');
  }
  // "6x4 mins @100% (z4-5) · 10 WU 3x4 w 3 mins rest …": a summary before a written-out session (from its warm-up)
  // is a heading — its intensity applies where the session gives none, and it names the workout when they agree
  let head: { reps: number; on: number; target: Target | null } | null = null;
  const wu = all.findIndex((x) => /\bwarmup\b/.test(x));
  if (!title && wu > 0 && all.slice(0, wu).some((x) => /\d\s*x\s*\d/.test(x)) && all.slice(wu + 1).some((x) => /\d\s*x\s*\d/.test(x))) {
    const h = all.splice(0, wu).join(' ');
    const hm = h.match(new RegExp(`(\\d+)\\s*x\\s*${DUR}`)) ?? h.match(/(\d+)\s*x\s*(\d+)/);
    if (hm) head = { reps: Number(hm[1]), on: parseDuration(hm[2]) ?? Number(hm[2]) * 60, target: parseTarget(h.replace(/\([^)]*\)/g, (x) => (/z\d|%|\bw\b/.test(x) ? x : '')), ftp) };
  }
  for (const raw0 of all) {
    placeInside();
    const openRec = recOpen;
    recOpen = false;
    if (raw0.startsWith(INSIDE) && blocks.length) inside = { steady: blocks.length - 1, from: blocks.length };
    const raw = raw0.replace(INSIDE, '');
    const p = raw.trim();
    // intervals.icu-style line: "10m 50-75%" / "3x" headers handled by repeats below
    const isWarm = /\bwarmup\b/.test(p);
    const isCool = /\bcooldown\b/.test(p);
    const t = parseTarget(p, ftp);

    // nested over-unders: "3x12min over-unders" → each rep alternates 2 min under / 1 min over
    let m = p.match(new RegExp(`(\\d+)\\s*x\\s*${DUR}.*over[- ]?unders?`)) ?? p.match(new RegExp(`over[- ]?unders?.*?(\\d+)\\s*x\\s*${DUR}`));
    if (m) {
      const reps = Number(m[1]);
      const len = parseDuration(m[2]) ?? 540;
      const cycles = Math.max(1, Math.round(len / 180));
      for (let r = 0; r < reps; r++) {
        blocks.push({ name: `Over-under ${r + 1}/${reps}`, reps: cycles, steps: [st(120, { low: 90, high: 95, label: '' }, 'Under'), st(60, { low: 105, high: 110, label: '' }, 'Over')] });
        const rec = recoveryIn(p) ?? 300;
        if (r < reps - 1) blocks.push({ name: 'Recovery', reps: 1, steps: [st(rec, EASY, 'Recovery')] });
      }
      mainName ||= `${reps}×${Math.round(len / 60)} min over-unders`;
      lastWork = { low: 90, high: 110, label: 'Over-unders' };
      if (!recoveryIn(p) && reps > 1) assumed.push('5 min easy between over-under sets');
      continue;
    }

    // sets of on/off: "3 sets of 10 x 30/30", "2x (8 x 40/20)", "10x30/30", "30/15 x 12"
    {
      const sets = p.match(/(\d+)\s*(?:sets?\s*of|x)\s*\(?\s*(\d+)\s*x\s*(\d+)\s*\/\s*(\d+)/);
      const one = p.match(/(\d+)\s*x\s*(\d+)\s*\/\s*(\d+)(?![\d/])/) ?? p.match(/(\d+)\s*\/\s*(\d+)\s*(?:s|sec)?\s*x\s*(\d+)/);
      if (sets || one) {
        let nSets = 1;
        let reps: number;
        let on: number;
        let off: number;
        if (sets) [nSets, reps, on, off] = [Number(sets[1]), Number(sets[2]), Number(sets[3]), Number(sets[4])];
        else if (/^\d+\s*x/.test(one![0])) [reps, on, off] = [Number(one![1]), Number(one![2]), Number(one![3])];
        else [on, off, reps] = [Number(one![1]), Number(one![2]), Number(one![3])];
        const tgt = t && t.high > 100 ? t : { low: 115, high: 125, label: 'VO2' };
        if (!t || t.high <= 100) assumed.push(`${on}/${off}s efforts at ${tgt.low}-${tgt.high}% FTP`);
        for (let k = 0; k < nSets; k++) {
          blocks.push({ name: nSets > 1 ? `Set ${k + 1}/${nSets}` : `${on}/${off}s`, reps, steps: [st(on, tgt, 'On'), st(off, { low: 50, high: 50, label: '' }, 'Off')] });
          if (k < nSets - 1) {
            const between = recoveryIn(p.replace(/\d+\s*\/\s*\d+/g, '')) ?? 300;
            blocks.push({ name: 'Between sets', reps: 1, steps: [st(between, EASY, 'Recovery')] });
            if (!recoveryIn(p.replace(/\d+\s*\/\s*\d+/g, ''))) assumed.push('5 min easy between sets');
          }
        }
        mainName ||= `${nSets > 1 ? `${nSets} sets of ` : ''}${reps}×${on}/${off}`;
        lastWork = tgt;
        continue;
      }
    }

    // repeats: "5x4min at 110% with 3 min rest", "6 x 10s sprints", "2x20 threshold"
    m = p.match(new RegExp(`(\\d+)\\s*x\\s*${DUR}`)) ?? p.match(/(\d+)\s*x\s*(\d+)(?!\s*\/)/);
    if (m) {
      const reps = Number(m[1]);
      let on = parseDuration(m[2]) ?? (/^\d+$/.test(m[2]) ? Number(m[2]) * 60 : null);
      if (on == null) {
        skipped.push(raw);
        continue;
      }
      if (/^\d+$/.test(m[2]) && /strides?|sprints?/.test(p) && Number(m[2]) <= 30) on = Number(m[2]); // "6x20 sprints" = seconds
      // what follows the work duration: its target, then maybe a second step ("3 min rest" or ":30 z6")
      const pre = p.slice(0, m.index!);
      const after = p.slice(m.index! + m[0].length);
      const nd = after.match(durRe);
      const seg1 = nd ? after.slice(0, nd.index) : after;
      const seg2 = nd ? after.slice(nd.index) : '';
      const d2 = nd ? parseDuration(nd[1]) : null;
      const t2 = seg2 ? parseTarget(seg2.slice(nd![0].length), ftp) : null;
      const second: Step | null = d2 != null && t2 && t2.high >= 70 && !REST_TEXT.test(seg2.slice(nd![0].length).split(durRe)[0]) ? st(d2, t2, t2.label && !/%|W$/.test(t2.label) ? t2.label : 'Work') : null;
      let tgt = parseTarget(`${pre} ${seg1}`, ftp) ?? (second ? null : t);
      if (!tgt && head?.target) tgt = head.target;
      if (!tgt) {
        tgt = on <= 30 ? { low: 150, high: 200, label: 'Sprint' } : on <= 300 ? { low: 110, high: 118, label: 'VO2max' } : { low: 95, high: 100, label: 'Threshold' };
        assumed.push(`${reps}×${on >= 60 ? `${Math.round(on / 60)} min` : `${on}s`} at ${tgt.low}-${tgt.high}% (${tgt.label}) — no intensity was given`);
      }
      let rec = second ? 0 : d2 ?? recoveryIn(after) ?? recoveryIn(p);
      const easy2 = !second && d2 != null && t2 && t2.high < 70 ? t2 : EASY;
      if (rec == null) {
        rec = tgt.high >= 150 ? Math.max(120, on * 10) : tgt.high > 100 ? Math.max(60, on) : Math.max(120, Math.round(on / 3 / 60) * 60);
        recNote = `${rec >= 60 ? `${Math.round(rec / 60)} min` : `${rec}s`} easy between efforts`;
        recOpen = true;
        assumed.push(recNote);
      }
      const hr = `${pre} ${seg1}`.match(/\bhr\s*(\d{2,3})\s*(?:-|–|to)\s*(\d{2,3})/);
      const workLabel = hr ? `${tgt.label && !/%|W$/.test(tgt.label) ? `${tgt.label} ` : ''}HR ${hr[1]}-${hr[2]}` : second ? (tgt.label && !/%|W$/.test(tgt.label) ? tgt.label : 'Work') : 'Work';
      blocks.push({
        name: tgt.label && !/%|W$/.test(tgt.label) ? (second ? `${tgt.label} / ${second.label}` : tgt.label) : 'Intervals',
        reps,
        steps: second ? [st(on, tgt, workLabel), second] : [st(on, tgt, workLabel), st(rec, easy2, 'Recovery')],
      });
      const lab = (x: Target) => (x.label ? (/%|W$/.test(x.label) ? `@ ${x.label}` : x.label) : '');
      mainName ||= second
        ? `${reps}×(${fmtDur(on)} ${lab(tgt)} + ${fmtDur(d2!)} ${lab(t2!)})`.replace(/ \)/g, ')').replace(/  +/g, ' ')
        : `${reps}×${fmtDur(on)}${tgt.label ? ` ${lab(tgt)}` : ''}`;
      lastWork = tgt;
      continue;
    }

    // "5 min easy between" / "3 min rest between" on its own line: the recovery for the repeat before it
    const prev = blocks[blocks.length - 1];
    if (openRec && /\b(between|in between|rest|recovery|recover)\b/.test(p) && !isCool && prev && prev.reps > 1 && prev.steps.length === 2 && !(t && t.high >= 76)) {
      const rs = p.match(durRe);
      const rsec = rs ? parseDuration(rs[1]) : null;
      if (rsec) {
        prev.steps[1] = { ...prev.steps[1], durationSec: rsec, ...(t ? { low: t.low, high: t.high } : {}) };
        if (recNote) assumed.splice(assumed.indexOf(recNote), 1);
        recNote = null;
        continue;
      }
    }

    // single steps: "15 min warm up", "90 min zone 2", "20m tempo", "5 min easy", "10m 50-75%"
    const dm = p.match(durRe);
    const secs = dm ? parseDuration(dm[1]) : null;
    if (isWarm) {
      blocks.push({ name: 'Warmup', reps: 1, steps: [st(secs ?? 600, t && !/warm/.test(t.label) && t.label !== 'Easy' ? t : { low: 50, high: 72, label: '' }, 'Warm-up', { ramp: !t || t.label === 'Easy' })] });
      if (!secs) assumed.push('10 min warm-up');
      continue;
    }
    if (isCool) {
      blocks.push({ name: 'Cooldown', reps: 1, steps: [st(secs ?? 600, { low: 45, high: 55, label: '' }, 'Cool-down')] });
      if (!secs) assumed.push('10 min cool-down');
      continue;
    }
    if (secs) {
      const tgt = t ?? (/\b(rest|recover|recovery|reco|easy|spin)\b/.test(p) ? EASY : lastWork ? EASY : { low: 62, high: 72, label: 'Endurance' });
      if (!t && tgt.label === 'Endurance') assumed.push(`${Math.round(secs / 60)} min at Zone 2 (no intensity was given)`);
      blocks.push({ reps: 1, steps: [st(secs, tgt, tgt.label && !/%|W$/.test(tgt.label) ? tgt.label : undefined, /\bramp/.test(p) && tgt.low !== tgt.high ? { ramp: true } : {})] });
      if (!mainName && tgt.high >= 62) mainName = `${secs >= 3600 ? `${Math.floor(secs / 3600)}h${secs % 3600 ? String(Math.round((secs % 3600) / 60)).padStart(2, '0') : ''}` : `${Math.round(secs / 60)} min`} ${tgt.label}`;
      continue;
    }
    // "with 6 strides" / "with sprints" inside a longer ride: add short efforts
    const extra = p.match(/(\d+)\s*(strides?|sprints?)/);
    if (extra) {
      const n = Number(extra[1]);
      const len = /stride/.test(extra[2]) ? 20 : 10;
      blocks.push({ name: /stride/.test(extra[2]) ? 'Strides' : 'Sprints', reps: n, steps: [st(len, { low: /stride/.test(extra[2]) ? 115 : 150, high: /stride/.test(extra[2]) ? 125 : 200, label: '' }, 'Effort'), st(/stride/.test(extra[2]) ? 60 : 170, EASY, 'Easy')] });
      assumed.push(`${n}×${len}s ${extra[2]} with easy recoveries`);
      continue;
    }
    skipped.push(raw);
  }

  placeInside();

  // Hard sessions need a warm-up and cool-down
  const easyEnd = (b: Block | undefined) => !!b && b.reps === 1 && b.steps.every((x) => (x.low + x.high) / 2 < 70) && totalSeconds([b]) >= 300;
  const hasWarm = blocks.some((b) => /warm/i.test(b.name ?? '') || b.steps.some((x) => x.label === 'Warm-up')) || easyEnd(blocks[0]);
  const hasCool = blocks.some((b) => /cool/i.test(b.name ?? '') || b.steps.some((x) => x.label === 'Cool-down')) || easyEnd(blocks[blocks.length - 1]);
  // hard = at least 4 min of work at 85 %+ (a few sprints or strides in an easy ride don't need a warm-up block)
  const hard = blocks.reduce((t, b) => t + b.reps * b.steps.reduce((u, x) => u + ((x.low + x.high) / 2 >= 85 ? x.durationSec : 0), 0), 0) >= 240;
  if (blocks.length && hard && !hasWarm) {
    blocks.unshift({ name: 'Warmup', reps: 1, steps: [st(600, { low: 50, high: 72, label: '' }, 'Warm-up', { ramp: true })] });
    assumed.push('added a 10 min warm-up');
  }
  if (blocks.length && hard && !hasCool) {
    blocks.push({ name: 'Cooldown', reps: 1, steps: [st(600, { low: 45, high: 55, label: '' }, 'Cool-down')] });
    assumed.push('added a 10 min cool-down');
  }
  if (title) mainName = title;
  else if (surges.name) mainName = surges.name;
  else if (head) {
    const done = blocks.reduce((n, b) => n + (b.steps[0] && b.steps[0].durationSec === head!.on && (b.steps[0].low + b.steps[0].high) / 2 >= 76 ? b.reps : 0), 0);
    const lab = head.target?.label ? (/%|W$/.test(head.target.label) ? ` @ ${head.target.label}` : ` ${head.target.label}`) : '';
    if (done === head.reps) mainName = `${head.reps}×${fmtDur(head.on)}${lab}`;
  }
  // "1 hr recovery": a single steady block is named after itself
  if (!mainName && blocks.length === 1 && blocks[0].reps === 1 && blocks[0].steps.length === 1) {
    const x = blocks[0].steps[0];
    const secs = x.durationSec;
    const lab = x.label && !/warm|cool/i.test(x.label) ? x.label : (x.low + x.high) / 2 < 58 ? 'Recovery' : 'Endurance';
    mainName = `${secs >= 3600 ? `${Math.floor(secs / 3600)}h${secs % 3600 ? String(Math.round((secs % 3600) / 60)).padStart(2, '0') : ''}` : `${Math.round(secs / 60)} min`} ${lab === 'Easy' ? 'Recovery' : lab}`;
  }
  // A set's last rep goes straight into the easy block after it (recovery between sets, or the cool-down):
  // its own rest would just add to that, so it's dropped — 3×(4′ on, 2′ off) + 6′ easy → 2×(4′/2′) + 4′ + 6′ easy
  const easy = (x: Step) => (x.low + x.high) / 2 < 62;
  for (let i = 0; i < blocks.length - 1; i++) {
    const b = blocks[i];
    const last = b.steps[b.steps.length - 1];
    if (b.reps > 1 && b.steps.length >= 2 && easy(last) && !easy(b.steps[0]) && easy(blocks[i + 1].steps[0])) {
      blocks.splice(i, 1, { ...b, reps: b.reps - 1 }, { name: b.name, reps: 1, steps: b.steps.slice(0, -1) });
      i++;
    }
  }
  const name = (mainName || (sport === 'run' ? 'Run' : sport === 'swim' ? 'Swim' : 'Ride')).replace(/^\w/, (c) => c.toUpperCase());
  return { name: sport !== 'ride' && !/run|swim/i.test(name) ? `${name} (${sport})` : name, sport, blocks, assumed: [...new Set(assumed)], skipped };
}
