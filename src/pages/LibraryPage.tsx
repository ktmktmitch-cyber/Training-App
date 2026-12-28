import { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, fmtLong, fmtMinutes } from '../engine/dates';
import { instantiate, levelForTarget } from '../engine/planner';
import { DIFFICULTY_DESC, DIFFICULTY_LABEL, PROG_LABEL, progressionCapable, TEMPLATE_ZONE, type Difficulty } from '../engine/progression';
import { lthrZones, type ExportMode, type ExportTargets } from '../engine/targets';
import type { WorkoutCategory } from '../engine/types';
import { ALL_WORKOUTS, WORKOUT_BY_ID, type WorkoutTemplate } from '../engine/workouts';
import { formatPace, type Sport } from '../engine/runswim';
import { Skyline } from '../components/charts';
import { StepsTable } from '../components/DayCard';
import { ExportBar } from '../components/ExportBar';
import { TeamSend } from '../components/TeamSend';
import { setDragData, WeekDropStrip, type DragWorkout } from '../components/WeekDropStrip';
import { DifficultyChip } from '../components/insights';
import { CATEGORY_LABEL, IntensityChip, Seg, useToast, NumberInput } from '../components/ui';
import { useApp } from '../lib/store';
import { WorkoutBuilder } from '../components/WorkoutBuilder';
import { CUSTOM_PREFIX, newCustomId, type CustomWorkout } from '../engine/custom';
import { DESCRIBE_VERSION, describeWorkout, type Described } from '../engine/describe';
import { atLength, isOwnWorkout, OWN_MAX, OWN_MIN } from '../engine/resize';
import { looksLikeWeek } from '../engine/describeWeek';
import { WeekFromText } from '../components/WeekFromText';

const CATS: WorkoutCategory[] = ['recovery', 'endurance', 'tempo', 'sweetspot', 'threshold', 'vo2max', 'anaerobic', 'sprint', 'race_sim', 'durability', 'openers', 'test'];
const TAG_LABEL: Record<string, string> = { custom: 'Yours', indoor: 'Indoor', outdoor: 'Outdoor', climbing: 'Climbing', race: 'Race-specific', evidence: 'Research-backed', classic: 'Classic', test: 'Test' };

function previewDuration(t: WorkoutTemplate) {
  return Math.max(t.minMin, Math.min(t.maxMin, t.minMin >= 120 ? t.minMin : 75));
}

export function LibraryPage() {
  const app = useApp();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<WorkoutCategory | 'all'>('all');
  const mode = app.settings.prefs.sport ?? 'cycling';
  const [sport, setSport] = useState<Sport>(mode === 'running' ? 'run' : 'ride');
  const [tag, setTag] = useState<string>('all');
  const [maxMin, setMaxMin] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  /** a length already set for the workout being opened (from a week's text) */
  const [selMin, setSelMin] = useState<number | null>(null);
  const [armed, setArmed] = useState<DragWorkout | null>(null);
  const [toast, showToast] = useToast();
  const detailRef = useRef<HTMLDivElement>(null);
  const allCustoms = app.settings.customWorkouts;
  const customs = useMemo(() => allCustoms?.filter((c) => !c.oneOff), [allCustoms]);
  const [descResult, setDescResult] = useState<Described | null>(null);
  /** Describe → a one-off workout that opens like any library workout (not added to your library list). */
  const [weekText, setWeekText] = useState<string | null>(null);
  const createFromDescription = () => {
    if (isWeek) {
      setDescResult(null);
      setWeekText(desc);
      setSel(null);
      return;
    }
    const d = describeWorkout(desc, app.ftp);
    setDescResult(d);
    if (!d.blocks.length) return;
    const w: CustomWorkout = { id: newCustomId(), name: d.name, sport: d.sport, blocks: d.blocks, notes: desc.trim(), updatedAt: Date.now(), oneOff: true, parsedWith: DESCRIBE_VERSION };
    app.updateSettings((s) => ({ ...s, customWorkouts: [...(s.customWorkouts ?? []), w] }));
    setSport(d.sport);
    setBuilding(null);
    setTimeout(() => open(w.id), 0);
  };
  const [building, setBuilding] = useState<CustomWorkout | 'new' | null>(null);
  const [desc, setDesc] = useState('');
  const isWeek = looksLikeWeek(desc);
  const [fromDesc, setFromDesc] = useState<string | undefined>(undefined);
  const startBuild = (text?: string) => {
    setSel(null);
    setFromDesc(text?.trim() || undefined);
    setBuilding('new');
    setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const list = useMemo(
    () =>
      ALL_WORKOUTS.filter((t) => (t.sport ?? 'ride') === sport && (cat === 'all' || t.category === cat) && (tag === 'all' || t.tags?.includes(tag)) && (!maxMin || t.minMin <= maxMin) && (!q || `${t.name} ${t.purpose}`.toLowerCase().includes(q.toLowerCase()))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cat, tag, maxMin, q, sport, allCustoms],
  );
  const previews = useMemo(
    () =>
      Object.fromEntries(
        ALL_WORKOUTS.map((t) => {
          const lvl = Math.floor((t.levels - 1) / 2);
          return [t.id, instantiate(t, previewDuration(t), lvl, null, undefined, [])];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allCustoms],
  );

  const open = (id: string, minutes: number | null = null) => {
    setSel(id);
    setSelMin(minutes);
    setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <>
      <div className="row">
        <h1>Workout library</h1>
        <span className="chip">{ALL_WORKOUTS.length} workouts</span>
        <span className="spacer" />
        <button className="btn primary" onClick={() => startBuild()}>
          + Make your own
        </button>
      </div>
      <p className="small ink2" style={{ marginTop: -8 }}>
        Pick any session, set the level and duration, then add it to your plan on any day or send it straight to intervals.icu / Garmin / Zwift.
      </p>

      <WeekDropStrip armed={sel ? armed : null} onPlaced={showToast} />
      {toast}
      {!building && (
        <div className="card stack make-own" aria-label="Make your own workout">
          <div className="row" style={{ alignItems: 'baseline' }}>
            <h2 className="as-h3" style={{ margin: 0 }}>Make your own workout</h2>
            <span className="tiny muted">Describe one workout — or paste a whole week (Mon- …, Tues- …) — in your own words, or build it step by step.</span>
          </div>
          <textarea
            className="input"
            rows={2}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && desc.trim()) createFromDescription();
            }}
            placeholder="e.g. 15 min warm up, 5x4min at 110% with 3 min rest, 10 min cool down — or “90 min zone 2 with 6x10s sprints”, “3x15 sweet spot”. Paste a whole week (Mon- Rest, Tues- 6x4 …) to build every day."
            aria-label="Describe your workout"
          />
          <div className="row" style={{ gap: 6 }}>
            <button className="btn primary sm" disabled={!desc.trim()} onClick={createFromDescription}>
              {isWeek ? 'Build the week' : 'Create from description'}
            </button>
            <button className="btn sm" onClick={() => startBuild()}>
              Build step by step
            </button>
          </div>
          {descResult && descResult.blocks.length === 0 && <p className="tiny warn-text">Couldn’t find a workout in that — try something like “3x10 min at 95% with 5 min easy”.</p>}
        </div>
      )}
      {weekText && !building && (
        <WeekFromText
          key={weekText}
          text={weekText}
          onClose={() => setWeekText(null)}
          onOpen={(c, minutes) => {
            app.updateSettings((s) => ({ ...s, customWorkouts: [...(s.customWorkouts ?? []), c] }));
            setSport(c.sport);
            setTimeout(() => open(c.id, minutes), 0);
          }}
        />
      )}
      <div ref={detailRef}>
        {building ? (
          <WorkoutBuilder
            key={building === 'new' ? `new-${fromDesc ?? ''}` : building.id}
            initial={building === 'new' ? undefined : building}
            description={building === 'new' ? fromDesc : undefined}
            onDone={(saved) => {
              setBuilding(null);
              setFromDesc(undefined);
              if (saved) {
                if (!saved.oneOff) {
                  setDesc('');
                  showToast(`Saved “${saved.name}” — pick a day below to add it to your plan. It’s also in the library under “Yours”.`);
                }
                setSport(saved.sport);
                setTimeout(() => open(saved.id), 0);
              } else setSel(null);
            }}
          />
        ) : (
          sel &&
          WORKOUT_BY_ID[sel] && (
            <>
            {(() => {
              const one = allCustoms?.find((c) => c.id === sel && c.oneOff);
              if (!one) return null;
              const d = descResult && one.notes === desc.trim() ? descResult : null;
              return (
                <div className="card stack oneoff-note" role="status" style={{ gap: 4 }}>
                  <span className="small">
                    <b>Made from your description.</b> Set its length, then add it to a day or send it to teammates below, just like any library workout — it isn’t added to your library.
                  </span>
                  {d && d.assumed.length > 0 && <span className="tiny ink2"><b>Assumed:</b> {d.assumed.join(' · ')}</span>}
                  {d && d.skipped.length > 0 && <span className="tiny warn-text"><b>Didn’t understand:</b> {d.skipped.map((x) => `“${x}”`).join(', ')}</span>}
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn sm primary" onClick={() => {
                      // carry over a length you've set, so you edit the workout you see
                      const fit = armed?.id === one.id && armed.exact ? atLength(WORKOUT_BY_ID[one.id], armed.durationMin).build(armed.durationMin, 0) : null;
                      setBuilding(fit ? { ...one, ...fit, tree: undefined } : one);
                    }}>Edit it step by step</button>
                    <button
                      className="btn sm ghost"
                      onClick={() => {
                        app.updateSettings((s) => ({ ...s, customWorkouts: (s.customWorkouts ?? []).map((c) => (c.id === one.id ? { ...c, oneOff: false, updatedAt: Date.now() } : c)) }));
                        showToast(`“${one.name}” saved to your library under “Yours”.`);
                      }}
                    >
                      Also save to my library
                    </button>
                  </div>
                </div>
              );
            })()}
            <WorkoutDetail
              key={sel}
              t={WORKOUT_BY_ID[sel]}
              minutes={selMin}
              onClose={() => {
                setSel(null);
                setArmed(null);
              }}
              onSettings={setArmed}
              onEdit={sel.startsWith(CUSTOM_PREFIX) ? () => setBuilding((allCustoms ?? []).find((c) => c.id === sel) ?? null) : undefined}
            />
            </>
          )
        )}
      </div>
      {(customs?.length ?? 0) > 0 && tag !== 'custom' && (
        <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { setTag('custom'); setCat('all'); }}>
          Show your {customs!.length} workout{customs!.length === 1 ? '' : 's'}
        </button>
      )}

      <div className="card stack">
        <Seg<Sport>
          value={sport}
          onChange={(v) => { setSport(v); setCat('all'); setSel(null); }}
          ariaLabel="Sport"
          options={[
            { value: 'ride', label: `Ride (${ALL_WORKOUTS.filter((t) => (t.sport ?? 'ride') === 'ride').length})` },
            { value: 'run', label: `Run (${ALL_WORKOUTS.filter((t) => t.sport === 'run').length})` },
            { value: 'swim', label: `Swim (${ALL_WORKOUTS.filter((t) => t.sport === 'swim').length})` },
          ]}
        />
        <div className="row">
          <input className="input" style={{ flex: '1 1 200px' }} placeholder="Search (e.g. 30/15, climb, threshold)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search workouts" />
          <select className="select" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag">
            <option value="all">All types</option>
            {Object.entries(TAG_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select className="select" value={maxMin} onChange={(e) => setMaxMin(Number(e.target.value))} aria-label="Maximum time">
            <option value={0}>Any length</option>
            {[45, 60, 75, 90, 120, 180].map((m) => (
              <option key={m} value={m}>
                ≤ {fmtMinutes(m)} minimum
              </option>
            ))}
          </select>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {(['all', ...CATS.filter((c) => ALL_WORKOUTS.some((t) => (t.sport ?? 'ride') === sport && t.category === c))] as const).map((c) => (
            <button key={c} className={`chip chip-btn ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>
              {c === 'all' ? 'All' : CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      </div>

      <div className="lib-grid">
        {list.map((t) => {
          const p = previews[t.id];
          return (
            <button
              key={t.id}
              className={`lib-card ${sel === t.id ? 'on' : ''}`}
              onClick={() => open(t.id)}
              draggable
              onDragStart={(e) => setDragData(e, { id: t.id, durationMin: previewDuration(t), level: Math.floor((t.levels - 1) / 2) })}
              title="Click to open · drag onto a day above to add it to your plan"
            >
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                <b>{t.name}</b>
                <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>
                  {t.levels > 1 ? `${t.levels} levels` : ''}
                </span>
              </div>
              <IntensityChip intensity={t.intensity} category={t.category} />
              {p.blocks.length > 0 && <Skyline blocks={p.blocks} />}
              <span className="tiny muted">from {fmtMinutes(t.minMin)}{t.tags?.length ? ` · ${t.tags.map((x) => TAG_LABEL[x]).filter(Boolean).join(' · ')}` : ''}</span>
              <span className="lib-purpose">{t.purpose}</span>
            </button>
          );
        })}
        {!list.length && <p className="muted">No workouts match those filters.</p>}
      </div>
      {app.data.source === 'none' && null}
    </>
  );
}

function WorkoutDetail({ t: base, minutes, onClose, onSettings, onEdit }: { t: WorkoutTemplate; minutes?: number | null; onClose: () => void; onSettings: (w: DragWorkout) => void; onEdit?: () => void }) {
  const app = useApp();
  const [toast, showToast] = useToast();
  // your own workout has the length you wrote; set another one here and it's fitted to it
  const own = isOwnWorkout(base.id);
  const [duration, setDuration] = useState(own && minutes ? minutes : previewDuration(base));
  const exact = own && duration !== base.minMin;
  const t = useMemo(() => (exact ? atLength(base, duration) : base), [base, exact, duration]);
  const zone = TEMPLATE_ZONE[t.id];
  const pl = zone && zone !== 'endurance' && progressionCapable(t) && app.progression[zone]?.source === 'history' ? app.progression[zone].level : null;
  const [level, setLevel] = useState(() => (pl != null ? levelForTarget(t, previewDuration(t), pl + 0.5) : Math.floor((t.levels - 1) / 2)));
  const days = Array.from({ length: 21 }, (_, i) => addDays(app.asOf, i));
  const [date, setDate] = useState(addDays(app.asOf, 1));
  const w = useMemo(() => instantiate(t, duration, level, app.profile?.weightKg ?? null, app.progression, []), [t, duration, level, app.profile, app.progression]);
  const scheduledHere = app.scheduled[date];
  useEffect(() => onSettings({ id: t.id, durationMin: duration, level, ...(exact ? { exact } : {}) }), [t.id, duration, level, exact, onSettings]);
  // Targets: preview and export the workout against any FTP / threshold HR (default: power, your eFTP)
  const [tMode, setTMode] = useState<ExportMode>('power');
  const [ftpIn, setFtpIn] = useState(String(app.exportDefaults.ftp));
  const [lthrIn, setLthrIn] = useState(app.exportDefaults.lthr ? String(app.exportDefaults.lthr) : '');
  const ftpUse = Number(ftpIn) >= 50 && Number(ftpIn) <= 700 ? Math.round(Number(ftpIn)) : app.exportDefaults.ftp;
  const lthrUse = Number(lthrIn) >= 100 && Number(lthrIn) <= 220 ? Math.round(Number(lthrIn)) : app.exportDefaults.lthr;
  const viewProfile = useMemo(() => (app.profile && lthrUse ? { ...app.profile, hrZones: lthrZones(lthrUse) } : app.profile ?? (lthrUse ? { id: 'x', name: '', ftp: ftpUse, eftp: null, lthr: lthrUse, maxHr: null, restingHr: null, weightKg: null, powerZones: [], hrZones: lthrZones(lthrUse) } : null)), [app.profile, lthrUse, ftpUse]);
  const libTargets: ExportTargets = { mode: tMode, ftp: ftpUse, lthr: lthrUse ?? null };
  const tSport: Sport = t.sport ?? 'ride';
  const paceMps = tSport === 'run' ? (app.settings.prefs.runPaceMps ?? app.profile?.runThresholdMps ?? null) : tSport === 'swim' ? (app.settings.prefs.swimCssMps ?? app.profile?.swimCssMps ?? null) : null;

  return (
    <div className="card stack-lg hero">
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="stack" style={{ gap: 4, flex: 1, minWidth: 0 }}>
          <span className="tiny muted" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            {CATEGORY_LABEL[t.category]}
          </span>
          <h2 className="hero-title">{w.name}</h2>
          <div className="day-meta">
            <IntensityChip intensity={t.intensity} category={t.category} />
            {w.progression?.difficulty && <DifficultyChip difficulty={w.progression.difficulty} level={w.progression.workoutLevel} />}
            {pl != null && zone && <span className="chip">Your {PROG_LABEL[zone]} level {pl.toFixed(1)}</span>}
          </div>
          {w.progression?.difficulty && w.progression.athleteLevel != null && <span className="tiny ink2">{DIFFICULTY_DESC[w.progression.difficulty as Difficulty]}</span>}
        </div>
        <span className="chip drag-handle" draggable onDragStart={(e) => setDragData(e, { id: t.id, durationMin: duration, level, ...(exact ? { exact } : {}) })} title="Drag onto a day in the strip above">
          ⠿ Drag to a day
        </span>
        {onEdit && (
          <button className="btn sm" onClick={onEdit}>
            Edit
          </button>
        )}
        <button className="btn sm ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <p className="small ink2">{t.purpose}</p>
      {t.science && <p className="tiny muted">{t.science}</p>}

      <div className="grid-2">
        {t.levels > 1 && (
          <label className="field">
            <span>
              Level {level + 1} / {t.levels}
              {w.progression?.difficulty ? ` · ${DIFFICULTY_LABEL[w.progression.difficulty as Difficulty]} for you` : ''}
            </span>
            <input type="range" min={0} max={t.levels - 1} value={level} onChange={(e) => setLevel(Number(e.target.value))} />
          </label>
        )}
        <label className="field">
          <span>{own ? `Length (min) · ${fmtMinutes(base.minMin)} as written` : `Duration (min) · ${fmtMinutes(w.durationMin)} as built`}</span>
          <NumberInput min={own ? Math.min(OWN_MIN, base.minMin) : t.minMin} max={own ? Math.max(OWN_MAX, base.minMin) : t.maxMin} step={5} value={duration} onChange={(v) => v != null && setDuration(own ? Math.round(v) : v)} aria-label="Workout minutes" />
        </label>
        {own && (
          <div className="stack" style={{ gap: 6, alignItems: 'flex-start' }}>
            <span className="tiny muted">Shorter trims easy riding first, then intervals. Longer adds easy riding.</span>
            {exact && (
              <button className="btn sm ghost" onClick={() => setDuration(base.minMin)}>
                Back to {fmtMinutes(base.minMin)}
              </button>
            )}
          </div>
        )}
      </div>

      {tSport !== 'ride' ? (
        <p className="tiny muted">
          Targets are % of your threshold {tSport === 'swim' ? 'swim pace (CSS)' : 'run pace'}
          {paceMps ? ` (${formatPace(paceMps, tSport)}${tSport === 'swim' ? '/100 m' : '/km'})` : ' — set it in Settings → Your sport to see paces'}.
        </p>
      ) : (
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <label className="field">
          <span>Targets</span>
          <Seg<ExportMode>
            value={tMode}
            onChange={setTMode}
            ariaLabel="Workout targets"
            options={[
              { value: 'power', label: 'Power' },
              { value: 'hr', label: 'Heart rate' },
            ]}
          />
        </label>
        {tMode === 'power' ? (
          <label className="field">
            <span>FTP (W){app.profile?.eftp ? ` · eFTP ${Math.round(app.profile.eftp)}` : ''}</span>
            <input className="input num" style={{ width: 110 }} type="number" min={50} max={700} value={ftpIn} onChange={(e) => setFtpIn(e.target.value)} aria-label="FTP for this workout" />
          </label>
        ) : (
          <label className="field">
            <span>Threshold HR (bpm)</span>
            <input className="input num" style={{ width: 110 }} type="number" min={100} max={220} value={lthrIn} placeholder="e.g. 170" onChange={(e) => setLthrIn(e.target.value)} aria-label="Threshold HR for this workout" />
          </label>
        )}
        <span className="tiny muted" style={{ flex: '1 1 200px' }}>
          {tMode === 'power' ? `Watts below are for ${ftpUse} W.` : lthrUse ? `bpm below are for a threshold HR of ${lthrUse}. Efforts under 2 min are by feel.` : 'Enter your threshold HR to see bpm targets.'}
        </span>
      </div>
      )}
      {w.blocks.length > 0 && <Skyline blocks={w.blocks} large ftp={ftpUse} />}
      <div className="hero-stats">
        <div>
          <b className="num">{fmtMinutes(w.durationMin)}</b>
          <span>Duration</span>
        </div>
        <div>
          <b className="num">{w.tss}</b>
          <span>TSS</span>
        </div>
        <div>
          <b className="num">{w.ifactor.toFixed(2)}</b>
          <span>IF</span>
        </div>
        <div>
          <b className="num">{w.progression ? w.progression.workoutLevel.toFixed(1) : '—'}</b>
          <span>Workout level</span>
        </div>
      </div>
      <details className="more" open>
        <summary>Steps & targets</summary>
        <div style={{ marginTop: 8 }}>
          <StepsTable blocks={w.blocks} ftp={ftpUse} profile={viewProfile} mode={tMode} sport={tSport} paceMps={paceMps} />
        </div>
      </details>
      <p className="small">
        <b>Fueling:</b> {w.fueling}
      </p>

      <div className="divider" style={{ margin: 0 }} />
      <div className="row">
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>Date</span>
          <select className="select" value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {fmtLong(d)}
                {d === app.asOf ? ' (today)' : ''}
                {app.scheduled[d] ? ` — has ${WORKOUT_BY_ID[app.scheduled[d].workoutId]?.name ?? 'a workout'}` : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn"
          style={{ alignSelf: 'flex-end' }}
          onClick={() => {
            app.schedule(date, { workoutId: t.id, durationMin: duration, level, ...(exact ? { exact } : {}) });
            showToast(`Added ${w.name} to your plan on ${fmtLong(date)} — the rest of that week re-plans around it.`);
          }}
        >
          {scheduledHere ? 'Replace in plan' : 'Add to my plan'}
        </button>
      </div>
      <ExportBar workout={w} date={date} onDone={showToast} defaults={tSport === 'ride' ? libTargets : undefined} />
      <TeamSend t={t} durationMin={duration} level={level} />
      <p className="tiny muted">
        <b>Garmin:</b> “Send to intervals.icu” lands on your Garmin calendar automatically if Garmin upload is on in intervals.icu. The .FIT file can also be copied to <code>Garmin/NewFiles</code> on your Edge or watch over USB. Zwift uses .zwo; most other indoor apps import .MRC.
      </p>
      {toast}
    </div>
  );
}
