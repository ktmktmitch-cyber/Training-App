import { useEffect, useState } from 'react';
import { checkGoalTime, fmtClock, goalTimeKind, legDistances, parseClock, type GoalStatus, type Leg } from '../engine/goalTime';
import type { GoalSettings, GoalTime } from '../engine/types';
import { useApp } from '../lib/store';
import { NumberInput } from './ui';

/** h:mm:ss text box that saves seconds (empty = no value). */
function TimeInput({ label, value, onSave, placeholder, hint }: { label: string; value: number | null | undefined; onSave: (v: number | null) => void; placeholder?: string; hint?: string }) {
  const [txt, setTxt] = useState(fmtClock(value));
  useEffect(() => setTxt(fmtClock(value)), [value]);
  const parsed = txt.trim() ? parseClock(txt) : null;
  const bad = txt.trim() !== '' && !parsed;
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input num"
        value={txt}
        inputMode="numeric"
        placeholder={placeholder ?? 'h:mm:ss'}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => !bad && parsed !== (value ?? null) && onSave(parsed)}
        aria-invalid={bad}
      />
      <span className="tiny muted">{bad ? 'Use h:mm:ss, mm:ss or e.g. 2h30' : (hint ?? '')}</span>
    </label>
  );
}

const LEG_LABEL: Record<Leg, string> = { swim: 'Swim', bike: 'Bike', run: 'Run' };
const TONE: Record<GoalStatus, string> = { on_track: 'tone-good', close: 'tone-warn', behind: 'tone-serious', unknown: '' };

/** Goal time inputs for the season goal (inside the Season → Goal card). */
export function GoalTimeFields({ goal, set }: { goal: GoalSettings; set: (patch: Partial<GoalSettings>) => void }) {
  const kind = goalTimeKind(goal.eventType);
  const gt: GoalTime = goal.goalTime ?? {};
  const sp = gt.splits ?? {};
  const [showSplits, setShowSplits] = useState(() => Object.values(sp).some((x) => x));
  if (!kind) return null;
  const save = (patch: Partial<GoalTime>) => set({ goalTime: { ...gt, ...patch } });
  const saveSplit = (k: keyof NonNullable<GoalTime['splits']>, v: number | null) => {
    const next = { ...sp, [k]: v };
    const sum = next.swim && next.bike && next.run ? next.swim + next.bike + next.run + (next.t1 ?? 0) + (next.t2 ?? 0) : null;
    set({ goalTime: { ...gt, splits: next }, ...(sum && !gt.totalSec ? { eventDurationHours: Math.round((sum / 3600) * 1000) / 1000 } : {}) });
  };
  const dist = legDistances(goal.eventType, gt.distanceKm);
  const needsDistance = kind === 'bike' || goal.eventType === 'run_ultra';
  const splitsSum = sp.swim && sp.bike && sp.run ? sp.swim + sp.bike + sp.run + (sp.t1 ?? 0) + (sp.t2 ?? 0) : null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: '0 1 200px' }}>
          <TimeInput
            label="Goal time (optional)"
            value={gt.totalSec ?? (kind === 'tri' ? splitsSum : null)}
            onSave={(v) => set({ goalTime: { ...gt, totalSec: v }, ...(v ? { eventDurationHours: Math.round((v / 3600) * 1000) / 1000 } : {}) })}
            hint={kind === 'tri' && !gt.totalSec && splitsSum ? 'From your splits' : kind === 'run' ? 'Sets your race pace' : undefined}
          />
        </div>
        {needsDistance && (
          <label className="field" style={{ flex: '0 1 160px' }}>
            <span>Distance, km (optional)</span>
            <NumberInput min={1} max={1000} step={1} allowEmpty value={gt.distanceKm ?? null} onChange={(v) => save({ distanceKm: v })} aria-label="Event distance in km" />
            <span className="tiny muted">{kind === 'bike' ? 'For the average speed needed' : 'For your goal pace'}</span>
          </label>
        )}
        {kind === 'tri' && (
          <button className="btn sm ghost" onClick={() => setShowSplits((x) => !x)} aria-expanded={showSplits} style={{ marginTop: 24 }}>
            {showSplits ? 'Hide splits' : 'Set splits (optional)'}
          </button>
        )}
        {(gt.totalSec || gt.distanceKm || Object.values(sp).some((x) => x)) && (
          <button className="btn sm ghost" onClick={() => set({ goalTime: null })} style={{ marginTop: 24 }}>
            Clear
          </button>
        )}
      </div>
      {kind === 'tri' && showSplits && (
        <div className="split-grid">
          <TimeInput label={`Swim${dist.swim ? ` · ${dist.swim} km` : ''}`} value={sp.swim} onSave={(v) => saveSplit('swim', v)} placeholder="mm:ss" />
          <TimeInput label="T1" value={sp.t1} onSave={(v) => saveSplit('t1', v)} placeholder="m:ss" />
          <TimeInput label={`Bike${dist.bike ? ` · ${dist.bike} km` : ''}`} value={sp.bike} onSave={(v) => saveSplit('bike', v)} />
          <TimeInput label="T2" value={sp.t2} onSave={(v) => saveSplit('t2', v)} placeholder="m:ss" />
          <TimeInput label={`Run${dist.run ? ` · ${Math.round(dist.run * 10) / 10} km` : ''}`} value={sp.run} onSave={(v) => saveSplit('run', v)} />
        </div>
      )}
    </div>
  );
}

/** Are you on track for your goal time? (Season goal card and Progress.) */
export function GoalTimeStatus({ card }: { card?: boolean }) {
  const app = useApp();
  const p = app.settings.prefs;
  const check = checkGoalTime({
    goal: app.settings.goal,
    runThresholdMps: p.runPaceMps ?? app.profile?.runThresholdMps ?? null,
    swimCssMps: p.swimCssMps ?? app.profile?.swimCssMps ?? null,
    activities: app.data.activities,
    asOf: app.asOf,
  });
  if (!check) return null;
  const g = app.settings.goal;
  const body = (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        {check.status !== 'unknown' && <span className={`state-badge ${TONE[check.status]}`}>{check.status === 'on_track' ? 'On track' : check.status === 'close' ? 'Close' : 'Behind'}</span>}
        <b>{check.totalSec ? `Goal ${fmtClock(check.totalSec)}` : 'Goal splits'}</b>
        <span className="small ink2">
          {g.eventName || 'Goal event'}
          {check.weeks != null ? ` · ${check.weeks} week${check.weeks === 1 ? '' : 's'} to go` : ''}
        </span>
      </div>
      {check.status !== 'unknown' && <p className="small">{check.headline}.</p>}
      <ul className="goal-legs">
        {check.legs
          .filter((l) => l.line)
          .map((l) => (
            <li key={l.leg}>
              {check.legs.length > 1 && <b>{LEG_LABEL[l.leg]}: </b>}
              {l.line}
            </li>
          ))}
      </ul>
      {check.notes.map((n) => (
        <p key={n} className="small ink2">
          {n}
        </p>
      ))}
      <p className="tiny muted">
        {check.kind === 'bike' ? 'Bike speed depends on the course, so there’s no prediction, just what the goal needs.' : 'Predictions use your threshold pace (and swim CSS) with Riegel’s race-time formula. They update as your fitness changes.'}
      </p>
    </div>
  );
  return card ? (
    <div className="card stack">
      <h2>Goal time</h2>
      {body}
    </div>
  ) : (
    body
  );
}
