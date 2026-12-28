import { isCoachRestEvent, isHard, isReplacedCoachNote } from '../engine/planner';
import { useMemo, useState } from 'react';
import { addDays, diffDays, dow, dowLong, dowShort, fmtMinutes, fmtShort, mondayOf, range } from '../engine/dates';
import { workoutDescription } from '../engine/icuExport';
import { canChooseRest, canSkipRest, PHASE_LABELS, restDates } from '../engine/periodization';
import type { DayConfig } from '../engine/types';
import { DayCard } from '../components/DayCard';
import { PastDay } from '../components/PastDay';
import { ComplianceStrip } from '../components/insights';
import { TodayHero } from '../components/TodayHero';
import { TagPicker } from '../components/JournalCard';
import { ReadinessCard } from '../components/ReadinessCard';
import { FtpTestCard } from '../components/FtpTestCard';
import { RecentRaceNudge } from '../components/RaceDay';
import { ftpTestAdvice } from '../engine/ftpTest';
import { assessReadiness } from '../engine/readiness';
import { useToast } from '../components/ui';
import { WeekSetup } from '../components/WeekSetup';
import { DataGapNotes } from '../components/EmptyStates';
import { toggleIgnoreDetectedRest, toggleRestWeek, toggleSkipRest } from '../lib/restWeeks';
import { fmtTime, teamEventsOn } from '../engine/teamEvents';
import { dayWithoutOverrides, useApp } from '../lib/store';
import { weekTotals, type WeekTotals } from '../engine/weekTotals';
import { FormBadge } from '../components/FormBadge';

export function WeekPage() {
  const app = useApp();
  const { plan, week, settings } = app;
  const [editing, setEditing] = useState<'this' | 'next' | null>(null);
  const [toast, showToast] = useToast();
  // readiness for the last 7 mornings (today's is the live one, with your check-in)
  const readinessWeek = useMemo(
    () =>
      range(addDays(app.asOf, -6), 7).map((d) =>
        d === app.asOf ? { date: d, score: app.readiness.score } : { date: d, score: assessReadiness(app.data.wellness, d, { model: app.macro.structure?.hrvFlex ? 'hrv_flex' : settings.goal.model, effects: app.effects, activities: app.data.activities }).score },
      ),
    [app.asOf, app.readiness.score, app.data.wellness, app.data.activities, app.effects, settings.goal.model],
  );
  const ftpAdvice = useMemo(() => ftpTestAdvice(app.performance.ftp, app.data.activities, plan.days, app.asOf), [app.performance.ftp, app.data.activities, plan.days, app.asOf]);

  /** the day handed back to the plan / your coach, keeping what you set for the day itself (times, caps…) */
  const untouched = (date: string, cur: DayConfig | undefined) => dayWithoutOverrides(cur, settings.usualDays[dow(date)]);
  const setDay = (date: string, cfg: DayConfig | null) => {
    const days = { ...week.days };
    if (cfg) days[date] = cfg;
    else delete days[date];
    app.setWeek({ ...week, days });
  };

  const blocked = plan.days.filter((d) => d.status === 'off').map((d) => dowShort(d.date));
  const groups = plan.days.filter((d) => d.status === 'group').map((d) => dowShort(d.date));
  const mw = plan.macroWeek;
  /** a workout on your intervals.icu calendar that day (your coach's, another app's) — not one this app sent */
  // a workout (or a coach's rest day) on your intervals.icu calendar that "Recommended" has to step over
  // (a coach workout you'd changed before is kept as a "Coach’s plan" note, and still counts)
  const onCalendar = (date: string) => app.events.some((e) => e.date === date && ((e.category === 'WORKOUT' && !(e.externalId ?? '').startsWith('trainingapp-')) || isCoachRestEvent(e) || isReplacedCoachNote(e)));

  const copyText = async () => {
    const lines = plan.days.map((d) => {
      const r = d.ride;
      const head = `${dowShort(d.date)} ${fmtShort(d.date)}: ${r ? `${r.name} (${fmtMinutes(r.durationMin)}, ${r.tss} TSS)` : 'Rest'}${d.strength ? ` + Strength (${d.strength.title})` : ''}`;
      return r && r.blocks.length ? `${head}\n${workoutDescription(r, settings.prefs.targetMode)}` : head;
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n\n'));
      showToast('Week copied to clipboard.');
    } catch {
      showToast('Clipboard not available in this browser.');
    }
  };

  // Weeks run Monday → Sunday: days already gone show what you did, the rest is the plan
  const monday = mondayOf(app.asOf);
  const sunday = addDays(monday, 6);
  const pastDays = range(monday, Math.max(0, diffDays(app.asOf, monday)));
  const thisWeek = plan.days.filter((d) => d.date <= sunday);
  // today's ride done: today shows what you did and its review, like the days before it
  const rodeToday = app.data.activities.some((a) => a.date === app.asOf && !a.isStrength && a.movingSec > 600);
  const stillToDo = (d: (typeof plan.days)[number]) => {
    const lifted = app.data.activities.some((a) => a.date === d.date && a.isStrength);
    const t = week.days[d.date]?.strengthTime;
    const parts = [
      d.strength && !lifted ? `🏋 ${d.strength.title}${t ? ` · ${fmtTime(t)}` : ''}` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  };
  // All of next week (Mon–Sun): from the current plan where it reaches, then from the following 7 days' plan
  const nextMonday = addDays(sunday, 1);
  const nextWeek = range(nextMonday, 7)
    .map((date) => plan.days.find((d) => d.date === date) ?? app.nextPlan?.days.find((d) => d.date === date))
    .filter((d): d is (typeof plan.days)[number] => !!d);
  // Totals for each week: what you did + what's still planned, and where fitness/fatigue/form end up on Sunday
  const allPlanned = [...plan.days, ...(app.nextPlan?.days.filter((d) => !plan.days.some((x) => x.date === d.date)) ?? [])];
  const thisTotals = weekTotals({ monday, asOf: app.asOf, activities: app.data.activities, days: allPlanned, snapshots: app.snapshots, start: plan.load });
  const nextTotals = weekTotals({
    monday: nextMonday,
    asOf: app.asOf,
    activities: app.data.activities,
    days: allPlanned,
    snapshots: app.snapshots,
    start: thisTotals.end ? { ctl: thisTotals.end.ctl, atl: thisTotals.end.atl, from: nextMonday } : undefined,
  });
  // The summary's totals use the same Mon–Sun numbers as the notes under each week, so they always agree
  const qualityDays = (ds: typeof plan.days) => ds.filter((d) => isHard(d.ride)).map((d) => `${dowShort(d.date)} ${fmtShort(d.date)}`);
  const weekLine = (label: string, t: WeekTotals, ds: typeof plan.days, expected: boolean) => {
    const q = qualityDays(ds);
    return `${label}: ${fmtMinutes(t.minutes)} · ~${t.tss} TSS${expected ? ' (done + still planned)' : ''} · quality: ${q.join(', ') || 'none'}.`;
  };
  const isTotalsLine = (s: string) => /riding \(|training across sports|^Projected fitness/.test(s);
  const totalsAt = plan.summary.findIndex(isTotalsLine);
  const summaryLines = plan.summary.filter((s) => !isTotalsLine(s));
  summaryLines.splice(totalsAt >= 0 ? totalsAt : summaryLines.length, 0, weekLine(`This week (${fmtShort(monday)} – ${fmtShort(sunday)})`, thisTotals, thisWeek, app.asOf > monday), ...(nextWeek.length ? [weekLine('Next week', nextTotals, nextWeek, false)] : []));
  const editWeek = editing === 'next' ? app.calWeek(nextMonday) : app.calWeek(monday);
  const renderDay = (d: (typeof plan.days)[number]) => (
          <DayCard
      key={d.date}
      day={d}
      ftp={app.ftp}
      profile={app.profile}
      mode={settings.prefs.targetMode}
      isToday={d.date === app.asOf}
      customized={(!!week.days[d.date] && week.days[d.date].status !== 'available') || !!app.scheduled[d.date]}
      groupCfg={week.days[d.date]?.group ?? null}
      startTime={
        // (a team ride's start beats your usual start time; a time set on the day itself beats both)
        teamEventsOn(app.events, d.date).some((t) => t.kind === 'ride' && t.time) && week.days[d.date]?.startTime === settings.usualDays[dow(d.date)]?.startTime
          ? null
          : (week.days[d.date]?.startTime ?? null)
      }
      onStartTime={(t) => setDay(d.date, { ...(week.days[d.date] ?? { status: 'available', maxMinutes: null }), startTime: t ?? undefined })}
      indoor={week.days[d.date]?.indoor ?? null}
      weekIndoor={app.calWeek(mondayOf(d.date)).indoor ?? null}
      onIndoor={
        d.date >= app.asOf && d.status !== 'race' && d.status !== 'off'
          ? (v) => {
              const c = { ...(week.days[d.date] ?? { status: 'available' as const, maxMinutes: null }) };
              if (v == null) delete c.indoor;
              else c.indoor = v;
              setDay(d.date, c);
              showToast(v == null ? 'Back to the week’s setting — the week re-planned.' : `${dowLong(d.date)} set to ${v ? 'indoor' : 'outdoor'} — the week re-planned.`);
            }
          : undefined
      }
      strengthTime={week.days[d.date]?.strengthTime ?? null}
      onStrengthTime={(t) => setDay(d.date, { ...(week.days[d.date] ?? { status: 'available', maxMinutes: null }), strengthTime: t ?? undefined })}
      progression={app.progression}
      onToast={showToast}
      onSwap={(id, dur, level, exact) => setDay(d.date, { ...(week.days[d.date] ?? { maxMinutes: null }), status: 'pinned', pinned: { workoutId: id, durationMin: dur, level, ...(exact ? { exact } : {}) } })}
      onLength={
        week.days[d.date]?.status === 'pinned' && week.days[d.date].pinned
          ? (min) => {
              const cur = week.days[d.date];
              setDay(d.date, { ...cur, pinned: { ...cur.pinned!, durationMin: min, exact: true } });
              showToast(`${dowLong(d.date)}’s workout is now ${fmtMinutes(min)} — the rest of the week re-planned.`);
            }
          : undefined
      }
      onRest={() => setDay(d.date, { ...(week.days[d.date] ?? { maxMinutes: null }), status: 'off' })}
      moveTargets={plan.days
        .filter((x) => x.date !== d.date && x.status !== 'off' && x.status !== 'race')
        .map((x) => ({ date: x.date, label: `${dowLong(x.date)} ${fmtShort(x.date)}${x.ride ? ` (${x.ride.name})` : ' (rest)'}` }))}
      strengthTargets={
        d.strength
          ? plan.days
              .filter((x) => x.date !== d.date && x.date >= app.asOf && x.status !== 'race' && x.status !== 'camp' && !x.strength)
              .map((x) => ({ date: x.date, label: `${dowLong(x.date)} ${fmtShort(x.date)}${x.ride ? ` (${x.ride.name})` : x.status === 'off' ? ' (rest day)' : ' (no ride)'}` }))
          : []
      }
      onMoveStrength={(to) => {
        const days = { ...week.days };
        const blank: DayConfig = { status: 'available', maxMinutes: null };
        // the lift time goes with the lift
        const t = days[d.date]?.strengthTime;
        days[d.date] = { ...(days[d.date] ?? blank), liftHere: undefined, noLift: true, strengthTime: undefined };
        days[to] = { ...(days[to] ?? blank), liftHere: true, noLift: undefined, ...(t ? { strengthTime: t } : {}) };
        app.setWeek({ ...week, days });
        showToast(`Moved strength to ${dowLong(to)}.`);
      }}
      movedTo={Object.entries(week.days).find(([, c]) => c.status === 'pinned' && c.pinned?.fromCoach && c.pinned.movedFrom === d.date)?.[0] ?? null}
      onMove={(to) => {
        const r = d.ride;
        if (!r) return;
        const days = { ...week.days };
        const src = days[d.date];
        const origin = src?.status === 'pinned' && src.pinned?.movedFrom ? src.pinned.movedFrom : d.date;
        const coach = !!r.why[0]?.startsWith('From your coach');
        if (r.fixed === 'calendar') days[d.date] = { ...(src ?? { maxMinutes: null }), status: 'available', skipCalendar: true, pinned: undefined };
        else if (origin !== d.date) days[d.date] = untouched(d.date, src);
        else days[d.date] = { ...(src ?? { maxMinutes: null }), status: 'available', pinned: undefined };
        if (to === origin && coach) {
          // back where the coach put it
          days[to] = untouched(to, days[to]);
        } else {
          days[to] = { ...(days[to] ?? { maxMinutes: null }), status: 'pinned', pinned: { workoutId: r.templateId, durationMin: r.durationMin, level: r.level, ...(r.exact ? { exact: true } : {}), movedFrom: origin, fromCoach: coach } };
        }
        app.schedule(to, null);
        app.schedule(d.date, null);
        app.setWeek({ ...week, days });
        showToast(`Moved “${r.name}” to ${dowLong(to)} — the rest of the week re-planned around it.`);
      }}
      onBackToCoach={() => {
        const days = { ...week.days };
        days[d.date] = untouched(d.date, days[d.date]);
        // if you'd moved the coach's workout from here to another day, take it off that day too
        for (const [k, c] of Object.entries(days)) if (c.pinned?.fromCoach && c.pinned.movedFrom === d.date) days[k] = untouched(k, c);
        app.setWeek({ ...week, days });
        app.schedule(d.date, null);
        showToast('Back to your coach’s workout.');
      }}
      onUseRecommended={() => {
        setDay(d.date, { ...(week.days[d.date] ?? { maxMinutes: null }), status: 'available', skipCalendar: onCalendar(d.date) || undefined, pinned: undefined, group: undefined });
        app.schedule(d.date, null);
        showToast('Using the app’s recommendation for this day — “Coach’s plan” brings your coach’s workout back.');
      }}
      onReset={() => {
        const mf = week.days[d.date]?.pinned?.movedFrom;
        if (mf) {
          const days = { ...week.days };
          days[d.date] = untouched(d.date, days[d.date]);
          if (days[mf]?.skipCalendar) days[mf] = untouched(mf, days[mf]);
          app.setWeek({ ...week, days });
          app.schedule(d.date, null);
          showToast('Moved workout put back.');
          return;
        }
        // the plan's pick for this day — the same one "↺ Recommended" names
        setDay(d.date, { ...(week.days[d.date] ?? { maxMinutes: null }), status: 'available', pinned: undefined, group: undefined, skipCalendar: onCalendar(d.date) || undefined });
        app.schedule(d.date, null);
        showToast('Back to the recommended workout.');
      }}
      onGroup={(g) => {
        app.schedule(d.date, null);
        setDay(d.date, { ...(week.days[d.date] ?? { maxMinutes: null }), status: 'group', group: g });
        showToast(`Group ride added — the rest of the week re-planned around it.`);
      }}
    />
  );

  return (
    <>
      <div className="row">
        <div className="stack" style={{ gap: 2 }}>
          <h1>
            This week · {fmtShort(monday)} – {fmtShort(sunday)}
          </h1>
          {mw && (
            <div className="row small ink2">
              <span className="chip">
                {PHASE_LABELS[mw.phase]} {mw.weekInPhase}/{mw.phaseWeeks}
              </span>
              {mw.camp && <span className="chip camp-chip">⛺ {mw.camp.name} · {mw.camp.days} camp day{mw.camp.days === 1 ? '' : 's'}</span>}
              {mw.postCamp && <span className="chip">Recovery after {mw.postCamp}</span>}
              {mw.weekType !== 'load' && !mw.postCamp && <span className="chip">{mw.weekType === 'hit_block' ? 'HIT block' : `${mw.weekType} week`}</span>}
              <span>{mw.focus}</span>
              {(() => {
                const skip = canSkipRest(mw);
                const can = canChooseRest(mw) || skip || !!mw.skippedRest;
                return (
                  <label
                    className={`switch ${can ? '' : 'disabled'}`}
                    title={
                      skip
                        ? 'Planned recovery week — switch off to train through it (the recovery moves to next week)'
                        : mw.skippedRest
                          ? 'You’re training through this planned recovery week — switch on to rest after all'
                          : canChooseRest(mw)
                            ? 'Easy riding only, ~40% less volume; the loading cycle restarts after it'
                            : 'Taper and race weeks can’t be rest weeks'
                    }
                  >
                    <input
                      type="checkbox"
                      role="switch"
                      checked={mw.weekType === 'recovery' || !!mw.userRest}
                      disabled={!can}
                      onChange={() => {
                        if (skip || mw.skippedRest) {
                          toggleSkipRest(app, mw.start);
                          showToast(skip ? 'Training through this recovery week — it moves to next week.' : 'Recovery week back on — easy riding this week.');
                        } else {
                          toggleRestWeek(app, mw.start);
                          showToast(mw.userRest ? 'Back to the normal plan for this week.' : 'Rest week on — easy riding only. Your next recovery week moves later.');
                        }
                      }}
                      aria-label="Rest week"
                    />
                    <span className="switch-track" aria-hidden />
                    Rest week{skip ? ' (planned)' : mw.skippedRest ? ' (planned — skipped)' : ''}
                  </label>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {(() => {
        // Last week (or the one before) was a rest week in practice: say so, and let you not count it
        const recent = app.macro.weeks.filter((w) => w.start < monday && w.start >= addDays(monday, -14));
        const det = [...recent].reverse().find((w) => w.detectedRest);
        const ignored = (app.settings.goal.ignoreDetectedRest ?? []).find((d) => d < monday && d >= addDays(monday, -14));
        if (det?.detectedRest)
          return (
            <div className="callout detected-rest" role="status">
              <b>{det.detectedRest.from ? restDates({ start: det.start, ...det.detectedRest }) : det.start === addDays(monday, -7) ? 'Last week' : `The week of ${fmtShort(det.start)}`} was a rest week in practice</b> — {det.detectedRest.tss} TSS over those 7 days vs ~{det.detectedRest.usual} in a usual week{det.detectedRest.hard ? '' : ', no hard sessions'}. Any 7 days in a row count, not just a Monday–Sunday week. It counts as a recovery week, so you keep building now and your next planned recovery week moves later.{' '}
              <button className="btn sm ghost" onClick={() => toggleIgnoreDetectedRest(app, det.start)}>
                Don’t count it
              </button>
            </div>
          );
        if (ignored)
          return (
            <div className="callout muted small">
              The week of {fmtShort(ignored)} looked like a rest week, but you chose not to count it.{' '}
              <button className="btn sm ghost" onClick={() => toggleIgnoreDetectedRest(app, ignored)}>
                Count it
              </button>
            </div>
          );
        return null;
      })()}
      {app.data.info && <div className="callout">{app.data.info}</div>}
      <DataGapNotes only={['hrv', 'rhr', 'sleep', 'stravaHidden']} />

      <TodayHero
        today={plan.days.find((d) => d.date === app.asOf) ?? null}
        tomorrow={plan.days.find((d) => d.date === addDays(app.asOf, 1)) ?? app.nextPlan?.days.find((d) => d.date === addDays(app.asOf, 1)) ?? null}
        readiness={app.readiness}
        status={app.status}
        ftp={app.ftp}
        progression={app.progression}
        weightKg={app.profile?.weightKg ?? null}
        onPick={(id, dur, level, exact) => setDay(app.asOf, { ...(week.days[app.asOf] ?? { maxMinutes: null }), status: 'pinned', pinned: { workoutId: id, durationMin: dur, level, ...(exact ? { exact } : {}) } })}
        onLessTime={(m) => {
          const cur = week.days[app.asOf] ?? { status: 'available' as const, maxMinutes: null };
          setDay(app.asOf, cur.status === 'pinned' && cur.pinned ? { ...cur, maxMinutes: m, pinned: { ...cur.pinned, durationMin: m, exact: true } } : { ...cur, maxMinutes: m });
          showToast(`Today is now ${fmtMinutes(m)} at most — the workout and the rest of the week re-planned.`);
        }}
        onToast={showToast}
      />

      <RecentRaceNudge />
      <FtpTestCard
        advice={ftpAdvice}
        asOf={app.asOf}
        onSchedule={(date, workoutId, durationMin) => {
          app.schedule(date, { workoutId, durationMin, level: 0 });
          showToast('FTP test scheduled');
        }}
      />
      <ReadinessCard
        r={app.readiness}
        history={readinessWeek}
        asOf={app.asOf}
        checkIn={app.checkIn}
        onCheckIn={app.setCheckIn}
        extra={
          <details className="more" open={Boolean(app.journal[addDays(app.asOf, -1)]?.length)}>
            <summary>Anything unusual yesterday? (alcohol, cannabis, late heavy meal, travel…)</summary>
            <div style={{ marginTop: 8 }}>
              <TagPicker date={addDays(app.asOf, -1)} journal={app.journal} onChange={app.setJournalTags} />
              <p className="tiny muted" style={{ marginTop: 6 }}>
                Explains this morning’s HRV / resting HR. Where it’s biologically justified, the night is kept out of your baseline and 7-day trend. <a href="#/progress?tab=recovery">Journal & personal impact →</a>
              </p>
            </div>
          </details>
        }
      />

      <ComplianceStrip days={app.compliance} feedback={app.feedback} onFeedback={app.setFeedback} />

      <div className="card">
        <div className="card-head" style={{ marginBottom: editing ? 12 : 0 }}>
          <div className="stack" style={{ gap: 2 }}>
            <h2>Availability</h2>
            <span className="small ink2">
              {app.calWeek(monday).hours} h this week · {app.calWeek(nextMonday).hours} h next week
              {blocked.length ? ` · can’t train ${blocked.join(', ')}` : ''}
              {groups.length ? ` · group ride ${groups.join(', ')}` : ''}
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <a
              className="btn sm ghost"
              href="#/settings"
              onClick={() => {
                try {
                  sessionStorage.setItem('ta.scrollTo', 'usual-week');
                } catch {
                  /* ignore */
                }
              }}
            >
              Edit usual week
            </a>
            <button className={`btn sm ${editing === 'this' ? 'primary' : ''}`} onClick={() => setEditing((e) => (e === 'this' ? null : 'this'))}>
              {editing === 'this' ? 'Done' : 'Edit this week'}
            </button>
            <button className={`btn sm ${editing === 'next' ? 'primary' : ''}`} onClick={() => setEditing((e) => (e === 'next' ? null : 'next'))}>
              {editing === 'next' ? 'Done' : 'Edit next week'}
            </button>
          </div>
        </div>
        {editing && (
          <>
            <p className="tiny muted" style={{ margin: '0 0 8px' }}>
              {editing === 'next' ? `Next week · ${fmtShort(nextMonday)} – ${fmtShort(addDays(nextMonday, 6))}` : `This week · ${fmtShort(monday)} – ${fmtShort(sunday)}`}
            </p>
            <WeekSetup
              key={editing}
              week={editWeek}
              onChange={app.setWeek}
              onSaveUsual={() => {
                app.saveAsUsual(editWeek);
                showToast('Saved as your usual week.');
              }}
              onResetUsual={() => app.resetWeek(editing === 'next' ? nextMonday : monday)}
            />
          </>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Plan summary</h2>
          <div className="row">
            <button className="btn sm ghost" onClick={copyText}>
              Copy as text
            </button>
          </div>
        </div>
        {app.canPush && (
          <p className="tiny muted" style={{ margin: '0 0 8px' }} aria-live="polite">
            {app.autoPush.state === 'saving'
              ? 'Updating your intervals.icu calendar…'
              : app.autoPush.state === 'error'
                ? `Couldn’t update intervals.icu (${app.autoPush.error}) — trying again automatically.`
                : `This week stays in sync with your intervals.icu calendar (and Garmin) automatically${app.autoPush.at ? ` · updated ${new Date(app.autoPush.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : ''}.`}
          </p>
        )}
        <ul className="why">
          {summaryLines.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
        {plan.warnings.length > 0 && (
          <div className="callout warn" style={{ marginTop: 10 }}>
            {plan.warnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}
        {!app.canPush && !app.settings.demo && (
          <p className="tiny muted" style={{ marginTop: 8 }}>
            Connect intervals.icu in Settings to send these as structured workouts to your calendar — they then sync to your Garmin.
          </p>
        )}
      </div>

      <div className="days">
        {pastDays.map((date) => (
          <PastDay key={date} date={date} />
        ))}
        {thisWeek.map((d) => (d.date === app.asOf && rodeToday ? <PastDay key={d.date} date={d.date} today still={stillToDo(d)} mobility={d.mobility} plan={renderDay(d)} /> : renderDay(d)))}
      </div>
      <WeekTotalsNote t={thisTotals} label="This week" now={app.asOf > monday} />
      {nextWeek.length > 0 && (
        <>
          <h2 className="week-next">
            Next week · {fmtShort(nextMonday)} – {fmtShort(addDays(nextMonday, 6))}
          </h2>
          {nextWeek.some((d) => !plan.days.includes(d)) && <p className="tiny muted" style={{ margin: '-4px 0 8px' }}>The later days are planned ahead from your usual recovery; they adjust to your readiness as they get closer.</p>}
          <div className="days">{nextWeek.map((d) => renderDay(d))}</div>
          <WeekTotalsNote t={nextTotals} label="Next week" now={false} />
        </>
      )}
      {toast}
    </>
  );
}

/** A small note under a week: total TSS and time, how you're doing against the plan, and fitness/fatigue/form at the end of Sunday. */
function WeekTotalsNote({ t, label, now }: { t: WeekTotals; label: string; now: boolean }) {
  const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  return (
    <p className="tiny muted week-totals" aria-label={`${label} totals`}>
      <b>{label}:</b> {fmtMinutes(t.minutes)} · {t.tss} TSS{now ? ' expected' : ' planned'}
      {now && t.doneMinutes > 0 && (
        <>
          {' '}
          (done {fmtMinutes(t.doneMinutes)} · {t.doneTss} TSS
          {t.vsPlanTss != null && Math.abs(t.vsPlanTss) >= 5 ? `, ${Math.abs(t.vsPlanTss)} TSS ${t.vsPlanTss > 0 ? 'over' : 'under'} plan so far` : t.vsPlanTss != null ? ', on plan so far' : ''})
        </>
      )}
      {t.end && (
        <>
          {' '}
          · End of Sunday: fitness {Math.round(t.end.ctl)}
          {t.startCtl != null ? ` (${sign(Math.round(t.end.ctl - t.startCtl))})` : ''} · fatigue {Math.round(t.end.atl)} · form <FormBadge tsb={t.end.tsb} size="sm" />
        </>
      )}
    </p>
  );
}
