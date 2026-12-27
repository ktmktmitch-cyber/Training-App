import type { ReactNode } from 'react';
import { formZone } from '../engine/status';
import type { CheckIn, Readiness, ReadinessStatus } from '../engine/types';
import { dowShort } from '../engine/dates';
import { Seg, STATUS, StatusIcon } from './ui';

const FLAG_STATUS = { good: 'green', info: 'unknown', warn: 'amber', bad: 'red' } as const;

function Factor({ status, label }: { status: ReadinessStatus; label: string }) {
  return (
    <div className="row tiny" style={{ gap: 5, marginTop: 4, flexWrap: 'nowrap' }}>
      <StatusIcon status={status} />
      <span style={{ fontWeight: 600 }}>{label}</span>
    </div>
  );
}

/** Last night vs the 7-day average: HRV higher is better (±5%), resting HR lower is better (±2 bpm). */
export function lastNightVsWeek(r: Pick<Readiness, 'hrv' | 'rhr'>): { hrv: { today: number; avg7: number; verdict: 'better' | 'worse' | 'same' } | null; rhr: { today: number; avg7: number; verdict: 'better' | 'worse' | 'same' } | null } {
  // against the 7 nights before last night when known (the 7-day average includes last night itself)
  const h7 = r.hrv.prior7 ?? r.hrv.avg7;
  const r7 = r.rhr.prior7 ?? r.rhr.avg7;
  const hrv =
    r.hrv.today != null && r.hrv.today > 0 && h7 != null
      ? { today: Math.round(r.hrv.today), avg7: Math.round(h7), verdict: (r.hrv.today >= h7 * 1.05 ? 'better' : r.hrv.today <= h7 * 0.95 ? 'worse' : 'same') as 'better' | 'worse' | 'same' }
      : null;
  const rhr =
    r.rhr.today != null && r.rhr.today > 0 && r7 != null
      ? { today: Math.round(r.rhr.today), avg7: Math.round(r7), verdict: (r.rhr.today <= r7 - 2 ? 'better' : r.rhr.today >= r7 + 2 ? 'worse' : 'same') as 'better' | 'worse' | 'same' }
      : null;
  return { hrv, rhr };
}

const VERDICT = { better: 'better than', worse: 'worse than', same: 'about the same as' } as const;
const VERDICT_STATUS = { better: 'green', worse: 'amber', same: 'unknown' } as const;

/** "Last night vs your 7-day average" — HRV and resting HR, better / worse / about the same. */
export function LastNightNote({ r }: { r: Pick<Readiness, 'hrv' | 'rhr'> }) {
  const ln = lastNightVsWeek(r);
  if (!ln.hrv && !ln.rhr) return null;
  return (
            <div className="last-night small" aria-label="Last night vs the 7 nights before">
              <b>Last night vs the 7 nights before</b>
              {ln.hrv && (
                <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <StatusIcon status={VERDICT_STATUS[ln.hrv.verdict]} />
                  <span>
                    HRV <b className="num">{ln.hrv.today} ms</b> — {VERDICT[ln.hrv.verdict]} your previous 7-night average <span className="num">{ln.hrv.avg7} ms</span>
                    {ln.hrv.verdict !== 'same' ? ` (${ln.hrv.today > ln.hrv.avg7 ? 'higher' : 'lower'})` : ''}
                  </span>
                </div>
              )}
              {ln.rhr && (
                <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <StatusIcon status={VERDICT_STATUS[ln.rhr.verdict]} />
                  <span>
                    Resting HR <b className="num">{ln.rhr.today} bpm</b> — {VERDICT[ln.rhr.verdict]} your previous 7-night average <span className="num">{ln.rhr.avg7} bpm</span>
                    {ln.rhr.verdict !== 'same' ? ` (${ln.rhr.today < ln.rhr.avg7 ? 'lower' : 'higher'})` : ''}
                  </span>
                </div>
              )}
            </div>
  );
}

/** The readiness score as one big number, with the last 7 days as bars (today highlighted). */
export function ReadyHero({ r, history }: { r: Readiness; history?: { date: string; score: number | null }[] }) {
  const word = r.score == null ? 'No data yet' : r.score >= 80 ? 'Good to train' : r.score >= 65 ? 'Moderate' : r.score >= 50 ? 'Take it easier' : 'Recover';
  const h = history?.length ? history : [{ date: '', score: r.score }];
  return (
    <div className="ready-hero" role="group" aria-label={`Readiness ${r.score ?? 'unknown'}`}>
      <div className="eyebrow">Readiness score</div>
      <div>
        <div className="ready-num">
          {r.score ?? '—'}
          {r.score != null && <small>/100</small>}
        </div>
        <div className="ready-word">{word}</div>
      </div>
      <div className="ready-bars" aria-label="Last 7 days">
        {h.map((x, i) => (
          <div key={x.date || i} title={x.date ? `${x.date}: ${x.score ?? 'no data'}` : undefined}>
            <i className={i === h.length - 1 ? 'today' : ''} style={{ height: `${Math.max(6, x.score ?? 6)}%` }} />
            <span>{x.date ? dowShort(x.date).slice(0, 1) : ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReadinessCard({ r, asOf, checkIn, onCheckIn, extra, history }: { r: Readiness; asOf: string; checkIn: CheckIn | null; onCheckIn: (c: CheckIn | null) => void; extra?: ReactNode; history?: { date: string; score: number | null }[] }) {
  const s = STATUS[r.status];
  const sign = (v: number) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`);
  const hrvF = r.hrv.status
    ? ({ balanced: ['green', 'Balanced'], high: ['green', 'Above normal'], unbalanced: ['amber', 'Unbalanced'], low: ['red', 'Low'], poor: ['red', 'Poor'] } as const)[r.hrv.status]
    : null;
  const rhrF =
    r.rhr.avg7 != null && r.rhr.baseline != null && r.rhr.sd != null
      ? r.rhr.avg7 > r.rhr.baseline + Math.max(r.rhr.sd, 2.5)
        ? (['amber', 'Elevated'] as const)
        : (['green', 'Normal'] as const)
      : null;
  const fz = r.tsb != null ? formZone(r.tsb) : null;
  const formF = fz ? ([fz.tone === 'good' ? 'green' : fz.tone === 'bad' ? 'red' : 'unknown', fz.label] as const) : null;
  const sleepF = r.sleepAvg3h != null ? (r.sleepAvg3h >= 7 ? (['green', 'Good'] as const) : r.sleepAvg3h >= 6 ? (['amber', 'Fair'] as const) : (['red', 'Poor'] as const)) : null;
  return (
    <div className="card">
      <div className="readiness">
        <ReadyHero r={r} history={history} />
        <div className="stack">
          <div className="row">
            <span className="status-pill">
              <StatusIcon status={r.status} />
              {s.label}
            </span>
            <span className="small ink2">{r.summary}</span>
          </div>
          <div className="metrics">
            <div className="metric">
              <div className="label">HRV · 7-day</div>
              <div className="value num">{r.hrv.avg7 != null ? `${r.hrv.avg7} ms` : '—'}</div>
              <div className="sub num">
                {r.hrv.low != null ? `normal ${r.hrv.low}–${r.hrv.high}` : 'no data'}
                {r.hrv.trend ? ` · ${r.hrv.trend === 'up' ? '↑' : r.hrv.trend === 'down' ? '↓' : '→'}` : ''}
              </div>
              {hrvF && <Factor status={hrvF[0]} label={hrvF[1]} />}
            </div>
            <div className="metric">
              <div className="label">Resting HR · 7-day</div>
              <div className="value num">{r.rhr.avg7 != null ? `${Math.round(r.rhr.avg7)} bpm` : '—'}</div>
              <div className="sub num">{r.rhr.baseline != null ? `baseline ${Math.round(r.rhr.baseline)}` : 'no data'}</div>
              {rhrF && <Factor status={rhrF[0]} label={rhrF[1]} />}
            </div>
            <div className="metric">
              <div className="label">Form (TSB)</div>
              <div className="value num">{r.tsb != null ? sign(r.tsb) : '—'}</div>
              <div className="sub num">{r.ctl != null ? `fitness ${Math.round(r.ctl)} · fatigue ${Math.round(r.atl ?? 0)}` : 'no data'}</div>
              {formF && <Factor status={formF[0]} label={formF[1]} />}
            </div>
            <div className="metric">
              <div className="label">Sleep · 3-night</div>
              <div className="value num">{r.sleepAvg3h != null ? `${r.sleepAvg3h} h` : '—'}</div>
              <div className="sub num">{r.rampRate != null ? `CTL ramp ${r.rampRate >= 0 ? '+' : ''}${r.rampRate}/wk` : ''}</div>
              {sleepF && <Factor status={sleepF[0]} label={sleepF[1]} />}
            </div>
          </div>
          <LastNightNote r={r} />
          <div className="flags">
            {r.flags.map((f) => (
              <div className="flag" key={f.id}>
                <StatusIcon status={FLAG_STATUS[f.level]} />
                <div>
                  <b>{f.title}.</b> <span className="ink2">{f.detail}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 4 }}>
            <span className="small" style={{ fontWeight: 600 }}>
              How do you feel today?
            </span>
            <Seg<string>
              value={checkIn?.feel ?? ''}
              onChange={(v) => onCheckIn(v === checkIn?.feel ? null : { date: asOf, feel: v as CheckIn['feel'] })}
              options={[
                { value: 'great', label: 'Great' },
                { value: 'normal', label: 'Normal' },
                { value: 'tired', label: 'Tired' },
                { value: 'sore', label: 'Sore' },
                { value: 'sick', label: 'Sick' },
              ]}
            />
          </div>
          <span className="tiny muted">
            {checkIn?.feel === 'great'
              ? 'Feeling great moves readiness up one level (Rest → Caution → Ready). Tap again to undo.'
              : checkIn?.feel === 'tired'
                ? 'Feeling tired moves readiness down one level and eases the plan. Tap again to undo.'
                : checkIn?.feel === 'sick'
                  ? 'Sick always means rest. Tap again to undo.'
                  : checkIn?.feel === 'sore'
                    ? 'Sore lowers readiness a little and keeps heavy leg lifting off today.'
                    : 'Your answer adjusts the readiness meter — Great or Tired move it a level up or down.'}
          </span>
          {extra}
        </div>
      </div>
    </div>
  );
}
