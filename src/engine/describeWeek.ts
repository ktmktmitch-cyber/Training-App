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
}
export interface DescribedWeek {
  days: WeekDay[];
  /** text before the first day name */
  preamble: string;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_RE = /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s*(?:[-–—:.)]|(?=\s*\n))\s*/gi;
const DOW: Record<string, number> = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };

/** True when the text names days ("Mon- …", "Tues: …") — at least two of them. */
export function looksLikeWeek(text: string): boolean {
  return (text.match(DAY_RE) ?? []).length >= 2;
}

/** "Vets, Kyle and Tin, 3x12 …": a version of the day for some riders. Names are capitalised words before a comma/colon and a workout. */
const VARIANT_RE = /(?:^|[\s.;])((?:[A-Z][\w'’-]*)(?:\s*(?:,|&|\band\b|\+|\/)\s*[A-Z][\w'’-]*)*)\s*[,:–-]\s*(?=\d+\s*x|\d+\s*(?:min|mins|m|h|hr|hrs|hour)\b)/g;
const NOT_NAMES = /^(z\d|zone|hr|ftp|rest|easy|then|and|with|warm|cool|recovery|sweet|tempo|threshold|vo2|endurance|base|long|group|ride|run|swim|intervals?|workout|session|race|sprints?|hills?|climbs?|indoor|outdoor|zwift|optional|am|pm|morning|evening|everyone|all)/i;

export function describeWeek(input: string, ftp: number): DescribedWeek {
  const marks: { dow: number; at: number; end: number }[] = [];
  for (const m of input.matchAll(DAY_RE)) marks.push({ dow: DOW[m[1].slice(0, 3).toLowerCase()], at: m.index!, end: m.index! + m[0].length });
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
    const mainText = (vs.length ? text.slice(0, vs[0].at) : text).trim();
    const variants: WeekVariant[] = vs.map((v, k) => {
      const t = text.slice(v.end, k + 1 < vs.length ? vs[k + 1].at : text.length).trim();
      return { names: v.names, text: t, workout: describeWorkout(t, ftp) };
    });
    const rest = /^(rest|off|day off|recovery day|no ride|nothing)\b/i.test(mainText) && !/\d/.test(mainText);
    const w = rest || !mainText ? null : describeWorkout(mainText, ftp);
    const existing = days.find((d) => d.dow === mk.dow);
    if (existing) return; // a day named twice: keep the first
    days.push({ dow: mk.dow, text: mainText, rest: rest || (!mainText && !variants.length), workout: w && w.blocks.length ? w : null, variants: variants.filter((v) => v.workout.blocks.length) });
  });
  days.sort((a, b) => a.dow - b.dow);
  return { days, preamble: marks.length ? input.slice(0, marks[0].at).trim() : input.trim() };
}
