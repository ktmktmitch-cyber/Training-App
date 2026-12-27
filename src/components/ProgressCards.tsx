import { useState } from 'react';
import type { PlanSnapshot } from '../engine/compliance';
import { addDays, diffDays, dowShort, fmtShort, mondayOf, range } from '../engine/dates';
import { macroWeekFor } from '../engine/periodization';
import { resolveDistribution } from '../engine/profiles';
import { projectLoad } from '../engine/stats';
import type { Activity, IntensityModel, ISODate, MacroPlan, PlannedDay } from '../engine/types';
import { LineChart } from './charts';
import { NumberInput } from './ui';

/** Easy / moderate / hard time split each intensity model aims for (Seiler's three zones). */
export const TARGET_SPLIT: Record<Exclude<IntensityModel, 'auto'>, { low: number; mid: number; high: number; label: string }> = {
  polarized: { low: 0.8, mid: 0.05, high: 0.15, label: 'Polarized' },
  pyramidal: { low: 0.75, mid: 0.2, high: 0.05, label: 'Pyramidal' },
  sweetspot: { low: 0.6, mid: 0.3, high: 0.1, label: 'Sweet spot' },
};

const ZONE_NAMES = ['Z1 Recovery', 'Z2 Endurance', 'Z3 Tempo', 'Z4 Threshold', 'Z5 VO2max', 'Z6 Anaerobic', 'Z7 Sprint'];

/** FTP changes you made over time (from the FTP stored on each ride), oldest first. */
export function ftpSteps(acts: Activity[], from: ISODate): { date: ISODate; ftp: number }[] {
  const out: { date: ISODate; ftp: number }[] = [];
  for (const a of [...acts].filter((x) => x.isRide && x.ftp).sort((x, y) => x.date.localeCompare(y.date))) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.ftp - a.ftp!) >= 2) out.push({ date: a.date, ftp: a.ftp! });
  }
  const before = out.filter((s) => s.date < from);
  const after = out.filter((s) => s.date >= from);
  return before.length ? [{ ...before[before.length - 1], date: from }, ...after] : after;
}

// ---------- goal: target FTP + fitness on race day ----------

export function GoalCard(props: {
  asOf: ISODate;
  ftp: number;
  weightKg: number | null;
  targetFtp: number | null;
  onTarget: (w: number | null) => void;
  activities: Activity[];
  ctl: number | null;
  atl: number | null;
  macro: MacroPlan;
  eventName: string;
  typicalWeeklyHours: number;
  planned: PlannedDay[];
}) {
  const { asOf, ftp, weightKg, targetFtp, macro } = props;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number>(targetFtp ?? Math.round((ftp * 1.05) / 5) * 5);
  const goalDate = macro.goalDate && macro.goalDate > asOf ? macro.goalDate : null;
  const daysLeft = goalDate ? diffDays(goalDate, asOf) : null;

  // where the FTP started: the FTP you had at the start of the season (or 120 days ago)
  const startFrom = macro.weeks[0]?.start && macro.weeks[0].start < asOf ? macro.weeks[0].start : addDays(asOf, -120);
  const steps = ftpSteps(props.activities, addDays(startFrom, 0));
  const startFtp = steps[0]?.ftp ?? ftp;
  const pct = targetFtp && targetFtp > startFtp ? Math.max(0, Math.min(1, (ftp - startFtp) / (targetFtp - startFtp))) : targetFtp && ftp >= targetFtp ? 1 : 0;

  // fitness on race day: the planned days, then each season week's expected load
  let projected: number | null = null;
  if (goalDate && props.ctl != null && props.atl != null) {
    const byDate = new Map(props.planned.map((d) => [d.date, d.ride?.tss ?? 0]));
    const daily = range(addDays(asOf, 1), diffDays(goalDate, asOf)).map((d) => {
      if (byDate.has(d)) return byDate.get(d)!;
      const w = macroWeekFor(macro, d);
      return w ? (w.volumeFactor * props.typicalWeeklyHours * w.estTssPerHour) / 7 : 0;
    });
    const p = projectLoad(props.ctl, props.atl, daily);
    projected = Math.round(p.ctl[p.ctl.length - 1] ?? props.ctl);
  }

  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: 6 }}>
        <div>
          <div className="eyebrow">North star</div>
          <h2>{goalDate ? props.eventName || 'Goal event' : 'Your goal'}</h2>
        </div>
        {daysLeft != null && (
          <span className="chip">
            {daysLeft} days · {fmtShort(goalDate!)}
          </span>
        )}
      </div>

      <div className="split3" style={{ gridTemplateColumns: goalDate ? 'repeat(2, minmax(0, 1fr))' : '1fr', marginTop: 8 }}>
        <div>
          <span className="tiny muted">FTP now → goal</span>
          <b className="num">
            {ftp || '—'}
            {targetFtp ? <span className="muted" style={{ fontWeight: 500 }}> → {targetFtp}</span> : null}
            <small className="muted" style={{ fontWeight: 500, fontSize: 13 }}> W</small>
          </b>
          {weightKg && ftp ? (
            <span className="tiny muted">
              {(ftp / weightKg).toFixed(2)}
              {targetFtp ? ` → ${(targetFtp / weightKg).toFixed(2)}` : ''} W/kg
            </span>
          ) : null}
        </div>
        {goalDate && (
          <div>
            <span className="tiny muted">Fitness now → race day</span>
            <b className="num">
              {props.ctl != null ? Math.round(props.ctl) : '—'}
              {projected != null ? <span className="muted" style={{ fontWeight: 500 }}> → {projected}</span> : null}
            </b>
            <span className="tiny muted">if you follow the plan (CTL)</span>
          </div>
        )}
      </div>

      {targetFtp ? (
        <>
          <div className="goal-track" role="img" aria-label={`${Math.round(pct * 100)}% of the way from ${startFtp} W to ${targetFtp} W`}>
            <i style={{ width: `${Math.max(3, pct * 100)}%` }} />
          </div>
          <div className="row tiny muted" style={{ justifyContent: 'space-between' }}>
            <span>
              {startFtp} W · {fmtShort(steps[0]?.date ?? startFrom)}
            </span>
            <span>{ftp >= targetFtp ? 'Goal reached 🎉' : `${targetFtp - ftp} W to go`}</span>
          </div>
        </>
      ) : null}

      {editing ? (
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          <span className="small">Goal FTP</span>
          <NumberInput value={draft} min={50} max={600} step={5} onChange={(v) => setDraft(v ?? draft)} aria-label="Goal FTP in watts" style={{ width: 90 }} />
          <span className="small muted">W</span>
          <button
            className="btn sm primary"
            onClick={() => {
              props.onTarget(draft);
              setEditing(false);
            }}
          >
            Save
          </button>
          {targetFtp ? (
            <button
              className="btn sm"
              onClick={() => {
                props.onTarget(null);
                setEditing(false);
              }}
            >
              Remove
            </button>
          ) : null}
        </div>
      ) : (
        <button className="btn sm" style={{ marginTop: 12 }} onClick={() => setEditing(true)}>
          {targetFtp ? 'Change goal FTP' : 'Set a goal FTP'}
        </button>
      )}
    </div>
  );
}

// ---------- FTP history ----------

export function FtpHistoryCard({ asOf, activities, eftp, ftp, nextTest }: { asOf: ISODate; activities: Activity[]; eftp: { date: ISODate; eftp: number }[]; ftp: number; nextTest?: string | null }) {
  const from = addDays(asOf, -364);
  const steps = ftpSteps(activities, from);
  if (!steps.length && !eftp.length) return null;
  const first = steps[0];
  const change = first ? ftp - first.ftp : 0;
  // weekly points: your FTP setting (a step line) and the estimated FTP
  const weeks = Array.from({ length: 53 }, (_, i) => addDays(mondayOf(from), i * 7))
    .filter((d) => d <= asOf);
  const setAt = (d: ISODate) => [...steps].reverse().find((s) => s.date <= d)?.ftp ?? null;
  const eAt = (d: ISODate) => {
    const pts = eftp.filter((p) => p.date <= addDays(d, 6) && p.date > addDays(d, -21));
    return pts.length ? Math.round(pts[pts.length - 1].eftp) : null;
  };
  const firstIdx = weeks.findIndex((d) => setAt(d) != null || eAt(d) != null);
  const wk = weeks.slice(Math.max(0, firstIdx));
  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: 4 }}>
        <div>
          <div className="eyebrow">FTP over time</div>
          <div className="bignum">
            {ftp}
            <small>W</small>
          </div>
        </div>
        {first && change !== 0 && (
          <span className="chip" style={{ color: change > 0 ? 'var(--good-ink)' : 'var(--critical-ink)' }}>
            {change > 0 ? '+' : ''}
            {change} W since {fmtShort(first.date)}
          </span>
        )}
      </div>
      {wk.length > 2 && (
        <LineChart
          title="FTP setting and estimated FTP by week"
          height={150}
          labels={wk.map((d) => fmtShort(d))}
          series={[
            { name: 'Your FTP', color: 'var(--int-threshold-solid)', values: wk.map(setAt) },
            { name: 'Estimated (eFTP)', color: 'var(--axis)', values: wk.map(eAt), width: 1.5 },
          ]}
          yFormat={(v) => `${Math.round(v)}`}
        />
      )}
      {nextTest && <p className="small ink2" style={{ marginTop: 8 }}>{nextTest}</p>}
    </div>
  );
}

// ---------- time in zone vs target ----------

export function ZoneTimeCard({ asOf, activities, model, macro, hours }: { asOf: ISODate; activities: Activity[]; model: IntensityModel; macro: MacroPlan | null; hours: number }) {
  const secs = [0, 0, 0, 0, 0, 0, 0];
  for (const a of activities) {
    if (!a.isRide || !a.powerZoneSecs || diffDays(asOf, a.date) >= 28 || a.date > asOf) continue;
    a.powerZoneSecs.slice(0, 7).forEach((s, i) => (secs[i] += s || 0));
  }
  const tot = secs.reduce((x, y) => x + y, 0);
  if (tot < 3600) return null;
  const pct = secs.map((s) => s / tot);
  const actual = { low: pct[0] + pct[1], mid: pct[2] + pct[3], high: pct[4] + pct[5] + pct[6] };
  const week = macro ? macroWeekFor(macro, mondayOf(asOf)) : null;
  const dist = week ? resolveDistribution(model, week, hours) : model === 'auto' ? 'pyramidal' : model;
  const target = TARGET_SPLIT[dist];
  const max = Math.max(...pct, 0.01);
  const off = (a: number, t: number) => Math.round((a - t) * 100);
  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: 10 }}>
        <div>
          <div className="eyebrow">Time in zone · last 28 days</div>
          <h2>{Math.round(tot / 3600)} h with power</h2>
        </div>
        <span className="chip">Target: {target.label}</span>
      </div>
      <div className="zone-rows">
        {pct.map((p, i) => (
          <div className="zone-row" key={i}>
            <span className="ink2">{ZONE_NAMES[i]}</span>
            <div className="bar">
              <i style={{ width: `${(p / max) * 100}%`, background: `var(--zc${i + 1})` }} />
            </div>
            <span className="num" style={{ textAlign: 'right' }}>
              {Math.round(p * 100)}%
            </span>
          </div>
        ))}
      </div>
      <div className="split3" style={{ marginTop: 14 }}>
        {(
          [
            ['Easy', 'Z1–2', actual.low, target.low],
            ['Moderate', 'Z3–4', actual.mid, target.mid],
            ['Hard', 'Z5+', actual.high, target.high],
          ] as const
        ).map(([label, z, a, t]) => (
          <div key={label}>
            <span className="tiny muted">{label}</span>
            <b>{Math.round(a * 100)}%</b>
            <span className="tiny muted">
              {z} · target {Math.round(t * 100)}%{Math.abs(off(a, t)) >= 5 ? ` · ${off(a, t) > 0 ? '+' : ''}${off(a, t)}` : ' ✓'}
            </span>
          </div>
        ))}
      </div>
      <p className="tiny muted" style={{ marginTop: 8 }}>
        From power on your rides. The target is the split your plan is aiming for this phase ({target.label.toLowerCase()}).
      </p>
    </div>
  );
}

// ---------- durability ----------

export function DurabilityCard({ asOf, activities }: { asOf: ISODate; activities: Activity[] }) {
  const long = activities
    .filter((a) => a.isRide && a.movingSec >= 7200 && a.decoupling != null && diffDays(asOf, a.date) < 90 && a.date <= asOf)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (long.length < 2) return null;
  const sorted = [...long].map((a) => a.decoupling!).sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const verdict = med < 5 ? 'Durable — your power holds well late in long rides.' : med < 8 ? 'Fair — some fade late in long rides. More long Zone 2 builds this.' : 'Fading late in long rides — build up long Zone 2 and fuel more.';
  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: 4 }}>
        <div>
          <div className="eyebrow">Durability · rides over 2 h</div>
          <div className="bignum">
            {med.toFixed(1)}
            <small>% drift</small>
          </div>
        </div>
        <span className="chip">{long.length} long rides · 90 days</span>
      </div>
      <p className="small ink2" style={{ marginBottom: 10 }}>
        {verdict} Drift is how much your heart rate rises for the same power from the first half to the second (under 5% is good).
      </p>
      <div className="zone-rows">
        {long.slice(0, 5).map((a) => {
          const kj = a.avgPower ? Math.round((a.avgPower * a.movingSec) / 1000) : null;
          const d = a.decoupling!;
          return (
            <div className="zone-row" key={a.id} style={{ gridTemplateColumns: '92px minmax(0, 1fr) 46px' }}>
              <span className="ink2">
                {dowShort(a.date)} {fmtShort(a.date)}
              </span>
              <div className="bar" title={`${Math.round(a.movingSec / 60)} min${kj ? ` · ${kj} kJ` : ''}`}>
                <i style={{ width: `${Math.min(100, (Math.max(d, 0.5) / 12) * 100)}%`, background: d < 5 ? 'var(--int-easy-solid)' : d < 8 ? 'var(--int-threshold-solid)' : 'var(--int-vo2-solid)' }} />
              </div>
              <span className="num" style={{ textAlign: 'right' }}>
                {d.toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- 14-day consistency ----------

export function ConsistencyDots({ asOf, activities, snapshots }: { asOf: ISODate; activities: Activity[]; snapshots?: Record<ISODate, PlanSnapshot> }) {
  const days = range(addDays(asOf, -13), 14);
  const state = days.map((d) => {
    const did = activities.some((a) => a.date === d && (a.isStrength || a.movingSec >= 600));
    if (did) return 'done';
    if (d === asOf) return 'today';
    if (snapshots?.[d]) return 'missed';
    return 'rest';
  });
  const done = state.filter((s) => s === 'done').length;
  const missed = state.filter((s) => s === 'missed').length;
  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: 10 }}>
        <div>
          <div className="eyebrow">Last 14 days</div>
          <h2>
            {done} sessions{missed ? ` · ${missed} missed` : ''}
          </h2>
        </div>
      </div>
      <div className="dots14" role="img" aria-label={`${done} sessions done and ${missed} missed in the last 14 days`}>
        {days.map((d, i) => (
          <i key={d} className={`${state[i]}${d === asOf ? ' today' : ''}`} title={`${dowShort(d)} ${fmtShort(d)}: ${state[i] === 'done' ? 'trained' : state[i] === 'missed' ? 'planned, not done' : state[i] === 'today' ? 'today' : 'rest'}`} />
        ))}
      </div>
      <div className="row tiny muted" style={{ gap: 14, marginTop: 10 }}>
        <span>
          <i className="legend-dot" style={{ background: 'var(--ink)' }} /> Trained
        </span>
        {snapshots && (
          <span>
            <i className="legend-dot" style={{ boxShadow: 'inset 0 0 0 1.5px var(--critical)' }} /> Missed
          </span>
        )}
        <span>
          <i className="legend-dot" style={{ boxShadow: 'inset 0 0 0 1.5px var(--border-strong)' }} /> Rest
        </span>
      </div>
    </div>
  );
}
