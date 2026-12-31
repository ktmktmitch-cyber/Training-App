// How much training the plan uses: the hours you have (best result), the least that gets you to your
// goal (minimum effort) or the least that keeps the fitness you have (maintain).
//
// Maintaining: reduced-training studies (Hickson et al. 1981, 1985; reviewed by Mujika & Padilla
// 2000) found endurance fitness and VO2max held for up to ~15 weeks when training volume and
// frequency were cut by up to two-thirds, as long as intensity stayed the same. So: ~40% of your
// recent hours, never under 2 h, with the hard sessions kept.
// Minimum effort for an event: about the smallest week that still prepares you for the distance,
// built around the key sessions (one quality session and one long session in the event's sport);
// extra easy volume is the first thing to go. Longer events need more, because the long session
// itself is long.
// With a goal time and a prediction (running, triathlon swim and run), the hours follow how far you
// have to go and how fast you're getting there: the gap spread over the weeks left is the
// improvement needed per week; once there are 3+ weeks of saved predictions, that's compared with
// how fast your predicted time is actually dropping. Falling short adds hours (up to +50%), keeping
// pace or being ahead trims them (down to -25%). Never more than the hours you make available.
import type { GoalCheck } from './goalTime';
import type { EventType, GoalSettings } from './types';

/** Minimum-effort weekly hours by event. */
const MIN_HOURS: Record<EventType, number> = {
  crit: 4.5,
  cx: 4.5,
  mtb_xc: 5,
  tt: 4.5,
  hill_climb: 4.5,
  road_race: 5.5,
  gran_fondo: 6,
  gravel: 6,
  stage_race: 8,
  ultra: 8,
  run_5k: 3,
  run_10k: 3.5,
  run_half: 4.5,
  run_marathon: 6,
  run_ultra: 7,
  tri_sprint: 4.5,
  tri_olympic: 6,
  tri_70_3: 8,
  tri_ironman: 11,
  fitness: 4,
  maintain: 2,
};

export interface EffortCap {
  hours: number;
  why: string;
}

const half = (h: number) => Math.round(h * 2) / 2;

export function effortCap(goal: GoalSettings, ctx: { recentWeeklyHours: number | null; check?: GoalCheck | null }): EffortCap | null {
  const t = goal.eventType;
  if (t === 'maintain') {
    const basis = ctx.recentWeeklyHours ?? goal.typicalWeeklyHours;
    const hours = Math.max(2, half(basis * 0.4));
    return {
      hours,
      why: `Maintaining: ${hours} h a week, about 40% of the ${half(basis)} h you've ${ctx.recentWeeklyHours != null ? 'averaged over the last 8 weeks' : 'said is typical'}, with two hard sessions kept. Studies of reduced training found fitness holds for months on a third of the volume as long as the intensity stays.`,
    };
  }
  if (goal.approach !== 'minimum') return null;
  let hours = MIN_HOURS[t] ?? 4;
  if (t === 'gran_fondo' || t === 'gravel' || t === 'ultra') hours = Math.max(hours, goal.eventDurationHours * 1.2);
  const { factor, adj } = goalFactor(ctx.check ?? null);
  hours = Math.max(2, half(hours * factor));
  return { hours, why: `Minimum effort: about ${hours} h a week, built around the key sessions; extra easy volume is the first thing left out.${adj}` };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** How much to scale the minimum-effort hours for how far you are from your goal time and how fast you're closing in. */
export function goalFactor(check: GoalCheck | null): { factor: number; adj: string } {
  if (!check || check.gap == null) return { factor: 1, adj: '' };
  const clamp = (x: number) => Math.max(0.75, Math.min(1.5, x));
  if (check.gap <= -0.03) return { factor: 0.75, adj: ' You’re comfortably ahead of your goal time, so it trims more.' };
  if (check.gap <= 0) return { factor: 0.85, adj: ' You’re on track for your goal time, so it trims a little.' };
  const need = check.neededPerWeek ?? check.gap; // no date: treat the whole gap as this week's
  const p = check.progress;
  if (p) {
    const shortfall = need - Math.max(0, p.perWeek);
    if (shortfall <= 0) return { factor: 0.9, adj: ` You’re improving fast enough (≈${pct(p.perWeek)} a week vs ${pct(need)} needed), so it keeps the hours low.` };
    const f = clamp(1 + shortfall * 60);
    return { factor: f, adj: ` You’re improving ≈${pct(Math.max(0, p.perWeek))} a week and the goal needs ${pct(need)}, so it adds about ${Math.round((f - 1) * 100)}%.` };
  }
  const f = clamp(0.95 + need * 60);
  return { factor: f, adj: ` The goal needs ≈${pct(need)} faster a week${check.weeks ? ` over ${check.weeks} weeks` : ''}, so it ${f >= 1 ? `adds about ${Math.round((f - 1) * 100)}%` : 'keeps it lean'}. Once a few weeks of progress are saved, it also follows how fast you’re actually improving.` };
}
