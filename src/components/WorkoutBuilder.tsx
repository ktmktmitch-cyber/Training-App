import { useMemo, useState } from 'react';
import { fmtMinutes } from '../engine/dates';
import { classify, newCustomId, type CustomWorkout } from '../engine/custom';
import { describeWorkout, type Described } from '../engine/describe';
import type { Sport } from '../engine/runswim';
import type { Block, Step } from '../engine/types';
import { blocksLoad } from '../engine/workouts';
import { useApp } from '../lib/store';
import { Skyline } from './charts';
import { CATEGORY_LABEL, NumberInput, Seg } from './ui';

const step = (min: number, low: number, high = low, extra: Partial<Step> = {}): Step => ({ durationSec: Math.round(min * 60), low, high, ...extra });
const STARTER: Block[] = [
  { name: 'Warmup', reps: 1, steps: [step(10, 50, 72, { ramp: true })] },
  { name: 'Main set', reps: 3, steps: [step(8, 90, 95), step(4, 50, 55)] },
  { name: 'Cooldown', reps: 1, steps: [step(10, 45, 55)] },
];

const UNIT: Record<Sport, string> = { ride: '% FTP', run: '% threshold pace', swim: '% CSS pace' };

/** Build or edit your own workout: steps, repeat sets, ramps and cadence, with a live preview. */
export function WorkoutBuilder({ initial, description, onDone }: { initial?: CustomWorkout; description?: string; onDone: (saved: CustomWorkout | null) => void }) {
  const app = useApp();
  const ftp = app.ftp;
  const first = useMemo(() => (description && !initial ? describeWorkout(description, ftp) : null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = first && first.blocks.length ? first : null;
  const [name, setName] = useState(initial?.name ?? usable?.name ?? 'My workout');
  const [sport, setSport] = useState<Sport>(initial?.sport ?? usable?.sport ?? 'ride');
  const [notes, setNotes] = useState(initial?.notes ?? (usable ? description! : ''));
  const [blocks, setBlocks] = useState<Block[]>(() => structuredClone(initial?.blocks ?? usable?.blocks ?? STARTER));
  const [text, setText] = useState(description ?? '');
  const [result, setResult] = useState<Described | null>(first);
  const [showDescribe, setShowDescribe] = useState(!initial);

  const create = () => {
    const d = describeWorkout(text, ftp);
    setResult(d);
    if (!d.blocks.length) return;
    setName(d.name);
    setSport(d.sport);
    setBlocks(d.blocks);
    if (!notes.trim() || notes === description) setNotes(text.trim());
  };

  const load = useMemo(() => blocksLoad(blocks), [blocks]);
  const cls = useMemo(() => classify(blocks), [blocks]);
  const valid = blocks.length > 0 && blocks.every((b) => b.steps.length > 0 && b.steps.every((s) => s.durationSec >= 5 && s.low > 0 && s.high > 0)) && name.trim().length > 0;

  const setBlock = (i: number, b: Block | null) => setBlocks((bs) => (b ? bs.map((x, k) => (k === i ? b : x)) : bs.filter((_, k) => k !== i)));
  const move = (i: number, d: -1 | 1) =>
    setBlocks((bs) => {
      const j = i + d;
      if (j < 0 || j >= bs.length) return bs;
      const n = [...bs];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const setStep = (bi: number, si: number, patch: Partial<Step> | null) =>
    setBlocks((bs) =>
      bs.map((b, k) => (k !== bi ? b : { ...b, steps: patch ? b.steps.map((s, j) => (j === si ? { ...s, ...patch } : s)) : b.steps.filter((_, j) => j !== si) })),
    );

  const save = () => {
    const w: CustomWorkout = { id: initial?.id ?? newCustomId(), name: name.trim(), sport, blocks, notes: notes.trim() || undefined, updatedAt: Date.now(), ...(initial?.oneOff ? { oneOff: true } : {}) };
    app.updateSettings((s) => ({ ...s, customWorkouts: [...(s.customWorkouts ?? []).filter((x) => x.id !== w.id), w] }));
    onDone(w);
  };
  const remove = () => {
    if (!initial || !confirm(`Delete “${initial.name}”?`)) return;
    app.updateSettings((s) => ({ ...s, customWorkouts: (s.customWorkouts ?? []).filter((x) => x.id !== initial.id) }));
    onDone(null);
  };

  return (
    <div className="card stack-lg hero builder">
      {showDescribe ? (
        <div className="stack describe-box" style={{ gap: 6 }}>
          <label className="field">
            <span>Describe your workout</span>
            <textarea
              className="input"
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) create();
              }}
              placeholder="e.g. 15 min warm up, 5x4min at 110% with 3 min rest, 10 min cool down"
              aria-label="Describe your workout"
            />
          </label>
          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
            <button className="btn sm primary" disabled={!text.trim()} onClick={create}>
              {result ? 'Re-create from description' : 'Create from description'}
            </button>
            <span className="tiny muted">Durations, repeats (5x4min, 3 sets of 10x30/30), % FTP, watts, zones, sweet spot / threshold / VO2 / sprints, rest between. Swims in metres.</span>
          </div>
          {result && (
            <div className="describe-result tiny" role="status">
              {result.blocks.length === 0 ? (
                <span className="warn-text">Couldn’t find a workout in that — try something like “3x10 min at 95% with 5 min easy”.</span>
              ) : (
                <>
                  <span className="good-text">✓ Built below — check it and change anything you like before saving.</span>
                  {result.assumed.length > 0 && (
                    <span>
                      <b>Assumed:</b> {result.assumed.join(' · ')}
                    </span>
                  )}
                </>
              )}
              {result.skipped.length > 0 && (
                <span className="warn-text">
                  <b>Didn’t understand:</b> {result.skipped.map((x) => `“${x}”`).join(', ')}
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setShowDescribe(true)}>
          ✎ Describe it in words instead
        </button>
      )}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '2 1 220px' }}>
          <span>Workout name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Workout name" />
        </label>
        <div className="field">
          <span>Sport</span>
          <Seg<Sport> value={sport} onChange={setSport} ariaLabel="Workout sport" options={[{ value: 'ride', label: 'Ride' }, { value: 'run', label: 'Run' }, { value: 'swim', label: 'Swim' }]} />
        </div>
      </div>

      <div className="stack" style={{ gap: 6 }}>
        {blocks.some((b) => b.steps.length) && <Skyline blocks={blocks} />}
        <div className="row small" style={{ gap: 14 }}>
          <b>{fmtMinutes(Math.round(load.seconds / 60))}</b>
          <span>{load.tss} TSS</span>
          <span>IF {load.ifactor.toFixed(2)}</span>
          <span className="chip tiny">{CATEGORY_LABEL[cls.category]}</span>
        </div>
      </div>

      <div className="stack" style={{ gap: 10 }}>
        {blocks.map((b, bi) => (
          <div key={bi} className={`builder-block ${b.reps > 1 ? 'repeat' : ''}`}>
            <div className="row" style={{ alignItems: 'center', gap: 6 }}>
              <input className="input" style={{ flex: '1 1 140px', maxWidth: 220 }} value={b.name ?? ''} placeholder={b.reps > 1 ? 'Set name' : 'Block name (optional)'} onChange={(e) => setBlock(bi, { ...b, name: e.target.value || undefined })} aria-label="Block name" />
              <label className="row tiny" style={{ gap: 4, alignItems: 'center' }}>
                Repeat ×
                <NumberInput style={{ width: 64 }} min={1} max={30} step={1} value={b.reps} onChange={(v) => v != null && setBlock(bi, { ...b, reps: Math.round(v) })} aria-label="Repeats" />
              </label>
              <span className="spacer" />
              <button className="btn sm ghost" onClick={() => move(bi, -1)} disabled={bi === 0} aria-label="Move block up">
                ↑
              </button>
              <button className="btn sm ghost" onClick={() => move(bi, 1)} disabled={bi === blocks.length - 1} aria-label="Move block down">
                ↓
              </button>
              <button className="btn sm ghost" onClick={() => setBlock(bi, null)} aria-label="Delete block">
                ✕
              </button>
            </div>
            <div className="table-wrap">
              <table className="steps builder-steps">
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Min</th>
                    <th>Sec</th>
                    <th>From {UNIT[sport]}</th>
                    <th>To</th>
                    <th>Ramp</th>
                    {sport === 'ride' && <th>Cadence</th>}
                    {sport === 'ride' && <th className="num">Watts</th>}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {b.steps.map((s, si) => (
                    <tr key={si}>
                      <td>
                        <input className="input" style={{ width: 110 }} value={s.label ?? ''} placeholder={(s.low + s.high) / 2 >= 76 ? 'Work' : 'Easy'} onChange={(e) => setStep(bi, si, { label: e.target.value || undefined })} aria-label="Step label" />
                      </td>
                      <td>
                        <NumberInput style={{ width: 64 }} min={0} max={600} step={1} value={Math.floor(s.durationSec / 60)} onChange={(v) => v != null && setStep(bi, si, { durationSec: Math.round(v) * 60 + (s.durationSec % 60) })} aria-label="Step minutes" />
                      </td>
                      <td>
                        <NumberInput style={{ width: 60 }} min={0} max={59} step={5} value={s.durationSec % 60} onChange={(v) => v != null && setStep(bi, si, { durationSec: Math.floor(s.durationSec / 60) * 60 + Math.round(v) })} aria-label="Step seconds" />
                      </td>
                      <td>
                        <NumberInput style={{ width: 70 }} min={1} max={300} step={1} value={s.low} onChange={(v) => v != null && setStep(bi, si, { low: Math.round(v), high: s.ramp ? s.high : Math.max(s.high, Math.round(v)) })} aria-label="Target from" />
                      </td>
                      <td>
                        <NumberInput style={{ width: 70 }} min={1} max={300} step={1} value={s.high} onChange={(v) => v != null && setStep(bi, si, { high: Math.round(v) })} aria-label="Target to" />
                      </td>
                      <td>
                        <input type="checkbox" checked={!!s.ramp} onChange={(e) => setStep(bi, si, { ramp: e.target.checked })} aria-label="Ramp from the first to the second target" />
                      </td>
                      {sport === 'ride' && (
                        <td>
                          <input className="input" style={{ width: 96 }} value={s.cadence ?? ''} placeholder="e.g. 90-100rpm" onChange={(e) => setStep(bi, si, { cadence: e.target.value || undefined })} aria-label="Cadence" />
                        </td>
                      )}
                      {sport === 'ride' && (
                        <td className="num muted">
                          {Math.round((s.low * ftp) / 100)}
                          {s.high !== s.low ? `-${Math.round((s.high * ftp) / 100)}` : ''}
                        </td>
                      )}
                      <td>
                        <button className="btn sm ghost" onClick={() => setStep(bi, si, null)} disabled={b.steps.length === 1} aria-label="Delete step">
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button className="btn sm ghost" onClick={() => setBlock(bi, { ...b, steps: [...b.steps, step(2, 55)] })}>
              + Step in this block
            </button>
          </div>
        ))}
      </div>

      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => setBlocks((bs) => [...bs, { reps: 1, steps: [step(10, 65, 75)] }])}>
          + Steady block
        </button>
        <button className="btn sm" onClick={() => setBlocks((bs) => [...bs, { name: 'Intervals', reps: 4, steps: [step(4, 105, 115), step(3, 50, 55)] }])}>
          + Repeat set
        </button>
        <button className="btn sm" onClick={() => setBlocks((bs) => [{ name: 'Warmup', reps: 1, steps: [step(10, 50, 72, { ramp: true })] }, ...bs])}>
          + Warm-up
        </button>
        <button className="btn sm" onClick={() => setBlocks((bs) => [...bs, { name: 'Cooldown', reps: 1, steps: [step(10, 45, 55)] }])}>
          + Cool-down
        </button>
      </div>

      <label className="field">
        <span>Notes (shown with the workout)</span>
        <input className="input" value={notes} placeholder="e.g. Stay seated on the climbs, high cadence on the recoveries" onChange={(e) => setNotes(e.target.value)} aria-label="Workout notes" />
      </label>

      <div className="row" style={{ alignItems: 'center' }}>
        {initial && (
          <button className="btn sm ghost danger" onClick={remove}>
            Delete
          </button>
        )}
        <span className="spacer" />
        <button className="btn ghost" onClick={() => onDone(initial ?? null)}>
          Cancel
        </button>
        <button className="btn primary" disabled={!valid} onClick={save}>
          {initial ? 'Save changes' : 'Save to my library'}
        </button>
      </div>
      {!valid && <p className="tiny muted">Every step needs a duration and a target above 0, and the workout needs a name.</p>}
    </div>
  );
}
