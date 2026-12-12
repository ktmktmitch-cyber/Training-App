// When to retest FTP, and on which day: a test only means something on fresh legs.
import { addDays, diffDays } from './dates';
import type { FtpEstimate } from './performance';
import type { Activity, ISODate, PlannedDay } from './types';

export interface FtpTestAdvice {
  /** why a test is worth doing now */
  reason: string;
  /** suggested day in the coming week (null = no good day this week) */
  date: ISODate | null;
  workoutId: 'ramp_test' | 'ftp_test';
  durationMin: number;
}

const isTestName = (n: string) => /\b(ftp|ramp)\b.*\btest\b|\btest\b.*\bftp\b/i.test(n);

/**
 * Suggest an FTP test when your FTP can't be trusted: no hard 5–60 min effort for 6+ weeks, your rides point to
 * an FTP 5 %+ away from the one you've set, or there's no FTP at all. Not when you tested in the last 4 weeks
 * or already have a test planned. The day: one after a rest or easy day, not in the 2 days before a race,
 * preferring a day that already has a quality session (so the week's load barely changes).
 */
export function ftpTestAdvice(ftp: FtpEstimate, activities: Activity[], days: PlannedDay[], asOf: ISODate): FtpTestAdvice | null {
  if (activities.some((a) => a.isRide && isTestName(a.name) && diffDays(asOf, a.date) <= 28)) return null;
  if (days.some((d) => d.ride?.category === 'test')) return null;
  let reason: string | null = null;
  if (!ftp.current) reason = 'You haven’t set an FTP yet — a test gives every workout the right watts.';
  else if (ftp.estimate && ftp.confidence !== 'none' && Math.abs(ftp.estimate - ftp.current) / ftp.current >= 0.05)
    reason = `Your rides point to an FTP around ${ftp.estimate} W, ${ftp.estimate > ftp.current ? 'up' : 'down'} from the ${ftp.current} W you’ve set — a test confirms it before your workouts change.`;
  else if (ftp.staleDays == null || ftp.staleDays >= 42)
    reason = `No hard 5–60 min effort ${ftp.staleDays == null ? 'in your recent rides' : `for ${Math.round(ftp.staleDays / 7)} weeks`}, so your FTP can’t be checked from training.`;
  if (!reason) return null;

  const easy = (d: PlannedDay | undefined) => !d || !d.ride || d.ride.intensity === 'easy' || d.ride.intensity === 'rest' || d.ride.category === 'recovery';
  const byDate = new Map(days.map((d) => [d.date, d]));
  const raceSoon = (date: ISODate) => [1, 2].some((k) => byDate.get(addDays(date, k))?.ride?.category === 'race');
  const ok = days.filter(
    (d, i) => d.ride && (d.ride.sport ?? 'ride') === 'ride' && !d.ride.fixed && d.weekType !== 'taper' && d.weekType !== 'race' && i > 0 && easy(days[i - 1]) && !raceSoon(d.date),
  );
  const pick = ok.find((d) => d.ride!.intensity === 'hard') ?? ok[0] ?? null;
  const long = pick ? pick.ride!.durationMin >= 75 : false;
  return { reason, date: pick?.date ?? null, workoutId: long ? 'ftp_test' : 'ramp_test', durationMin: long ? 75 : Math.max(45, pick?.ride?.durationMin ?? 45) };
}
