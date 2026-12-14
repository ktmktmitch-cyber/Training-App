// Readiness from HRV (ln rMSSD 7-day rolling vs personal baseline ± SWC), resting HR,
// sleep, training stress balance and optional subjective check-in.
//
// Method notes
//  * HRV: compare the 7-day rolling mean of ln(rMSSD) with a ~60-day baseline. The
//    "normal range" is baseline ± 0.5 SD (smallest worthwhile change), the approach used
//    in HRV-guided cycling studies (e.g. Javaloyes et al. 2019) and HRV4Training-style apps.
//    A single low morning matters less than a suppressed rolling average.
//  * RHR: 7-day mean vs baseline; a sustained rise is a classic fatigue/illness sign.
//  * Convergent signals (HRV down AND RHR up) carry more weight than either alone — over the week, and
//    on a single morning.
//  * Explained nights (journal: alcohol, travel…) are kept out of the baseline and, for one-offs, the
//    7-day trend — but a habit (the same thing on more than ~1 in 4 nights) is your normal, so it counts.
//  * HRV above normal with resting HR below it is usually good — except deep in a fatigue block, where
//    it can mean parasympathetic saturation (functional overreaching; Le Meur et al. 2013, Plews et al. 2012).
//  * Form (TSB) is from the last completed day: intervals.icu's value for today already counts today's
//    planned workout, which would read as fatigue before you've trained.
import { addDays, diffDays } from './dates';
import { clamp, mean, round, sd } from './stats';
import { JOURNAL_READINESS_PTS, TAG_BY_KEY, type MorningEffect } from './journal';
import { recentLoad } from './recentLoad';
import type { Activity, CheckIn, ISODate, PeriodizationModel, Readiness, ReadinessFlag, Wellness } from './types';

interface Opts {
  checkIn?: CheckIn | null;
  model?: PeriodizationModel;
  /** Journal effects keyed by morning date (see journal.ts) */
  effects?: Record<ISODate, MorningEffect>;
  /** your recent activities: the last 48 h of hard sessions and lifts lower readiness */
  activities?: Activity[];
}

function inWindow(w: Wellness, from: ISODate, to: ISODate) {
  return diffDays(w.date, from) >= 0 && diffDays(to, w.date) >= 0;
}

export function assessReadiness(wellnessAll: Wellness[], asOf: ISODate, opts: Opts = {}): Readiness {
  const wellness = [...wellnessAll].filter((w) => diffDays(asOf, w.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
  const flags: ReadinessFlag[] = [];
  let score = 100;
  let signals = 0;

  const todayW = wellness.find((w) => w.date === asOf) ?? null;
  const trainedToday = (opts.activities ?? []).some((a) => a.date === asOf && (a.movingSec > 0 || (a.tss ?? 0) > 0));
  const latest = [...wellness].reverse().find((w) => w.ctl != null && (w.date < asOf || trainedToday)) ?? [...wellness].reverse().find((w) => w.ctl != null) ?? null;

  // Habits aren't confounders: a lifestyle tag on more than ~1 in 4 of the last 8 weeks' nights is your
  // normal physiology, so those nights stay in your baseline and trend (excluding them would make your
  // normal range look better than your real recovery)
  const HABIT_FAMILY: Partial<Record<string, string>> = { alcohol_light: 'alcohol', alcohol_heavy: 'alcohol', cannabis: 'cannabis', late_meal: 'late_meal', caffeine_late: 'caffeine_late' };
  const rawEff = opts.effects ?? {};
  const famNights: Record<string, number> = {};
  for (const [d, e] of Object.entries(rawEff)) {
    if (diffDays(asOf, d) < 0 || diffDays(asOf, d) > 56) continue;
    for (const f of new Set(e.tags.map((t) => HABIT_FAMILY[t]).filter(Boolean) as string[])) famNights[f] = (famNights[f] ?? 0) + 1;
  }
  const habitual = new Set(Object.entries(famNights).filter(([, n]) => n > 56 * 0.25).map(([f]) => f));
  const eff: Record<ISODate, MorningEffect> = {};
  for (const [d, e] of Object.entries(rawEff)) {
    const counted = e.tags.filter((t) => !habitual.has(HABIT_FAMILY[t] ?? ''));
    eff[d] = { ...e, excludeBaseline: counted.some((t) => TAG_BY_KEY[t]?.excludeBaseline), excludeTrend: counted.some((t) => TAG_BY_KEY[t]?.excludeTrend) };
  }
  if (habitual.size) {
    const names = [...habitual].map((f) => ({ alcohol: 'drinking', cannabis: 'cannabis', late_meal: 'late meals', caffeine_late: 'late caffeine' })[f] ?? f);
    flags.push({
      id: 'journal-habit',
      level: 'info',
      title: `${names.join(' and ')[0].toUpperCase()}${names.join(' and ').slice(1)} counted as normal`,
      detail: `Logged on ${[...habitual].map((f) => famNights[f]).join(' and ')} of the last 56 nights — often enough that it’s part of your normal, so those nights now count in your baseline and 7-day trend instead of being explained away.`,
    });
  }
  // form deep in the red (for reading a high HRV correctly)
  // (the same line as the form badges' High risk zone: under −30)
  const fatigueBlock = latest?.ctl != null && latest.atl != null && latest.ctl - latest.atl < -30;
  const okBase = (w: Wellness) => !eff[w.date]?.excludeBaseline;
  const okTrend = (w: Wellness) => !eff[w.date]?.excludeTrend;
  const explainedToday = eff[asOf]?.tags.filter((t) => TAG_BY_KEY[t]?.excludeTrend) ?? [];
  const explainLabel = explainedToday.map((t) => TAG_BY_KEY[t].short.toLowerCase()).join(' + ');

  // ---------- HRV ----------
  const hrvPts = wellness.filter((w) => w.hrv && w.hrv > 0) as (Wellness & { hrv: number })[];
  const recentAll = hrvPts.filter((w) => inWindow(w, addDays(asOf, -6), asOf));
  const recentClean = recentAll.filter(okTrend);
  const recent = recentClean.length >= 3 ? recentClean : recentAll;
  let baseWin = hrvPts.filter((w) => okBase(w) && inWindow(w, addDays(asOf, -67), addDays(asOf, -7)));
  let shortBaseline = false;
  if (baseWin.length < 14) {
    baseWin = hrvPts.filter((w) => okBase(w) && inWindow(w, addDays(asOf, -60), asOf));
    shortBaseline = true;
  }
  const hrv: Readiness['hrv'] = { today: null, avg7: null, baseline: null, low: null, high: null, cv7: null, trend: null, status: null };
  let hrvBelow = false;
  if (recent.length >= 3 && baseWin.length >= 7) {
    signals++;
    const lnBase = baseWin.map((w) => Math.log(w.hrv));
    const mu = mean(lnBase);
    const sigma = Math.max(sd(lnBase), 0.03);
    const lnRecent = recent.map((w) => Math.log(w.hrv));
    const avg7 = mean(lnRecent);
    const lo = mu - 0.5 * sigma;
    const hi = mu + 0.5 * sigma;
    hrv.avg7 = round(Math.exp(avg7));
    hrv.baseline = round(Math.exp(mu));
    hrv.low = round(Math.exp(lo));
    hrv.high = round(Math.exp(hi));
    hrv.cv7 = lnRecent.length >= 3 ? round((sd(lnRecent) / avg7) * 100, 1) : null;
    // above your range is good news (absorbing training) — only flagged when it comes with deep fatigue, below
    hrv.status = avg7 < mu - 2 * sigma ? 'poor' : avg7 < mu - sigma ? 'low' : avg7 < lo ? 'unbalanced' : avg7 > hi ? 'high' : 'balanced';
    const todayHrv = todayW?.hrv ?? null;
    hrv.today = todayHrv;
    const prior = hrvPts.filter((w) => okTrend(w) && inWindow(w, addDays(asOf, -7), addDays(asOf, -1))).map((w) => Math.log(w.hrv));
    hrv.prior7 = prior.length >= 3 ? round(Math.exp(mean(prior))) : null;

    const prev = hrvPts.filter((w) => okTrend(w) && inWindow(w, addDays(asOf, -13), addDays(asOf, -7))).map((w) => Math.log(w.hrv));
    if (prev.length >= 3) {
      const d = avg7 - mean(prev);
      hrv.trend = d > 0.25 * sigma ? 'up' : d < -0.25 * sigma ? 'down' : 'flat';
    }

    // Last night counts on its own, graded (the 7-day average still sets the trend): a normal reading
    // this morning after a low week softens the weekly penalty; a low one adds to it.
    const zToday = todayHrv && todayHrv > 0 ? (Math.log(todayHrv) - mu) / sigma : null;
    const hrvRebound = zToday != null && zToday >= -0.5 && !explainedToday.length;
    const reboundNote = hrvRebound ? ` Last night (${todayHrv} ms) was back in your normal range, so this counts for less today.` : '';
    if (avg7 < mu - sigma) {
      score -= hrvRebound ? 18 : 30;
      hrvBelow = true;
      flags.push({
        id: 'hrv-low',
        level: 'bad',
        title: 'HRV well below normal',
        detail: `7-day HRV ${hrv.avg7} ms is well under your normal range (${hrv.low}–${hrv.high} ms). Prioritise recovery.${reboundNote}`,
      });
    } else if (avg7 < lo) {
      score -= hrvRebound ? 10 : 20;
      hrvBelow = true;
      flags.push({
        id: 'hrv-below',
        level: 'warn',
        title: 'HRV below normal range',
        detail: `7-day HRV ${hrv.avg7} ms is below your normal range (${hrv.low}–${hrv.high} ms). Keep intensity low until it recovers.${reboundNote}`,
      });
    } else if (avg7 > hi && fatigueBlock && rhrBelowNormal(wellness, asOf, okBase, okTrend)) {
      score -= 8;
      hrv.status = 'unbalanced';
      flags.push({
        id: 'hrv-high-fatigued',
        level: 'warn',
        title: 'HRV high and resting HR low — while very fatigued',
        detail: `7-day HRV ${hrv.avg7} ms is above your usual range and resting HR below it, deep in a hard block. Usually that's good news, but under heavy fatigue it can be parasympathetic saturation — a sign of functional overreaching. Check how your legs and motivation feel; plan easier days soon.`,
      });
    } else if (avg7 > hi) {
      flags.push({
        id: 'hrv-high',
        level: 'good',
        title: 'HRV above normal',
        detail: `7-day HRV ${hrv.avg7} ms is above your usual range (${hrv.low}–${hrv.high} ms) — typically a sign you are absorbing training well.`,
      });
    } else {
      flags.push({
        id: 'hrv-normal',
        level: 'good',
        title: 'HRV in normal range',
        detail: `7-day HRV ${hrv.avg7} ms sits inside your normal range (${hrv.low}–${hrv.high} ms).`,
      });
    }
    // graded: from half an SD under your baseline (−6 at 1 SD, −12 at 1.5 SD, up to −22)
    const hrvTodayPts = zToday != null && zToday < -0.5 ? Math.min(22, Math.round((-zToday - 0.5) * 12)) : 0;
    if (zToday != null && zToday < -1) {
      if (explainedToday.length) {
        score -= Math.round(hrvTodayPts * 0.35);
        flags.push({
          id: 'hrv-today',
          level: 'info',
          title: `Low HRV this morning — explained (${explainLabel})`,
          detail: `Today's HRV (${todayHrv} ms) is low, most likely from ${explainLabel}, not accumulated training fatigue, so it's left out of your 7-day trend. You may still feel flat today — swap to an easier option if so.`,
        });
      } else {
        score -= hrvTodayPts;
        flags.push({
          id: 'hrv-today',
          level: 'warn',
          title: 'Low HRV this morning',
          detail: `Last night's HRV (${todayHrv} ms) is well under your normal (${hrv.low}–${hrv.high} ms), so readiness is ${hrvTodayPts} lower today. If something explains it (alcohol, travel, a late meal), log it in the journal.`,
        });
      }
    } else if (hrvTodayPts && !explainedToday.length) score -= hrvTodayPts;
    // Rolling CV: day-to-day instability often precedes a drop in the average
    const baseCvs: number[] = [];
    for (let i = 7; i <= 60; i += 7) {
      const win = hrvPts.filter((w) => okTrend(w) && inWindow(w, addDays(asOf, -i - 6), addDays(asOf, -i))).map((w) => Math.log(w.hrv));
      if (win.length >= 4) baseCvs.push((sd(win) / mean(win)) * 100);
    }
    if (hrv.cv7 != null && baseCvs.length >= 3) {
      const typical = mean(baseCvs);
      if (hrv.cv7 > typical * 1.6 && hrv.cv7 > 5) {
        score -= 5;
        flags.push({
          id: 'hrv-cv',
          level: 'info',
          title: 'HRV unusually variable',
          detail: `Day-to-day HRV variation (CV ${hrv.cv7}%) is higher than your typical ${round(typical, 1)}%. Often linked to stress, travel, alcohol or poor sleep.`,
        });
      }
    }
    if (shortBaseline) {
      flags.push({
        id: 'hrv-baseline',
        level: 'info',
        title: 'Short HRV history',
        detail: 'Less than ~3 weeks of HRV history — the normal range will become more reliable with more mornings of data.',
      });
    }
  }

  // ---------- Resting HR ----------
  const rhrPts = wellness.filter((w) => w.rhr && w.rhr > 0) as (Wellness & { rhr: number })[];
  const rhrRecentAll = rhrPts.filter((w) => inWindow(w, addDays(asOf, -6), asOf));
  const rhrRecentClean = rhrRecentAll.filter(okTrend);
  const rhrRecent = (rhrRecentClean.length >= 3 ? rhrRecentClean : rhrRecentAll).map((w) => w.rhr);
  let rhrBaseWin = rhrPts.filter((w) => okBase(w) && inWindow(w, addDays(asOf, -67), addDays(asOf, -7))).map((w) => w.rhr);
  if (rhrBaseWin.length < 14) rhrBaseWin = rhrPts.filter((w) => okBase(w) && inWindow(w, addDays(asOf, -60), asOf)).map((w) => w.rhr);
  const rhr: Readiness['rhr'] = { today: todayW?.rhr ?? null, avg7: null, baseline: null, sd: null };
  let rhrHigh = false;
  if (rhrRecent.length >= 3 && rhrBaseWin.length >= 7) {
    signals++;
    const mu = mean(rhrBaseWin);
    const sigma = Math.max(sd(rhrBaseWin), 1.5);
    const avg7 = mean(rhrRecent);
    rhr.avg7 = round(avg7, 1);
    const rPrior = rhrPts.filter((w) => okTrend(w) && inWindow(w, addDays(asOf, -7), addDays(asOf, -1))).map((w) => w.rhr);
    rhr.prior7 = rPrior.length >= 3 ? round(mean(rPrior), 1) : null;
    rhr.baseline = round(mu, 1);
    rhr.sd = round(sigma, 1);
    // last night graded too: −3 at 1 SD over baseline, −9 at 2 SD, up to −16
    const kToday = rhr.today != null ? (rhr.today - mu) / Math.max(sigma, 2.5) : null;
    const rhrTodayPts = kToday != null && kToday >= 1 ? Math.min(16, Math.round((kToday - 0.5) * 6)) : 0;
    const rhrRebound = kToday != null && kToday < 0.5 && !explainedToday.length;
    if (avg7 > mu + Math.max(sigma, 2.5)) {
      score -= rhrRebound ? 8 : 15;
      rhrHigh = true;
      flags.push({
        id: 'rhr-high',
        level: 'warn',
        title: 'Resting HR elevated',
        detail: `7-day resting HR ${round(avg7)} bpm vs your baseline ${round(mu)} bpm. Sustained elevation can indicate accumulated fatigue, heat, or illness coming on.${rhrRebound ? ` Last night (${rhr.today} bpm) was back to normal, so this counts for less today.` : ''}`,
      });
    } else if (avg7 < mu - sigma) {
      flags.push({
        id: 'rhr-low',
        level: 'good',
        title: 'Resting HR low',
        detail: `7-day resting HR ${round(avg7)} bpm is below your baseline (${round(mu)} bpm).`,
      });
    } else {
      flags.push({
        id: 'rhr-normal',
        level: 'good',
        title: 'Resting HR normal',
        detail: `7-day resting HR ${round(avg7)} bpm vs baseline ${round(mu)} bpm.`,
      });
    }
    if (rhr.today != null && kToday != null && kToday >= 1.5 && rhr.today - mu >= 4) {
      if (explainedToday.length) {
        score -= Math.round(rhrTodayPts * 0.35);
        flags.push({
          id: 'rhr-today',
          level: 'info',
          title: `High resting HR this morning — explained (${explainLabel})`,
          detail: `Today's resting HR (${rhr.today} bpm) is ${round(rhr.today - mu)} bpm above baseline, consistent with ${explainLabel}. Left out of your trend.`,
        });
      } else {
        score -= rhrTodayPts;
        rhrHigh = true;
        flags.push({
          id: 'rhr-today',
          level: 'warn',
          title: 'High resting HR this morning',
          detail: `Last night's resting HR (${rhr.today} bpm) is ${round(rhr.today - mu)} bpm above your baseline, so readiness is ${rhrTodayPts} lower today.`,
        });
      }
    } else if (rhrTodayPts && !explainedToday.length) score -= rhrTodayPts;
  }
  // the same morning: HRV unusually low and resting HR unusually high (both unexplained)
  const hrvTodayLow = flags.some((f) => f.id === 'hrv-today' && f.level === 'warn');
  const rhrTodayHigh = flags.some((f) => f.id === 'rhr-today' && f.level === 'warn');
  if (hrvTodayLow && rhrTodayHigh && !(hrvBelow && rhrHigh)) {
    score -= 5;
    flags.push({ id: 'convergent-today', level: 'warn', title: 'Low HRV and high resting HR this morning', detail: 'Both markers are off on the same morning — more telling than either alone. Keep today easy, especially if you feel off too.' });
  }
  if (hrvBelow && rhrHigh) {
    score -= 10;
    flags.push({
      id: 'convergent',
      level: 'bad',
      title: 'HRV down and resting HR up',
      detail: 'Both markers point the same way, which is a more reliable fatigue signal than either alone.',
    });
  }

  // ---------- Journal exclusions summary ----------
  const excludedBase = Object.entries(eff).filter(([d, e]) => e.excludeBaseline && diffDays(asOf, d) >= 0 && diffDays(asOf, d) <= 67);
  if (excludedBase.length) {
    const counts: Record<string, number> = {};
    for (const [, e] of excludedBase) for (const t of e.tags) if (TAG_BY_KEY[t]?.excludeBaseline && !habitual.has(HABIT_FAMILY[t] ?? '')) counts[TAG_BY_KEY[t].short] = (counts[TAG_BY_KEY[t].short] ?? 0) + 1;
    flags.push({
      id: 'journal-excluded',
      level: 'info',
      title: `${excludedBase.length} night${excludedBase.length === 1 ? '' : 's'} kept out of your baseline`,
      detail: `From your journal: ${Object.entries(counts).map(([k, v]) => `${k} ×${v}`).join(', ')}. Your normal ranges reflect typical nights only.`,
    });
  }

  // ---------- Sleep ----------
  // Last night matters most (one short night measurably blunts high-intensity performance and mood),
  // and the 3-night average catches building sleep debt. The worse of the two counts, not both.
  const sleepPts = wellness.filter((w) => inWindow(w, addDays(asOf, -2), asOf) && w.sleepSec && w.sleepSec > 0);
  const sleepAvgRaw = sleepPts.length ? mean(sleepPts.map((w) => (w.sleepSec as number) / 3600)) : null;
  const sleepAvg3h = sleepAvgRaw != null ? round(sleepAvgRaw, 1) : null;
  const lastNightH = todayW?.sleepSec && todayW.sleepSec > 0 ? todayW.sleepSec / 3600 : null;
  const fmtH = (h: number) => `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, '0')} min`;
  if (sleepAvgRaw != null || lastNightH != null) {
    signals++;
    const last =
      lastNightH == null
        ? null
        : lastNightH < 5
          ? { pts: 20, level: 'bad' as const, title: 'Very short sleep last night', detail: `${fmtH(lastNightH)} last night — expect hard efforts to feel harder; keep today easy or shorten the intensity.` }
          : lastNightH < 6
            ? { pts: 12, level: 'warn' as const, title: 'Short sleep last night', detail: `${fmtH(lastNightH)} last night — aim for 7-9 h, especially in hard weeks.` }
            : lastNightH < 7
              ? { pts: 5, level: 'info' as const, title: 'A bit short on sleep', detail: `${fmtH(lastNightH)} last night.` }
              : null;
    const avg =
      sleepAvgRaw == null || sleepPts.length < 2
        ? null
        : sleepAvgRaw < 5.5
          ? { pts: 15, level: 'bad' as const, title: 'Very short sleep', detail: `Averaging ${sleepAvg3h} h over the last 3 nights.` }
          : sleepAvgRaw < 6.5
            ? { pts: 8, level: 'warn' as const, title: 'Short sleep', detail: `Averaging ${sleepAvg3h} h over the last 3 nights — aim for 7-9 h in hard weeks.` }
            : null;
    const worst = [last, avg].filter(Boolean).sort((a, b) => b!.pts - a!.pts)[0];
    if (worst) {
      score -= worst.pts;
      flags.push({ id: worst === last ? 'sleep-last' : 'sleep-short', level: worst.level, title: worst.title, detail: worst.detail });
    }
  }
  // Sleep score (Garmin bands: 90+ excellent, 80-89 good, 60-79 fair, under 60 poor)
  const lastScore = todayW?.sleepScore ?? null;
  if (lastScore != null) {
    if (lastScore < 50) {
      score -= 8;
      flags.push({ id: 'sleep-score', level: 'warn', title: 'Poor sleep quality', detail: `Sleep score ${lastScore} last night.` });
    } else if (lastScore < 60) {
      score -= 5;
      flags.push({ id: 'sleep-score', level: 'info', title: 'Poor sleep quality', detail: `Sleep score ${lastScore} last night (under 60 is “poor”).` });
    } else if (lastScore < 70) {
      score -= 2;
    }
  }

  // ---------- Journal, when last night wasn't measured ----------
  // No sleep (and/or no HRV) recorded for last night: what you logged doing yesterday stands in for the
  // data — e.g. 3+ drinks lowers readiness about as much as a short night would. With HRV recorded the
  // effect is partly measured already, so it counts half.
  const night = eff[asOf];
  const noSleep = lastNightH == null && lastScore == null;
  const noHrv = !(todayW?.hrv && todayW.hrv > 0);
  if (night?.tags.length && (noSleep || noHrv)) {
    const scale = noSleep && noHrv ? 1 : 0.5;
    const parts = night.tags.map((t) => ({ t, pts: (JOURNAL_READINESS_PTS[t] ?? 0) * (night.later?.includes(t) ? 0.5 : 1) })).filter((x) => x.pts > 0);
    const pts = Math.min(20, Math.round(parts.reduce((a, x) => a + x.pts, 0) * scale));
    if (pts > 0) {
      signals++;
      score -= pts;
      const what = parts.map((x) => `${TAG_BY_KEY[x.t].label.toLowerCase()}${night.later?.includes(x.t) ? ' (night before last)' : ''}`).join(', ');
      flags.push({
        id: 'journal-no-data',
        level: pts >= 8 ? 'warn' : 'info',
        title: noSleep ? 'No sleep data last night — using your journal' : 'No HRV last night — using your journal',
        detail: `You logged ${what}. ${noSleep && noHrv ? 'With nothing recorded overnight' : 'With part of the night unrecorded'}, readiness is ${pts} lower to reflect its usual effect on sleep and recovery.`,
      });
    }
  }

  // ---------- Training stress balance ----------
  const ctl = latest?.ctl ?? null;
  const atl = latest?.atl ?? null;
  const tsb = ctl != null && atl != null ? round(ctl - atl, 1) : null;
  const rampRate = latest?.rampRate != null ? round(latest.rampRate, 1) : null;
  if (tsb != null) {
    signals++;
    const rel = ctl ? tsb / ctl : 0;
    if (tsb < -30 || rel < -0.45) {
      score -= 25;
      flags.push({ id: 'tsb-very-low', level: 'bad', title: 'Very high fatigue', detail: `Form (TSB) is ${round(tsb)} — beyond the productive range. Absorb before adding more load.` });
    } else if (tsb < -20 || rel < -0.3) {
      score -= 10;
      flags.push({ id: 'tsb-low', level: 'warn', title: 'Deep in a training block', detail: `Form (TSB) is ${round(tsb)}. Productive if short-lived; watch HRV/RHR closely.` });
    } else if (tsb > 15) {
      flags.push({ id: 'tsb-fresh', level: 'info', title: 'Fresh', detail: `Form is +${round(tsb)}. Good time for a quality session — or a sign volume has dropped recently.` });
    }
  }
  if (rampRate != null && rampRate > 8) {
    score -= 8;
    flags.push({ id: 'ramp', level: 'warn', title: 'Fitness ramping fast', detail: `CTL rose ${rampRate} in the last week. Sustained ramps above ~5-8/week raise injury and illness risk.` });
  }

  // ---------- Subjective (intervals.icu 1..4 scales, higher = worse) ----------
  const subj: [keyof Wellness, string][] = [
    ['soreness', 'Soreness'],
    ['fatigue', 'Fatigue'],
    ['stress', 'Stress'],
  ];
  for (const [k, label] of subj) {
    const v = todayW?.[k] as number | null | undefined;
    if (v != null && v >= 3) {
      score -= v >= 4 ? 12 : 6;
      flags.push({ id: `subj-${k}`, level: 'warn', title: `${label} reported ${v >= 4 ? 'very high' : 'high'}`, detail: `From today's intervals.icu wellness entry.` });
    }
  }

  // ---------- Recent load (last 48 h) ----------
  // HRV/RHR can lag a hard day and barely register a lift: count what you actually did.
  if (opts.activities?.length) {
    const rl = recentLoad(opts.activities, asOf, ctl);
    if (rl.points > 0) {
      score -= rl.points;
      flags.push({
        id: 'recent-load',
        level: rl.points >= 8 ? 'warn' : 'info',
        title: rl.points >= 8 ? 'Recovering from recent training' : 'Some recent load',
        detail: `${rl.reasons.join('. ')}. Muscles and glycogen need ~24-48 h after hard or heavy work, so readiness is ${rl.points} lower.`,
      });
    }
  }

  // ---------- In-app check-in (applied last, after the data-based score — see below) ----------
  const ci = opts.checkIn && opts.checkIn.date === asOf ? opts.checkIn : null;
  if (ci) signals++;

  if (signals === 0) {
    return {
      status: 'unknown',
      score: null,
      flags: [
        {
          id: 'no-data',
          level: 'info',
          title: 'No readiness data yet',
          detail: 'Connect intervals.icu with Garmin wellness (HRV, resting HR, sleep) to adapt the plan to your recovery.',
        },
      ],
      hrv,
      rhr,
      tsb,
      ctl,
      atl,
      rampRate,
      sleepAvg3h,
      volumeModifier: 1,
      maxKeySessionsDelta: 0,
      firstDayEasy: false,
      easyDays: 0,
      summary: 'No wellness data — planning from your schedule and training history only.',
    };
  }

  score = clamp(Math.round(score), 0, 100);
  const sick = ci?.feel === 'sick';
  // A serious red flag (e.g. under 5 h of sleep, very high fatigue) never reads as "ready to go"
  if (flags.some((f) => f.level === 'bad')) score = Math.min(score, 74);

  // How you feel overrides the data by one step either way. Subjective wellbeing responds to training
  // stress earlier and more consistently than HRV, resting HR or performance (Saw et al. 2016), so it
  // can lift an amber day to green or a red day to amber — or pull a green day down. Sick always wins.
  if (ci) {
    const before = score;
    const band = (x: number) => (x >= 75 ? 'green' : x >= 55 ? 'amber' : 'red');
    const label = { green: 'Ready', amber: 'Caution', red: 'Rest' } as const;
    if (ci.feel === 'sick') {
      score = Math.min(score, 20);
      flags.push({ id: 'sick', level: 'bad', title: 'Feeling unwell', detail: 'Rest until symptoms clear. Above-the-neck mild symptoms: easy spinning at most; fever or chest symptoms: no training.' });
    } else if (ci.feel === 'great') {
      // up one level: red → amber, amber → green, green gets a small boost
      score = before >= 75 ? Math.min(100, before + 5) : before >= 55 ? Math.max(before + 10, 75) : Math.max(before + 10, 55);
      flags.push({ id: 'ci-great', level: 'good', title: 'You feel great', detail: band(before) === band(score) ? 'Nice — good day for a key session.' : `Your check-in moved readiness from ${label[band(before)]} (${before}) to ${label[band(score)]} (${score}).` });
    } else if (ci.feel === 'tired') {
      // down one level: green → amber, amber → red
      score = before >= 75 ? Math.min(before - 15, 70) : Math.min(before - 15, 50);
      flags.push({ id: 'ci-tired', level: 'warn', title: 'You feel tired', detail: `Subjective fatigue is one of the most sensitive markers of overreaching${band(before) !== band(score) ? ` — your check-in moved readiness from ${label[band(before)]} (${before}) to ${label[band(score)]} (${score})` : ''}.` });
    } else if (ci.feel === 'sore') {
      score = before - 8;
      flags.push({ id: 'ci-sore', level: 'warn', title: 'You feel sore', detail: 'Delay heavy lower-body lifting and favour easy riding first.' });
    }
    score = clamp(Math.round(score), 0, 100);
  }
  let status: Readiness['status'] = score >= 75 ? 'green' : score >= 55 ? 'amber' : 'red';
  // HRV-guided model: a suppressed HRV average alone means "no intensity today" (Javaloyes et al. 2019)
  if (opts.model === 'hrv_flex' && hrvBelow && status === 'green') status = 'amber';

  const mods = sick
    ? { volumeModifier: 0.5, maxKeySessionsDelta: -2, firstDayEasy: true, easyDays: 3 }
    : status === 'red'
      ? { volumeModifier: 0.75, maxKeySessionsDelta: -1, firstDayEasy: true, easyDays: 2 }
      : status === 'amber'
        ? { volumeModifier: 0.9, maxKeySessionsDelta: 0, firstDayEasy: true, easyDays: 1 }
        : { volumeModifier: 1, maxKeySessionsDelta: 0, firstDayEasy: false, easyDays: 0 };

  const summary = sick
    ? 'You reported feeling unwell — the first days are rest and the week is scaled right back.'
    : status === 'green'
      ? 'Recovery markers look good — train as planned.'
      : status === 'amber'
        ? 'Some fatigue signals — the week starts easy and volume is trimmed ~10%; key sessions move later.'
        : 'Multiple fatigue signals — two easy days first, one fewer key session and ~25% less volume.';

  return { status, score, flags, hrv, rhr, tsb, ctl, atl, rampRate, sleepAvg3h, ...mods, summary };
}

/** 7-day resting HR below the normal range (baseline − 1 SD). */
function rhrBelowNormal(wellness: Wellness[], asOf: ISODate, okBase: (w: Wellness) => boolean, okTrend: (w: Wellness) => boolean): boolean {
  const pts = wellness.filter((w) => w.rhr && w.rhr > 0);
  const recent = pts.filter((w) => okTrend(w) && inWindow(w, addDays(asOf, -6), asOf)).map((w) => w.rhr as number);
  const base = pts.filter((w) => okBase(w) && inWindow(w, addDays(asOf, -67), addDays(asOf, -7))).map((w) => w.rhr as number);
  if (recent.length < 3 || base.length < 7) return false;
  return mean(recent) < mean(base) - Math.max(sd(base), 1.5);
}
