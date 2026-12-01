import { useMemo, useState } from 'react';
import { diffDays, fmtShort } from '../engine/dates';
import type { StrengthSession } from '../engine/types';
import { sendSessionToHevy, getHevyKey } from '../lib/hevy';
import { useApp } from '../lib/store';
import { LiftEditor } from './LiftEditor';

/** Connect Hevy, see your logged lifts and strength progress (Strength page). */
export function HevyCard() {
  const app = useApp();
  const h = app.hevy;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const lifts = useMemo(() => app.data.activities.filter((a) => a.lifts).sort((a, b) => b.date.localeCompare(a.date)), [app.data.activities]);
  // Estimated max (Epley) per exercise: best in the last 4 weeks vs the 4 before
  const progress = useMemo(() => {
    const best = (from: number, to: number) => {
      const m = new Map<string, number>();
      for (const a of lifts) {
        const age = diffDays(app.asOf, a.date);
        if (age < from || age >= to) continue;
        for (const e of a.lifts!.exercises) if (e.e1rm) m.set(e.title, Math.max(m.get(e.title) ?? 0, e.e1rm));
      }
      return m;
    };
    const now = best(0, 28);
    const before = best(28, 56);
    return [...now.entries()]
      .map(([title, v]) => ({ title, now: v, before: before.get(title) ?? null }))
      .sort((a, b) => b.now - a.now)
      .slice(0, 8);
  }, [lifts, app.asOf]);

  const connect = async () => {
    setBusy(true);
    setErr(null);
    try {
      await h.connect(key);
      setKey('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card stack">
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <h2>Your lifts</h2>
          <span className="small ink2">Sets, reps and weights from strength sessions recorded on your Garmin (Strength activity) and from Hevy. Connect Hevy to log lifts there and send planned sessions to Hevy to follow set by set.</span>
        </div>
        {h.connected && (
          <div className="row" style={{ gap: 6 }}>
            <button className="btn sm" disabled={h.syncing} onClick={() => h.sync()}>
              {h.syncing ? 'Syncing…' : 'Sync'}
            </button>
            <button className="btn sm ghost" onClick={() => confirm('Disconnect Hevy from this device?') && h.disconnect()}>
              Disconnect
            </button>
          </div>
        )}
      </div>
      {!h.connected ? (
        <div className="stack" style={{ gap: 6 }}>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field" style={{ flex: '1 1 260px' }}>
              <span>Hevy API key</span>
              <input className="input" type="password" autoComplete="off" value={key} placeholder="from hevy.com → Settings → Developer" onChange={(e) => setKey(e.target.value)} aria-label="Hevy API key" />
            </label>
            <button className="btn primary" disabled={busy || key.trim().length < 10} onClick={connect}>
              {busy ? 'Connecting…' : 'Connect Hevy'}
            </button>
          </div>
          <span className="tiny muted">
            Get a key at <a href="https://hevy.com/settings?developer" target="_blank" rel="noreferrer">hevy.com → Settings → Developer</a> (Hevy’s API needs Hevy Pro). It’s kept on this device only — not in your synced settings.
          </span>
          {err && <div className="callout warn">{err}</div>}
        </div>
      ) : (
        <>
          <span className="tiny muted">
            {h.store.workouts.length} Hevy workout{h.store.workouts.length === 1 ? '' : 's'} in the last 4 months
            {h.store.lastSync ? ` · synced ${new Date(h.store.lastSync).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
          </span>
          {h.error && <div className="callout warn">{h.error}</div>}
        </>
      )}
      {progress.length > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <h3 style={{ margin: 0 }}>Estimated max (last 4 weeks)</h3>
              <div className="table-wrap">
                <table className="steps">
                  <thead>
                    <tr>
                      <th>Exercise</th>
                      <th className="num">Est. 1RM</th>
                      <th className="num">4 weeks before</th>
                      <th className="num">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {progress.map((p) => (
                      <tr key={p.title}>
                        <td>{p.title}</td>
                        <td className="num">{p.now.toFixed(1)} kg</td>
                        <td className="num muted">{p.before ? `${p.before.toFixed(1)} kg` : '—'}</td>
                        <td className="num">{p.before ? `${p.now >= p.before ? '+' : ''}${(((p.now - p.before) / p.before) * 100).toFixed(1)}%` : 'new'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <span className="tiny muted">Estimated from your best set (weight × reps, Epley formula) — a trend, not a test.</span>
            </div>
          )}
          {lifts.length > 0 && (
            <div className="stack" style={{ gap: 4 }}>
              <h3 style={{ margin: 0 }}>Recent lifts</h3>
              <ul className="weeks-off">
                {lifts.slice(0, 6).map((a) => (
                  <li key={a.id} className="stack" style={{ alignItems: 'stretch', gap: 2 }}>
                    <span className="small">
                      <b>{fmtShort(a.date)}</b> · {a.name} · {a.lifts!.sets} sets · {Math.round(a.lifts!.volumeKg).toLocaleString()} kg volume
                    </span>
                    <span className="tiny muted">
                      {a.lifts!.exercises
                        .filter((e) => e.sets)
                        .map((e) => `${e.title}${e.top?.kg ? ` ${e.top.kg} kg×${e.top.reps}` : e.top?.reps ? ` ×${e.top.reps}` : ''}`)
                        .join(' · ')}
                    </span>
                    {a.source !== 'hevy' && <LiftEditor activity={a} />}
                  </li>
                ))}
              </ul>
            </div>
          )}
      {!lifts.length && <p className="small muted">No logged sets yet. Record lifts with your Garmin’s Strength activity (sets are read from the activity file) or log them in Hevy.</p>}
    </div>
  );
}

/** "Send to Hevy" for one planned session. */
export function SendToHevy({ session }: { session: StrengthSession }) {
  const app = useApp();
  const [state, setState] = useState<{ busy: boolean; msg: string | null }>({ busy: false, msg: null });
  if (!app.hevy.connected) return null;
  const send = async () => {
    setState({ busy: true, msg: null });
    try {
      const r = await sendSessionToHevy(getHevyKey(), session);
      setState({ busy: false, msg: `${r.updated ? 'Updated' : 'Added'} “${r.title}” in Hevy (Training App folder)${r.missing.length ? ` — not in your Hevy exercises: ${r.missing.join(', ')}` : ''}.` });
    } catch (e) {
      setState({ busy: false, msg: `Couldn’t send: ${(e as Error).message}` });
    }
  };
  return (
    <span className="row" style={{ gap: 6, alignItems: 'center' }}>
      <button className="btn sm" disabled={state.busy} onClick={send}>
        {state.busy ? 'Sending…' : 'Send to Hevy'}
      </button>
      {state.msg && <span className="tiny muted">{state.msg}</span>}
    </span>
  );
}
