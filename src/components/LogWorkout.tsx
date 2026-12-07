import { useMemo, useState } from 'react';
import { describeWorkout } from '../engine/describe';
import { fmtMinutes } from '../engine/dates';
import type { ISODate } from '../engine/types';
import { blocksLoad } from '../engine/workouts';
import { createManualActivity } from '../lib/intervals';
import { useApp } from '../lib/store';

const TYPES: [string, string][] = [
  ['Ride', 'Ride (outdoor)'],
  ['VirtualRide', 'Ride (indoor / trainer)'],
  ['Run', 'Run'],
  ['Swim', 'Swim'],
  ['WeightTraining', 'Strength'],
  ['Walk', 'Walk / hike'],
  ['Workout', 'Other workout'],
];

// Session RPE → intensity factor (Foster's sRPE scale mapped to typical IF for the effort)
const RPE_IF = [0, 0.5, 0.55, 0.6, 0.67, 0.73, 0.8, 0.86, 0.93, 1.0, 1.08];

/** Load from what you wrote (if it reads as a workout matching the duration), else from how hard it felt. */
export function estimateLoad(minutes: number, rpe: number, text: string, ftp: number): { tss: number; how: string } {
  if (text.trim() && ftp) {
    const d = describeWorkout(text, ftp);
    if (d.blocks.length) {
      const l = blocksLoad(d.blocks);
      const wMin = l.seconds / 60;
      if (wMin > 0 && Math.abs(wMin - minutes) <= Math.max(10, minutes * 0.25)) return { tss: Math.round(l.tss * (minutes / wMin)), how: `from “${d.name}”` };
    }
  }
  const ifv = RPE_IF[Math.min(10, Math.max(1, Math.round(rpe)))];
  return { tss: Math.round((minutes / 60) * ifv * ifv * 100), how: `from ${minutes} min at RPE ${rpe}` };
}

/** Log a workout on intervals.icu (for days you trained without a device, or it never synced). */
export function LogWorkout({ date, athleteId, riderName, planned, onDone }: { date: ISODate; athleteId: string | null; riderName?: string; planned?: { name: string; durationMin: number; tss: number; sport?: string } | null; onDone: (msg: string) => void }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('Ride');
  const [name, setName] = useState('');
  const [time, setTime] = useState(date === app.asOf ? new Date().toTimeString().slice(0, 5) : '08:00');
  const [dur, setDur] = useState('1:00');
  const [km, setKm] = useState('');
  const [rpe, setRpe] = useState(5);
  const [text, setText] = useState('');
  const [loadOverride, setLoadOverride] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const minutes = useMemo(() => {
    const m = dur.trim().match(/^(\d+)(?::(\d{1,2}))?$/);
    if (!m) return 0;
    return m[2] != null ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1]);
  }, [dur]);
  const est = estimateLoad(minutes, rpe, /ride/i.test(type) ? text : '', app.ftp);
  const load = loadOverride.trim() ? Math.max(0, Math.round(Number(loadOverride))) : est.tss;

  const usePlanned = () => {
    if (!planned) return;
    setName(planned.name);
    setDur(`${Math.floor(planned.durationMin / 60)}:${String(planned.durationMin % 60).padStart(2, '0')}`);
    setLoadOverride(String(planned.tss));
    if (planned.sport === 'run') setType('Run');
    else if (planned.sport === 'swim') setType('Swim');
  };

  const save = async () => {
    if (!minutes) return setErr('Enter how long it took, e.g. 1:15.');
    setBusy(true);
    setErr(null);
    try {
      const conn = athleteId ? { ...app.getConnection(), athleteId } : app.getConnection();
      const label = TYPES.find((t) => t[0] === type)?.[1] ?? type;
      await createManualActivity(conn, {
        start_date_local: `${date}T${time || '08:00'}:00`,
        type,
        name: name.trim() || label,
        description: [text.trim(), 'Logged in the training app.'].filter(Boolean).join('\n\n'),
        moving_time: minutes * 60,
        elapsed_time: minutes * 60,
        ...(km.trim() && Number(km) > 0 ? { distance: Math.round(Number(km) * 1000) } : {}),
        icu_training_load: load,
        icu_rpe: rpe,
      });
      setOpen(false);
      setText('');
      setName('');
      setLoadOverride('');
      onDone(`Logged ${name.trim() || label} (${fmtMinutes(minutes)}, ${load} load) on intervals.icu${riderName ? ` for ${riderName}` : ''}.`);
    } catch (e) {
      setErr(`intervals.icu didn’t accept it: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (app.data.source !== 'intervals') return null;
  if (!open)
    return (
      <button className="btn sm" onClick={() => setOpen(true)}>
        ＋ Log a workout{riderName ? ` for ${riderName}` : ''}
      </button>
    );
  return (
    <div className="card inner stack log-workout" aria-label="Log a workout">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <b>Log a workout</b>
        <span className="tiny muted">— saved to {riderName ? `${riderName}’s` : 'your'} intervals.icu, like a synced activity</span>
        <span className="spacer" />
        {planned && (
          <button className="btn sm ghost" onClick={usePlanned}>
            Use the planned workout
          </button>
        )}
      </div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <label className="stack tiny" style={{ gap: 2 }}>
          Type
          <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="stack tiny" style={{ gap: 2, flex: 1, minWidth: 140 }}>
          Name
          <input className="input" value={name} placeholder="e.g. Morning ride" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="stack tiny" style={{ gap: 2 }}>
          Start
          <input className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} style={{ width: 110 }} />
        </label>
        <label className="stack tiny" style={{ gap: 2 }}>
          Duration (h:mm)
          <input className="input" value={dur} onChange={(e) => setDur(e.target.value)} style={{ width: 90 }} inputMode="numeric" />
        </label>
        <label className="stack tiny" style={{ gap: 2 }}>
          Distance (km)
          <input className="input" value={km} onChange={(e) => setKm(e.target.value)} style={{ width: 90 }} inputMode="decimal" placeholder="optional" />
        </label>
      </div>
      <label className="stack tiny" style={{ gap: 2 }}>
        How hard (RPE {rpe}/10 — {rpe <= 2 ? 'very easy' : rpe <= 4 ? 'easy' : rpe <= 6 ? 'moderate' : rpe <= 8 ? 'hard' : 'very hard'})
        <input type="range" min={1} max={10} value={rpe} onChange={(e) => setRpe(Number(e.target.value))} />
      </label>
      <label className="stack tiny" style={{ gap: 2 }}>
        What you did (optional — e.g. “15 min warm up, 3x10 min z4 with 5 min rest, cool down”)
        <textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="row tiny" style={{ gap: 8, alignItems: 'center' }}>
        <span>
          Training load <b>{load}</b> <span className="muted">({loadOverride.trim() ? 'yours' : est.how})</span>
        </span>
        <input className="input" style={{ width: 80 }} value={loadOverride} placeholder="override" onChange={(e) => setLoadOverride(e.target.value)} inputMode="numeric" aria-label="Training load override" />
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
        <button className="btn sm primary" onClick={save} disabled={busy || !minutes}>
          {busy ? 'Saving…' : 'Save to intervals.icu'}
        </button>
      </div>
      {err && <div className="small warn-text">{err}</div>}
    </div>
  );
}
