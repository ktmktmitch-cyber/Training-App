import { dowShort, fmtMinutes, fromISO } from '../engine/dates';
import type { ISODate } from '../engine/types';
import { useApp } from '../lib/store';
import type { ReactNode } from 'react';
import { ReviewToggle } from './WorkoutReview';
import { didName } from './DoneWorkout';
import { MobilityBlock } from './MobilityCard';
import type { MobilitySession } from '../engine/mobility';

/**
 * A day earlier this week — or today once you've done its ride: what was planned, what you did, and a
 * review of how it went. Today also lists what's still to do and keeps the day's plan one tap away.
 */
export function PastDay({ date, today, still, mobility, plan }: { date: ISODate; today?: boolean; still?: string | null; mobility?: MobilitySession | null; plan?: ReactNode }) {
  const app = useApp();
  const acts = app.data.activities.filter((a) => a.date === date && a.movingSec >= 300);
  const cal = app.events.filter((e) => e.date === date && e.category === 'WORKOUT');
  const snap = app.snapshots[date];
  // the app's own calendar entry: the app's record of the day (your pick) is the planned workout
  const ownOnly = cal.length > 0 && cal.every((e) => (e.externalId ?? '').startsWith('trainingapp-'));
  const plannedName = (ownOnly && snap?.name) || cal[0]?.name || snap?.name || null;
  const missed = !acts.some((a) => !a.isStrength) && plannedName;
  return (
    <div className={`day past ${missed ? 'missed' : ''} ${today ? 'today' : ''}`}>
      <div className="day-head past-head">
        <div className="day-date">
          <div className="dow">{dowShort(date)}</div>
          <div className="dom">{fromISO(date).getDate()}</div>
        </div>
        <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          {acts.length ? (
            acts.map((a) => (
              <div key={a.id} className="stack" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
                  <b>{a.isStrength ? a.name : didName(a, app.ftp)}</b>
                  <span className="small ink2 num">
                    {fmtMinutes(Math.round(a.movingSec / 60))}
                    {a.tss ? ` · ${Math.round(a.tss)} TSS` : ''}
                    {a.intensity ? ` · IF ${a.intensity.toFixed(2)}` : ''}
                  </span>
                  <span className="chip tiny">Done</span>
                </div>
                {plannedName && !a.isStrength && <span className="tiny muted">Planned: {plannedName}</span>}
                {!a.isStrength && (plannedName ? <ReviewToggle activity={a} /> : null)}
              </div>
            ))
          ) : (
            <span className="small">{plannedName ? <>Missed · planned <b>{plannedName}</b></> : <span className="muted">Rest day</span>}</span>
          )}
          {today && still && <span className="tiny">Still to do today: {still}</span>}
          {today && mobility && (
            <details className="past-mobility">
              <summary className="small" style={{ cursor: 'pointer' }}>
                🧘 Mobility · {mobility.minutes} min <span className="tiny muted">— tap to see the stretches</span>
              </summary>
              <div style={{ marginTop: 8 }}>
                <MobilityBlock session={mobility} />
              </div>
            </details>
          )}
          {today && plan && (
            <details>
              <summary className="tiny muted" style={{ cursor: 'pointer' }}>Today’s plan</summary>
              <div style={{ marginTop: 6 }}>{plan}</div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
