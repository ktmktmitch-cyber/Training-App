// Race day: a timeline worked back from the start, and a log of how each race went.
import { addDays, diffDays } from './dates';
import { fuelSummary, fuelTargets } from './fueling';
import { isAppRace } from './periodization';
import type { Activity, CalendarEvent, GoalSettings, ISODate, RacePriority, RaceResult, Wellness } from './types';

export interface TimelineStep {
  /** minutes relative to the start (negative = before) */
  offset: number;
  title: string;
  detail: string;
}

const hhmm = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
/** "HH:MM" for a step, given the start time */
export function stepTime(start: string, offset: number): string {
  const t = (((hhmm(start) + offset) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * The plan for race day. Short races (crits, the Little 500, anything under ~75 min) need a longer, sharper
 * warm-up that ends close to the start; long races a short easy one, since the first hour warms you up.
 */
export function raceDayTimeline(durationMin: number, weightKg: number | null): TimelineStep[] {
  const short = durationMin < 75;
  const g = (perKg: number, fallback: string) => (weightKg ? `~${Math.round(perKg * weightKg)} g carbs` : fallback);
  const steps: TimelineStep[] = [
    { offset: -210, title: 'Pre-race meal', detail: `${g(2, '2 g carbs per kg')} — familiar, low in fibre and fat (rice, oats, bagel, banana). Sip 500 ml water with electrolytes.` },
    { offset: -90, title: 'Arrive & set up', detail: 'Pick up your number, pin it, check tyres and gears, fill bottles. Find the start and the course’s tricky corners.' },
  ];
  if (short) {
    steps.push(
      { offset: -50, title: 'Warm-up (about 35 min)', detail: '10 min easy → 5 min building to tempo → 3 × 1 min at threshold (1 min easy between) → 3 × 10–15 s sprints at race cadence → easy spin. It should feel like you’re ready to go hard from the gun.' },
      { offset: -30, title: 'Top up', detail: `A gel or ${g(0.3, '20–30 g carbs')} and a few sips; caffeine (3 mg/kg) about now if you’re used to it.` },
      { offset: -12, title: 'Finish the warm-up', detail: 'Roll to the start line. Stay warm — keep moving, jacket on if it’s cold. Short races start fast, so don’t let your legs go cold.' },
    );
  } else {
    steps.push(
      { offset: -30, title: 'Warm-up (10–15 min)', detail: 'Easy spin with 2–3 short pick-ups. The first hour of a long race warms you up — save the matches.' },
      { offset: -20, title: 'Top up', detail: `A gel or ${g(0.3, '20–30 g carbs')}; caffeine (3 mg/kg) now if you’re used to it.` },
    );
  }
  const f = fuelTargets({ durationMin, intensity: 'hard', category: 'race' });
  steps.push(
    { offset: 0, title: 'Start', detail: f.carbsPerHour[0] ? `During the race: ${fuelSummary(f)}. Eat early — from 20–30 min in — before you feel you need it.` : `Too short to need food during${durationMin >= 45 ? ' — a bottle with carb drink is plenty' : ''} — just race.` },
    { offset: durationMin + 30, title: 'Recover & log it', detail: `${weightKg ? `~${Math.round(weightKg)} g carbs + ${Math.round(weightKg * 0.3)} g protein` : 'Carbs + 20–40 g protein'} within an hour, then note how it went while it’s fresh.` },
  );
  return steps;
}

export interface PastRace {
  key: string;
  date: ISODate;
  name: string;
  priority: RacePriority | null;
}

export const raceKey = (date: ISODate, name: string) => `${date}|${name.trim().toLowerCase()}`;

/** Races you've done: the app's races, races on your intervals.icu calendar and a past goal event, newest first. */
export function pastRaces(goal: GoalSettings, events: CalendarEvent[], asOf: ISODate): PastRace[] {
  const out = new Map<string, PastRace>();
  const add = (date: ISODate, name: string, priority: RacePriority | null) => {
    if (diffDays(date, asOf) > 0) return; // still to come (today counts once it's done)
    const k = raceKey(date, name);
    if (!out.has(k)) out.set(k, { key: k, date, name, priority });
  };
  for (const r of goal.races ?? []) add(r.date, r.name, r.priority);
  if (goal.eventDate && goal.eventType !== 'fitness' && goal.eventType !== 'maintain') add(goal.eventDate, goal.eventName || 'Goal event', 'A');
  for (const e of events)
    if (e.category.startsWith('RACE_') && !isAppRace(e) && !(e.externalId ?? '').startsWith('trainingapp-race-')) add(e.date, e.name, e.category.slice(5) as RacePriority);
  return [...out.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Fitness and form going into the race (the previous evening, as intervals.icu shows it). */
export function formOn(date: ISODate, wellness: Wellness[]): { fitness: number | null; form: number | null } {
  const w = wellness.find((x) => x.date === addDays(date, -1));
  if (!w || w.ctl == null || w.atl == null) return { fitness: null, form: null };
  return { fitness: Math.round(w.ctl), form: Math.round(w.ctl - w.atl) };
}

/** The ride that was the race: one named like it, else that day's hardest ride. */
export function raceActivity(date: ISODate, name: string, activities: Activity[]): Activity | null {
  const day = activities.filter((a) => a.date === date && a.isRide);
  const words = name.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  return day.find((a) => words.some((w) => a.name.toLowerCase().includes(w))) ?? [...day].sort((a, b) => (b.tss ?? 0) - (a.tss ?? 0))[0] ?? null;
}

export function resultFor(results: RaceResult[] | undefined, key: string): RaceResult | null {
  return results?.find((r) => r.key === key) ?? null;
}
