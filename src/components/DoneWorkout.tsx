import { ALL_WORKOUTS } from '../engine/workouts';
import { useEffect, useState } from 'react';
import { detectFromSummary, detectWorkout, fmtEffort, lapsLookStructured, type Detected } from '../engine/detect';
import type { Activity } from '../engine/types';
import { fetchActivityLaps, fetchActivityStreams } from '../lib/intervals';
import { useApp } from '../lib/store';

// Detailed detection costs one or two requests per activity: remember it for the session
const cache = new Map<string, Detected>();

/** "Did: 2×20 min Tempo — 233 W (80 % FTP) · from your laps" for one activity, refined from laps / power when opened. */
export function DoneWorkout({ activity, athleteId, ftp }: { activity: Activity; athleteId: string | null; ftp: number | null }) {
  const app = useApp();
  const quick = detectFromSummary(activity, ftp);
  const [d, setD] = useState<Detected>(cache.get(activity.id) ?? quick);
  const [loading, setLoading] = useState(false);
  const canFetch = app.data.source === 'intervals' && activity.isRide && activity.source === 'intervals' && /^i?\d+$/.test(activity.id) && Boolean(activity.normalizedPower || activity.avgPower);

  useEffect(() => {
    if (!canFetch || cache.has(activity.id)) return;
    let gone = false;
    setLoading(true);
    const conn = athleteId ? { ...app.getConnection(), athleteId } : app.getConnection();
    const f = activity.ftp ?? ftp ?? 0;
    (async () => {
      const laps = await fetchActivityLaps(conn, activity.id).catch(() => null);
      const segs = laps?.map((l) => ({ secs: l.secs, watts: l.avgW, variability: l.variability ?? null })) ?? null;
      const watts = segs && lapsLookStructured(segs, f) ? null : await fetchActivityStreams(conn, activity.id).then((s) => s.watts).catch(() => null);
      return detectWorkout(activity, ftp, segs, watts);
    })()
      .then((x) => {
        cache.set(activity.id, x);
        if (!gone) setD(x);
      })
      .catch(() => {})
      .finally(() => !gone && setLoading(false));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.id]);

  if (d.kind === 'other' && !d.sets.length) return null;
  return (
    <div className="done-workout stack" style={{ gap: 4 }}>
      <div className="small">
        Did: <b>{d.name}</b>
        {loading && <span className="tiny muted"> · checking laps…</span>}
      </div>
      {d.sets.length > 0 && (
        <ul className="tiny done-sets">
          {d.sets.map((s, i) => (
            <li key={i}>
              {s.reps > 1 ? `${s.reps} × ` : ''}
              {fmtEffort(s.secs)} at <b>{s.watts} W</b> <span className="muted">({s.pct}% FTP · {s.zone} {s.label})</span>
            </li>
          ))}
        </ul>
      )}
      {d.basis && <span className="tiny muted">{d.basis}</span>}
    </div>
  );
}

/** Short label for a calendar cell (no requests). */
export function doneLabel(a: Activity, ftp: number | null): string | null {
  const d = detectFromSummary(a, ftp);
  return d.kind === 'other' ? null : d.name;
}

const TEMPLATE_NAMES = ALL_WORKOUTS.map((w) => w.name.toLowerCase()).filter((n) => n.length >= 5);
/** A name a device or app gave the ride (or the workout's own name) — not one the rider wrote. */
export function genericRideName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (/^((morning|afternoon|evening|night|lunch) ride|ride|indoor cycling|virtual ride|.+ cycling|zwift - .*|trainerroad - .*)$/.test(n)) return true;
  return TEMPLATE_NAMES.some((t) => n === t || n.startsWith(t) || n.includes(` - ${t}`));
}
/** What a ride was, read from the ride (as on the Calendar). A name you gave it, like "Banquet Ride", stays. */
export function didName(a: Activity, ftp: number | null): string {
  return genericRideName(a.name) ? doneLabel(a, a.ftp ?? ftp) ?? a.name : a.name;
}
