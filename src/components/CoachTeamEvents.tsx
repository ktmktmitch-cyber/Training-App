import { useEffect, useRef, useState } from 'react';
import { addDays, fmtLong } from '../engine/dates';
import type { TeamRider } from '../engine/team';
import { fmtTime, INTENSITY_LABEL, mapUrl, newTeamEventId, type Rsvp, type TeamEvent, type TeamEventKind } from '../engine/teamEvents';
import type { GroupIntensity } from '../engine/types';
import { cancelTeamEvent, coachWorkoutsOn, sendTeamEvent, teamEventReplies, type SendResult } from '../lib/coach';
import { useApp } from '../lib/store';
import { Seg } from './ui';

type Sent = TeamEvent & { to: string[] };

const LENGTHS = [30, 45, 60, 90, 120, 150, 180, 210, 240, 300];
const lenLabel = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`);

const blank = (date: string, kind: TeamEventKind): TeamEvent => ({
  id: newTeamEventId(),
  kind,
  date,
  time: kind === 'ride' ? '09:00' : '18:00',
  durationMin: kind === 'ride' ? 120 : 60,
  title: '',
  location: '',
  notes: '',
  ...(kind === 'ride' ? { intensity: 'social' as GroupIntensity, routeUrl: '', workoutName: null } : { videoUrl: '' }),
});

/** Coach: schedule team rides and meetings and send them to riders' calendars and weeks. */
export function CoachTeamEvents({ riders, onToast }: { riders: TeamRider[]; onToast: (m: string) => void }) {
  const app = useApp();
  const sent: Sent[] = (app.settings.sentTeamEvents ?? []).filter((e) => e.date >= app.asOf).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  const [ev, setEv] = useState<TeamEvent>(() => blank(addDays(app.asOf, 1), 'ride'));
  const [editing, setEditing] = useState<Sent | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(riders.map((r) => r.id)));
  const [busy, setBusy] = useState<number | null>(null);
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [workouts, setWorkouts] = useState<{ name: string; riderIds: string[] }[] | null>(null);
  const [replies, setReplies] = useState<Record<string, Record<string, Rsvp | null>>>({});
  const inited = useRef(riders.length > 0);
  useEffect(() => {
    if (!inited.current && riders.length) {
      inited.current = true;
      setPicked(new Set(riders.map((r) => r.id)));
    }
  }, [riders]);

  const sel = riders.filter((r) => picked.has(r.id));
  const all = sel.length === riders.length;
  const set = (p: Partial<TeamEvent>) => setEv((cur) => ({ ...cur, ...p }));
  const name = (id: string) => riders.find((r) => r.id === id)?.rider ?? id;

  // the coach workouts already sent for that day (to use one as the team ride)
  const selKey = sel.map((r) => r.id).join(',');
  useEffect(() => {
    if (ev.kind !== 'ride' || !sel.length) return setWorkouts(null);
    let live = true;
    setWorkouts(null);
    coachWorkoutsOn(app.getConnection(), sel, ev.date).then((w) => live && setWorkouts(w));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ev.date, ev.kind, selKey]);

  const save = (list: Sent[]) => app.updateSettings((s) => ({ ...s, sentTeamEvents: list }));

  const send = async () => {
    if (!ev.title.trim()) return onToast('Give it a title first.');
    setResults(null);
    setBusy(0);
    const res = await sendTeamEvent(app.getConnection(), sel, { ...ev, title: ev.title.trim() }, editing, (n) => setBusy(n));
    setBusy(null);
    setResults(res);
    const okIds = res.filter((x) => x.ok).map((x) => x.rider.id);
    if (okIds.length) {
      // riders dropped from an edit: take it off their calendars
      const dropped = editing ? editing.to.filter((id) => !okIds.includes(id) && !sel.some((r) => r.id === id)) : [];
      if (editing && dropped.length) await cancelTeamEvent(app.getConnection(), dropped, editing);
      const rest = (app.settings.sentTeamEvents ?? []).filter((x) => x.id !== ev.id);
      save([...rest, { ...ev, title: ev.title.trim(), to: okIds }]);
      onToast(`${ev.kind === 'ride' ? 'Team ride' : 'Meeting'} ${editing ? 'updated' : 'sent'} to ${okIds.length} rider${okIds.length === 1 ? '' : 's'}.`);
      setEditing(null);
      setEv(blank(ev.date, ev.kind));
    }
    if (okIds.includes(app.data.profile?.id ?? '')) app.sync().catch(() => {});
  };

  const cancel = async (x: Sent) => {
    if (!window.confirm(`Cancel “${x.title}” on ${fmtLong(x.date)} for everyone it was sent to?`)) return;
    const failed = await cancelTeamEvent(app.getConnection(), x.to, x);
    save((app.settings.sentTeamEvents ?? []).filter((y) => y.id !== x.id));
    onToast(failed.length ? `Cancelled, but couldn’t reach ${failed.map(name).join(', ')}.` : `Cancelled “${x.title}”.`);
    if (x.to.includes(app.data.profile?.id ?? '')) app.sync().catch(() => {});
  };

  const loadReplies = async (x: Sent) => {
    const r = await teamEventReplies(app.getConnection(), x.to, x.id);
    setReplies((cur) => ({ ...cur, [x.id]: r }));
  };

  const edit = (x: Sent) => {
    const { to, ...rest } = x;
    setEditing(x);
    setEv(rest);
    setPicked(new Set(to));
    setResults(null);
  };

  const w = ev.kind === 'ride' ? workouts : null;

  return (
    <div className="stack">
      <p className="tiny muted" style={{ margin: 0 }}>
        It goes on each rider’s intervals.icu calendar with the start time and place. A team ride also goes in their week as a group ride, unless they tap <b>Not going</b>. Riders can add it to Google, Apple or Outlook Calendar from their week, or subscribe once in Settings.
      </p>
      <Seg<TeamEventKind>
        value={ev.kind}
        options={[
          { value: 'ride', label: 'Team ride' },
          { value: 'meeting', label: 'Meeting' },
        ]}
        onChange={(k) => !editing && setEv(blank(ev.date, k))}
      />
      <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>Title</span>
          <input className="input" value={ev.title} placeholder={ev.kind === 'ride' ? 'Saturday hills' : 'Race-plan meeting'} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label className="field" style={{ flex: '0 1 160px' }}>
          <span>Day</span>
          <input className="input" type="date" min={app.asOf} value={ev.date} onChange={(e) => e.target.value && set({ date: e.target.value, workoutName: ev.kind === 'ride' ? null : undefined })} />
        </label>
        <label className="field" style={{ flex: '0 1 120px' }}>
          <span>Starts</span>
          <input className="input" type="time" value={ev.time ?? ''} onChange={(e) => set({ time: e.target.value || null })} />
        </label>
        <label className="field" style={{ flex: '0 1 110px' }}>
          <span>Length</span>
          <select className="input" value={ev.durationMin} onChange={(e) => set({ durationMin: Number(e.target.value) })}>
            {[...new Set([...LENGTHS, ev.durationMin])].sort((a, b) => a - b).map((m) => (
              <option key={m} value={m}>
                {lenLabel(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Where</span>
        <input className="input" value={ev.location} placeholder="Meeting point or address" onChange={(e) => set({ location: e.target.value })} />
      </label>
      {ev.kind === 'ride' ? (
        <>
          <div className="field">
            <span>The ride</span>
            {w && w.length > 0 && (
              <label className="field">
                <select className="input" value={ev.workoutName ?? ''} onChange={(e) => set({ workoutName: e.target.value || null })} aria-label="Use a workout you sent">
                  <option value="">A group ride (pick how hard below)</option>
                  {w.map((x) => (
                    <option key={x.name} value={x.name}>
                      Use the workout you sent: {x.name} ({x.riderIds.length === sel.length ? 'everyone picked' : `${x.riderIds.length} of ${sel.length}`})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {ev.workoutName ? (
              <span className="tiny muted">Riders who have “{ev.workoutName}” that day keep it as the workout, now with the team ride’s time and place. Anyone without it gets a group ride of this length.</span>
            ) : (
              <Seg<GroupIntensity>
                value={ev.intensity ?? 'social'}
                options={(['social', 'tempo', 'hard', 'race'] as GroupIntensity[]).map((k) => ({ value: k, label: INTENSITY_LABEL[k] }))}
                onChange={(k) => set({ intensity: k })}
              />
            )}
          </div>
          <label className="field">
            <span>Route link (optional)</span>
            <input className="input" value={ev.routeUrl ?? ''} placeholder="Strava, RideWithGPS, Komoot…" onChange={(e) => set({ routeUrl: e.target.value })} />
          </label>
        </>
      ) : (
        <label className="field">
          <span>Video-call link (optional)</span>
          <input className="input" value={ev.videoUrl ?? ''} placeholder="Zoom, Meet, Teams…" onChange={(e) => set({ videoUrl: e.target.value })} />
        </label>
      )}
      <label className="field">
        <span>Notes (optional)</span>
        <input className="input" value={ev.notes} placeholder="Bring lights, regroup at the top…" onChange={(e) => set({ notes: e.target.value })} />
      </label>

      <div className="rider-checklist" role="group" aria-label="Send to">
        <label className="check rider-all">
          <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = sel.length > 0 && !all; }} onChange={() => setPicked(all ? new Set() : new Set(riders.map((r) => r.id)))} />
          <b>Everyone</b>
          <span className="tiny muted">({riders.length})</span>
        </label>
        {riders.map((r) => (
          <label key={r.id} className="check">
            <input
              type="checkbox"
              checked={picked.has(r.id)}
              onChange={() => {
                const n = new Set(picked);
                if (n.has(r.id)) n.delete(r.id);
                else n.add(r.id);
                setPicked(n);
              }}
            />
            <span>{r.rider}</span>
          </label>
        ))}
      </div>
      <div className="row">
        <button className="btn primary" disabled={!sel.length || busy != null} onClick={send}>
          {busy != null ? `Sending… ${busy}/${sel.length}` : `${editing ? 'Update' : 'Send'} ${ev.kind === 'ride' ? 'team ride' : 'meeting'} to ${all ? 'everyone' : `${sel.length} rider${sel.length === 1 ? '' : 's'}`}`}
        </button>
        {editing && (
          <button
            className="btn"
            onClick={() => {
              setEditing(null);
              setEv(blank(ev.date, ev.kind));
            }}
          >
            Stop editing
          </button>
        )}
      </div>
      {results && results.some((x) => !x.ok) && (
        <ul className="tiny" style={{ margin: 0 }}>
          {results
            .filter((x) => !x.ok)
            .map((x) => (
              <li key={x.rider.id}>
                <b>{x.rider.rider}</b>: {x.detail}
              </li>
            ))}
        </ul>
      )}

      {sent.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <b className="tiny">Coming up</b>
          {sent.map((x) => {
            const rep = replies[x.id];
            const going = rep ? x.to.filter((id) => rep[id] === 'going') : [];
            const not = rep ? x.to.filter((id) => rep[id] === 'not') : [];
            const none = rep ? x.to.filter((id) => !rep[id]) : [];
            return (
              <div key={x.id} className="team-event-row">
                <div>
                  <b>{x.kind === 'ride' ? 'Team ride' : 'Meeting'}: {x.title}</b>{' '}
                  <span className="tiny muted">
                    {fmtLong(x.date)}
                    {x.time ? ` · ${fmtTime(x.time)}` : ''}
                    {x.location ? (
                      <>
                        {' · '}
                        <a href={mapUrl(x.location)} target="_blank" rel="noreferrer">
                          {x.location}
                        </a>
                      </>
                    ) : null}
                    {' · '}
                    {x.to.length === riders.length ? 'everyone' : `${x.to.length} rider${x.to.length === 1 ? '' : 's'}`}
                  </span>
                </div>
                {rep && (
                  <div className="tiny">
                    <span className="good-text">Going ({going.length})</span>: {going.map(name).join(', ') || '—'} · <span className="bad-ink">Not going ({not.length})</span>: {not.map(name).join(', ') || '—'} · <span className="muted">No reply ({none.length})</span>
                    {none.length ? `: ${none.map(name).join(', ')}` : ''}
                  </div>
                )}
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn sm" onClick={() => loadReplies(x)}>
                    {rep ? 'Refresh replies' : 'See replies'}
                  </button>
                  <button className="btn sm" onClick={() => edit(x)}>
                    Edit
                  </button>
                  <button className="btn sm" onClick={() => cancel(x)}>
                    Cancel
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
