import { useMemo, useState } from 'react';
import { fmtMinutes } from '../engine/dates';
import { classify, newCustomId, type CustomWorkout } from '../engine/custom';
import { describeWorkout, type Described } from '../engine/describe';
import type { Sport } from '../engine/runswim';
import type { Block, Step } from '../engine/types';
import { blocksLoad } from '../engine/workouts';
import { cloneUnit, flatten, fromBlocks, uid, type Unit } from '../engine/builderTree';
import { useApp } from '../lib/store';
import { Skyline } from './charts';
import { BlocksDifficulty } from './insights';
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
  // the builder edits a tree (blocks inside repeat groups, which can nest); the workout itself is its flattened blocks
  const [tree, setTree] = useState<Unit[]>(() => structuredClone(initial?.tree ?? fromBlocks(initial?.blocks ?? usable?.blocks ?? STARTER)));
  const blocks = useMemo(() => flatten(tree), [tree]);
  const [clip, setClipState] = useState<Clip | null>(readClip);
  const setClip = (c: Clip) => {
    setClipState(c);
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(c));
    } catch {
      /* storage unavailable: clipboard lasts for this screen */
    }
  };
  const [text, setText] = useState(description ?? '');
  const [result, setResult] = useState<Described | null>(first);
  const [showDescribe, setShowDescribe] = useState(!initial);

  const create = () => {
    const d = describeWorkout(text, ftp);
    setResult(d);
    if (!d.blocks.length) return;
    setName(d.name);
    setSport(d.sport);
    setTree(fromBlocks(d.blocks));
    if (!notes.trim() || notes === description) setNotes(text.trim());
  };

  const load = useMemo(() => blocksLoad(blocks), [blocks]);
  const cls = useMemo(() => classify(blocks), [blocks]);
  const valid = blocks.length > 0 && blocks.every((b) => b.steps.length > 0 && b.steps.every((s) => s.durationSec >= 5 && s.low > 0 && s.high > 0)) && name.trim().length > 0;

  const save = () => {
    const w: CustomWorkout = { id: initial?.id ?? newCustomId(), name: name.trim(), sport, blocks, tree, notes: notes.trim() || undefined, updatedAt: Date.now(), edited: true, ...(initial?.oneOff ? { oneOff: true } : {}), ...(initial?.coachPlan ? { coachPlan: true } : {}) };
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
        <BlocksDifficulty blocks={blocks} sport={sport} />
      </div>

      <UnitList units={tree} onChange={setTree} sport={sport} ftp={ftp} clip={clip} setClip={setClip} depth={0} />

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

type Clip = { kind: 'unit'; unit: Unit } | { kind: 'step'; step: Step };
const CLIP_KEY = 'ta.builderClip';
function readClip(): Clip | null {
  try {
    return JSON.parse(localStorage.getItem(CLIP_KEY) ?? 'null') as Clip | null;
  } catch {
    return null;
  }
}
const blockUnit = (b: Block): Unit => ({ kind: 'block', id: uid(), block: b });
const unitLabel = (u: Unit) => (u.kind === 'group' ? `${u.name || 'Repeat group'} (${u.reps}×)` : u.block.name || (u.block.reps > 1 ? `${u.block.reps}× set` : 'block'));

interface ListProps {
  units: Unit[];
  onChange: (u: Unit[]) => void;
  sport: Sport;
  ftp: number;
  clip: Clip | null;
  setClip: (c: Clip) => void;
  depth: number;
}

/** Blocks and repeat groups (groups hold their own list, so they nest). */
function UnitList({ units, onChange, sport, ftp, clip, setClip, depth }: ListProps) {
  const set = (i: number, u: Unit | null) => onChange(u ? units.map((x, k) => (k === i ? u : x)) : units.filter((_, k) => k !== i));
  const insertAfter = (i: number, u: Unit[]) => onChange([...units.slice(0, i + 1), ...u, ...units.slice(i + 1)]);
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= units.length) return;
    const n = [...units];
    [n[i], n[j]] = [n[j], n[i]];
    onChange(n);
  };
  const tools = (u: Unit, i: number) => (
    <>
      <button className="btn sm ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" title="Move up">
        ↑
      </button>
      <button className="btn sm ghost" onClick={() => move(i, 1)} disabled={i === units.length - 1} aria-label="Move down" title="Move down">
        ↓
      </button>
      <button className="btn sm ghost" onClick={() => insertAfter(i, [cloneUnit(u)])} title="Duplicate" aria-label={`Duplicate ${unitLabel(u)}`}>
        ⧉
      </button>
      <button className="btn sm ghost" onClick={() => setClip({ kind: 'unit', unit: cloneUnit(u) })} title="Copy" aria-label={`Copy ${unitLabel(u)}`}>
        Copy
      </button>
      <button
        className="btn sm ghost"
        onClick={() => {
          setClip({ kind: 'unit', unit: cloneUnit(u) });
          set(i, null);
        }}
        title="Cut (then paste it somewhere else — e.g. into a repeat group)"
        aria-label={`Cut ${unitLabel(u)}`}
      >
        Cut
      </button>
      {u.kind === 'block' ? (
        <button className="btn sm ghost" onClick={() => set(i, { kind: 'group', id: uid(), name: 'Set', reps: 2, units: [u] })} title="Put it in a repeat group, to repeat it together with other blocks" aria-label={`Wrap ${unitLabel(u)} in a repeat group`}>
          ⟲ Group
        </button>
      ) : (
        <button className="btn sm ghost" onClick={() => onChange([...units.slice(0, i), ...u.units, ...units.slice(i + 1)])} title="Take the blocks out of this group" aria-label={`Ungroup ${unitLabel(u)}`}>
          Ungroup
        </button>
      )}
      <button className="btn sm ghost" onClick={() => set(i, null)} aria-label={`Delete ${unitLabel(u)}`} title="Delete">
        ✕
      </button>
    </>
  );

  return (
    <div className="stack" style={{ gap: 10 }}>
      {units.map((u, i) =>
        u.kind === 'block' ? (
          <BlockEditor key={u.id} block={u.block} onChange={(b) => set(i, { ...u, block: b })} sport={sport} ftp={ftp} clip={clip} setClip={setClip} tools={tools(u, i)} />
        ) : (
          <div key={u.id} className="builder-group" aria-label={`Repeat group ${u.name ?? ''}`}>
            <div className="row" style={{ alignItems: 'center', gap: 6 }}>
              <input className="input" style={{ flex: '1 1 120px', maxWidth: 200 }} value={u.name ?? ''} placeholder="Group name" onChange={(e) => set(i, { ...u, name: e.target.value || undefined })} aria-label="Group name" />
              <label className="row tiny" style={{ gap: 4, alignItems: 'center' }}>
                Repeat the group ×
                <NumberInput style={{ width: 64 }} min={1} max={30} step={1} value={u.reps} onChange={(v) => v != null && set(i, { ...u, reps: Math.round(v) })} aria-label="Group repeats" />
              </label>
              <span className="spacer" />
              {tools(u, i)}
            </div>
            <UnitList units={u.units} onChange={(n) => set(i, { ...u, units: n })} sport={sport} ftp={ftp} clip={clip} setClip={setClip} depth={depth + 1} />
          </div>
        ),
      )}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm" onClick={() => onChange([...units, blockUnit({ reps: 1, steps: [step(10, 65, 75)] })])}>
          + Steady block
        </button>
        <button className="btn sm" onClick={() => onChange([...units, blockUnit({ name: 'Intervals', reps: 4, steps: [step(4, 105, 115), step(3, 50, 55)] })])}>
          + Repeat set
        </button>
        <button className="btn sm" onClick={() => onChange([...units, { kind: 'group', id: uid(), name: 'Set', reps: 3, units: [blockUnit({ reps: 3, steps: [step(4.5, 70, 80), step(0.5, 122, 140)] }), blockUnit({ reps: 1, steps: [step(5, 50, 55, { label: 'Recovery' })] })] }])}>
          + Repeat group
        </button>
        {depth === 0 && (
          <>
            <button className="btn sm" onClick={() => onChange([blockUnit({ name: 'Warmup', reps: 1, steps: [step(10, 50, 72, { ramp: true })] }), ...units])}>
              + Warm-up
            </button>
            <button className="btn sm" onClick={() => onChange([...units, blockUnit({ name: 'Cooldown', reps: 1, steps: [step(10, 45, 55)] })])}>
              + Cool-down
            </button>
          </>
        )}
        {clip?.kind === 'unit' && (
          <button className="btn sm primary" onClick={() => onChange([...units, cloneUnit(clip.unit)])} title="Paste what you copied at the end of this list">
            Paste {unitLabel(clip.unit)}
            {depth > 0 ? ' here' : ''}
          </button>
        )}
      </div>
    </div>
  );
}

/** One block: a few steps, repeated N times. */
function BlockEditor({ block: b, onChange, sport, ftp, clip, setClip, tools }: { block: Block; onChange: (b: Block) => void; sport: Sport; ftp: number; clip: Clip | null; setClip: (c: Clip) => void; tools: React.ReactNode }) {
  const setStep = (si: number, patch: Partial<Step> | null) => onChange({ ...b, steps: patch ? b.steps.map((s, j) => (j === si ? { ...s, ...patch } : s)) : b.steps.filter((_, j) => j !== si) });
  const insertStep = (si: number, s: Step) => onChange({ ...b, steps: [...b.steps.slice(0, si + 1), structuredClone(s), ...b.steps.slice(si + 1)] });
  return (
    <div className={`builder-block ${b.reps > 1 ? 'repeat' : ''}`}>
      <div className="row" style={{ alignItems: 'center', gap: 6 }}>
        <input className="input" style={{ flex: '1 1 140px', maxWidth: 220 }} value={b.name ?? ''} placeholder={b.reps > 1 ? 'Set name' : 'Block name (optional)'} onChange={(e) => onChange({ ...b, name: e.target.value || undefined })} aria-label="Block name" />
        <label className="row tiny" style={{ gap: 4, alignItems: 'center' }}>
          Repeat ×
          <NumberInput style={{ width: 64 }} min={1} max={30} step={1} value={b.reps} onChange={(v) => v != null && onChange({ ...b, reps: Math.round(v) })} aria-label="Repeats" />
        </label>
        <span className="spacer" />
        {tools}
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
              <th><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {b.steps.map((s, si) => (
              <tr key={si}>
                <td>
                  <input className="input" style={{ width: 110 }} value={s.label ?? ''} placeholder={(s.low + s.high) / 2 >= 76 ? 'Work' : 'Easy'} onChange={(e) => setStep(si, { label: e.target.value || undefined })} aria-label="Step label" />
                </td>
                <td>
                  <NumberInput style={{ width: 64 }} min={0} max={600} step={1} value={Math.floor(s.durationSec / 60)} onChange={(v) => v != null && setStep(si, { durationSec: Math.round(v) * 60 + (s.durationSec % 60) })} aria-label="Step minutes" />
                </td>
                <td>
                  <NumberInput style={{ width: 60 }} min={0} max={59} step={5} value={s.durationSec % 60} onChange={(v) => v != null && setStep(si, { durationSec: Math.floor(s.durationSec / 60) * 60 + Math.round(v) })} aria-label="Step seconds" />
                </td>
                <td>
                  <NumberInput style={{ width: 70 }} min={1} max={300} step={1} value={s.low} onChange={(v) => v != null && setStep(si, { low: Math.round(v), high: s.ramp ? s.high : Math.max(s.high, Math.round(v)) })} aria-label="Target from" />
                </td>
                <td>
                  <NumberInput style={{ width: 70 }} min={1} max={300} step={1} value={s.high} onChange={(v) => v != null && setStep(si, { high: Math.round(v) })} aria-label="Target to" />
                </td>
                <td>
                  <input type="checkbox" checked={!!s.ramp} onChange={(e) => setStep(si, { ramp: e.target.checked })} aria-label="Ramp from the first to the second target" />
                </td>
                {sport === 'ride' && (
                  <td>
                    <input className="input" style={{ width: 96 }} value={s.cadence ?? ''} placeholder="e.g. 90-100rpm" onChange={(e) => setStep(si, { cadence: e.target.value || undefined })} aria-label="Cadence" />
                  </td>
                )}
                {sport === 'ride' && (
                  <td className="num muted">
                    {Math.round((s.low * ftp) / 100)}
                    {s.high !== s.low ? `-${Math.round((s.high * ftp) / 100)}` : ''}
                  </td>
                )}
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn sm ghost" onClick={() => insertStep(si, s)} aria-label="Duplicate step" title="Duplicate step">
                    ⧉
                  </button>
                  <button className="btn sm ghost" onClick={() => setClip({ kind: 'step', step: structuredClone(s) })} aria-label="Copy step" title="Copy step">
                    Copy
                  </button>
                  <button className="btn sm ghost" onClick={() => setStep(si, null)} disabled={b.steps.length === 1} aria-label="Delete step">
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm ghost" onClick={() => onChange({ ...b, steps: [...b.steps, step(2, 55)] })}>
          + Step in this block
        </button>
        {clip?.kind === 'step' && (
          <button className="btn sm ghost" onClick={() => onChange({ ...b, steps: [...b.steps, structuredClone(clip.step)] })}>
            Paste step ({fmtStep(clip.step)})
          </button>
        )}
      </div>
    </div>
  );
}

const fmtStep = (s: Step) => `${s.durationSec >= 60 ? `${Math.floor(s.durationSec / 60)}:${String(s.durationSec % 60).padStart(2, '0')}` : `${s.durationSec}s`} @ ${s.low === s.high ? s.low : `${s.low}-${s.high}`}%`;
