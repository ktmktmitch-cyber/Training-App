import { Fragment, useState } from 'react';
import { addDays, diffDays, fmtShort } from '../engine/dates';
import { formOn, pastRaces, raceActivity, raceDayTimeline, raceKey, resultFor, stepTime, type PastRace } from '../engine/raceDay';
import { fmtTime } from '../engine/teamEvents';
import type { ISODate, RaceResult } from '../engine/types';
import { useApp } from '../lib/store';
import { FormBadge } from './FormBadge';
import { fmtClock, goalTimeKind, legDistances } from '../engine/goalTime';
import { formatPace } from '../engine/runswim';

/** Your goal time and the pace or splits it needs, on the goal event's day. */
function GoalPacing() {
  const app = useApp();
  const g = app.settings.goal;
  const gt = g.goalTime;
  const kind = goalTimeKind(g.eventType);
  if (!gt || !kind) return null;
  const d = legDistances(g.eventType, gt.distanceKm);
  const sp = gt.splits ?? {};
  const pace = (km: number | undefined, sec: number | null | undefined, sport: 'run' | 'swim' | 'bike') =>
    !km || !sec ? '' : sport === 'bike' ? ` (${((km / sec) * 3600).toFixed(1)} km/h)` : ` (${formatPace((km * 1000) / sec, sport)}${sport === 'swim' ? '/100 m' : '/km'})`;
  const parts: string[] = [];
  if (kind === 'tri') {
    if (sp.swim) parts.push(`Swim ${fmtClock(sp.swim)}${pace(d.swim, sp.swim, 'swim')}`);
    if (sp.t1) parts.push(`T1 ${fmtClock(sp.t1)}`);
    if (sp.bike) parts.push(`Bike ${fmtClock(sp.bike)}${pace(d.bike, sp.bike, 'bike')}`);
    if (sp.t2) parts.push(`T2 ${fmtClock(sp.t2)}`);
    if (sp.run) parts.push(`Run ${fmtClock(sp.run)}${pace(d.run, sp.run, 'run')}`);
  }
  const total = gt.totalSec ?? (sp.swim && sp.bike && sp.run ? sp.swim + sp.bike + sp.run + (sp.t1 ?? 0) + (sp.t2 ?? 0) : null);
  if (!total && !parts.length) return null;
  const main = total ? `Goal ${fmtClock(total)}${kind === 'run' ? pace(d.run, total, 'run') : kind === 'bike' ? pace(d.bike, total, 'bike') : ''}` : '';
  return (
    <p className="small">
      <b>Pacing:</b> {[main, ...parts].filter(Boolean).join(' · ')}.{kind === 'run' ? ' Start the first km a few seconds slower than goal pace, then settle in.' : ''}
    </p>
  );
}

const fmtOffset = (m: number) => (m === 0 ? 'Start' : m < 0 ? `${m >= -60 ? `${-m} min` : `${Math.floor(-m / 60)}h${-m % 60 ? String(-m % 60).padStart(2, '0') : ''}`} before` : `${m} min after`);

/** Race-day plan on the race's day card: meal, arrival, warm-up and fueling worked back from the start time. */
export function RaceDayPlan({ date, name, rideMin, startTime }: { date: ISODate; name: string; rideMin: number; startTime: string | null }) {
  const app = useApp();
  const race = (app.settings.goal.races ?? []).find((r) => r.date === date);
  const raceMin = race?.durationMin ?? rideMin;
  const steps = raceDayTimeline(raceMin, app.profile?.weightKg ?? null);
  const done = diffDays(date, app.asOf) <= 0 && app.data.activities.some((a) => a.date === date && a.isRide);
  return (
    <div className="callout stack race-plan" style={{ gap: 6 }}>
      <b>Race-day plan{race ? ` · ${race.name}` : ''}</b>
      {!startTime && <span className="tiny muted">Set the start time below to see clock times.</span>}
      <ol className="race-steps">
        {steps.map((s) => (
          <li key={s.title}>
            <span className="num race-at">{startTime ? fmtTime(stepTime(startTime, s.offset)) : fmtOffset(s.offset)}</span>
            <span>
              <b>{s.title}.</b> <span className="small">{s.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      {date === app.settings.goal.eventDate && <GoalPacing />}
      {done && <RaceResultForm race={{ key: raceKey(date, race?.name ?? name), date, name: race?.name ?? name, priority: race?.priority ?? null }} />}
    </div>
  );
}

/** "How did it go?" — placing, a 1–5 rating and notes; the race's ride is linked automatically. */
export function RaceResultForm({ race, onDone }: { race: PastRace; onDone?: () => void }) {
  const app = useApp();
  const cur = resultFor(app.settings.goal.results, race.key);
  const [place, setPlace] = useState(cur?.place?.toString() ?? '');
  const [field, setField] = useState(cur?.field?.toString() ?? '');
  const [rating, setRating] = useState<number | null>(cur?.rating ?? null);
  const [notes, setNotes] = useState(cur?.notes ?? '');
  const [saved, setSaved] = useState(false);
  const save = () => {
    const act = raceActivity(race.date, race.name, app.data.activities);
    const r: RaceResult = { key: race.key, date: race.date, name: race.name, place: place ? Number(place) : null, field: field ? Number(field) : null, rating, notes: notes.trim(), activityId: act?.id ?? cur?.activityId ?? null };
    app.updateSettings((s) => ({ ...s, goal: { ...s.goal, results: [...(s.goal.results ?? []).filter((x) => x.key !== race.key), r] } }));
    setSaved(true);
    onDone?.();
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className="small">
        <b>How did it go?</b>
      </span>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <label className="row tiny">
          Place
          <input className="input" style={{ width: 64 }} inputMode="numeric" value={place} onChange={(e) => setPlace(e.target.value.replace(/\D/g, ''))} aria-label="Place" />
        </label>
        <label className="row tiny">
          of
          <input className="input" style={{ width: 64 }} inputMode="numeric" value={field} onChange={(e) => setField(e.target.value.replace(/\D/g, ''))} aria-label="Riders in the field" />
        </label>
        <span className="row tiny" role="group" aria-label="How it felt">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={`btn sm ${rating === n ? 'primary' : 'ghost'}`} onClick={() => setRating(n)} title={['Awful', 'Poor', 'OK', 'Good', 'Great'][n - 1]}>
              {['😣', '😕', '😐', '🙂', '😄'][n - 1]}
            </button>
          ))}
        </span>
      </div>
      <textarea className="input" rows={2} placeholder="What went well, what to change (legs, tactics, fueling, warm-up)…" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sm primary" onClick={save}>
          {cur ? 'Update result' : 'Save result'}
        </button>
        {saved && <span className="tiny muted">Saved to your race log.</span>}
      </div>
    </div>
  );
}

/** Week tab nudge: a race in the last 3 days without a result yet. */
export function RecentRaceNudge() {
  const app = useApp();
  const recent = pastRaces(app.settings.goal, app.data.events, app.asOf).find(
    (r) => diffDays(app.asOf, r.date) <= 3 && !resultFor(app.settings.goal.results, r.key) && app.data.activities.some((a) => a.date === r.date && a.isRide),
  );
  const [open, setOpen] = useState(false);
  if (!recent) return null;
  return (
    <div className="callout stack" style={{ gap: 6 }}>
      <div className="row">
        <span className="small">
          How did <b>{recent.name}</b> go{recent.date === app.asOf ? ' today' : ` on ${fmtShort(recent.date)}`}?
        </span>
        <span className="spacer" />
        {!open && (
          <button className="btn sm" onClick={() => setOpen(true)}>
            Log result
          </button>
        )}
      </div>
      {open && <RaceResultForm race={recent} />}
    </div>
  );
}

/** Season page: every race you've done with your placing, notes, the ride, and the form you went in with. */
export function RaceResultsCard() {
  const app = useApp();
  const races = pastRaces(app.settings.goal, app.data.events, addDays(app.asOf, 0));
  const [editing, setEditing] = useState<string | null>(null);
  if (!races.length) return null;
  return (
    <div className="card stack">
      <div className="card-head">
        <h2>Race results</h2>
        <span className="small muted">Form = fitness minus fatigue the evening before</span>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Race</th>
              <th className="num">Place</th>
              <th>Felt</th>
              <th className="num">Fitness</th>
              <th>Form</th>
              <th>Ride</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {races.map((r) => {
              const res = resultFor(app.settings.goal.results, r.key);
              const f = formOn(r.date, app.data.wellness);
              const act = (res?.activityId && app.data.activities.find((a) => a.id === res.activityId)) || raceActivity(r.date, r.name, app.data.activities);
              return (
                <Fragment key={r.key}>
                  <tr>
                    <td>
                      <b>{r.name}</b>
                      {r.priority && <span className="tiny muted"> · {r.priority}</span>}
                      <div className="tiny muted">{fmtShort(r.date)}</div>
                      {res?.notes && <div className="tiny ink2">{res.notes}</div>}
                    </td>
                    <td className="num">{res?.place ? `${res.place}${res.field ? `/${res.field}` : ''}` : '—'}</td>
                    <td>{res?.rating ? ['😣', '😕', '😐', '🙂', '😄'][res.rating - 1] : '—'}</td>
                    <td className="num">{f.fitness ?? '—'}</td>
                    <td>{f.form != null ? <FormBadge tsb={f.form} /> : '—'}</td>
                    <td className="small">{act ? `${act.name} · ${Math.round(act.movingSec / 60)} min${act.normalizedPower ? ` · NP ${Math.round(act.normalizedPower)} W` : ''}` : '—'}</td>
                    <td>
                      <button className="btn sm ghost" onClick={() => setEditing(editing === r.key ? null : r.key)}>
                        {res ? 'Edit' : 'Add result'}
                      </button>
                    </td>
                  </tr>
                  {editing === r.key && (
                    <tr>
                      <td colSpan={7}>
                        <RaceResultForm race={r} onDone={() => setEditing(null)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>
        Races only show fitness and form within the last 120 days of history the app loads. Over a season this shows which form suits you best on race day.
      </p>
    </div>
  );
}
