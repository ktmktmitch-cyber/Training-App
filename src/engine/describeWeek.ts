// "Describe a week": a coach's week written as text ("Mon- Rest  Tues- 6x4 …  Sat- 3x12 … Vets, Kyle and Tin, 3x12 …")
// split into days, each built with describeWorkout. A day can have versions for named riders.
import { describeWorkout, type Described } from './describe';

export interface WeekVariant {
  /** names as written ("Vets", "Kyle", "Tin") */
  names: string[];
  text: string;
  workout: Described;
}
export interface WeekDay {
  /** 0 = Monday … 6 = Sunday */
  dow: number;
  text: string;
  rest: boolean;
  /** the day's workout for everyone (null on rest days or if nothing could be read) */
  workout: Described | null;
  variants: WeekVariant[];
  /** "… ride 3 hrs outside if you can. If you can't: 4x6 min Z4" — the fallback (sent in the workout's notes) */
  alt?: { text: string; workout: Described | null };
}
export interface DescribedWeek {
  days: WeekDay[];
  /** text before the first day name */
  preamble: string;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_RE = /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s*(?:[-–—:.)]|(?=\s*\n))\s*/gi;
const DOW: Record<string, number> = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
/** Short day names at the start of a line: "M- off", "T- …", "Th- …", "Fr- …", "Sa:", "Su)", "R" (Thursday). */
const SHORT_RE = /(^|\n)[ \t]*(m|tu|t|w|th|r|f|fr|sa|su|s)[ \t]*[-–—:.)][ \t]*/gi;
const SHORT: Record<string, number> = { m: 0, tu: 1, w: 2, we: 2, th: 3, r: 3, f: 4, fr: 4, sa: 5, su: 6 };
/** The same short names mid-line, when a pasted week has lost its line breaks ("M- off Tu- 4x15 … We- 1 hr"):
 * only two-letter names (and M) followed by a dash, so "w/", "z4-5" or "3x4 w 3 mins" aren't read as days. */
const SHORT_MID_RE = /(\s)(m|tu|we|th|fr|sa|su)[ \t]*[-–—:][ \t]+/gi;

/** Where each day starts: full names anywhere ("Tues- …"), short ones at the start of a line ("T- …"). A lone
 * T or S is read from the order: T after Monday is Tuesday, after Wednesday Thursday; S after Friday is Saturday, after Saturday Sunday. */
function dayMarks(input: string): { dow: number; at: number; end: number }[] {
  const marks: { dow: number; at: number; end: number }[] = [];
  for (const m of input.matchAll(DAY_RE)) marks.push({ dow: DOW[m[1].slice(0, 3).toLowerCase()], at: m.index!, end: m.index! + m[0].length });
  const short = [...input.matchAll(SHORT_RE)].map((m) => ({ key: m[2].toLowerCase(), at: m.index! + m[1].length, end: m.index! + m[0].length }));
  for (const m of input.matchAll(SHORT_MID_RE)) {
    const at = m.index! + m[1].length;
    if (!short.some((x) => x.at === at)) short.push({ key: m[2].toLowerCase(), at, end: m.index! + m[0].length });
  }
  short.sort((a, b) => a.at - b.at);
  // only when the text is laid out that way (two or more short day lines), so "S- …" in prose isn't taken as a day
  if (short.length >= 2) {
    for (const x of short) {
      if (marks.some((mk) => x.at < mk.end && mk.at < x.end)) continue;
      const before = marks.filter((mk) => mk.at < x.at).sort((a, b) => b.at - a.at)[0]?.dow ?? -1;
      const dow = x.key === 't' ? (before >= 2 ? 3 : 1) : x.key === 's' ? (before >= 5 ? 6 : 5) : SHORT[x.key];
      marks.push({ dow, at: x.at, end: x.end });
      marks.sort((a, b) => a.at - b.at);
    }
  }
  return marks.sort((a, b) => a.at - b.at);
}

/** True when the text names days ("Mon- …", "Tues: …", "M- …") — at least two of them. */
export function looksLikeWeek(text: string): boolean {
  return dayMarks(text).length >= 2;
}

/** "ride 3 hrs outside if you can. If you can't: 4x6 mins z4" → main + fallback. */
const ALT_RE = /\b(?:if (?:you )?(?:can['’]?t|cannot|can not|are unable)|if not|otherwise|if (?:it(?:['’]s| is)? )?(?:rain(?:s|ing|y)?|wet|cold|bad weather)|(?:or|else),? (?:indoors?|inside|on the (?:trainer|turbo|zwift)))\b[^:\n]*?(?::|,|-|–|\n)\s*/i;
const IF_CAN = /,?\s*\bif (?:you )?can\b\.?/gi;

/** "Vets, Kyle and Tin, 3x12 …": a version of the day for some riders. Names are capitalised words before a comma/colon and a workout. */
const VARIANT_RE = /(?:^|[\s.;])((?:[A-Z][\w'’-]*)(?:\s*(?:,|&|\band\b|\+|\/)\s*[A-Z][\w'’-]*)*)\s*[,:–-]\s*(?=\d+\s*x|\d+\s*(?:min|mins|m|h|hr|hrs|hour)\b)/g;
const NOT_NAMES = /^(z\d|zone|hr|ftp|rest|easy|then|and|with|warm|cool|recovery|sweet|tempo|threshold|vo2|endurance|base|long|group|ride|run|swim|intervals?|workout|session|race|sprints?|hills?|climbs?|indoor|outdoor|zwift|optional|am|pm|morning|evening|everyone|all)/i;

/** "——— Tuesday for vets: 10 WU 4x12 …" — a version of a day for some riders, written after the week. */
const FOR_RE = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s+for\s+(?:the\s+)?([^:\n]{1,40}?)\s*:\s*/gi;
const SEPARATOR = /\s*[—–_=*-]{3,}\s*/g;

export function describeWeek(input0: string, ftp: number): DescribedWeek {
  // pull out "<Day> for <who>:" sections (they run to the next one or the end) before reading the days
  const fors = [...input0.matchAll(FOR_RE)];
  const sections = fors.map((m, k) => ({
    dow: DOW[m[1].toLowerCase()],
    names: m[2].split(/\s*(?:,|&|\band\b|\+|\/)\s*/).map((x) => x.trim().replace(/^\w/, (c) => c.toUpperCase())).filter(Boolean),
    text: input0.slice(m.index! + m[0].length, k + 1 < fors.length ? fors[k + 1].index : input0.length).replace(SEPARATOR, ' ').trim(),
  }));
  const input = (fors.length ? input0.slice(0, fors[0].index) : input0).replace(SEPARATOR, '\n');
  const marks = dayMarks(input);
  const days: WeekDay[] = [];
  marks.forEach((mk, i) => {
    const text = input.slice(mk.end, i + 1 < marks.length ? marks[i + 1].at : input.length).trim();
    // split off versions for named riders
    const vs: { names: string[]; at: number; end: number }[] = [];
    for (const v of text.matchAll(VARIANT_RE)) {
      const names = v[1].split(/\s*(?:,|&|\band\b|\+|\/)\s*/).map((x) => x.trim()).filter(Boolean);
      if (!names.length || names.some((n) => NOT_NAMES.test(n))) continue;
      const at = v.index! + (v[0].length - v[0].trimStart().length);
      vs.push({ names, at, end: v.index! + v[0].length });
    }
    let mainText = (vs.length ? text.slice(0, vs[0].at) : text).trim();
    let alt: WeekDay['alt'];
    const am = mainText.match(ALT_RE);
    if (am && am.index! > 0) {
      const altText = mainText.slice(am.index! + am[0].length).trim();
      mainText = mainText.slice(0, am.index!).replace(IF_CAN, '').replace(/[\s.,;:]+$/, '').trim();
      if (altText) {
        const aw = describeWorkout(altText, ftp);
        alt = { text: altText, workout: aw.blocks.length ? aw : null };
      }
    }
    const variants: WeekVariant[] = vs.map((v, k) => {
      const t = text.slice(v.end, k + 1 < vs.length ? vs[k + 1].at : text.length).trim();
      return { names: v.names, text: t, workout: describeWorkout(t, ftp) };
    });
    const rest = /^(rest|off|day off|recovery day|no ride|nothing)\b/i.test(mainText) && !/\d/.test(mainText);
    const w = rest || !mainText ? null : describeWorkout(mainText, ftp);
    const existing = days.find((d) => d.dow === mk.dow);
    if (existing) return; // a day named twice: keep the first
    days.push({ dow: mk.dow, text: mainText, rest: rest || (!mainText && !variants.length), workout: w && w.blocks.length ? w : null, variants: variants.filter((v) => v.workout.blocks.length), ...(alt ? { alt } : {}) });
  });
  for (const s of sections) {
    const w = describeWorkout(s.text, ftp);
    if (!w.blocks.length || !s.names.length) continue;
    let d = days.find((x) => x.dow === s.dow);
    if (!d) days.push((d = { dow: s.dow, text: '', rest: false, workout: null, variants: [] }));
    d.variants.push({ names: s.names, text: s.text, workout: w });
    d.rest = false;
  }
  days.sort((a, b) => a.dow - b.dow);
  return { days, preamble: marks.length ? input.slice(0, marks[0].at).trim() : input.trim() };
}
