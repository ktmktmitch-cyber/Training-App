import { useMemo, useState } from 'react';
import { customTemplate, newCustomId, type CustomWorkout } from '../engine/custom';
import { addDays, fmtLong, fmtMinutes, mondayOf } from '../engine/dates';
import { DESCRIBE_VERSION, type Described } from '../engine/describe';
import { DAY_NAMES, describeWeek, type WeekDay } from '../engine/describeWeek';
import type { ExportMode } from '../engine/targets';
import type { TeamRider } from '../engine/team';
import type { ISODate } from '../engine/types';
import { blocksLoad } from '../engine/workouts';
import { sendRestToRiders, sendToRiders, type SendResult } from '../lib/coach';
import { useApp } from '../lib/store';
import { useTeam } from '../lib/team';
import { Skyline } from './charts';
import { BlocksDifficulty } from './insights';
import { Seg } from './ui';

/** "If you can't: 4×6 min Z4 (4x6 mins z4, 4 mins rest)" — a day's fallback, for the workout's notes. */
const altNote = (d: WeekDay) => (d.alt ? `If you can’t: ${d.alt.workout ? `${d.alt.workout.name} (${d.alt.text})` : d.alt.text}` : '');
const toCustom = (d: Described, notes: string): CustomWorkout => ({ id: newCustomId(), name: d.name, sport: d.sport, blocks: d.blocks, notes: notes.trim(), updatedAt: Date.now(), oneOff: true, parsedWith: DESCRIBE_VERSION });

/** Match written names ("Kyle", "Tin") to team riders by first name or full name. */
export function matchRiders(names: string[], riders: TeamRider[]): { ids: string[]; unmatched: string[] } {
  const ids: string[] = [];
  const unmatched: string[] = [];
  for (const n of names) {
    const k = n.toLowerCase();
    const hit = riders.filter((r) => {
      const full = r.rider.toLowerCase();
      return full === k || full.split(/\s+/)[0] === k || full.split(/\s+/).includes(k);
    });
    if (hit.length) ids.push(...hit.map((r) => r.id));
    else unmatched.push(n);
  }
  return { ids: [...new Set(ids)], unmatched };
}

function WorkoutLine({ w, onOpen }: { w: Described; onOpen?: () => void }) {
  const load = blocksLoad(w.blocks);
  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
        <b>{w.name}</b>
        <span className="small">{fmtMinutes(Math.round(load.seconds / 60))}</span>
        <span className="tiny muted">{load.tss} TSS · IF {load.ifactor.toFixed(2)}</span>
        {onOpen && (
          <button className="btn sm ghost" onClick={onOpen}>
            Open
          </button>
        )}
      </div>
      <Skyline blocks={w.blocks} />
      <BlocksDifficulty blocks={w.blocks} sport={w.sport} />
      {w.assumed.length > 0 && <span className="tiny ink2">Assumed: {w.assumed.join(' · ')}</span>}
      {w.skipped.length > 0 && <span className="tiny warn-text">Didn’t understand: {w.skipped.map((x) => `“${x}”`).join(', ')}</span>}
    </div>
  );
}

/** A whole week written as text: check each day, put it on your plan, or (coach) send each day to riders. */
export function WeekFromText({ text, onOpen, onClose }: { text: string; onOpen: (c: CustomWorkout) => void; onClose: () => void }) {
  const app = useApp();
  const team = useTeam();
  const week = useMemo(() => describeWeek(text, app.ftp), [text, app.ftp]);
  const thisMon = mondayOf(app.asOf);
  const mondays = [thisMon, addDays(thisMon, 7), addDays(thisMon, 14)];
  const [monday, setMonday] = useState<ISODate>(() => (app.asOf === thisMon ? thisMon : addDays(thisMon, 7)));
  const dateOf = (d: WeekDay) => addDays(monday, d.dow);
  const past = (d: WeekDay) => dateOf(d) < app.asOf;
  const [toast, setToast] = useState<string | null>(null);

  // coach
  const riders = (team.team?.riders ?? []).filter((r) => r.state === 'ok');
  const coach = team.source === 'url' && app.canPush && (!app.account || app.account.role === 'coach') && riders.length > 0;
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const sel = picked ?? new Set(riders.map((r) => r.id));
  const variantKey = (d: WeekDay, k: number) => `${d.dow}-${k}`;
  const [varPicks, setVarPicks] = useState<Record<string, string[]>>({});
  const variantRiders = (d: WeekDay, k: number) => varPicks[variantKey(d, k)] ?? matchRiders(d.variants[k].names, riders).ids;
  const [mode, setMode] = useState<ExportMode>('power');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<{ day: string; name: string; res: SendResult[] }[] | null>(null);

  const usable = week.days.filter((d) => !past(d));
  const addToPlan = () => {
    const made: CustomWorkout[] = [];
    let n = 0;
    let rests = 0;
    const wk = app.calWeek(monday);
    const days = { ...wk.days };
    for (const d of usable) {
      const date = dateOf(d);
      if (d.rest) {
        days[date] = { ...(days[date] ?? { maxMinutes: null }), status: 'off', pinned: undefined, group: undefined, restNote: true };
        app.schedule(date, null);
        rests++;
      } else if (d.workout) {
        const c = { ...toCustom(d.workout, [d.text, altNote(d)].filter(Boolean).join('\n')), ...(coach ? { coachPlan: true } : {}) };
        made.push(c);
        if (days[date]?.status === 'off') days[date] = { ...days[date], status: 'available', restNote: undefined };
        app.schedule(date, { workoutId: c.id, durationMin: Math.round(blocksLoad(c.blocks).seconds / 60), level: 0 });
        n++;
      }
    }
    app.updateSettings((s) => ({ ...s, customWorkouts: [...(s.customWorkouts ?? []), ...made] }));
    app.setWeek({ ...wk, days });
    setToast(`Added ${n} workout${n === 1 ? '' : 's'}${rests ? ` and ${rests} rest day${rests === 1 ? '' : 's'}` : ''} to your plan for the week of ${fmtLong(monday)} — they go to intervals.icu / Garmin like the rest of your plan.`);
  };

  const sendWeek = async () => {
    setResults(null);
    const out: { day: string; name: string; res: SendResult[] }[] = [];
    for (const d of usable) {
      const date = dateOf(d);
      const inVariants = new Set(d.variants.flatMap((_, k) => variantRiders(d, k)));
      if (d.rest) {
        const who = riders.filter((r) => sel.has(r.id));
        if (!who.length) continue;
        setBusy(`${DAY_NAMES[d.dow]}: rest day`);
        const res = await sendRestToRiders(app.getConnection(), who, date, note);
        out.push({ day: `${DAY_NAMES[d.dow]} ${fmtLong(date)}`, name: 'Rest day', res });
        continue;
      }
      const jobs: { name: string; w: Described; who: TeamRider[]; text: string; alt?: string; backup?: { name: string; text: string; blocks: Described['blocks'] } }[] = [];
      // a backup that reads as a workout goes as its own note with steps; otherwise its text goes in the coach note
      const backup = d.alt?.workout ? { name: d.alt.workout.name, text: d.alt.text, blocks: d.alt.workout.blocks } : undefined;
      if (d.workout) jobs.push({ name: d.workout.name, w: d.workout, text: d.text, alt: backup ? undefined : altNote(d), backup, who: riders.filter((r) => sel.has(r.id) && !inVariants.has(r.id)) });
      d.variants.forEach((v, k) => jobs.push({ name: `${v.workout.name} (${v.names.join(', ')})`, w: v.workout, text: v.text, who: riders.filter((r) => variantRiders(d, k).includes(r.id) && sel.has(r.id)) }));
      for (const j of jobs) {
        if (!j.who.length) continue;
        // a version for named riders says so in its name, so it can't be mistaken for the main workout
        const t = customTemplate({ ...toCustom(j.w, j.text), name: j.name });
        setBusy(`${DAY_NAMES[d.dow]}: ${j.name}`);
        const res = await sendToRiders(app.getConnection(), j.who, t, t.minMin, 0, date, mode, [note.trim(), j.alt].filter(Boolean).join('\n'), undefined, true, j.backup);
        out.push({ day: `${DAY_NAMES[d.dow]} ${fmtLong(date)}`, name: j.name, res });
      }
    }
    setBusy(null);
    setResults(out);
    if (out.some((o) => o.res.some((x) => x.ok && x.rider.id === app.data.profile?.id))) app.sync().catch(() => {});
  };

  const addRow = (
    <>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <button className={`btn ${coach ? '' : 'primary'}`} disabled={!usable.some((d) => d.workout || d.rest)} onClick={addToPlan}>
          {coach ? 'Add it to my own plan only' : 'Add the week to my plan'}
        </button>
        <span className="tiny muted">
          {coach
            ? 'Puts the week on your own plan — it doesn’t send anything to the team. If you ticked yourself above, you already get it as your coach’s plan.'
            : 'Each workout goes on its day (and to intervals.icu / Garmin); rest days become days off (and show as “Rest day” on intervals.icu). Nothing is added to your library.'}
        </span>
      </div>
      {toast && (
        <p className="small good-text" role="status">
          ✓ {toast}
          {coach && !results ? ' Nothing has been sent to the team yet — use “Send the week” above.' : ''}
        </p>
      )}
    </>
  );

  return (
    <div className="card stack-lg hero week-from-text" aria-label="Week from your description">
      <div className="row" style={{ alignItems: 'center' }}>
        <h2 style={{ margin: 0 }}>Your week</h2>
        <span className="spacer" />
        <button className="btn sm ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="field">
        <span>Week of</span>
        <Seg<ISODate> value={monday} onChange={setMonday} ariaLabel="Week" options={mondays.map((m, i) => ({ value: m, label: `${i === 0 ? 'This week' : i === 1 ? 'Next week' : 'Week after'} · ${fmtLong(m)}` }))} />
      </div>

      <div className="stack week-days">
        {DAY_NAMES.map((dn, dow) => {
          const d = week.days.find((x) => x.dow === dow);
          const date = addDays(monday, dow);
          return (
            <div key={dow} className={`week-day-row ${d && past(d) ? 'past' : ''}`}>
              <div className="week-day-name">
                <b>{dn.slice(0, 3)}</b>
                <span className="tiny muted">{fmtLong(date)}</span>
              </div>
              <div className="stack" style={{ gap: 8, flex: 1, minWidth: 0 }}>
                {!d ? (
                  <span className="small muted">Not in your text — left as it is</span>
                ) : d.rest ? (
                  <span className="small">Rest</span>
                ) : (
                  <>
                    {d.workout ? <WorkoutLine w={d.workout} onOpen={() => onOpen(toCustom(d.workout!, d.text))} /> : !d.variants.length && <span className="small warn-text">Couldn’t read a workout: “{d.text}”</span>}
                    {d.alt && (
                      <div className="week-variant stack" style={{ gap: 4 }}>
                        <span className="tiny">
                          <b>If you can’t</b> <span className="muted">— goes in the workout’s notes</span>
                        </span>
                        {d.alt.workout ? <WorkoutLine w={d.alt.workout} onOpen={() => onOpen(toCustom(d.alt!.workout!, d.alt!.text))} /> : <span className="small">{d.alt.text}</span>}
                      </div>
                    )}
                    {d.variants.map((v, k) => {
                      const m = matchRiders(v.names, riders);
                      return (
                        <div key={k} className="week-variant stack" style={{ gap: 4 }}>
                          <span className="tiny">
                            <b>For {v.names.join(', ')}</b>
                            {riders.length > 0 && m.unmatched.length > 0 && <span className="muted"> · no rider called {m.unmatched.join(', ')} on the team — tick them below</span>}
                          </span>
                          <WorkoutLine w={v.workout} onOpen={() => onOpen(toCustom(v.workout, v.text))} />
                          {coach && (
                            <div className="rider-checklist" role="group" aria-label={`Riders for ${v.names.join(', ')}`}>
                              {riders.map((r) => {
                                const ids = variantRiders(d, k);
                                return (
                                  <label key={r.id} className="check">
                                    <input type="checkbox" checked={ids.includes(r.id)} onChange={() => setVarPicks((p) => ({ ...p, [variantKey(d, k)]: ids.includes(r.id) ? ids.filter((x) => x !== r.id) : [...ids, r.id] }))} />
                                    <span>{r.rider}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
                {d && past(d) && <span className="tiny muted">Already past — skipped</span>}
              </div>
            </div>
          );
        })}
      </div>

      {!coach && addRow}

      {coach && (
        <details className="more team-send" open>
          <summary>
            <b>Send the week to the team</b> <span className="tiny muted">— each day’s workout on its day, scaled to each rider. Tick yourself to get it too.</span>
          </summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <div className="rider-checklist" role="group" aria-label="Riders">
              <label className="check rider-all">
                <input type="checkbox" checked={sel.size === riders.length} onChange={() => setPicked(sel.size === riders.length ? new Set() : new Set(riders.map((r) => r.id)))} />
                <b>Everyone</b>
                <span className="tiny muted">({riders.length})</span>
              </label>
              {riders.map((r) => (
                <label key={r.id} className="check">
                  <input
                    type="checkbox"
                    checked={sel.has(r.id)}
                    onChange={() => {
                      const n = new Set(sel);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      setPicked(n);
                    }}
                  />
                  <span>{r.rider}</span>
                </label>
              ))}
            </div>
            <p className="tiny muted">Riders ticked for a named version of a day (e.g. “Vets, Kyle and Tin”) get that version; everyone else gets the main workout. Rest days go as a “Rest day” note and replace anything you’d sent for that day.</p>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div className="field">
                <span>Targets</span>
                <Seg<ExportMode> value={mode} onChange={setMode} ariaLabel="Week targets" options={[{ value: 'power', label: 'Power (their FTP)' }, { value: 'hr', label: 'Heart rate (their LTHR)' }]} />
              </div>
              <label className="field" style={{ flex: '1 1 220px' }}>
                <span>Note to riders (optional)</span>
                <input className="input" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note to riders" />
              </label>
            </div>
            <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={!sel.size || busy != null} onClick={sendWeek}>
              {busy ? `Sending ${busy}…` : `Send the week to ${sel.size === riders.length ? 'everyone' : `${sel.size} rider${sel.size === 1 ? '' : 's'}`}`}
            </button>
            {results && (
              <ul className="weeks-off" aria-label="Send results">
                {results.map((o, i) => {
                  const ok = o.res.filter((r) => r.ok);
                  const bad = o.res.filter((r) => !r.ok);
                  return (
                    <li key={i}>
                      <span className={`chip ${bad.length ? '' : 'on'}`}>{bad.length ? `${ok.length}/${o.res.length} sent` : '✓ Sent'}</span>
                      <b>{o.day}</b> <span className="small">{o.name}</span>
                      <span className="tiny muted">
                        {ok.map((r) => r.rider.rider).join(', ')}
                        {bad.length ? ` · not sent: ${bad.map((r) => `${r.rider.rider} (${r.detail})`).join(', ')}` : ''}
                      </span>
                    </li>
                  );
                })}
                {!results.length && <li className="small muted">Nothing to send for the riders ticked.</li>}
              </ul>
            )}
          </div>
        </details>
      )}
      {coach && addRow}
    </div>
  );
}
