import { useMemo, useState } from 'react';
import { liftsText, liftsToRows, rowsToLifts, type LiftRow } from '../engine/liftEdit';
import type { Activity } from '../engine/types';
import { writeActivityExercises } from '../lib/intervals';
import { useApp } from '../lib/store';
import { NumberInput } from './ui';

/**
 * Fix the exercises in a strength activity. Garmin sends intervals.icu the watch's original file once, so
 * exercises you correct later in Garmin Connect never reach it — correct them here instead.
 */
export function LiftEditor({ activity: a }: { activity: Activity }) {
  const app = useApp();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<LiftRow[]>([]);
  const [toIcu, setToIcu] = useState(app.canPush && a.source === 'intervals');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const names = useMemo(() => {
    const s = new Set<string>();
    for (const x of app.data.activities) for (const e of x.lifts?.exercises ?? []) s.add(e.title);
    for (const n of ['Back Squat', 'Front Squat', 'Deadlift', 'Romanian Deadlift', 'Bulgarian Split Squat', 'Leg Press', 'Step-Up', 'Hip Thrust', 'Lunge', 'Calf Raise', 'Bench Press', 'Overhead Press', 'Pull Up', 'Bent Over Row', 'Plank', 'Box Jump'])
      s.add(n);
    return [...s].sort();
  }, [app.data.activities]);

  const start = () => {
    setRows(liftsToRows(a.lifts).length ? liftsToRows(a.lifts) : [{ title: '', sets: 3, reps: 8, kg: null }]);
    setMsg(null);
    setOpen(true);
  };
  const set = (i: number, p: Partial<LiftRow> | null) => setRows((rs) => (p ? rs.map((r, k) => (k === i ? { ...r, ...p } : r)) : rs.filter((_, k) => k !== i)));

  const save = async () => {
    const lifts = rowsToLifts(rows);
    app.updateSettings((s) => ({ ...s, liftEdits: { ...(s.liftEdits ?? {}), [a.id]: lifts } }));
    setOpen(false);
    if (toIcu && app.canPush) {
      setBusy(true);
      try {
        await writeActivityExercises(app.getConnection(), a.id, liftsText(lifts));
        setMsg('Saved — and written to the activity’s description on intervals.icu.');
      } catch (e) {
        setMsg(`Saved here, but couldn’t update intervals.icu: ${(e as Error).message}`);
      } finally {
        setBusy(false);
      }
    } else setMsg('Saved.');
  };
  const reset = async () => {
    if (!confirm('Go back to the exercises your watch detected?')) return;
    app.updateSettings((s) => {
      const n = { ...(s.liftEdits ?? {}) };
      delete n[a.id];
      return { ...s, liftEdits: n };
    });
    setOpen(false);
    if (app.canPush && a.source === 'intervals') writeActivityExercises(app.getConnection(), a.id, null).catch(() => {});
    setMsg('Back to the watch’s exercises.');
  };

  if (!open)
    return (
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <button className="btn sm" onClick={start}>
          {a.lifts?.exercises.length ? 'Edit exercises' : 'Add exercises'}
        </button>
        {a.liftsEdited && <span className="chip tiny">Corrected by you</span>}
        {a.liftsEdited && (
          <button className="btn sm ghost" onClick={reset}>
            Use watch’s version
          </button>
        )}
        {busy && <span className="tiny muted">Updating intervals.icu…</span>}
        {msg && <span className="tiny muted">{msg}</span>}
      </div>
    );

  return (
    <div className="stack lift-editor" style={{ gap: 6 }} aria-label="Edit exercises">
      <span className="tiny muted">Fix what your watch detected. Exercises you edit later in Garmin Connect never reach intervals.icu (Garmin only sends the original file), so correct them here.</span>
      <datalist id="lift-names">
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="table-wrap">
        <table className="steps">
          <thead>
            <tr>
              <th>Exercise</th>
              <th>Sets</th>
              <th>Reps</th>
              <th>kg</th>
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input className="input" list="lift-names" style={{ minWidth: 150 }} value={r.title} onChange={(e) => set(i, { title: e.target.value })} aria-label="Exercise" />
                </td>
                <td>
                  <NumberInput style={{ width: 56 }} min={1} max={20} step={1} value={r.sets} onChange={(v) => v != null && set(i, { sets: Math.round(v) })} aria-label="Sets" />
                </td>
                <td>
                  <NumberInput style={{ width: 56 }} min={0} max={100} step={1} value={r.reps ?? 0} onChange={(v) => set(i, { reps: v ? Math.round(v) : null })} aria-label="Reps" />
                </td>
                <td>
                  <NumberInput style={{ width: 70 }} min={0} max={500} step={2.5} value={r.kg ?? 0} onChange={(v) => set(i, { kg: v || null })} aria-label="Weight (kg)" />
                </td>
                <td>
                  <button className="btn sm ghost" onClick={() => set(i, null)} aria-label="Remove exercise">
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
        <button className="btn sm" onClick={() => setRows((rs) => [...rs, { title: '', sets: 3, reps: 8, kg: null }])}>
          + Exercise
        </button>
        {app.canPush && a.source === 'intervals' && (
          <label className="check tiny">
            <input type="checkbox" checked={toIcu} onChange={(e) => setToIcu(e.target.checked)} /> Also write them to the activity on intervals.icu
          </label>
        )}
        <span className="spacer" />
        <button className="btn sm ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button className="btn sm primary" disabled={!rows.some((r) => r.title.trim())} onClick={save}>
          Save exercises
        </button>
      </div>
    </div>
  );
}
