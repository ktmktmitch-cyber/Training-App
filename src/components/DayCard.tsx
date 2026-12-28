import { fmtTime, teamEventsOn } from '../engine/teamEvents';
import { TeamEventsDay } from './TeamEventsDay';
import { Fragment, useState } from 'react';
import { dowLong, dowShort, fmtMinutes, fromISO } from '../engine/dates';
import type { AthleteProfile, Block, GroupIntensity, ISODate, PlannedDay, TargetMode } from '../engine/types';
import { parseCoachId, workoutAlternatives } from '../engine/planner';
import { DIFFICULTY_LABEL, type Difficulty, type Progression } from '../engine/progression';
import { paceLabel, type Sport } from '../engine/runswim';
import { ALL_WORKOUTS, WORKOUT_BY_ID, blocksLoad } from '../engine/workouts';
import { isOwnWorkout, OWN_MAX, OWN_MIN } from '../engine/resize';
import { backupFromNotes, newCustomId, type CustomWorkout } from '../engine/custom';
import { describeWorkout, DESCRIBE_VERSION } from '../engine/describe';
import { parseIcuDescription } from '../engine/workoutDoc';
import { useApp } from '../lib/store';
import { Skyline } from './charts';
import { ExportBar } from './ExportBar';
import { MobilityBlock } from './MobilityCard';
import { FuelChip } from './FuelChip';
import { toneOf } from './tone';
import { RaceDayPlan } from './RaceDay';
import { DifficultyChip } from './insights';
import { CATEGORY_LABEL, hrFor, IntensityChip, Seg, watts, NumberInput } from './ui';

function fmtStep(sec: number) {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}:${String(s).padStart(2, '0')}` : `${m} min`;
}

export function StepsTable({ blocks, ftp, profile, mode, sport = 'ride', paceMps }: { blocks: Block[]; ftp: number; profile: AthleteProfile | null; mode: TargetMode; sport?: Sport; paceMps?: number | null }) {
  if (sport !== 'ride') return <PaceSteps blocks={blocks} sport={sport} paceMps={paceMps ?? null} />;
  return (
    <div className="table-wrap">
      <table className="steps">
        <thead>
          <tr>
            <th>Step</th>
            <th className="num">Time</th>
            <th className="num">{mode === 'hr' ? 'HR (bpm)' : '% FTP'}</th>
            <th className="num">{mode === 'hr' ? '% FTP' : 'Watts'}</th>
            {mode === 'power' && <th className="num">HR</th>}
          </tr>
        </thead>
        <tbody>
          {blocks.map((b, bi) => (
            <BlockRows key={bi} b={b} ftp={ftp} profile={profile} mode={mode} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaceSteps({ blocks, sport, paceMps }: { blocks: Block[]; sport: Sport; paceMps: number | null }) {
  return (
    <div className="table-wrap">
      <table className="steps">
        <thead>
          <tr>
            <th>Step</th>
            <th className="num">Time</th>
            <th className="num">% {sport === 'swim' ? 'CSS' : 'threshold pace'}</th>
            <th className="num">Pace</th>
          </tr>
        </thead>
        <tbody>
          {blocks.map((b, bi) => (
            <Fragment key={bi}>
              {(b.reps > 1 || b.name) && (
                <tr className="set-head">
                  <td colSpan={4}>
                    {b.name ?? 'Recover'}
                    {b.reps > 1 ? ` · ${b.reps}×` : ''}
                  </td>
                </tr>
              )}
              {b.steps.map((st, i) => {
                const pct = st.ramp ? `${st.low}→${st.high}%` : st.low === st.high ? `${st.low}%` : `${st.low}-${st.high}%`;
                const pl = (x: number) => paceLabel(x, paceMps, sport)?.replace(/\/.*$/, '') ?? null;
                // faster % = quicker pace, so the high % gives the low time
                const pace = paceMps && st.low > 55 ? (st.low === st.high ? pl(st.low) : `${pl(st.high)}–${pl(st.low)}`) : st.low <= 55 ? 'rest' : 'by feel';
                return (
                  <tr key={i}>
                    <td>{st.label ?? (st.low >= 100 ? 'Hard' : st.low <= 72 ? 'Easy' : 'Steady')}</td>
                    <td className="num">{fmtStep(st.durationSec)}</td>
                    <td className="num">{pct}</td>
                    <td className="num">
                      {pace}
                      {paceMps && st.low > 55 ? <span className="muted">{sport === 'swim' ? '/100m' : '/km'}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockRows({ b, ftp, profile, mode }: { b: Block; ftp: number; profile: AthleteProfile | null; mode: TargetMode }) {
  const head = b.reps > 1 || b.name;
  return (
    <>
      {head && (
        <tr className="set-head">
          <td colSpan={mode === 'power' ? 5 : 4}>
            {b.name ?? 'Recover'}
            {b.reps > 1 ? ` · ${b.reps}×` : ''}
          </td>
        </tr>
      )}
      {b.steps.map((s, i) => {
        const pct = s.ramp ? `${s.low}→${s.high}%` : s.low === s.high ? `${s.low}%` : `${s.low}-${s.high}%`;
        const w = s.ramp ? `${watts(s.low, ftp)}→${watts(s.high, ftp)}` : s.low === s.high ? `${watts(s.low, ftp)}` : `${watts(s.low, ftp)}-${watts(s.high, ftp)}`;
        const hr = hrFor((s.low + s.high) / 2, profile);
        return (
          <tr key={i}>
            <td>
              {s.label ?? (s.low >= 100 ? 'Work' : s.low <= 56 ? 'Easy' : 'Steady')}
              {s.cadence ? <span className="muted"> · {s.cadence}</span> : null}
            </td>
            <td className="num">{fmtStep(s.durationSec)}</td>
            <td className="num">{mode === 'hr' ? (s.durationSec >= 120 ? hr ?? '—' : 'RPE 9') : pct}</td>
            <td className="num">{mode === 'hr' ? pct : w}</td>
            {mode === 'power' && <td className="num muted">{s.durationSec >= 120 ? hr ?? '' : ''}</td>}
          </tr>
        );
      })}
    </>
  );
}

/** Change how long the day's picked workout is. */
function LengthField({ minutes, own, max, onSet }: { minutes: number; own: boolean; max: number; onSet: (min: number) => void }) {
  const [min, setMin] = useState(minutes);
  return (
    <div className="row" style={{ alignItems: 'flex-end' }}>
      <label className="field" style={{ flex: '0 1 130px' }}>
        <span>Length (min)</span>
        <NumberInput min={OWN_MIN} max={max} step={5} value={min} onChange={(v) => v != null && setMin(Math.round(v))} aria-label="Workout length in minutes" />
      </label>
      <button className="btn sm" disabled={min === minutes} onClick={() => onSet(min)}>
        Set length
      </button>
      <span className="tiny muted" style={{ flex: '1 1 200px' }}>
        {own ? 'Shorter trims easy riding first, then intervals. Longer adds easy riding.' : 'The workout is re-made to fit; intervals are only cut when it can’t get shorter any other way.'}
      </span>
    </div>
  );
}

const SPORT_NAME: Record<Sport, string> = { ride: 'Ride', run: 'Run', swim: 'Swim' };

export function DayCard(props: {
  day: PlannedDay;
  ftp: number;
  profile: AthleteProfile | null;
  mode: TargetMode;
  isToday: boolean;
  customized: boolean;
  progression: Progression;
  onSwap: (templateId: string, durationMin: number, level?: number, exact?: boolean) => void;
  /** set the length of the workout you picked for this day */
  onLength?: (minutes: number) => void;
  onRest: () => void;
  onReset: () => void;
  /** restore what your coach scheduled on this day (when you've changed it) */
  onBackToCoach?: () => void;
  /** use the app's own pick instead of a workout on your calendar (e.g. your coach's) */
  onUseRecommended?: () => void;
  onGroup: (g: { name?: string; durationMin: number; intensity: GroupIntensity }) => void;
  groupCfg?: { name?: string; durationMin: number; intensity: GroupIntensity } | null;
  onToast?: (msg: string) => void;
  /** other days of this week you can move this workout to */
  moveTargets?: { date: ISODate; label: string }[];
  onMove?: (to: ISODate) => void;
  /** move this day's strength session to another day */
  onMoveStrength?: (to: ISODate) => void;
  strengthTargets?: { date: ISODate; label: string }[];
  /** you moved your coach's workout from this day to another */
  movedTo?: ISODate | null;
  /** when you'll ride ("HH:MM"), and setting it */
  startTime?: string | null;
  onStartTime?: (t: string | null) => void;
  /** when you'll lift ("HH:MM"), and setting it */
  strengthTime?: string | null;
  onStrengthTime?: (t: string | null) => void;
  /** indoor/outdoor set on this day (null = the week's setting), the week's setting, and changing the day's */
  indoor?: boolean | null;
  weekIndoor?: boolean | null;
  onIndoor?: (v: boolean | null) => void;
}) {
  const { day, ftp, profile, mode, isToday, customized } = props;
  const [open, setOpen] = useState(false);
  const r = day.ride;
  const [swapId, setSwapId] = useState(r?.templateId && !['group', 'race'].includes(r.templateId) ? r.templateId : 'endurance');
  const [swapDur, setSwapDur] = useState(r?.durationMin ?? 60);
  const [grp, setGrp] = useState(() => props.groupCfg ?? { name: '', durationMin: 120, intensity: 'hard' as GroupIntensity });
  const app = useApp();
  const mode2 = app.settings.prefs.sport ?? 'cycling';
  const sportsAllowed: Sport[] = mode2 === 'cycling' ? ['ride'] : mode2 === 'running' ? ['run'] : mode2 === 'run_bike' ? ['ride', 'run'] : ['ride', 'run', 'swim'];
  const paceFor = (sp: Sport) => (sp === 'run' ? (app.settings.prefs.runPaceMps ?? profile?.runThresholdMps ?? null) : sp === 'swim' ? (app.settings.prefs.swimCssMps ?? profile?.swimCssMps ?? null) : null);
  const extras = day.extras ?? [];
  // a team ride that day: your ride is on your calendars at its start unless you pick a time
  const teamTime = teamEventsOn(app.events, day.date).find((t) => t.kind === 'ride' && t.time)?.time ?? null;
  // your coach's workout (on your own calendar) moves to your start time too; another app's workouts keep theirs
  const coachOnCal = app.events.some((e) => e.date === day.date && e.category === 'WORKOUT' && (e.externalId ?? '').startsWith('tacoach-'));
  // The coach's workout for this day, if the rider has replaced it (kept on their calendar as a note)
  const coachEv0 = r?.fixed !== 'calendar' && !day.coachRest ? app.events.find((e) => e.date === day.date && (e.externalId ?? '').startsWith('tacoach-') && !/^tacoach-\d{4}-\d{2}-\d{2}-backup-/.test(e.externalId ?? '')) : undefined;
  const hasRec = r?.fixed === 'calendar' && day.recommended !== undefined;
  const rec = hasRec ? day.recommended : null;
  const off = day.status === 'off';
  // Your coach's workout for this day — also when it reached your plan as a pick (e.g. after switching back to it)
  const coachAny = app.events.find((e) => e.date === day.date && e.category === 'WORKOUT' && (e.externalId ?? '').startsWith('tacoach-'));
  const coachAnyTpl = coachAny ? parseCoachId(coachAny.externalId) : null;
  const cleanCoachName = (n: string) => n.replace(/^Coach’s plan: /, '').replace(/ \(you changed this day\)$/, '');
  const isCoachsPick = !!r && r.fixed === 'pinned' && !!coachAny && (r.name === cleanCoachName(coachAny.name) || (!!coachAnyTpl && coachAnyTpl.templateId === r.templateId && (coachAnyTpl.level == null || coachAnyTpl.level === r.level) && (!coachAny.plannedSec || Math.abs(coachAny.plannedSec / 60 - r.durationMin) <= Math.max(10, coachAny.plannedSec / 60 * 0.15))));
  const fromCoach = !!r?.why[0]?.startsWith('From your coach') || isCoachsPick;
  // what "↺ Recommended" goes back to
  const recName = day.recommended ? `${day.recommended.name} · ${fmtMinutes(day.recommended.durationMin)}` : day.recommended === null ? 'Rest' : null;
  // the coach's workout as an alternative — not when it's what you're already doing
  // already doing your coach's workout (by name): no "back to coach" button
  const onCoachsWorkout = !!r && !!coachEv0 && r.name === cleanCoachName(coachEv0.name);
  const coachEv = isCoachsPick || onCoachsWorkout ? undefined : coachEv0;
  // "↺ Recommended" only when it leads somewhere new: not what you're already doing, and not the same as the coach's workout
  const recSameAsNow = !!r && !!day.recommended && day.recommended.name === r.name && day.recommended.templateId === r.templateId;
  const recSameAsCoach = !!day.recommended && !!coachEv0 && day.recommended.name === cleanCoachName(coachEv0.name);
  // already on the plan's own pick for the day (e.g. after choosing it over your coach's workout): nothing to go back to
  const onPlanPick = !fromCoach && (r ? !r.fixed || !!r.locked : !off && !customized && !day.coachRest);
  const showRec = !recSameAsNow && !recSameAsCoach && !onPlanPick;
  const coachTpl = coachEv ? parseCoachId(coachEv.externalId) : null;
  const [moveTo, setMoveTo] = useState<ISODate>('');
  const [liftTo, setLiftTo] = useState<ISODate>('');
  // "If you can't: …" written for this day: swap to the backup (kept as a one-off workout), and back
  const curCustom = r?.templateId?.startsWith('custom-') ? (app.settings.customWorkouts ?? []).find((c) => c.id === r.templateId) : undefined;
  // the coach's backup note for the day (its own steps) comes first; else the "If you can't" line in the notes
  const backupEv = r && !curCustom?.backupOf ? app.events.find((e) => e.date === day.date && e.category === 'NOTE' && /^tacoach-\d{4}-\d{2}-\d{2}-backup-/.test(e.externalId ?? '')) : undefined;
  const backupEvBlocks = backupEv ? parseIcuDescription(backupEv.description) : null;
  const backup = backupEv && backupEvBlocks?.length ? { name: backupEv.name.replace(/^Backup:\s*/, ''), text: backupEv.description ?? '' } : r && !curCustom?.backupOf ? backupFromNotes(curCustom?.notes ?? r.purpose) : null;
  const backupW = backupEv && backupEvBlocks?.length ? { name: backup!.name, sport: (r?.sport ?? 'ride') as Sport, blocks: backupEvBlocks } : backup ? describeWorkout(backup.text, ftp) : null;
  const useBackup = () => {
    if (!r || !backup || !backupW?.blocks.length) return;
    const c: CustomWorkout = { id: newCustomId(), name: backupW.name, sport: backupW.sport, blocks: backupW.blocks, notes: `Backup for “${r.name}” (if you can’t do it).`, updatedAt: Date.now(), oneOff: true, parsedWith: DESCRIBE_VERSION, ...(curCustom?.coachPlan ? { coachPlan: true } : {}), backupOf: { id: r.fixed === 'calendar' ? null : r.templateId, name: r.name, durationMin: r.durationMin, level: r.level, ...(r.exact ? { exact: true } : {}) } };
    app.updateSettings((s) => ({ ...s, customWorkouts: [...(s.customWorkouts ?? []), c] }));
    props.onSwap(c.id, Math.round(blocksLoad(c.blocks).seconds / 60), 0);
  };
  const mainBack = curCustom?.backupOf;
  const toMain = () => {
    if (!mainBack) return;
    if (mainBack.id) props.onSwap(mainBack.id, mainBack.durationMin, mainBack.level, mainBack.exact);
    else if (props.onBackToCoach) props.onBackToCoach();
    else props.onReset?.();
  };
  const title = r ? r.name : extras[0] ? extras[0].name : day.coachRest ? 'Rest day · from your coach' : off ? 'Unavailable' : 'Rest day';
  const allMin = (r?.durationMin ?? 0) + extras.reduce((a, x) => a + x.durationMin, 0);
  const allTss = (r?.tss ?? 0) + extras.reduce((a, x) => a + x.tss, 0);
  const d = fromISO(day.date);

  return (
    <div className={`day ${r ? '' : 'rest'} tone-${toneOf(r, !!day.strength)}`}>
      <div className="day-head" onClick={() => setOpen((o) => !o)} role="button" aria-expanded={open} tabIndex={0} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen((o) => !o)}>
        <div className={`day-date ${isToday ? 'today' : ''}`}>
          <div className="dow">{dowShort(day.date)}</div>
          <div className="dom">{d.getDate()}</div>
        </div>
        <div className="day-title">
          <div className="name">{title}</div>
          <div className="day-meta">
            {r && <IntensityChip intensity={r.intensity} category={r.category} />}
            {r && r.key && <DifficultyChip difficulty={r.progression?.difficulty} />}
            {day.strength && <span className="chip">🏋 {day.strength.title}{props.strengthTime ? ` · ${fmtTime(props.strengthTime)}` : ''}</span>}
            {r?.fixed === 'group' && <span className="chip">{r.name.startsWith('Team ride: ') ? 'Team ride' : 'Your group ride'}</span>}
            {r?.fixed === 'camp' && <span className="chip camp-chip">⛺ Training camp</span>}
            {r?.fixed === 'pinned' && !r.locked && !fromCoach && <span className="chip">{r.why[0]?.startsWith('Moved here') ? 'Moved' : 'Your pick'}</span>}
            {fromCoach && (
              <span className="chip coach-chip">
                <span className="coach-dot" />
                {isCoachsPick ? 'Coach’s pick' : 'From your coach'}
              </span>
            )}
            {r?.fixed === 'calendar' && !fromCoach && <span className="chip">On your calendar</span>}
            {day.mobility && <span className="chip">Mobility {day.mobility.minutes}′</span>}
            <FuelChip ride={r} />
            {r && (r.sport ?? 'ride') !== 'ride' && <span className="chip">{SPORT_NAME[r.sport!]}</span>}
            {extras.map((x, i) => (
              <span key={i} className="chip">
                {r || i > 0 ? '+ ' : ''}
                {SPORT_NAME[x.sport ?? 'ride']} {fmtMinutes(x.durationMin)}
              </span>
            ))}
          </div>
          {fromCoach && (
            <div className="tiny coach-note">
              Scheduled by your coach{r?.why[0]?.match(/moved it here from (\w+)/) ? ` — you moved it here from ${r.why[0].match(/moved it here from (\w+)/)![1]}` : ''}. You can still make it easier, swap it or move it to another day.
            </div>
          )}
          {props.movedTo && <div className="tiny muted">You moved your coach’s workout to {dowLong(props.movedTo)}.</div>}
          {r && r.blocks.length > 0 && <Skyline blocks={r.blocks} />}
        </div>
        <div className="day-right">
          {r || extras.length ? (
            <>
              <div className="dur num">{fmtMinutes(allMin)}</div>
              {(props.startTime || teamTime) && r && <div className="tiny num">{fmtTime(props.startTime ?? teamTime)}</div>}
              <div className="tiny muted num">{allTss} TSS</div>
            </>
          ) : (
            <div className="tiny muted">{day.strength ? `${day.strength.durationMin} min lift` : '—'}</div>
          )}
        </div>
      </div>
      <TeamEventsDay date={day.date} />
      {open && (
        <div className="day-body">
          {r && (
            <div className="stack">
              <p className="ink2">{r.purpose}</p>
              {r.blocks.length > 0 && (
                <>
                  <Skyline blocks={r.blocks} large ftp={ftp} />
                  <div className="row tiny muted">
                    <span>IF {r.ifactor.toFixed(2)}</span>·<span>{r.tss} TSS</span>
                    {(r.sport ?? 'ride') === 'ride' && (
                      <>
                        ·<span>FTP {ftp} W</span>
                      </>
                    )}
                  </div>
                  <StepsTable blocks={r.blocks} ftp={ftp} profile={profile} mode={mode} sport={r.sport ?? 'ride'} paceMps={paceFor(r.sport ?? 'ride')} />
                </>
              )}
              {r.why.length > 0 && (
                <ul className="why">
                  {r.why.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
              {r.category === 'race' && <RaceDayPlan date={day.date} name={r.name} rideMin={r.durationMin} startTime={props.startTime ?? teamTime ?? null} />}
              {r.fueling && r.category !== 'race' && (
                <div className="callout">
                  <b>Fueling:</b> {r.fueling}
                </div>
              )}
            </div>
          )}
          {((r && (r.fixed !== 'calendar' || coachOnCal) && props.onStartTime) || (day.strength && props.onStrengthTime)) && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                {r && (r.fixed !== 'calendar' || coachOnCal) && props.onStartTime && (
                  <>
                    <label className="field" style={{ flex: '0 1 150px' }}>
                      <span>Ride start time</span>
                      <input className="input" type="time" step={300} value={props.startTime ?? teamTime ?? ''} onChange={(e) => props.onStartTime!(e.target.value || null)} aria-label={`Start time on ${dowLong(day.date)}`} />
                    </label>
                    {props.startTime && (
                      <button className="btn sm ghost" onClick={() => props.onStartTime!(null)}>
                        Clear
                      </button>
                    )}
                  </>
                )}
                {day.strength && props.onStrengthTime && (
                  <>
                    <label className="field" style={{ flex: '0 1 150px' }}>
                      <span>Lift start time</span>
                      <input className="input" type="time" step={300} value={props.strengthTime ?? ''} onChange={(e) => props.onStrengthTime!(e.target.value || null)} aria-label={`Strength start time on ${dowLong(day.date)}`} />
                    </label>
                    {props.strengthTime && (
                      <button className="btn sm ghost" onClick={() => props.onStrengthTime!(null)}>
                        Clear
                      </button>
                    )}
                  </>
                )}
              </div>
              <span className="tiny muted">
                {props.startTime || props.strengthTime
                  ? 'Goes to your intervals.icu calendar and Garmin at that time, and to your phone calendar if you subscribed in Settings.'
                  : teamTime && r
                    ? `Your ride is at the team ride’s start (${fmtTime(teamTime)}) on your calendars — pick another time if you’re riding separately.`
                    : 'Pick when you’ll ride or lift and it lands at that time on your calendars.'}
              </span>
            </div>
          )}
          {props.onIndoor && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                <span className="small" style={{ fontWeight: 600 }}>
                  Riding
                </span>
                <Seg<'either' | 'indoor' | 'outdoor'>
                  value={(props.indoor ?? props.weekIndoor) == null ? 'either' : (props.indoor ?? props.weekIndoor) ? 'indoor' : 'outdoor'}
                  onChange={(v) => {
                    const want = v === 'either' ? null : v === 'indoor';
                    props.onIndoor!(want === (props.weekIndoor ?? null) ? null : want);
                  }}
                  ariaLabel={`Indoor or outdoor on ${dowLong(day.date)}`}
                  options={[
                    { value: 'either', label: 'Either' },
                    { value: 'indoor', label: 'Indoor' },
                    { value: 'outdoor', label: 'Outdoor' },
                  ]}
                />
              </div>
              <span className="tiny muted">
                {(props.indoor ?? props.weekIndoor) == null
                  ? 'Indoor turns easy rides into Zone 2 Intervals and keeps them shorter; outdoor keeps them steady and gives the day more of the week’s time.'
                  : (props.indoor ?? props.weekIndoor)
                    ? 'Indoors: easy riding as Zone 2 Intervals; long rides go to outdoor days. The plan re-balances the week.'
                    : 'Outdoors: steady Zone 2 and a bigger share of the week’s hours. The plan re-balances the week.'}
                {props.indoor != null && props.weekIndoor !== props.indoor ? ' (just this day)' : ''}
              </span>
            </div>
          )}
          {hasRec && !recSameAsCoach && (
            <div className="callout row" style={{ alignItems: 'center' }}>
              <span className="small">
                <b>Plan’s recommendation</b> for this day: {rec ? `${rec.name} · ${fmtMinutes(rec.durationMin)} · ${rec.tss} TSS` : 'rest'}
              </span>
              <span className="spacer" />
              {(props.onUseRecommended || (rec && WORKOUT_BY_ID[rec.templateId])) && (
                // the plan's choice for the day, kept up to date (not frozen as your pick)
                <button className="btn sm" onClick={() => (props.onUseRecommended ? props.onUseRecommended() : rec && props.onSwap(rec.templateId, rec.durationMin, rec.level))}>
                  Use this instead
                </button>
              )}
            </div>
          )}
          {coachEv && !props.movedTo && (
            <div className="callout row" style={{ alignItems: 'center' }}>
              <span className="small">
                <b>Your coach planned:</b> {coachEv.name.replace(/^Coach’s plan: /, '').replace(/ \(you changed this day\)$/, '')}
                {coachEv.plannedSec ? ` · ${fmtMinutes(Math.round(coachEv.plannedSec / 60))}` : ''}
              </span>
              <span className="spacer" />
              <button
                className="btn sm"
                onClick={() => (props.onBackToCoach ? props.onBackToCoach() : coachTpl && props.onSwap(coachTpl.templateId, coachEv.plannedSec ? Math.round(coachEv.plannedSec / 60) : 60, coachTpl.level ?? undefined))}
              >
                Switch back to coach’s workout
              </button>
            </div>
          )}
          {extras.map((x, i) => (
            <div key={i} className="stack extra-session">
              <div className="row" style={{ alignItems: 'baseline' }}>
                <h3 style={{ margin: 0 }}>
                  {SPORT_NAME[x.sport ?? 'ride']} · {x.name}
                </h3>
                <span className="spacer" />
                <span className="chip">
                  {fmtMinutes(x.durationMin)} · {x.tss} TSS
                </span>
              </div>
              <p className="small ink2">{x.purpose}</p>
              {x.blocks.length > 0 && <StepsTable blocks={x.blocks} ftp={ftp} profile={profile} mode={mode} sport={x.sport ?? 'ride'} paceMps={paceFor(x.sport ?? 'ride')} />}
              {x.why.length > 0 && <p className="tiny muted">{x.why.join(' ')}</p>}
              {x.blocks.length > 0 && <ExportBar workout={x} date={day.date} onDone={props.onToast} compact />}
            </div>
          ))}
          {day.notes.length > 0 && (
            <ul className="why">
              {day.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          {day.strength && (
            <div className="lift stack">
              <div className="row">
                <h3>Strength · {day.strength.title}</h3>
                <span className="spacer" />
                <span className="chip">~{day.strength.durationMin} min</span>
              </div>
              <p className="small ink2">{day.strength.focus}</p>
              <div className="table-wrap">
                <table className="steps">
                  <thead>
                    <tr>
                      <th>Exercise</th>
                      <th className="num">Sets × reps</th>
                      <th>Load</th>
                      <th>Rest</th>
                    </tr>
                  </thead>
                  <tbody>
                    {day.strength.exercises.map((e, i) => (
                      <tr key={i}>
                        <td>
                          {e.name}
                          {e.notes ? <div className="tiny muted">{e.notes}</div> : null}
                        </td>
                        <td className="num">
                          {e.sets} × {e.reps}
                        </td>
                        <td>{e.load}</td>
                        <td>{e.rest}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small">
                <b>When:</b> {day.strength.timing}
              </p>
              <ul className="why">
                {day.strength.why.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
              {props.onMoveStrength && (props.strengthTargets?.length ?? 0) > 0 && (
                <div className="row" style={{ alignItems: 'flex-end' }}>
                  <label className="field" style={{ flex: '0 1 200px' }}>
                    <span>Move strength to another day</span>
                    <select className="select" value={liftTo} onChange={(e) => setLiftTo(e.target.value)} aria-label="Move strength to day">
                      <option value="">Pick a day…</option>
                      {props.strengthTargets!.map((t) => (
                        <option key={t.date} value={t.date}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="btn sm" disabled={!liftTo} onClick={() => { props.onMoveStrength!(liftTo); setLiftTo(''); }}>
                    Move strength
                  </button>
                </div>
              )}
            </div>
          )}
          {day.mobility && <MobilityBlock session={day.mobility} />}
          {backupW && backupW.blocks.length > 0 && (
            <div className="stack backup-preview" aria-label="Backup workout">
              <h3>
                Backup if you can’t: {backupW.name} <span className="tiny muted num">· {fmtMinutes(Math.round(blocksLoad(backupW.blocks).seconds / 60))} · {blocksLoad(backupW.blocks).tss} TSS</span>
              </h3>
              <Skyline blocks={backupW.blocks} large ftp={ftp} />
            </div>
          )}

          <div className="divider" />
          {day.coachRest && props.onUseRecommended && (
            <div className="stack">
              <h3>Swap</h3>
              <div className="alts">
                <button className="alt alt-reset" onClick={props.onUseRecommended}>
                  <b>↺ Recommended</b>
                  <span>Train as the plan suggests</span>
                  <span className="muted">Instead of your coach’s rest day — “Coach’s plan” brings the rest day back</span>
                </button>
              </div>
            </div>
          )}
          {(r || customized || coachEv) && (() => {
            const alts = r ? workoutAlternatives(r, props.progression, profile?.weightKg ?? null) : [];
            const coachBtns = (coachEv && props.onBackToCoach && !props.movedTo) || (showRec && (fromCoach || hasRec || coachEv) && props.onUseRecommended);
            const backupBtn = (backup && backupW?.blocks.length) || mainBack;
            return alts.length || customized || coachBtns || backupBtn ? (
              <div className="stack">
                <h3>Swap</h3>
                <div className="alts">
                  {backup && backupW && backupW.blocks.length > 0 && (
                    <button className="alt alt-backup" onClick={useBackup}>
                      <b>⇄ Backup option</b>
                      <span>
                        {backupW.name} · {fmtMinutes(Math.round(blocksLoad(backupW.blocks).seconds / 60))} · {blocksLoad(backupW.blocks).tss} TSS
                      </span>
                      <Skyline blocks={backupW.blocks} />
                      <span className="muted">The “if you can’t” workout written for this day</span>
                    </button>
                  )}
                  {mainBack && !(mainBack.id === null && coachEv && props.onBackToCoach) && (
                    <button className="alt alt-reset" onClick={toMain}>
                      <b>⇄ Main option</b>
                      <span>
                        {mainBack.name} · {fmtMinutes(mainBack.durationMin)}
                      </span>
                      <span className="muted">Back to the day’s main workout — you can swap again any time</span>
                    </button>
                  )}
                  {coachEv && props.onBackToCoach && !props.movedTo && (
                    <button className="alt alt-reset" onClick={props.onBackToCoach}>
                      <b>↺ Coach’s plan</b>
                      <span>Back to {coachEv.name.replace(/^Coach’s plan: /, '').replace(/ \(you changed this day\)$/, '')}</span>
                      <span className="muted">What your coach scheduled for this day</span>
                    </button>
                  )}
                  {showRec && (fromCoach || hasRec || (coachEv && !props.movedTo)) && props.onUseRecommended && (
                    <button className="alt alt-reset" onClick={props.onUseRecommended}>
                      <b>↺ Recommended</b>
                      <span>{recName ?? 'The app’s pick for this day'}</span>
                      <span className="muted">{fromCoach || coachEv ? 'The app’s pick, not your coach’s' : 'Instead of the workout on your calendar'}</span>
                    </button>
                  )}
                  {showRec && customized && !(coachEv && props.onBackToCoach) && !((fromCoach || coachEv) && props.onUseRecommended) && (
                    <button className="alt alt-reset" onClick={props.onReset}>
                      <b>↺ Recommended</b>
                      <span>{recName ?? 'Back to the plan’s pick'}</span>
                      <span className="muted">Undo your changes to this day</span>
                    </button>
                  )}
                  {alts.map((a) => (
                    <button key={a.label} className="alt" onClick={() => props.onSwap(a.templateId, a.durationMin, a.level, a.exact)}>
                      <b>{a.label}</b>
                      <span>
                        {a.workout.name} · {fmtMinutes(a.workout.durationMin)}
                      </span>
                      <span className="muted">
                        {a.workout.progression?.difficulty ? `${DIFFICULTY_LABEL[a.workout.progression.difficulty as Difficulty]} · ` : ''}
                        {a.hint}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null;
          })()}
          {r && r.fixed === 'pinned' && !r.locked && r.category !== 'test' && r.blocks.length > 0 && props.onLength && <LengthField key={r.durationMin} minutes={r.durationMin} own={isOwnWorkout(r.templateId)} max={isOwnWorkout(r.templateId) ? OWN_MAX : (WORKOUT_BY_ID[r.templateId]?.maxMin ?? OWN_MAX)} onSet={props.onLength} />}
          <details className="more" open={day.status === 'group' || undefined}>
            <summary>{day.status === 'group' ? 'Group ride — edit' : 'Group ride this day…'}</summary>
            <div className="setup-extra" style={{ marginTop: 8 }}>
              <label className="field" style={{ flex: '1 1 160px' }}>
                <span>Name (optional)</span>
                <input className="input" placeholder="Saturday shop ride" value={grp.name ?? ''} onChange={(e) => setGrp({ ...grp, name: e.target.value })} />
              </label>
              <label className="field" style={{ flex: '0 1 110px' }}>
                <span>Length</span>
                <select className="select" value={grp.durationMin} onChange={(e) => setGrp({ ...grp, durationMin: Number(e.target.value) })} aria-label="Group ride length">
                  {[45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360].map((m) => (
                    <option key={m} value={m}>
                      {fmtMinutes(m)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <span>Intensity</span>
                <Seg<GroupIntensity>
                  value={grp.intensity}
                  onChange={(v) => setGrp({ ...grp, intensity: v })}
                  ariaLabel="Group ride intensity"
                  options={[
                    { value: 'social', label: 'Social' },
                    { value: 'tempo', label: 'Steady' },
                    { value: 'hard', label: 'Hard' },
                    { value: 'race', label: 'Race pace' },
                  ]}
                />
              </div>
              <button className="btn sm primary" onClick={() => props.onGroup({ ...grp, name: grp.name?.trim() || undefined })}>
                {day.status === 'group' ? 'Update group ride' : 'Add group ride'}
              </button>
            </div>
            <p className="tiny muted" style={{ marginTop: 6 }}>The rest of the week re-plans around it — a hard group ride counts as a quality day.</p>
          </details>
          <details className="more">
            <summary>Pick any workout…</summary>
          <div className="setup-extra" style={{ marginTop: 8 }}>
            <label className="field">
              <span>Swap workout</span>
              <select className="select" value={swapId} onChange={(e) => setSwapId(e.target.value)}>
                {(['recovery', 'endurance', 'tempo', 'sweetspot', 'threshold', 'vo2max', 'anaerobic', 'sprint', 'race_sim', 'durability', 'openers', 'test'] as const).map((cat) => {
                  const ws = ALL_WORKOUTS.filter((w) => w.category === cat && sportsAllowed.includes(w.sport ?? 'ride'));
                  return ws.length ? (
                    <optgroup key={cat} label={CATEGORY_LABEL[cat]}>
                      {ws.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </label>
            <label className="field" style={{ flex: '0 1 110px' }}>
              <span>Minutes</span>
              <NumberInput min={20} max={420} step={5} value={swapDur} onChange={(v) => v != null && setSwapDur(v)} aria-label="Workout minutes" />
            </label>
            <button className="btn sm" onClick={() => props.onSwap(swapId, swapDur, undefined, true)}>
              Use this
            </button>
          </div>
          </details>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <button className="btn sm ghost" onClick={props.onRest}>
              Can’t train
            </button>
            {r && WORKOUT_BY_ID[r.templateId] && props.onMove && (props.moveTargets?.length ?? 0) > 0 && (
              <>
                <span className="spacer" />
                <label className="field" style={{ flex: '0 1 170px' }}>
                  <span>Move to another day</span>
                  <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move to day">
                    <option value="">Pick a day…</option>
                    {props.moveTargets!.map((t) => (
                      <option key={t.date} value={t.date}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn sm" disabled={!moveTo} onClick={() => { props.onMove!(moveTo); setMoveTo(''); }}>
                  Move
                </button>
              </>
            )}
          </div>
          {r && r.blocks.length > 0 && <ExportBar workout={r} date={day.date} onDone={props.onToast} />}
        </div>
      )}
    </div>
  );
}
