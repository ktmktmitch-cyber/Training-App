// Ride context: things you log about a ride that change heart rate at a given power, so the app's
// heart-rate based numbers (power at LTHR, efficiency, aerobic decoupling, heat acclimation) aren't
// fooled by them.
//
// How they're used:
//  * Once at least 4 rides carry a tag (and at least 4 don't), the conditions model learns YOUR effect
//    of it in bpm (like it does for temperature and indoor riding) and standardises it away.
//  * Until then, tags with a strong effect keep that ride out of the heart-rate model and out of
//    aerobic decoupling, so a Vyvanse day or a fan-less trainer session doesn't look like lost fitness.
//  * Indoor tags mark the ride as indoor; riding indoors without a fan counts as heat exposure.
//
// Typical effects (literature, individual responses vary a lot — which is why it's learned per rider):
//  * Caffeine 3-6 mg/kg: little change in submaximal exercise HR (±0-5 bpm); lower perceived effort.
//  * Prescription stimulants (lisdexamfetamine/Vyvanse, amphetamine, methylphenidate): raise resting
//    and exercise HR, commonly ~5-10 bpm.
//  * Indoor without a fan: no convective cooling → core temperature and HR climb steadily (cardiac drift).
//  * Dehydration: ~+3-5 bpm per 1 % of body mass lost; fasted/under-fuelled riding raises drift late on.
//  * Illness, short sleep and altitude raise HR at a given power.
import { addDays } from './dates';
import type { Activity, Wellness } from './types';

export type RideTag = 'caffeine' | 'stimulant' | 'alcohol' | 'fan' | 'no_fan' | 'fasted' | 'underfuelled' | 'hot' | 'unwell' | 'short_sleep' | 'altitude';

export interface RideTagDef {
  key: RideTag;
  label: string;
  short: string;
  /** strong: kept out of HR metrics until its effect can be learned; mild: kept in (learned when possible) */
  effect: 'strong' | 'mild' | 'none';
  /** learnable as a personal bpm effect (illness is never "normal", so it's always excluded instead) */
  learn: boolean;
  indoor?: boolean;
  why: string;
}

export const RIDE_TAGS: RideTagDef[] = [
  { key: 'caffeine', label: 'Caffeine', short: 'Caffeine', effect: 'mild', learn: true, why: 'Usually little change in heart rate at the same power (0-5 bpm), but it lowers how hard the effort feels.' },
  { key: 'stimulant', label: 'Stimulant medication (Vyvanse, Adderall, Ritalin…)', short: 'Stimulant', effect: 'strong', learn: true, why: 'Prescription stimulants commonly raise heart rate by ~5-10 bpm at rest and during exercise.' },
  { key: 'alcohol', label: 'Drank the night before', short: 'Drank last night', effect: 'strong', learn: true, why: 'Alcohol the evening before typically raises heart rate ~3-8 bpm at the same power (dehydration, disturbed sleep, lower HRV) and makes hard efforts feel harder and fall short. Ticked automatically when your journal has drinks the day before.' },
  { key: 'fan', label: 'Indoor, with fan', short: 'Indoor + fan', effect: 'none', learn: false, indoor: true, why: 'Marks the ride as indoor (the normal indoor case).' },
  { key: 'no_fan', label: 'Indoor, no fan', short: 'Indoor, no fan', effect: 'strong', learn: true, indoor: true, why: 'Without airflow you can’t shed heat, so core temperature and heart rate climb through the ride. Counts as heat exposure.' },
  { key: 'fasted', label: 'Fasted', short: 'Fasted', effect: 'mild', learn: true, why: 'Can raise heart-rate drift late in longer rides as glycogen runs low.' },
  { key: 'underfuelled', label: 'Under-fuelled / dehydrated', short: 'Low fuel/fluid', effect: 'strong', learn: true, why: 'Dehydration raises heart rate roughly 3-5 bpm per 1 % of body weight lost and inflates decoupling.' },
  { key: 'hot', label: 'Hot / humid', short: 'Hot', effect: 'strong', learn: true, why: 'Heat raises heart rate at the same power; use it when your bike computer’s temperature is missing or wrong.' },
  { key: 'unwell', label: 'Unwell / coming down with something', short: 'Unwell', effect: 'strong', learn: false, why: 'Illness raises heart rate and isn’t representative — always kept out of fitness numbers.' },
  { key: 'short_sleep', label: 'Short sleep the night before', short: 'Short sleep', effect: 'mild', learn: true, why: 'Sleep loss can nudge heart rate up and makes efforts feel harder. Ticked automatically when last night’s sleep (from your watch/ring) was under 6 h or well under your usual, or your journal has disturbed sleep.' },
  { key: 'altitude', label: 'Altitude', short: 'Altitude', effect: 'strong', learn: true, why: 'Less oxygen means a higher heart rate at the same power until you acclimatise.' },
];
export const RIDE_TAG_BY_KEY = Object.fromEntries(RIDE_TAGS.map((t) => [t.key, t])) as Record<RideTag, RideTagDef>;

export type RideContext = Record<string, RideTag[]>;

/** A night counts as short under 6 h, or 1.5 h+ under your usual (median of the 4 weeks before). */
export const SHORT_SLEEP_H = 6;
export function shortSleepOn(date: string, wellness: readonly Pick<Wellness, 'date' | 'sleepSec'>[]): { hours: number; usual: number | null } | null {
  const night = wellness.find((w) => w.date === date)?.sleepSec;
  if (!night) return null;
  const prior = wellness
    .filter((w) => w.sleepSec && w.date < date && w.date >= addDays(date, -28))
    .map((w) => w.sleepSec as number)
    .sort((a, b) => a - b);
  const usual = prior.length >= 7 ? prior[Math.floor(prior.length / 2)] : null;
  const short = night < SHORT_SLEEP_H * 3600 || (usual != null && night <= usual - 1.5 * 3600);
  return short ? { hours: Math.round((night / 3600) * 10) / 10, usual: usual ? Math.round((usual / 3600) * 10) / 10 : null } : null;
}

/** Your logged context, plus what the app can tell on its own: "drank the night before" for rides the day
 * after drinks in your journal, and "short sleep" when last night's sleep was short (from your watch/ring
 * via intervals.icu, or "disturbed sleep" in your journal). Only for rides you haven't tagged yourself —
 * once you edit a ride's tags, yours are used as they are. */
export function withJournalContext(
  activities: Activity[],
  ctx: RideContext,
  journal: Record<string, readonly string[]>,
  wellness: readonly Pick<Wellness, 'date' | 'sleepSec'>[] = [],
): RideContext {
  const out: RideContext = { ...ctx };
  for (const a of activities) {
    if (out[a.id] || a.isStrength) continue;
    const prev = journal[addDays(a.date, -1)] ?? [];
    const auto: RideTag[] = [];
    if (prev.some((t) => t === 'alcohol_light' || t === 'alcohol_heavy')) auto.push('alcohol');
    if (prev.includes('poor_sleep') || shortSleepOn(a.date, wellness)) auto.push('short_sleep');
    if (auto.length) out[a.id] = auto;
  }
  return out;
}

/** Attach your logged context to activities (and mark fan / no-fan rides as indoor). */
export function applyRideContext(activities: Activity[], ctx: RideContext): Activity[] {
  if (!Object.keys(ctx).length) return activities;
  return activities.map((a) => {
    const tags = ctx[a.id];
    if (!tags?.length) return a;
    return { ...a, context: tags as string[], indoor: a.indoor || tags.some((t) => RIDE_TAG_BY_KEY[t]?.indoor) };
  });
}

/** Tags on this ride that make its heart rate unrepresentative (and can't be corrected for). */
export function hrConfounders(a: Activity, learned: ReadonlySet<RideTag> = new Set()): RideTag[] {
  return ((a.context ?? []) as RideTag[]).filter((t) => {
    const d = RIDE_TAG_BY_KEY[t];
    return d && d.effect === 'strong' && !(d.learn && learned.has(t));
  });
}
