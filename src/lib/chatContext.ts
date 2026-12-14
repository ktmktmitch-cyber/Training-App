// The training context the chat assistant gets with each conversation: a plain-text snapshot of the
// rider's plan, readiness, load, power and recent rides, built from what the app already worked out.
import { addDays, fmtMinutes, fmtShort, mondayOf } from '../engine/dates';
import { PHASE_LABELS, type LastRest } from '../engine/periodization';
import type { PerformanceAnalysis } from '../engine/performance';
import type { PowerProfile } from '../engine/powerProfile';
import type { TrainingStatus } from '../engine/status';
import type { Activity, AthleteProfile, CalendarEvent, GoalSettings, ISODate, PlannedDay, Readiness, WeekPlan } from '../engine/types';

export interface ChatContextInput {
  asOf: ISODate;
  name: string | null;
  coach: boolean;
  goal: GoalSettings;
  profile: AthleteProfile | null;
  ftp: number;
  readiness: Readiness;
  status: TrainingStatus | null;
  plan: WeekPlan;
  nextPlan: WeekPlan | null;
  activities: Activity[];
  events: CalendarEvent[];
  performance: PerformanceAnalysis | null;
  power: PowerProfile | null;
  lastRest: LastRest | null;
}

/** The instructions: the same for everyone and every conversation (cached by the API). */
export const CHAT_INSTRUCTIONS = `You are the coach assistant inside a cycling training app. The app plans each rider's week from their intervals.icu data (Garmin/Strava rides, HRV, resting heart rate, sleep), their goal event and races, their available hours and a periodized season (base, build, peak, taper, with rest weeks). Riders open this chat to ask about their plan, their recovery and their training.

How to answer:
- Ground every answer in the rider's data below. Quote their actual numbers (dates, hours, TSS, watts, HRV, form) when they matter. If something isn't in the data, say so instead of guessing.
- Be a practical coach: give a clear recommendation first, then the short reason. Keep answers short enough to read on a phone: a few sentences or a short list. No long preambles.
- Fitness = CTL (42-day load), fatigue = ATL (7-day load), form = fitness minus fatigue (TSB). Form zones the app uses: above +20 transitional, +5 to +20 fresh, -10 to +5 grey zone, -30 to -10 optimal (productive training), below -30 high risk.
- You can't change the plan yourself. When the rider wants a change, tell them where to do it in the app: open a day on the Week tab to swap, shorten or move a workout, use "Easier"/"Shorter", or "↺ Recommended" to go back to the plan's pick; "Edit this week" / "Edit next week" for hours, days off and the longest ride; Settings for the usual week; the Season page for races, rest weeks and time off.
- The plan already adapts to readiness, fatigue and missed sessions. Explain its choices when asked (each planned day lists its reasons), and say plainly when you'd do something different and why.
- For illness, injury, chest pain, dizziness or anything medical, tell them to stop training and see a doctor; don't diagnose.
- Plain text with short paragraphs or simple "-" lists. No tables, no headings.`;

const r1 = (x: number) => Math.round(x * 10) / 10;
const num = (x: number | null | undefined, unit = '') => (x == null || !Number.isFinite(x) ? 'unknown' : `${Math.round(x)}${unit}`);

function dayLine(d: PlannedDay): string {
  const date = `${fmtShort(d.date)}`;
  const parts: string[] = [];
  if (d.ride) {
    const w = d.ride;
    parts.push(`${w.name} (${fmtMinutes(w.durationMin)}, ~${Math.round(w.tss)} TSS${w.key ? ', quality session' : ''}${w.fixed ? `, ${w.fixed}` : ''})`);
    if (w.why?.length) parts.push(`why: ${w.why.slice(0, 2).join(' ')}`);
  } else parts.push('Rest day');
  for (const x of d.extras ?? []) parts.push(`+ ${x.name} (${fmtMinutes(x.durationMin)})`);
  if (d.strength) parts.push(`+ strength: ${d.strength.title} (${d.strength.durationMin} min)`);
  if (d.notes?.length) parts.push(`notes: ${d.notes.slice(0, 2).join(' ')}`);
  return `- ${date}: ${parts.join(' · ')}`;
}

function weekBlock(title: string, plan: WeekPlan, from: ISODate, to: ISODate): string[] {
  const days = plan.days.filter((d) => d.date >= from && d.date <= to);
  if (!days.length) return [];
  const mw = plan.macroWeek;
  const head = mw ? ` — ${PHASE_LABELS[mw.phase]} phase, ${mw.weekType} week (${mw.focus})` : '';
  return [`${title}${head}:`, ...days.map(dayLine)];
}

/** A plain-text snapshot of the rider's training for the chat's system prompt. */
export function buildChatContext(c: ChatContextInput): string {
  const L: string[] = [];
  const today = c.asOf;
  L.push(`Today is ${fmtShort(today)} (${today}).${c.name ? ` The rider is ${c.name}${c.coach ? ', who is also the team coach' : ''}.` : ''}`);

  // Goal and races
  const g = c.goal;
  L.push('', 'GOAL AND RACES');
  L.push(`- Goal event: ${g.eventName || 'not set'}${g.eventDate ? ` on ${fmtShort(g.eventDate)} (${g.eventDate})` : ''}, type ${g.eventType}, about ${g.eventDurationHours} h.`);
  const races = [
    ...(g.races ?? []).map((r) => ({ date: r.date, name: r.name, pri: r.priority })),
    ...c.events.filter((e) => /^RACE_/.test(e.category)).map((e) => ({ date: e.date, name: e.name, pri: e.category.replace('RACE_', '') })),
  ]
    .filter((r) => r.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const seen = new Set<string>();
  for (const r of races) {
    const k = `${r.date}|${r.name.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (seen.size > 8) break;
    L.push(`- ${r.pri} race: ${r.name} on ${fmtShort(r.date)} (${r.date})`);
  }
  for (const o of (g.offRanges ?? []).filter((o) => o.end >= today).slice(0, 4)) L.push(`- Time off: ${fmtShort(o.start)} to ${fmtShort(o.end)}${o.note ? ` (${o.note})` : ''}`);

  // Fitness and recovery
  const r = c.readiness;
  L.push('', 'FITNESS, FATIGUE AND RECOVERY (latest)');
  L.push(`- Fitness (CTL) ${num(r.ctl)}, fatigue (ATL) ${num(r.atl)}, form (TSB) ${num(r.tsb)}${r.rampRate != null ? `, fitness change over the last week ${r1(r.rampRate)}` : ''}.`);
  if (c.status) L.push(`- Training state: ${c.status.label}. ${c.status.detail}`);
  L.push(`- Readiness today: ${r.status}${r.score != null ? ` (${Math.round(r.score)}/100)` : ''}. ${r.summary}`);
  const h = r.hrv;
  if (h.today != null || h.avg7 != null)
    L.push(`- HRV: last night ${num(h.today, ' ms')}, 7-day average ${num(h.avg7, ' ms')}, normal range ${num(h.low)}–${num(h.high, ' ms')}, status ${h.status ?? 'unknown'}.`);
  if (r.rhr.today != null || r.rhr.avg7 != null) L.push(`- Resting HR: last night ${num(r.rhr.today, ' bpm')}, 7-day average ${num(r.rhr.avg7, ' bpm')}, baseline ${num(r.rhr.baseline, ' bpm')}.`);
  if (r.sleepAvg3h != null) L.push(`- Sleep: ${r1(r.sleepAvg3h)} h average over the last 3 nights.`);
  for (const f of r.flags.filter((f) => f.level !== 'good').slice(0, 5)) L.push(`- Readiness note (${f.level}): ${f.title}. ${f.detail}`);
  if (c.lastRest?.week) L.push(`- Last rest week: week of ${fmtShort(c.lastRest.week)}${c.lastRest.weeksAgo != null ? `, ${c.lastRest.weeksAgo} weeks ago` : ''}.`);

  // Power
  L.push('', 'POWER');
  const kg = c.profile?.weightKg ?? null;
  const est = c.performance?.ftp.estimate ?? null;
  L.push(`- FTP used for workouts: ${num(c.ftp, ' W')}${kg ? ` (${r1(c.ftp / kg)} W/kg at ${r1(kg)} kg)` : ''}. intervals.icu eFTP: ${num(c.profile?.eftp, ' W')}.${est ? ` The app's FTP estimate: ${Math.round(est)} W (${c.performance!.ftp.confidence} confidence).` : ''}`);
  if (c.power) {
    const p = c.power;
    L.push(`- Power profile (${p.window ?? 'recent'}): 5 s ${p.watts.sprint} W, 1 min ${p.watts.anaerobic} W, 5 min ${p.watts.vo2} W, 20 min-based threshold ${p.watts.threshold} W. Rider type: ${p.type}; strength ${p.strength}, limiter ${p.limiter}.`);
  }

  // The plan
  const mon = mondayOf(today);
  const sun = addDays(mon, 6);
  L.push('', 'THE PLAN');
  L.push(...weekBlock(`This week (from today to Sunday ${fmtShort(sun)})`, c.plan, today, sun));
  const nextDays = [...c.plan.days, ...(c.nextPlan?.days ?? [])].filter((d) => d.date > sun && d.date <= addDays(sun, 7));
  if (nextDays.length) {
    const mw = c.nextPlan?.macroWeek;
    L.push(`Next week${mw ? ` — ${PHASE_LABELS[mw.phase]} phase, ${mw.weekType} week (${mw.focus})` : ''}:`);
    const seenD = new Set<string>();
    for (const d of nextDays) if (!seenD.has(d.date)) (seenD.add(d.date), L.push(dayLine(d)));
  }
  if (c.plan.summary.length) L.push('Plan summary: ' + c.plan.summary.slice(0, 6).join(' '));
  if (c.plan.warnings.length) L.push('Plan warnings: ' + c.plan.warnings.slice(0, 4).join(' '));

  // Recent training
  const since = addDays(today, -21);
  const acts = c.activities
    .filter((a) => a.date >= since && a.date <= today && a.movingSec >= 600)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTime ?? '').localeCompare(a.startTime ?? ''))
    .slice(0, 30);
  L.push('', 'RECENT ACTIVITIES (last 3 weeks, newest first)');
  if (!acts.length) L.push('- None in the data.');
  for (const a of acts) {
    const bits = [`${fmtMinutes(Math.round(a.movingSec / 60))}`];
    if (a.tss != null) bits.push(`${Math.round(a.tss)} TSS`);
    if (a.intensity != null) bits.push(`IF ${a.intensity.toFixed(2)}`);
    if (a.normalizedPower) bits.push(`NP ${Math.round(a.normalizedPower)} W`);
    if (a.avgHr) bits.push(`avg HR ${Math.round(a.avgHr)}`);
    if (a.distanceM) bits.push(`${r1(a.distanceM / 1609.344)} mi`);
    L.push(`- ${fmtShort(a.date)}: ${a.name} [${a.type}] — ${bits.join(', ')}`);
  }
  return L.join('\n');
}
