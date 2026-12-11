// Training state — ONE calculation used everywhere (your Progress tab, the team leaderboard, rider pages
// and the coach's tables), from:
//  * fitness/fatigue/form history (intervals.icu CTL/ATL/TSB, all sports) — the most robust signal of
//    sustained load, regardless of sport or power meter;
//  * when you last trained and how much (an athlete who stopped is Inactive, whatever their fitness);
//  * performance: power PRs ≥ 1 min / eFTP trend, and the app's conditions-adjusted analysis where loaded;
//  * HRV where available (your own data / coached riders).
// Form (TSB) and the fatigue/fitness ratio flag acute strain and functional overreaching (high fatigue for
// weeks without fitness rising — the pattern that precedes non-functional overreaching / overtraining).
// "Now" is the last completed day: intervals.icu's value for today already counts today's *planned*
// workout, which would show strain before you've ridden — so today counts only once you've trained.
import { addDays, diffDays } from './dates';
import type { TeamRider } from './team';
import type { ISODate } from './types';

export type TeamStateKey = 'improving' | 'peaking' | 'maintaining' | 'plateau' | 'recovering' | 'detraining' | 'unproductive' | 'overreaching' | 'strained' | 'inactive' | 'nodata';

export interface TeamState {
  key: TeamStateKey;
  label: string;
  symbol: string;
  why: string;
  basis: string;
  ctlChange28: number | null;
}

export const STATE_META: Record<TeamStateKey, { label: string; symbol: string; tone: 'good' | 'info' | 'neutral' | 'warn' | 'serious' | 'bad' }> = {
  improving: { label: 'Improving', symbol: '↗', tone: 'good' },
  peaking: { label: 'Peaking', symbol: '★', tone: 'good' },
  maintaining: { label: 'Maintaining', symbol: '→', tone: 'info' },
  plateau: { label: 'Plateauing', symbol: '▬', tone: 'neutral' },
  recovering: { label: 'Recovering', symbol: '↺', tone: 'info' },
  detraining: { label: 'Detraining', symbol: '↘', tone: 'warn' },
  unproductive: { label: 'Unproductive', symbol: '↯', tone: 'serious' },
  overreaching: { label: 'Overreaching', symbol: '⚠', tone: 'serious' },
  strained: { label: 'Strained', symbol: '!', tone: 'bad' },
  inactive: { label: 'Inactive', symbol: '○', tone: 'neutral' },
  nodata: { label: 'No data', symbol: '?', tone: 'neutral' },
};

const MIN_PR_SECS = 60; // sprint PRs say little about aerobic fitness

function prSecs(d: string): number {
  const m = d.match(/([\d.]+)\s*(s|min|h)/);
  if (!m) return 0;
  const v = Number(m[1]);
  return m[2] === 's' ? v : m[2] === 'min' ? v * 60 : v * 3600;
}

/** Days without any training before an athlete counts as Inactive. */
export const INACTIVE_DAYS = 7;
/** …or this little training over 4 weeks (with fitness this low): barely training. */
const LOW_HOURS_28 = 4;

export interface StateInput {
  asOf: ISODate;
  /** daily fitness/fatigue (CTL/ATL) */
  series: { date: ISODate; ctl: number; atl: number }[];
  /** last day with any training (null = none in the data) */
  lastActivity: ISODate | null;
  /** hours trained in the last 28 days */
  hours28: number;
  /** dates of power PRs ≥ 1 min */
  prDates?: ISODate[];
  /** eFTP change over 4 weeks, % */
  eftpDelta28?: number | null;
  hrvLow?: boolean;
  perf?: 'improving' | 'stable' | 'declining' | 'unknown' | null;
  hasPower: boolean;
  /** hours undercount the training (e.g. Strava rides intervals.icu can't share) — don't judge by hours */
  hoursUnreliable?: boolean;
}

export interface StateResult extends TeamState {
  ctl: number | null;
  form: number | null;
  eftpDelta28: number | null;
}

export function computeTrainingState(inp: StateInput): StateResult {
  const { asOf } = inp;
  const sinceAct = inp.lastActivity ? diffDays(asOf, inp.lastActivity) : null;
  const trainedToday = sinceAct === 0;
  const t = inp.series.filter((p) => p.date < asOf || (trainedToday && p.date === asOf)).sort((a, b) => a.date.localeCompare(b.date));
  // intervals.icu counts planned workouts on the day they're planned: a trailing day after your last
  // activity whose fatigue still rose (impossible without training) holds planned load — leave it out
  while (t.length > 1 && inp.lastActivity && t[t.length - 1].date > inp.lastActivity && t[t.length - 1].atl > t[t.length - 2].atl * Math.exp(-1 / 7) + 0.5) t.pop();
  const hasPower = inp.hasPower;
  const basis = hasPower ? 'fitness, form, recent training and power' : 'fitness, form and recent training (no power data)';
  const last = t[t.length - 1];
  const ctl = last?.ctl ?? null;
  const form = last ? last.ctl - last.atl : null;
  const make = (key: TeamStateKey, why: string, d28: number | null = null): StateResult => ({ key, ...STATE_META[key], why, basis, ctlChange28: d28, ctl, form, eftpDelta28: inp.eftpDelta28 ?? null });
  const sig = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
  const at = (daysAgo: number) => {
    const target = addDays(last.date, -daysAgo);
    let best: (typeof t)[number] | null = null;
    for (const p of t) if (p.date <= target) best = p;
    return best;
  };
  const p28 = last ? at(28) : null;
  const d28 = last && p28 ? last.ctl - p28.ctl : null;

  // ----- inactive: stopped training (or barely training), whatever the fitness number says -----
  if (sinceAct == null && inp.hours28 <= 0) return make('inactive', 'No training in the data.', d28);
  // fitness built from nothing in the last 4 weeks: just started (or just connected) — too early to judge
  if (last && p28 && p28.ctl < 1 && last.ctl > 0 && (sinceAct == null || sinceAct < INACTIVE_DAYS))
    return make('nodata', 'Just started training (or just connected) — needs about 4 weeks of history.', d28);
  if (sinceAct != null && sinceAct >= INACTIVE_DAYS) {
    return make('inactive', `No training for ${sinceAct} days${d28 != null && d28 < -1 ? ` — fitness ${sig(d28)} in 4 weeks` : ''}${sinceAct > 14 ? ' (or activities aren’t reaching intervals.icu)' : ''}.`, d28);
  }
  if (!inp.hoursUnreliable && inp.hours28 < LOW_HOURS_28 && (ctl == null || ctl < 15)) return make('inactive', `Barely training: ${inp.hours28.toFixed(1)} h in the last 4 weeks.`, d28);
  if (!last || !p28 || t.length < 10 || diffDays(last.date, p28.date) < 21) return make('nodata', 'Needs about 4 weeks of intervals.icu fitness history.', d28);

  const c = last.ctl;
  const f = last.ctl - last.atl;
  const d7 = c - (at(7)?.ctl ?? c);
  const dd28 = d28 as number;
  const ctl28 = p28.ctl;
  const recent = t.filter((p) => diffDays(last.date, p.date) < 14).map((p) => p.ctl - p.atl);
  const avgForm14 = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
  const relForm = c >= 20 ? f / c : 0;
  const prs28 = (inp.prDates ?? []).filter((d) => diffDays(asOf, d) <= 28 && diffDays(asOf, d) >= 0);
  const prs56 = (inp.prDates ?? []).filter((d) => diffDays(asOf, d) <= 56 && diffDays(asOf, d) >= 0);
  const max90 = Math.max(...t.filter((p) => diffDays(last.date, p.date) <= 90).map((p) => p.ctl));
  const upThresh = Math.max(3, ctl28 * 0.08);
  const downThresh = Math.max(4, ctl28 * 0.12);
  const eftpDown = inp.eftpDelta28 != null && inp.eftpDelta28 < -2;
  const pct = c >= 10 ? ` (${Math.round((f / c) * 100)}% of fitness)` : '';

  // Weeks of deep fatigue without fitness rising is the more serious pattern: check it first
  if (avgForm14 < -25 && dd28 <= 1) return make('overreaching', `Form has averaged ${Math.round(avgForm14)} for two weeks but fitness isn’t rising (${sig(dd28)} in 4 weeks) — risk of overtraining. Plan a recovery week.`, dd28);
  // Deep fatigue right now: intervals.icu's high-risk form zone (below −30 % of fitness, or −30 outright).
  // The % only means something once fitness is established — at low fitness any ride swings it.
  const deep = f < -30 || (c >= 20 && relForm < -0.3);
  const rising = dd28 >= upThresh;
  const perfFalling = eftpDown || inp.perf === 'declining';
  // Fitness clearly rising (and performance not falling) is a productive block, even mid-overload:
  // that's Improving — the heavy fatigue is noted, not the headline. Only an extreme dip outranks it.
  const extreme = f < -45 || (c >= 20 && relForm < -0.6);
  if (deep && (!rising || perfFalling || extreme)) {
    return make(
      'strained',
      rising
        ? `Fitness is rising (${sig(dd28)} in 4 weeks), but fatigue is far above it: form ${Math.round(f)}${pct}. Ease off for a few days so the work turns into fitness.`
        : `Fatigue is far above fitness: form ${Math.round(f)}${pct} — high-risk zone. Ease off for a few days.`,
      dd28,
    );
  }
  if (inp.hrvLow && dd28 < upThresh) return make('strained', 'HRV is suppressed without a big jump in load — likely life stress, illness or poor sleep. Keep things easy.', dd28);
  if (dd28 <= -downThresh) return make('detraining', `Fitness ${sig(dd28)} over 4 weeks — training load has dropped.`, dd28);
  if (d7 < -2 && f > 5) return make('recovering', `Lighter training lately: fitness ${sig(d7)} this week, form +${Math.round(f)} — absorbing training or resting.`, dd28);
  if (f >= 5 && f <= 25 && c >= 0.92 * max90 && c >= 20) return make('peaking', `Fresh (form +${Math.round(f)}) with fitness near its high — ideal for racing or testing.`, dd28);
  if (d7 < -1 && f > 5) return make('recovering', `Lighter training lately: fitness ${sig(d7)} this week, form +${Math.round(f)} — absorbing training or resting.`, dd28);
  if (dd28 >= upThresh && (eftpDown || inp.perf === 'declining')) return make('unproductive', `Load is rising (${sig(dd28)} fitness in 4 weeks) but performance is falling${eftpDown ? ` (eFTP ${inp.eftpDelta28}%)` : ''} — recovery may not be keeping up.`, dd28);
  if (dd28 >= upThresh || (prs28.length > 0 && dd28 >= 0) || (inp.perf === 'improving' && dd28 > -downThresh / 2)) {
    const why = dd28 >= upThresh ? `Fitness ${sig(dd28)} over 4 weeks` : `Load steady (${sig(dd28)} fitness) but performance is improving`;
    const prTxt = prs28.length ? ` · ${prs28.length} power PR${prs28.length === 1 ? '' : 's'} (≥1 min) this month` : '';
    const ft = inp.eftpDelta28 != null ? ` · eFTP ${inp.eftpDelta28 >= 0 ? '+' : ''}${inp.eftpDelta28}%` : '';
    const tired = deep || f < -20 ? ` Fatigue is high right now: form ${Math.round(f)}${pct}. Keep the easy days easy so it turns into fitness.` : '';
    return make('improving', `${why}${prTxt}${ft}.${tired}`, dd28);
  }
  if (c >= 20 && Math.abs(dd28) < 3 && prs56.length === 0 && inp.perf !== 'improving' && (inp.hoursUnreliable || inp.hours28 >= 10)) return make('plateau', `Training steadily, but fitness (${sig(dd28)} in 4 weeks) and power haven’t moved in 8 weeks — time to change the stimulus.`, dd28);
  return make('maintaining', `Fitness steady (${sig(dd28)} over 4 weeks). Add load to keep improving.`, dd28);
}

/** A rider's state from the shared team data. */
export function riderTrainingState(r: TeamRider, asOf: ISODate): StateResult {
  const series = r.trend.map((p) => ({ date: p.date, ctl: p.fitness, atl: p.fatigue }));
  const rides = r.recent_rides.map((x) => x.date).sort();
  // weeks: Monday-start weekly totals (all activities the dashboard counts)
  const wk = [...r.weeks].sort((a, b) => a.week.localeCompare(b.week));
  const hours28 = wk.filter((w) => diffDays(asOf, w.week) < 28).reduce((a, w) => a + w.hours, 0);
  const lastWeekWithHours = [...wk].reverse().find((w) => w.hours > 0);
  // the last activity: the latest ride, or (if only other activities) the latest day load shows up in the trend
  let lastActivity: ISODate | null = rides[rides.length - 1] ?? null;
  // (not the snapshot's last day: intervals.icu's value for that day can already hold planned workouts —
  // e.g. one the coach sent for that day — which would look like training that didn't happen)
  const snapDay = r.trend.reduce((m, p) => (p.date > m ? p.date : m), '');
  const tr = [...r.trend].filter((p) => p.date < asOf && p.date < snapDay).sort((a, b) => a.date.localeCompare(b.date));
  for (let i = tr.length - 1; i > 0; i--) {
    // fatigue rises only on a day with load (ATL decays ~13 %/day otherwise)
    if (tr[i].fatigue > tr[i - 1].fatigue * Math.exp(-1 / 7) + 0.5) {
      if (!lastActivity || tr[i].date > lastActivity) lastActivity = tr[i].date;
      break;
    }
  }
  if (!lastActivity && lastWeekWithHours) lastActivity = addDays(lastWeekWithHours.week, 6) < asOf ? addDays(lastWeekWithHours.week, 6) : asOf;
  const prDates = r.prs.filter((p) => p.date && prSecs(p.duration) >= MIN_PR_SECS).map((p) => p.date as ISODate);
  return computeTrainingState({ asOf, series, lastActivity, hours28, prDates, hasPower: r.eftp_watts != null || r.prs.length > 0, hoursUnreliable: (r.hidden_strava ?? 0) > 0 });
}
