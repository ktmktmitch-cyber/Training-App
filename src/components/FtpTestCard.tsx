import { useState } from 'react';
import { addDays, dowLong, fmtShort } from '../engine/dates';
import type { FtpTestAdvice } from '../engine/ftpTest';
import type { ISODate } from '../engine/types';

const KEY = 'ta.ftpTestSnooze';
const snoozed = (asOf: ISODate) => {
  try {
    const until = localStorage.getItem(KEY);
    return !!until && until > asOf;
  } catch {
    return false;
  }
};

/** "Time for an FTP test" — with a one-tap schedule on a fresh-legs day. */
export function FtpTestCard({ advice, asOf, onSchedule }: { advice: FtpTestAdvice | null; asOf: ISODate; onSchedule: (date: ISODate, workoutId: string, durationMin: number) => void }) {
  const [hidden, setHidden] = useState(() => snoozed(asOf));
  if (!advice || hidden) return null;
  const name = advice.workoutId === 'ftp_test' ? 'FTP Test (20 min)' : 'Ramp Test';
  return (
    <div className="callout stack" style={{ gap: 6 }}>
      <b>Time for an FTP test</b>
      <span className="small">{advice.reason}</span>
      {advice.date ? (
        <span className="tiny muted">
          {dowLong(advice.date)} {fmtShort(advice.date)} follows an easy day, so your legs should be fresh. The test replaces that day’s session.
        </span>
      ) : (
        <span className="tiny muted">No day this week follows an easy day — it’ll be suggested again next week.</span>
      )}
      <div className="row" style={{ gap: 8 }}>
        {advice.date && (
          <button className="btn sm primary" onClick={() => onSchedule(advice.date!, advice.workoutId, advice.durationMin)}>
            Schedule {name} on {dowLong(advice.date)}
          </button>
        )}
        <button
          className="btn sm ghost"
          onClick={() => {
            try {
              localStorage.setItem(KEY, addDays(asOf, 14));
            } catch {
              /* private mode */
            }
            setHidden(true);
          }}
        >
          Not now
        </button>
      </div>
    </div>
  );
}
