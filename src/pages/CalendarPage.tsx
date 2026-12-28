import { RideContextPicker } from '../components/RideContextPicker';
import { LiftEditor } from '../components/LiftEditor';
import { ReviewToggle } from '../components/WorkoutReview';
import { DoneWorkout, doneLabel } from '../components/DoneWorkout';
import { LogWorkout } from '../components/LogWorkout';
import { useEffect, useMemo, useState } from 'react';
import { computeCompliance } from '../engine/compliance';
import { addDays, diffDays, fmtMinutes, fromISO, mondayOf, range } from '../engine/dates';
import { TAGS } from '../engine/journal';
import { macroWeekFor, PHASE_LABELS, withAwayWeeks } from '../engine/periodization';
import type { Activity, CalendarEvent, ISODate, PlannedDay } from '../engine/types';
import { StepsTable } from '../components/DayCard';
import { Skyline } from '../components/charts';
import { parseIcuDescription } from '../engine/workoutDoc';
import { blocksLoad } from '../engine/workouts';
import { ExportBar } from '../components/ExportBar';
import { C_COLOR, C_ICON } from '../components/insights';
import { MobilityBlock } from '../components/MobilityCard';
import { useToast } from '../components/ui';
import { fetchHistory } from '../lib/intervals';
import { readDoc } from '../lib/cloudSync';
import { countsForHours } from '../engine/trends';
import { useApp } from '../lib/store';
import { useTeam } from '../lib/team';

type Sport = 'ride' | 'run' | 'swim' | 'strength' | 'other';

function sportOf(type: string | undefined): Sport {
  const t = (type ?? '').toLowerCase();
  if (t.includes('ride') || t === 'velomobile' || t.includes('cycl')) return 'ride';
  if (t.includes('run') || t === 'walk' || t === 'hike') return 'run';
  if (t.includes('swim')) return 'swim';
  if (t === 'weighttraining' || t.includes('workout') || t === 'yoga') return 'strength';
  return 'other';
}

const SPORT_LABEL: Record<Sport, string> = { ride: 'Ride', run: 'Run', swim: 'Swim', strength: 'Gym', other: 'Other' };

function monthStart(d: ISODate): ISODate {
  return `${d.slice(0, 7)}-01`;
}

function addMonths(d: ISODate, n: number): ISODate {
  const x = fromISO(monthStart(d));
  x.setMonth(x.getMonth() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`;
}

function km(m: number | null | undefined) {
  return m ? `${(m / 1000).toFixed(m >= 100_000 ? 0 : 1)} km` : null;
}

export function CalendarPage() {
  const app = useApp();
  const { asOf, data, plan, macro } = app;
  const [toast, showToast] = useToast();
  const [month, setMonth] = useState(monthStart(asOf));
  const [selected, setSelected] = useState<ISODate>(asOf);
  const [older, setOlder] = useState<{ activities: Activity[]; events: CalendarEvent[]; ranges: string[] }>({ activities: [], events: [], ranges: [] });
  const [loading, setLoading] = useState(false);
  // Whose calendar: you (null) or a teammate
  const team = useTeam();
  const riders = (team.team?.riders ?? []).filter((r) => r.state === 'ok' && r.id !== app.data.profile?.id);
  const [who, setWho] = useState<string | null>(null);
  const rider = riders.find((r) => r.id === who) ?? null;
  const viewFtp = who ? (rider?.eftp_watts ? Math.round(rider.eftp_watts) : null) : app.ftp || null;
  const [reload, setReload] = useState(0);
  const [other, setOther] = useState<{ id: string; activities: Activity[]; events: CalendarEvent[]; plan: { restWeeks: string[]; awayWeeks: string[]; offRanges: { id: string; start: string; end: string; note?: string }[] } | null; limited: boolean; months: string[] } | null>(null);

  // The grid: Monday before the 1st → Sunday after the last day
  const first = mondayOf(month);
  const last = addDays(mondayOf(addDays(addMonths(month, 1), -1)), 6);
  const days = range(first, diffDays(last, first) + 1);

  // Synced data covers ~120 days back; fetch older months on demand
  const loadedFrom = data.activities.reduce<ISODate | null>((m, a) => (!m || a.date < m ? a.date : m), null) ?? addDays(asOf, -120);
  const needOlder = data.source === 'intervals' && first < addDays(asOf, -118) && !older.ranges.includes(month);
  useEffect(() => {
    if (!needOlder) return;
    let gone = false;
    setLoading(true);
    fetchHistory(app.getConnection(), first, last < loadedFrom ? last : loadedFrom)
      .then((h) => {
        if (gone) return;
        setOlder((o) => ({
          activities: [...o.activities, ...h.activities.filter((a) => !o.activities.some((x) => x.id === a.id))],
          events: [...o.events, ...h.events.filter((e) => !o.events.some((x) => x.id === e.id))],
          ranges: [...o.ranges, month],
        }));
      })
      .catch((e) => !gone && showToast(`Couldn’t load ${month.slice(0, 7)}: ${(e as Error).message}`))
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, needOlder]);

  // A teammate's calendar: full history and calendar if they've shared it with you (coach access),
  // otherwise their recent rides from the team data
  useEffect(() => {
    if (!who || !rider) return;
    const fresh = !other || other.id !== who;
    if (!fresh && (other!.limited || other!.months.includes(month))) return;
    let gone = false;
    setLoading(true);
    const rc = { ...app.getConnection(), athleteId: who };
    Promise.all([fetchHistory(rc, first, last), fresh ? readDoc(rc).catch(() => null) : Promise.resolve(undefined)])
      .then(([h, doc]) => {
        if (gone) return;
        const g = (doc?.data.settings as { goal?: { restWeeks?: string[]; awayWeeks?: string[]; offRanges?: { id: string; start: string; end: string; note?: string }[] } } | undefined)?.goal;
        setOther((o) => {
          const base = o && o.id === who ? o : { id: who, activities: [], events: [], plan: null, limited: false, months: [] };
          return {
            ...base,
            activities: [...base.activities, ...h.activities.filter((a) => !base.activities.some((x) => x.id === a.id))],
            events: [...base.events, ...h.events.filter((e) => !base.events.some((x) => x.id === e.id))],
            plan: doc !== undefined ? (g ? { restWeeks: g.restWeeks ?? [], awayWeeks: g.awayWeeks ?? [], offRanges: g.offRanges ?? [] } : null) : base.plan,
            months: [...base.months, month],
          };
        });
      })
      .catch(() => {
        if (gone) return;
        const acts: Activity[] = rider.recent_rides.map((x, i) => ({ id: `t${i}`, date: x.date, startTime: x.start, name: x.name, type: x.type || 'Ride', isRide: /ride/i.test(x.type || 'Ride'), isStrength: /weight/i.test(x.type), movingSec: Math.round(x.hours * 3600), distanceM: x.miles != null ? x.miles * 1609.34 : null, tss: x.load, intensity: null, normalizedPower: x.np, avgHr: null, powerZoneSecs: null, hrZoneSecs: null, source: 'intervals' }));
        const planned: CalendarEvent[] = (rider.planned ?? []).map((e, i) => ({ id: `tp${i}`, date: e.date, category: e.category, name: e.name, type: e.type || undefined, plannedSec: e.minutes ? e.minutes * 60 : null, plannedTss: e.load }));
        setOther({ id: who, activities: acts, events: planned, plan: null, limited: true, months: [] });
      })
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who, month, rider, reload]);
  const viewingOther = Boolean(who && other && other.id === who);

  const myActivities = useMemo(() => [...data.activities, ...older.activities.filter((a) => !data.activities.some((x) => x.id === a.id))], [data.activities, older.activities]);
  const myEvents = useMemo(() => [...app.events, ...older.events.filter((e) => !app.events.some((x) => x.id === e.id))], [app.events, older.events]);
  const activities = viewingOther ? other!.activities : who ? [] : myActivities;
  const events = useMemo(
    () => (viewingOther ? withAwayWeeks(other!.events, other!.plan?.awayWeeks ?? [], other!.plan?.offRanges ?? []) : who ? [] : myEvents),
    [viewingOther, other, who, myEvents],
  );
  const compliance = useMemo(() => {
    const past = days.filter((d) => diffDays(d, asOf) <= 0);
    return Object.fromEntries(computeCompliance(past, asOf, events, activities, who ? {} : app.snapshots).map((c) => [c.date, c]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, last, asOf, events, activities, app.snapshots, who]);
  const planByDay = useMemo(() => (who ? {} : Object.fromEntries([...(app.nextPlan?.days ?? []), ...plan.days].map((d) => [d.date, d]))) as Record<ISODate, PlannedDay>, [plan.days, app.nextPlan, who]);
  // Training camps (shown on every day of the camp, even beyond the planned days)
  const camps = who ? [] : (app.settings.goal.camps ?? []);
  const campOn = (d: ISODate) => camps.find((c) => d >= c.start && d <= c.end) ?? null;
  const actsByDay = useMemo(() => {
    const m: Record<ISODate, Activity[]> = {};
    for (const a of activities) (m[a.date] ??= []).push(a);
    for (const k of Object.keys(m)) m[k].sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    return m;
  }, [activities]);
  const evByDay = useMemo(() => {
    const m: Record<ISODate, CalendarEvent[]> = {};
    for (const e of events) {
      const end = e.endDate && diffDays(e.endDate, e.date) > 0 ? e.endDate : e.date;
      for (let d = e.date; d <= end && diffDays(d, e.date) < 60; d = addDays(d, 1)) (m[d] ??= []).push(e);
    }
    return m;
  }, [events]);

  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  const label = fromISO(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  return (
    <>
      <div className="row">
        <h1 style={{ margin: 0 }}>Calendar</h1>
        {riders.length > 0 && (
          <select className="select" style={{ maxWidth: 190 }} value={who ?? ''} onChange={(e) => { setWho(e.target.value || null); setSelected(asOf); }} aria-label="Whose calendar">
            <option value="">My calendar</option>
            {[...riders].sort((a, b) => a.rider.localeCompare(b.rider)).map((r) => (
              <option key={r.id} value={r.id}>
                {r.rider}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <button className="btn sm ghost" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">
            ‹
          </button>
          <b style={{ minWidth: 130, textAlign: 'center' }}>{label}</b>
          <button className="btn sm ghost" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">
            ›
          </button>
          <button className="btn sm" onClick={() => { setMonth(monthStart(asOf)); setSelected(asOf); }}>
            Today
          </button>
        </div>
      </div>
      {loading && <div className="callout">Loading {label} from intervals.icu…</div>}
      {viewingOther && other!.limited && (
        <div className="callout">
          Showing {rider?.rider}’s recent rides and planned workouts (next 2 weeks) from the team data. Their full history shows here once they add you as a coach on intervals.icu.
        </div>
      )}
      {viewingOther && rider && (rider.hidden_strava > 0 || other!.activities.some((a) => a.limited)) && (
        <div className="callout">
          <b>Some of {rider.rider}’s workouts can’t be shown.</b> {rider.hidden_strava > 0 ? `${rider.hidden_strava} of their activities this year` : 'Some of their activities'} reach intervals.icu through Strava (e.g. Peloton → Strava). You can see them on intervals.icu’s website, but Strava doesn’t allow intervals.icu to pass them on to other apps — so this app, the team dashboard and the leaderboard can’t count them. To fix it, {rider.rider} should send them to intervals.icu without going through Strava: connect the device or app directly in intervals.icu → Settings (e.g. Garmin, Wahoo, Zwift), or upload the workout files.
        </div>
      )}

      <div className="card cal">
        <div className="cal-grid cal-head" aria-hidden>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div key={d}>{d}</div>
          ))}
          <div className="cal-wk">Week</div>
        </div>
        {weeks.map((wk) => {
          const mw = who ? null : macroWeekFor(macro, wk[0]);
          const otherOff = viewingOther && other!.plan ? (other!.plan.awayWeeks.includes(wk[0]) ? 'Away' : other!.plan.restWeeks.includes(wk[0]) ? 'Rest week' : null) : null;
          const done = wk.flatMap((d) => actsByDay[d] ?? []);
          const hrs = done.filter(countsForHours).reduce((a, x) => a + x.movingSec, 0) / 3600;
          const tss = done.reduce((a, x) => a + (x.tss ?? 0), 0);
          const planned = wk.flatMap((d) => [planByDay[d]?.ride, ...(planByDay[d]?.extras ?? [])]).filter(Boolean);
          const plannedMin = planned.reduce((a, r) => a + (r?.durationMin ?? 0), 0);
          const future = diffDays(wk[0], asOf) > 0;
          return (
            <div key={wk[0]} className={`cal-grid cal-row ${(mw && (mw.weekType === 'recovery' || mw.userRest)) || otherOff ? 'rest-week' : ''}`}>
              {wk.map((d) => {
                const inMonth = d.slice(0, 7) === month.slice(0, 7);
                const acts = actsByDay[d] ?? [];
                const evs = evByDay[d] ?? [];
                const p = planByDay[d];
                const c = compliance[d];
                const race = evs.find((e) => e.category.startsWith('RACE_'));
                const plannedEv = !p && diffDays(d, asOf) >= 0 && !acts.length ? evs.find((e) => e.category === 'WORKOUT') : undefined;
                const off = evs.find((e) => ['SICK', 'INJURED', 'HOLIDAY'].includes(e.category));
                const tags = who ? [] : (app.journal[d] ?? []);
                return (
                  <button
                    key={d}
                    className={`cal-day ${inMonth ? '' : 'out'} ${d === asOf ? 'today' : ''} ${d === selected ? 'sel' : ''}`}
                    onClick={() => setSelected(d)}
                  >
                    <span className="sr-only">{fromISO(d).toDateString()}: </span>
                    <span className="cal-dom">
                      {fromISO(d).getDate()}
                      {c && c.color !== 'rest' && c.color !== 'pending' && (
                        <span className="cal-dot" style={{ background: C_COLOR[c.color] }} title={c.label}>
                          {C_ICON[c.color]}
                        </span>
                      )}
                      {tags.length > 0 && <span className="cal-tag" title={tags.map((t) => TAGS.find((x) => x.key === t)?.short ?? t).join(', ')} />}
                    </span>
                    {race && <span className={`cal-item race pri-${race.category.slice(5)}`}>{race.category.slice(5)} · {race.name}</span>}
                    {!acts.length && evs.some((e) => e.category === 'NOTE' && /^tacoach-\d{4}-\d{2}-\d{2}-backup-/.test(e.externalId ?? '')) && <span className="cal-item plan muted" title="Backup if you can’t">⇄ {evs.find((e) => /^tacoach-\d{4}-\d{2}-\d{2}-backup-/.test(e.externalId ?? ''))!.name.replace(/^Backup:\s*/, 'Backup: ')}</span>}
                    {!acts.length && !off && evs.some((e) => e.category === 'NOTE' && /^(tacoach-\d{4}-\d{2}-\d{2}-rest-|trainingapp-\d{4}-\d{2}-\d{2}-rest$)/.test(e.externalId ?? '')) && <span className="cal-item muted">Rest day</span>}
                    {off && !race && <span className="cal-item muted">{off.category === 'HOLIDAY' ? 'Holiday' : off.category === 'SICK' ? 'Sick' : 'Injured'}</span>}
                    {acts.map((a) => {
                      if (a.limited)
                        return (
                          <span key={a.id} className="cal-item done muted" title="From Strava — Strava doesn’t let intervals.icu share the details with other apps">
                            <b>Strava</b> · details hidden
                          </span>
                        );
                      const label = doneLabel(a, a.ftp ?? viewFtp);
                      return (
                        <span key={a.id} className={`cal-item done s-${sportOf(a.type)}`} title={a.name}>
                          <b>{label ?? SPORT_LABEL[sportOf(a.type)]}</b>
                          {label && /^\d+h\d|^\d+ min/.test(label) ? null : ` ${fmtMinutes(Math.round(a.movingSec / 60))}`}
                          {a.tss ? <span className="muted"> · {Math.round(a.tss)}</span> : null}
                        </span>
                      );
                    })}
                    {campOn(d) && !p?.ride && !acts.length && <span className="cal-item plan camp" title={campOn(d)!.name}>⛺ {campOn(d)!.name}</span>}
                    {p?.ride && !acts.length && (
                      <span className={`cal-item plan ${p.ride.why[0]?.startsWith('From your coach') ? 'coach' : ''} ${p.ride.fixed === 'camp' ? 'camp' : ''}`} title={p.ride.fixed === 'camp' ? campOn(d)?.name : p.ride.why[0]?.startsWith('From your coach') ? 'Scheduled by your coach' : undefined}>
                        {p.ride.fixed === 'camp' ? '⛺ ' : ''}
                        {p.ride.name} <span className="muted">· {fmtMinutes(p.ride.durationMin)}</span>
                      </span>
                    )}
                    {!acts.length &&
                      (p?.extras ?? []).map((x, i) => (
                        <span key={i} className={`cal-item plan s-${x.sport === 'swim' ? 'swim' : x.sport === 'run' ? 'run' : 'ride'}`}>
                          {x.sport === 'swim' ? 'Swim' : x.sport === 'run' ? 'Run' : 'Ride'} <span className="muted">· {fmtMinutes(x.durationMin)}</span>
                        </span>
                      ))}
                    {p?.strength && !acts.some((a) => a.isStrength) && <span className="cal-item plan">Strength</span>}
                    {plannedEv && (
                      <span className={`cal-item plan ${(plannedEv.externalId ?? '').startsWith('tacoach-') ? 'coach' : ''}`} title={(plannedEv.externalId ?? '').startsWith('tacoach-') ? 'Scheduled by the coach' : undefined}>
                        {plannedEv.name}
                        {plannedEv.plannedSec ? <span className="muted"> · {fmtMinutes(Math.round(plannedEv.plannedSec / 60))}</span> : null}
                      </span>
                    )}
                  </button>
                );
              })}
              <div className="cal-wk">
                {otherOff && <span className="tiny">{otherOff}</span>}
                {mw && (
                  <span className="tiny">
                    {mw.camp ? `⛺ ${mw.camp.name}` : mw.postCamp ? 'Recovery (after camp)' : mw.userRest ? 'Rest (yours)' : mw.weekType === 'recovery' ? 'Recovery' : mw.weekType === 'hit_block' ? 'HIT block' : PHASE_LABELS[mw.phase]}
                  </span>
                )}
                {hrs > 0 && (
                  <span className="tiny muted num">
                    {hrs.toFixed(1)} h · {Math.round(tss)} TSS
                  </span>
                )}
                {future && plannedMin > 0 && <span className="tiny muted num">plan {fmtMinutes(plannedMin)}</span>}
              </div>
            </div>
          );
        })}
        <div className="row tiny muted" style={{ marginTop: 8, gap: 12 }}>
          <span>✓ ~ ! × planned vs done</span>
          <span>Shaded weeks: rest / recovery</span>
          <span>Dot: journal entry</span>
          <span>
            <span className="coach-dot" />
            From the coach
          </span>
        </div>
      </div>

      <DayDetail
        date={selected}
        acts={actsByDay[selected] ?? []}
        evs={evByDay[selected] ?? []}
        planned={planByDay[selected]}
        snapshot={who ? undefined : app.snapshots[selected]}
        onToast={showToast}
        self={!who}
        athleteId={who || null}
        riderName={who ? rider?.rider : undefined}
        canLog={!who || (viewingOther && !other!.limited)}
        ftp={viewFtp}
        onLogged={() => {
          if (who) {
            setOther(null);
            setReload((n) => n + 1);
          }
          else void app.sync();
        }}
      />
      {toast}
    </>
  );
}

function DayDetail({ date, acts, evs, planned, snapshot, onToast, self = true, athleteId = null, riderName, canLog = false, ftp = null, onLogged }: { date: ISODate; acts: Activity[]; evs: CalendarEvent[]; planned?: PlannedDay; snapshot?: { name: string; durationMin: number; tss: number }; onToast: (m: string) => void; self?: boolean; athleteId?: string | null; riderName?: string; canLog?: boolean; ftp?: number | null; onLogged?: () => void }) {
  const app = useApp();
  const w = self ? app.data.wellness.find((x) => x.date === date) : undefined;
  // Form for a day uses the evening before (as on the Trends chart and the readiness card)
  const wPrev = self ? app.data.wellness.find((x) => x.date === addDays(date, -1)) : undefined;
  const tags = self ? (app.journal[date] ?? []) : [];
  const past = diffDays(date, app.asOf) < 0;
  const plannedEvs = evs.filter((e) => e.category === 'WORKOUT' && (!self || !(e.externalId ?? '').startsWith('trainingapp')));
  const notes = evs.filter((e) => e.category === 'NOTE' || e.category.startsWith('RACE_') || ['SICK', 'INJURED', 'HOLIDAY'].includes(e.category));
  const nothing = !acts.length && !planned?.ride && !planned?.strength && !planned?.mobility && !plannedEvs.length && !notes.length && !snapshot;
  return (
    <div className="card stack">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <h2 style={{ margin: 0 }}>{fromISO(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h2>
        {date === app.asOf && <span className="chip">Today</span>}
      </div>
      {w && (w.hrv || w.rhr || w.sleepSec) && (
        <div className="row small ink2" style={{ gap: 14 }}>
          {w.hrv != null && <span>HRV {Math.round(w.hrv)} ms</span>}
          {w.rhr != null && <span>Resting HR {Math.round(w.rhr)}</span>}
          {w.sleepSec != null && <span>Sleep {(w.sleepSec / 3600).toFixed(1)} h</span>}
          {wPrev?.ctl != null && wPrev.atl != null && <span>Form {Math.round(wPrev.ctl - wPrev.atl)}</span>}
        </div>
      )}
      {tags.length > 0 && <div className="small">Journal: {tags.map((t) => TAGS.find((x) => x.key === t)?.short ?? t).join(', ')}</div>}

      {notes.map((e) => {
        const bk = /^tacoach-\d{4}-\d{2}-\d{2}-backup-/.test(e.externalId ?? '') ? parseIcuDescription(e.description) : null;
        if (bk?.length) {
          const l = blocksLoad(bk);
          return (
            <div key={e.id} className="callout stack" style={{ gap: 6 }}>
              <span>
                <b>Backup if you can’t:</b> {e.name.replace(/^Backup:\s*/, '')} <span className="tiny muted num">· {fmtMinutes(Math.round(l.seconds / 60))} · {l.tss} TSS</span>
              </span>
              <Skyline blocks={bk} ftp={app.ftp} />
            </div>
          );
        }
        return (
          <div key={e.id} className="callout">
            <b>{e.category.startsWith('RACE_') ? `${e.category.slice(5)} race` : e.category === 'NOTE' ? 'Note' : e.category.toLowerCase()}:</b> {e.name}
          </div>
        );
      })}

      {acts.length > 0 && (
        <div className="stack">
          <h3>Done</h3>
          {acts.map((a) => (
            <div key={a.id} className="cal-act">
              <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
                <b>{a.name}</b>
                <span className="tiny muted">{a.type}</span>
                {a.source === 'intervals' && !a.id.startsWith('t') && (
                  <a className="tiny" href={`https://intervals.icu/activities/${a.id}`} target="_blank" rel="noreferrer">
                    Open in intervals.icu
                  </a>
                )}
              </div>
              {a.limited && <div className="small ink2">From Strava — Strava doesn’t let intervals.icu share its time, distance or load with other apps, so it isn’t counted here. Open it in intervals.icu to see it.</div>}
              {!a.limited && (
              <div className="row small ink2 num" style={{ gap: 14 }}>
                <span>{fmtMinutes(Math.round(a.movingSec / 60))}</span>
                {km(a.distanceM) && <span>{km(a.distanceM)}</span>}
                {a.tss != null && <span>{Math.round(a.tss)} TSS</span>}
                {a.intensity != null && <span>IF {a.intensity.toFixed(2)}</span>}
                {a.normalizedPower != null && <span>NP {Math.round(a.normalizedPower)} W</span>}
                {a.avgHr != null && <span>HR {Math.round(a.avgHr)}</span>}
                {a.rpe != null && <span>RPE {a.rpe}</span>}
              </div>
              )}
              {!a.isStrength && !a.limited && <DoneWorkout activity={a} athleteId={athleteId} ftp={ftp} />}
              {a.lifts && a.lifts.exercises.length > 0 && (
                <ul className="lift-list tiny">
                  {a.lifts.exercises.map((e, i) => (
                    <li key={i}>
                      <b>{e.title}</b> · {e.sets} set{e.sets === 1 ? '' : 's'}
                      {e.top?.kg ? ` · top ${e.top.kg} kg × ${e.top.reps}` : e.top?.reps ? ` · ${e.top.reps} reps` : ''}
                      {e.e1rm ? <span className="muted"> · est. max {e.e1rm} kg</span> : null}
                    </li>
                  ))}
                  <li className="muted">{a.lifts.sets} sets · {Math.round(a.lifts.volumeKg).toLocaleString()} kg volume</li>
                </ul>
              )}
              {self && a.isStrength && <LiftEditor activity={a} />}
              {self && !a.isStrength && a.movingSec >= 600 && <RideContextPicker activityId={a.id} />}
              {self && !a.isStrength && a.movingSec >= 600 && <ReviewToggle activity={a} />}
            </div>
          ))}
        </div>
      )}

      {canLog && diffDays(date, app.asOf) <= 0 && (
        <LogWorkout
          key={date}
          date={date}
          athleteId={athleteId}
          riderName={riderName}
          planned={
            planned?.ride
              ? { name: planned.ride.name, durationMin: planned.ride.durationMin, tss: planned.ride.tss, sport: planned.ride.sport }
              : snapshot
                ? snapshot
                : plannedEvs[0]?.plannedSec
                  ? { name: plannedEvs[0].name, durationMin: Math.round(plannedEvs[0].plannedSec / 60), tss: plannedEvs[0].plannedTss ?? 0, sport: /run/i.test(plannedEvs[0].type ?? '') ? 'run' : /swim/i.test(plannedEvs[0].type ?? '') ? 'swim' : 'ride' }
                  : null
          }
          onDone={(m) => {
            onToast(m);
            onLogged?.();
          }}
        />
      )}

      {past && snapshot && (
        <p className="small ink2">
          Planned: <b>{snapshot.name}</b> · {fmtMinutes(snapshot.durationMin)} · {snapshot.tss} TSS
        </p>
      )}

      {!past && planned && (planned.ride || planned.strength || planned.mobility || (planned.extras ?? []).length > 0) && (
        <div className="stack">
          <h3>Planned</h3>
          {planned.ride && (
            <div className="stack" style={{ gap: 8 }}>
              <div>
                {planned.ride.why[0]?.startsWith('From your coach') && <span className="coach-dot" title="Scheduled by your coach" />}
                <b>{planned.ride.name}</b>{' '}
                <span className="small muted">
                  · {fmtMinutes(planned.ride.durationMin)} · {planned.ride.tss} TSS
                </span>
              </div>
              {planned.ride.why[0]?.startsWith('From your coach') && <div className="tiny coach-note">Scheduled by your coach — swap or move it on the Week page.</div>}
              <p className="small ink2" style={{ margin: 0 }}>
                {planned.ride.purpose}
              </p>
              {planned.ride.blocks.length > 0 && <StepsTable blocks={planned.ride.blocks} ftp={app.ftp} profile={app.profile} mode={app.settings.prefs.targetMode} sport={planned.ride.sport ?? 'ride'} paceMps={planned.ride.sport === 'run' ? (app.settings.prefs.runPaceMps ?? app.profile?.runThresholdMps ?? null) : null} />}
              <ExportBar workout={planned.ride} date={date} onDone={onToast} />
            </div>
          )}
          {(planned.extras ?? []).map((x, i) => (
            <div key={i} className="stack" style={{ gap: 8 }}>
              <div>
                <b>
                  {x.sport === 'swim' ? 'Swim' : x.sport === 'run' ? 'Run' : 'Ride'} · {x.name}
                </b>{' '}
                <span className="small muted">
                  · {fmtMinutes(x.durationMin)} · {x.tss} TSS
                </span>
              </div>
              {x.blocks.length > 0 && <StepsTable blocks={x.blocks} ftp={app.ftp} profile={app.profile} mode={app.settings.prefs.targetMode} sport={x.sport ?? 'ride'} paceMps={x.sport === 'run' ? (app.settings.prefs.runPaceMps ?? app.profile?.runThresholdMps ?? null) : x.sport === 'swim' ? (app.settings.prefs.swimCssMps ?? app.profile?.swimCssMps ?? null) : null} />}
              <ExportBar workout={x} date={date} onDone={onToast} compact />
            </div>
          ))}
          {planned.strength && (
            <div className="small">
              <b>Strength:</b> {planned.strength.title} · {planned.strength.durationMin} min
            </div>
          )}
          {planned.mobility && <MobilityBlock session={planned.mobility} />}
          <a className="small" href="#/week">
            Change this on the Week page →
          </a>
        </div>
      )}

      {plannedEvs.length > 0 && (
        <div className="stack">
          <h3>On your intervals.icu calendar</h3>
          {plannedEvs.map((e) => (
            <div key={e.id} className="small">
              {(e.externalId ?? '').startsWith('tacoach-') && <span className="coach-dot" title="Scheduled by the coach" />}
              <b>{e.name}</b>
              {e.plannedSec ? ` · ${fmtMinutes(Math.round(e.plannedSec / 60))}` : ''}
              {(e.externalId ?? '').startsWith('tacoach-') ? <span className="chip tiny coach-chip" style={{ marginLeft: 6 }}>From {self ? 'your ' : 'the '}coach</span> : null}
              {e.plannedTss ? ` · ${e.plannedTss} TSS` : ''}
            </div>
          ))}
        </div>
      )}

      {!past && !planned && diffDays(date, app.asOf) > 7 && !plannedEvs.length && (
        <p className="small muted">The detailed plan covers the next 7 days. Further out, the Season page shows the week’s phase and volume.</p>
      )}
      {nothing && (past || diffDays(date, app.asOf) <= 7) && <p className="small muted">{past ? 'No activity recorded.' : 'Rest day.'}</p>}
    </div>
  );
}
