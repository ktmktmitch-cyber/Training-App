import { useState } from 'react';
import { addDays, fmtLong, fmtMinutes } from '../engine/dates';
import { workoutAlternatives } from '../engine/planner';
import type { Progression } from '../engine/progression';
import type { TrainingStatus } from '../engine/status';
import type { PlannedDay, PlannedWorkout, Readiness } from '../engine/types';
import { useApp } from '../lib/store';
import { Skyline } from './charts';
import { didName } from './DoneWorkout';
import { ExportBar } from './ExportBar';
import { FuelChip } from './FuelChip';
import { DifficultyChip, StatusChip } from './insights';
import { CATEGORY_LABEL, STATUS, StatusIcon } from './ui';
import { toneOf, toneOfRide, type Tone } from './tone';

/** The main set's power range: the hardest steps of the workout (within ~8 % of the top), in watts. */
export function targetRange(r: PlannedWorkout, ftp: number): { low: number; high: number } | null {
  const steps = r.blocks.flatMap((b) => b.steps);
  if (!steps.length || !ftp) return null;
  const mid = (s: (typeof steps)[number]) => (s.low + s.high) / 2;
  const top = Math.max(...steps.map(mid));
  const main = steps.filter((s) => mid(s) >= top * 0.92);
  const low = Math.round((Math.min(...main.map((s) => s.low)) * ftp) / 100 / 5) * 5;
  const high = Math.round((Math.max(...main.map((s) => s.high)) * ftp) / 100 / 5) * 5;
  return { low, high: Math.max(low, high) };
}

type Tab = 'yesterday' | 'today' | 'tomorrow';

export function TodayHero(props: {
  today: PlannedDay | null;
  tomorrow: PlannedDay | null;
  readiness: Readiness;
  status: TrainingStatus;
  ftp: number;
  progression: Progression;
  weightKg: number | null;
  onPick: (templateId: string, durationMin: number, level: number, exact?: boolean) => void;
  onLessTime: (minutes: number) => void;
  onToast?: (msg: string) => void;
}) {
  const app = useApp();
  const [tab, setTab] = useState<Tab>('today');
  const [lessOpen, setLessOpen] = useState(false);
  const asOf = app.asOf;
  const doneOn = (date: string) => app.data.activities.filter((a) => a.date === date && (a.isStrength || a.movingSec > 600));
  const rs = STATUS[props.readiness.status];

  const date = tab === 'yesterday' ? addDays(asOf, -1) : tab === 'today' ? asOf : addDays(asOf, 1);
  const planned = tab === 'today' ? props.today : tab === 'tomorrow' ? props.tomorrow : null;
  const done = tab === 'tomorrow' ? [] : doneOn(date);
  const rides = done.filter((a) => !a.isStrength);
  // past days (and today once ridden) show what you did; otherwise the plan
  const showDone = tab === 'yesterday' || (tab === 'today' && rides.length > 0);
  const r = showDone ? null : (planned?.ride ?? null);
  const tone: Tone = showDone ? toneOfRide(rides[0] ?? done[0]) : toneOf(r, !!planned?.strength);
  const range = r ? targetRange(r, props.ftp) : null;
  const alts = r && tab === 'today' ? workoutAlternatives(r, props.progression, props.weightKg).filter((a) => ['Easier', 'Shorter', 'Harder'].includes(a.label)) : [];
  const coach = !!r?.why[0]?.startsWith('From your coach');
  // (a test keeps its protocol, so it has no shorter version)
  const lessOptions = r && r.fixed !== 'calendar' && r.category !== 'test' ? [30, 45, 60, 75, 90, 120].filter((m) => m < r.durationMin - 5) : [];

  const title = showDone
    ? rides.length
      ? didName(rides[0], props.ftp)
      : done.length
        ? done[0].name
        : 'Rest day'
    : r
      ? r.name
      : planned?.status === 'off'
        ? 'Unavailable'
        : planned?.strength
          ? planned.strength.title
          : 'Rest day';

  const doneMin = Math.round(rides.reduce((s, a) => s + a.movingSec, 0) / 60);
  const doneTss = Math.round(rides.reduce((s, a) => s + (a.tss ?? 0), 0));
  const yComp = tab === 'yesterday' ? app.compliance.find((c) => c.date === date) : null;

  return (
    <div className={`card hero2 t-${tone}`}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="hero-tabs" role="tablist" aria-label="Day">
          {(['yesterday', 'today', 'tomorrow'] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => { setTab(t); setLessOpen(false); }}>
              {t === 'yesterday' ? 'Yesterday' : t === 'today' ? 'Today' : 'Tomorrow'}
            </button>
          ))}
        </div>
        {tab === 'today' && (
          <span className="chip" title={props.readiness.summary}>
            <StatusIcon status={props.readiness.status} />
            {rs.label}
            {props.readiness.score != null ? ` ${props.readiness.score}` : ''}
          </span>
        )}
      </div>

      <div className="eyebrow" style={{ marginTop: 14 }}>
        {fmtLong(date)}
        {showDone && (rides.length || done.length) ? ' · done' : r ? ` · ${CATEGORY_LABEL[r.category]}` : ''}
      </div>
      <h2 className="hero-title">{title}</h2>
      {r && <p className="small" style={{ maxWidth: 560 }}>{r.purpose}</p>}

      {showDone ? (
        rides.length ? (
          <div className="hero-big">
            <div>
              <b>{fmtMinutes(doneMin)}</b>
              <span>Duration</span>
            </div>
            <div>
              <b>
                {doneTss}
                <small>TSS</small>
              </b>
              <span>Training load</span>
            </div>
            {rides[0].normalizedPower ? (
              <div>
                <b>
                  {Math.round(rides[0].normalizedPower)}
                  <small>W</small>
                </b>
                <span>Normalized power</span>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="small" style={{ marginTop: 10 }}>
            {done.length ? `${done[0].name} · ${fmtMinutes(Math.round(done[0].movingSec / 60))}` : 'No ride logged — recovery counts too.'}
          </p>
        )
      ) : r ? (
        <>
          <div className="hero-big">
            <div>
              <b>{fmtMinutes(r.durationMin)}</b>
              <span>Duration</span>
            </div>
            {range && (
              <div>
                <b>
                  {range.low === range.high ? range.low : `${range.low}–${range.high}`}
                  <small>W</small>
                </b>
                <span>{r.intensity === 'easy' || r.intensity === 'rest' ? 'Target range' : 'Main set'}</span>
              </div>
            )}
          </div>
          <div className="hero-minor">
            <span>
              <b className="num">{r.tss}</b> TSS
            </span>
            <span>
              IF <b className="num">{r.ifactor.toFixed(2)}</b>
            </span>
            {planned?.strength && <span>+ 🏋 {planned.strength.title}</span>}
          </div>
          <div className="day-meta" style={{ marginTop: 10 }}>
            <DifficultyChip difficulty={r.progression?.difficulty} level={r.progression?.workoutLevel} />
            <FuelChip ride={r} />
            {coach && (
              <span className="chip">
                <span className="coach-dot" />
                From your coach
              </span>
            )}
          </div>
          {r.blocks.length > 0 && (
            <div className="hero-profile">
              <Skyline blocks={r.blocks} large ftp={props.ftp} />
            </div>
          )}
        </>
      ) : (
        <p className="small" style={{ marginTop: 10 }}>
          {planned?.notes[0] ?? 'Recovery is when the adaptation happens.'}
          {planned?.strength ? ` Strength: ${planned.strength.title} (~${planned.strength.durationMin} min).` : ''}
        </p>
      )}

      {yComp?.planned && (
        <p className="small" style={{ marginTop: 8 }}>
          Planned: {yComp.planned.name} · {yComp.label}
        </p>
      )}

      {r && tab === 'today' && (
        <>
          <div className="row" style={{ marginTop: 12, gap: 6 }}>
            {alts.map((a) => (
              <button key={a.label} className="btn sm" title={`${a.workout.name} · ${fmtMinutes(a.workout.durationMin)} — ${a.hint}`} onClick={() => props.onPick(a.templateId, a.durationMin, a.level, a.exact)}>
                {a.label}
              </button>
            ))}
            {lessOptions.length > 0 && (
              <button className={`btn sm ${lessOpen ? 'primary' : ''}`} onClick={() => setLessOpen((o) => !o)} aria-expanded={lessOpen}>
                I have less time
              </button>
            )}
          </div>
          {lessOpen && (
            <div className="less-time">
              <span className="small">How long have you got?</span>
              {lessOptions.map((m) => (
                <button
                  key={m}
                  className="btn sm"
                  onClick={() => {
                    props.onLessTime(m);
                    setLessOpen(false);
                  }}
                >
                  {fmtMinutes(m)}
                </button>
              ))}
            </div>
          )}
          {r.blocks.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <ExportBar workout={r} date={date} onDone={props.onToast} compact />
            </div>
          )}
        </>
      )}

      {tab === 'today' && (
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          <StatusChip status={props.status} />
          <span className="tiny" style={{ flex: 1, minWidth: 180 }}>
            {props.status.detail}
          </span>
        </div>
      )}
    </div>
  );
}
