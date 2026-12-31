import { RaceResultsCard } from "../components/RaceDay";
import {
  addDays,
  diffDays,
  fmtMinutes,
  fmtShort,
  mondayOf,
} from "../engine/dates";
import {
  canChooseRest,
  canSkipRest,
  restDates,
  EVENT_LABELS,
  PHASE_LABELS,
  raceLengthOptions,
  taperDaysFor,
} from "../engine/periodization";
import { projectSeason } from "../engine/projection";
import type {
  EventType,
  GoalSettings,
  IntensityModel,
  LoadPattern,
  Phase,
  PeriodizationModel,
} from "../engine/types";
import { LineChart } from "../components/charts";
import { Field, Seg, NumberInput } from "../components/ui";
import { GoalTimeFields, GoalTimeStatus } from "../components/GoalTime";
import {
  toggleIgnoreDetectedRest,
  toggleRestWeek,
  toggleSkipRest,
} from "../lib/restWeeks";
import { RacesCard } from "../components/RacesCard";
import { WeeksOffCard } from "../components/WeeksOffCard";
import { CampsCard } from "../components/CampsCard";
import { useApp } from "../lib/store";
import { eventProfile, RUN_EVENTS, TRI_EVENTS } from "../engine/goals";
import { SPORT_LABEL } from "../engine/multisport";

const MODELS: { id: PeriodizationModel; name: string; desc: string }[] = [
  {
    id: "auto",
    name: "Auto (recommended)",
    desc: "Picks the structure for you from your usual hours, your event, your age and whether you record HRV. Shows what it picked and why.",
  },
  {
    id: "linear",
    name: "Traditional (linear)",
    desc: "Base → Build → Peak → Taper. Volume first, then intensity and specificity. The most common, well-understood structure.",
  },
  {
    id: "block",
    name: "Block",
    desc: "Concentrated 3-4 week blocks (accumulation ↔ transmutation with a HIT-block week), then realization. Strong evidence in trained cyclists.",
  },
  {
    id: "reverse",
    name: "Reverse",
    desc: "Intensity first while hours are limited (winter), then volume and long, race-like rides as the event nears. Good for long events.",
  },
  {
    id: "hrv_flex",
    name: "HRV-guided",
    desc: "Traditional phases, but intensity only happens when your HRV is in range — otherwise easy. Re-plan each morning.",
  },
];

const STRUCTURE_LABEL = {
  linear: "Traditional (base → build → peak)",
  block: "Block",
  reverse: "Reverse",
} as const;

const DISTS: { id: IntensityModel; name: string; desc: string }[] = [
  {
    id: "auto",
    name: "Auto (recommended)",
    desc: "Pyramidal in base, polarized in build/peak; sweet-spot heavy if you have <6 h/week.",
  },
  {
    id: "polarized",
    name: "Polarized",
    desc: "~80% easy, ~15-20% hard, little in between. Best evidence for VO2max gains in trained athletes.",
  },
  {
    id: "pyramidal",
    name: "Pyramidal",
    desc: "Mostly easy, more tempo/threshold than hard. What most elite cyclists actually do in base.",
  },
  {
    id: "sweetspot",
    name: "Sweet spot / time-crunched",
    desc: "More moderate-hard work per hour. Effective when weekly hours are low.",
  },
];

export const PHASE_COLOR: Record<Phase, string> = {
  prep: "var(--s-neutral)",
  base: "var(--s1)",
  accumulation: "var(--s1)",
  volume: "var(--s1)",
  maintain: "var(--s1)",
  transition: "var(--s-neutral)",
  build: "var(--s2)",
  transmutation: "var(--s2)",
  intensity: "var(--s2)",
  peak: "var(--s3)",
  realization: "var(--s3)",
  specific: "var(--s3)",
  taper: "var(--s4)",
  race: "var(--s5)",
};

export function SeasonPage() {
  const app = useApp();
  const { settings, macro, asOf } = app;
  const g = settings.goal;
  const set = (patch: Partial<GoalSettings>) =>
    app.updateSettings((s) => ({ ...s, goal: { ...s.goal, ...patch } }));
  // Picking a triathlon or running goal also sets the sport plan it needs and a typical finishing time
  const pickEvent = (t: EventType) => {
    const ev = eventProfile(t);
    app.updateSettings((s) => {
      const cur = s.prefs.sport ?? "cycling";
      const sport = !ev
        ? cur
        : ev.kind === "tri"
          ? "triathlon"
          : cur === "running" || cur === "run_bike"
            ? cur
            : "running";
      return {
        ...s,
        goal: {
          ...s.goal,
          eventType: t,
          ...(ev ? { eventDurationHours: ev.hours } : {}),
        },
        prefs: { ...s.prefs, sport },
      };
    });
  };
  const evp = eventProfile(g.eventType);
  const currentMonday = mondayOf(addDays(asOf, 1));
  const weeks = macro.weeks.filter(
    (w) => diffDays(addDays(w.start, 6), asOf) >= 0,
  );
  const ctl0 = app.readiness.ctl ?? app.trends.ctl ?? 40;
  const atl0 = app.readiness.atl ?? app.trends.atl ?? 40;
  const proj = projectSeason(
    macro,
    g.typicalWeeklyHours,
    ctl0,
    atl0,
    addDays(asOf, 1),
  );

  // contiguous phase segments for direct labels
  const segs: { phase: Phase; n: number }[] = [];
  for (const w of weeks) {
    const last = segs[segs.length - 1];
    if (last && last.phase === w.phase) last.n++;
    else segs.push({ phase: w.phase, n: 1 });
  }

  return (
    <>
      <h1>Season plan</h1>
      <RacesCard />
      <RaceResultsCard />
      <WeeksOffCard />
      <CampsCard />
      <div className="card stack-lg">
        <h2>Goal</h2>
        <div className="grid-3">
          <Field label="Event name">
            <input
              className="input"
              value={g.eventName}
              placeholder="e.g. Unbound 100"
              onChange={(e) => set({ eventName: e.target.value })}
            />
          </Field>
          <Field
            label="Event date"
            hint={
              !g.eventDate && g.useCalendarRaces
                ? "Empty = use your next A race from intervals.icu"
                : undefined
            }
          >
            <input
              className="input"
              type="date"
              value={g.eventDate ?? ""}
              min={asOf}
              onChange={(e) =>
                set({
                  eventDate: e.target.value || null,
                  eventType:
                    (g.eventType === "fitness" || g.eventType === "maintain") &&
                    e.target.value
                      ? "road_race"
                      : g.eventType,
                })
              }
            />
          </Field>
          <Field label="Event type">
            <select
              className="select"
              value={g.eventType}
              onChange={(e) => pickEvent(e.target.value as EventType)}
              aria-label="Event type"
            >
              {(
                [
                  [
                    "Cycling",
                    (Object.keys(EVENT_LABELS) as EventType[]).filter(
                      (k) =>
                        !TRI_EVENTS.includes(k) &&
                        !RUN_EVENTS.includes(k) &&
                        k !== "fitness" &&
                        k !== "maintain",
                    ),
                  ],
                  ["Triathlon", TRI_EVENTS],
                  ["Running", RUN_EVENTS],
                  ["No event", ["fitness", "maintain"]],
                ] as [string, EventType[]][]
              ).map(([grp, ks]) => (
                <optgroup key={grp} label={grp}>
                  {ks.map((k) => (
                    <option key={k} value={k}>
                      {EVENT_LABELS[k]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field label="Expected event length">
            <select
              className="select"
              value={Math.round(g.eventDurationHours * 60)}
              onChange={(e) =>
                set({
                  eventDurationHours:
                    Math.round((Number(e.target.value) / 60) * 1000) / 1000,
                })
              }
              aria-label="Event length"
            >
              {raceLengthOptions(Math.round(g.eventDurationHours * 60)).map(
                (m) => (
                  <option key={m} value={m}>
                    {fmtMinutes(m)}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field
            label="Typical hours / week"
            hint="Used for the season projection; you set exact hours each week."
          >
            <NumberInput
              min={2}
              max={30}
              step={0.5}
              value={g.typicalWeeklyHours}
              onChange={(v) => v != null && set({ typicalWeeklyHours: v })}
            />
          </Field>
          <Field
            label="Plan started"
            hint="Phases are anchored to this date so recovery weeks don’t shift."
          >
            <div className="row">
              <input
                className="input"
                type="date"
                value={g.planStart ?? ""}
                onChange={(e) => set({ planStart: e.target.value || null })}
              />
              <button
                className="btn sm ghost"
                onClick={() => set({ planStart: currentMonday })}
              >
                Restart now
              </button>
            </div>
          </Field>
        </div>
        {g.eventType !== "maintain" ? (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ alignItems: "center", gap: 12 }}>
              <b className="small">Approach</b>
              <Seg<"best" | "minimum">
                value={g.approach ?? "best"}
                ariaLabel="Approach"
                onChange={(v) => set({ approach: v })}
                options={[
                  { value: "best", label: "Best result" },
                  { value: "minimum", label: "Minimum effort" },
                ]}
              />
            </div>
            <p className="tiny muted">
              {(g.approach ?? "best") === "best"
                ? "Uses the hours you make available each week for the best result you can get."
                : `The least training that gets you ready${g.goalTime?.totalSec || g.goalTime?.splits ? " for your goal time" : ""}: ${app.effort ? `about ${app.effort.hours} h a week` : "a short week"}, built around the key sessions, even when you have more time. You’ll likely be a bit slower than with full training.`}
            </p>
          </div>
        ) : (
          <div className="callout stack" style={{ gap: 4 }}>
            <b>Maintain fitness</b>
            <span className="small">
              {app.effort?.why ??
                "About 40% of your recent training, with two hard sessions kept."}
            </span>
            <span className="tiny muted">
              Same steady week every week: no build phases, races or tapers.
              Pick an event any time to start building again.
            </span>
          </div>
        )}
        <GoalTimeFields goal={g} set={set} />
        <GoalTimeStatus />
        {evp && (
          <div className="callout goal-plan">
            <div className="row" style={{ alignItems: "baseline" }}>
              <b>{evp.label}</b>
              <span className="small ink2">{evp.distance}</span>
              <span className="spacer" />
              <span className="chip">
                Plan: {SPORT_LABEL[app.settings.prefs.sport ?? "cycling"]}
              </span>
            </div>
            <div className="row small" style={{ gap: 14, marginTop: 6 }}>
              {evp.longSwim ? (
                <span>Longest swim → {fmtMin(evp.longSwim)}</span>
              ) : null}
              {evp.longRide ? (
                <span>Longest ride → {fmtMin(evp.longRide)}</span>
              ) : null}
              {evp.longRun ? (
                <span>Longest run → {fmtMin(evp.longRun)}</span>
              ) : null}
              {evp.brick ? (
                <span>Bricks → {fmtMin(evp.brick)} run off the bike</span>
              ) : null}
              <span>Taper {evp.taperDays} days</span>
            </div>
            <ul className="why small" style={{ marginTop: 6 }}>
              {evp.guidance.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
            <p className="tiny muted" style={{ margin: 0 }}>
              Long sessions grow through base → build → peak and come down in
              the taper. Running never ramps more than ~15% a week above what
              you’ve recently run, even if that means reaching the longest run
              later.
            </p>
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={g.useCalendarRaces}
            onChange={(e) => set({ useCalendarRaces: e.target.checked })}
          />
          <span>
            Read A/B/C races (and sick/holiday days) from my intervals.icu
            calendar
          </span>
        </label>

        {g.eventType !== "maintain" && (
          <>
            <div className="stack">
              <h3>Macro periodization</h3>
              <div className="model-cards">
                {MODELS.map((m) => (
                  <button
                    key={m.id}
                    className={`model-card ${g.model === m.id ? "on" : ""}`}
                    onClick={() => set({ model: m.id })}
                  >
                    <b>{m.name}</b>
                    <span>{m.desc}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="stack">
              <h3>Intensity distribution</h3>
              <div className="model-cards">
                {DISTS.map((m) => (
                  <button
                    key={m.id}
                    className={`model-card ${g.intensity === m.id ? "on" : ""}`}
                    onClick={() => set({ intensity: m.id })}
                  >
                    <b>{m.name}</b>
                    <span>{m.desc}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="row">
              <h3>Loading pattern</h3>
              <Seg<LoadPattern>
                value={g.loadPattern}
                onChange={(v) => set({ loadPattern: v })}
                options={[
                  { value: "auto", label: "Auto" },
                  { value: "2:1", label: "2:1" },
                  { value: "3:1", label: "3:1" },
                  { value: "4:1", label: "4:1" },
                ]}
              />
              <span className="small muted">
                Load weeks : recovery week. 3:1 is standard; 2:1 suits masters
                riders or high life stress.
              </span>
            </div>
            {app.macro.structure &&
              (app.macro.structure.autoModel ||
                app.macro.structure.autoLoad) && (
                <div className="callout">
                  <b>
                    Auto picked:{" "}
                    {[
                      app.macro.structure.autoModel &&
                        `${STRUCTURE_LABEL[app.macro.structure.model]}${app.macro.structure.hrvFlex ? " + HRV-guided" : ""}`,
                      app.macro.structure.autoLoad &&
                        `${app.macro.structure.loadPattern} loading`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </b>
                  <ul
                    className="small"
                    style={{ margin: "4px 0 0", paddingLeft: 18 }}
                  >
                    {app.macro.structure.why.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                  <p className="tiny muted" style={{ marginTop: 4 }}>
                    Intensity distribution on Auto also changes by phase:
                    pyramidal in base, polarized closer to racing, more sweet
                    spot under 6 h a week.
                  </p>
                </div>
              )}
          </>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h2>Timeline</h2>
            <span className="small ink2">{macro.summary.join(" ")}</span>
          </div>
          {macro.goalDate && (
            <span className="chip">
              Taper ≈ {taperDaysFor(g.eventType, g.eventDurationHours)} days
            </span>
          )}
        </div>
        {macro.weeks
          .filter((w) => w.detectedRest && diffDays(asOf, w.start) < 35)
          .map((w) => (
            <p key={w.start} className="small ink2" role="status">
              <b>{restDates({ start: w.start, ...w.detectedRest! })}</b> counted
              as a rest week (detected: {w.detectedRest!.tss} TSS vs ~
              {w.detectedRest!.usual} usual) — the loading cycle restarted from
              it.{" "}
              <button
                className="btn sm ghost"
                onClick={() => toggleIgnoreDetectedRest(app, w.start)}
              >
                Don’t count it
              </button>
            </p>
          ))}
        <div className="tl-scroll">
          <div style={{ minWidth: weeks.length * 16 }}>
            <div
              className="timeline"
              aria-label="Weekly volume by phase — tap a week to make it a rest week"
            >
              {weeks.map((w) => (
                <button
                  key={w.start}
                  className={`tl-week ${w.start === currentMonday ? "current" : ""} ${w.userRest || w.detectedRest ? "mine" : ""} ${w.camp ? "camp" : ""} ${w.postCamp ? "post-camp" : ""}`}
                  title={`${fmtShort(w.start)} · ${PHASE_LABELS[w.phase]} ${w.camp ? `(⛺ ${w.camp.name}: ${w.camp.days} camp days, ~${Math.round(w.camp.minutes / 60)} h)` : w.postCamp ? `(recovery after ${w.postCamp})` : w.userAway ? "(away)" : w.userRest ? "(your rest week)" : w.detectedRest ? `(rest week in practice: ${w.detectedRest.tss} TSS vs ~${w.detectedRest.usual})` : w.skippedRest ? "(recovery skipped)" : w.weekType !== "load" ? `(${w.weekType})` : ""} · ${Math.round(w.volumeFactor * 100)}% volume${canChooseRest(w) ? " — tap to " + (w.userRest ? "undo" : "make it a rest week") : ""}`}
                  aria-label={`Week of ${fmtShort(w.start)}, ${w.camp ? `training camp ${w.camp.name}` : w.postCamp ? "recovery after camp" : w.userAway ? "away" : w.userRest ? "your rest week" : w.weekType}`}
                  disabled={!canChooseRest(w)}
                  onClick={() => toggleRestWeek(app, w.start)}
                  style={{
                    height: `${w.camp ? 100 : Math.max(4, Math.round(w.volumeFactor * 100))}%`,
                    background: PHASE_COLOR[w.phase],
                    opacity: w.weekType === "recovery" ? 0.45 : 1,
                  }}
                />
              ))}
            </div>
            <div className="tl-labels">
              {segs.map((s, i) => (
                <div
                  key={i}
                  style={{
                    flex: `${s.n} 0 ${s.n * 14}px`,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {s.n >= 2 ? PHASE_LABELS[s.phase] : ""}
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className="tiny muted" style={{ marginTop: 6 }}>
          Bar height = share of your available hours. Faded bars are recovery
          weeks. Outlined = this week.
        </p>
      </div>

      <div className="card">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h2>Projected fitness</h2>
            <span className="small ink2">
              At {g.typicalWeeklyHours} h/week. Fitness (CTL) from{" "}
              {Math.round(ctl0)}
              {proj.raceDay
                ? ` to ~${Math.round(proj.raceDay.ctl)} on race day, form ${proj.raceDay.tsb >= 0 ? "+" : ""}${Math.round(proj.raceDay.tsb)} (aim for roughly +5 to +25)`
                : ""}
              .
            </span>
          </div>
        </div>
        {proj.points.length > 1 ? (
          <LineChart
            title="Projected fitness and form"
            labels={proj.points.map((p) => fmtShort(p.date))}
            series={[
              {
                name: "Fitness (CTL)",
                color: "var(--s1)",
                values: proj.points.map((p) => p.ctl),
              },
              {
                name: "Form (TSB)",
                color: "var(--s2)",
                values: proj.points.map((p) => p.tsb),
              },
            ]}
            zeroLine
            height={200}
          />
        ) : (
          <p className="muted">Set a goal date to see the projection.</p>
        )}
      </div>

      <div className="card">
        <h2 style={{ marginBottom: 10 }}>Weeks</h2>
        <div className="table-wrap" style={{ maxHeight: 420 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Week of</th>
                <th>Phase</th>
                <th>Type</th>
                <th className="num">Volume</th>
                <th className="num">≈ Hours</th>
                <th className="num">TSS target</th>
                <th className="num">CTL (end)</th>
                <th>Strength</th>
                <th>Focus</th>
                <th>Races</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr
                  key={w.start}
                  className={w.start === currentMonday ? "current" : ""}
                >
                  <td>{fmtShort(w.start)}</td>
                  <td>
                    <span
                      className="row"
                      style={{ gap: 6, flexWrap: "nowrap" }}
                    >
                      <span
                        className="dot"
                        style={{ background: PHASE_COLOR[w.phase] }}
                      />
                      {PHASE_LABELS[w.phase]} {w.weekInPhase}/{w.phaseWeeks}
                    </span>
                  </td>
                  <td>
                    <span
                      className="row"
                      style={{ gap: 6, flexWrap: "nowrap" }}
                    >
                      {w.camp
                        ? `⛺ camp · ${w.camp.name} (${w.camp.days} d, ~${Math.round(w.camp.minutes / 60)} h)`
                        : w.postCamp
                          ? "recovery (after camp)"
                          : w.userAway
                            ? "away"
                            : w.userRest
                              ? "rest (yours)"
                              : w.detectedRest
                                ? `rest (detected · ${w.detectedRest.tss} TSS)`
                                : w.skippedRest
                                  ? "load (recovery skipped)"
                                  : w.weekType === "hit_block"
                                    ? "HIT block"
                                    : w.weekType}
                      {w.detectedRest && (
                        <button
                          className="btn sm ghost"
                          onClick={() => toggleIgnoreDetectedRest(app, w.start)}
                          title={`${w.detectedRest.tss} TSS vs ~${w.detectedRest.usual} usual — counted as a rest week. Tap if it wasn’t one.`}
                        >
                          Don’t count
                        </button>
                      )}
                      {(canSkipRest(w) || w.skippedRest) &&
                        w.start >= currentMonday && (
                          <button
                            className="btn sm ghost"
                            onClick={() => toggleSkipRest(app, w.start)}
                            title={
                              w.skippedRest
                                ? "Rest this week after all"
                                : "Train through this recovery week (the recovery moves to the week after)"
                            }
                          >
                            {w.skippedRest ? "Rest after all" : "Train through"}
                          </button>
                        )}
                      {canChooseRest(w) && !w.skippedRest && (
                        <button
                          className="btn sm ghost"
                          onClick={() => toggleRestWeek(app, w.start)}
                          title={
                            w.userRest
                              ? "Undo this rest week"
                              : "Make this a rest week (the loading cycle restarts after it)"
                          }
                        >
                          {w.userRest ? "Undo" : "Rest"}
                        </button>
                      )}
                    </span>
                  </td>
                  <td className="num">{Math.round(w.volumeFactor * 100)}%</td>
                  <td className="num">
                    {(g.typicalWeeklyHours * w.volumeFactor).toFixed(1)}
                  </td>
                  <td className="num">
                    {Math.round(
                      g.typicalWeeklyHours * w.volumeFactor * w.estTssPerHour,
                    )}
                  </td>
                  <td className="num">
                    {(() => {
                      const pt = proj.points.find(
                        (p) =>
                          p.date >= w.start && p.date <= addDays(w.start, 6),
                      );
                      return pt ? Math.round(pt.ctl) : "—";
                    })()}
                  </td>
                  <td>{w.strengthPhase}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 220 }}>
                    {w.focus}
                  </td>
                  <td>
                    {w.races
                      .map(
                        (r) =>
                          `${r.category.replace("RACE_", "")}: ${r.name} (${fmtShort(r.date)})`,
                      )
                      .join(", ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>
          Strength phases: AA adaptation · MS max strength · SP strength→power ·
          MT maintenance · DL deload · TP taper.
        </p>
      </div>
    </>
  );
}

function fmtMin(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h${r ? ` ${String(r).padStart(2, "0")}` : ""}` : `${r} min`;
}
