import { LastNightNote } from '../components/ReadinessCard';
import { useEffect, useMemo, useState } from 'react';
import { addDays, diffDays, fmtShort } from '../engine/dates';
import { mean, projectLoad, round, sd } from '../engine/stats';
import { FORM_ZONES } from '../engine/status';
import { loadSeries } from '../engine/trends';
import { BarChart, LineChart } from '../components/charts';
import { AerobicCard, LoadFocusCard, PowerProfileCard, ProgressionCard, StatusChip } from '../components/insights';
import { JournalCard } from '../components/JournalCard';
import { BestEffortsCard, EfficiencyCard, FtpCard, ImprovementCard, StalenessCard, Vo2Card } from '../components/performance';
import { Seg, useToast } from '../components/ui';
import { TAG_BY_KEY } from '../engine/journal';
import { HeatCard } from '../components/HeatCard';
import { LastRestCard } from '../components/RestWeek';
import { DataGapNotes } from '../components/EmptyStates';
import { GoalTimeStatus } from '../components/GoalTime';
import { ConsistencyDots, DurabilityCard, FtpHistoryCard, GoalCard, ZoneTimeCard } from '../components/ProgressCards';
import { ftpTestAdvice } from '../engine/ftpTest';
import { useApp } from '../lib/store';
import { useTeam } from '../lib/team';
import { analyzeAthlete, type ProgressAnalysis } from '../lib/analysis';
import { fetchAll } from '../lib/intervals';
import { readDoc } from '../lib/cloudSync';
import type { Journal } from '../engine/journal';
import type { RideContext } from '../engine/rideContext';
import type { Feedback } from '../engine/progression';
import type { CheckIn, GoalSettings } from '../engine/types';
import { RiderDetail } from './TeamPage';

function rolling(vals: (number | null)[], n: number): (number | null)[] {
  return vals.map((_, i) => {
    const win = vals.slice(Math.max(0, i - n + 1), i + 1).filter((v): v is number => v != null);
    return win.length >= Math.min(3, n) ? round(mean(win), 1) : null;
  });
}

type Tab = 'performance' | 'recovery' | 'load';

type RiderAnalysis = { view?: ProgressAnalysis; error?: string };

/** A teammate's full Progress analysis from their intervals.icu data (needs coach access), fetched once per rider. */
function useRiderAnalysis(id: string | null): RiderAnalysis | null {
  const app = useApp();
  const [cache, setCache] = useState<Record<string, RiderAnalysis>>({});
  useEffect(() => {
    if (!id || cache[id]) return;
    let gone = false;
    setCache((c) => ({ ...c, [id]: {} }));
    const rc = { ...app.getConnection(), athleteId: id };
    const asOf = app.asOf;
    Promise.all([fetchAll(rc, addDays(asOf, -120), asOf, addDays(asOf, 14)), readDoc(rc).catch(() => null)])
      .then(([d, doc]) => {
        if (gone) return;
        const st = doc?.data;
        const set = (st?.settings ?? {}) as { goal?: Partial<GoalSettings>; ftpOverride?: number | null };
        const view = analyzeAthlete({
          asOf,
          activities: d.activities,
          wellness: d.wellness,
          profile: d.profile,
          powerCurves: d.powerCurves ?? [],
          events: d.events,
          goal: set.goal,
          ftpOverride: set.ftpOverride ?? null,
          journal: (st?.journal ?? {}) as Journal,
          checkins: (st?.checkins ?? {}) as Record<string, CheckIn>,
          rideContext: (st?.rideContext ?? {}) as RideContext,
          feedback: (st?.feedback ?? {}) as Record<string, Feedback>,
        });
        setCache((c) => ({ ...c, [id]: { view } }));
      })
      .catch((e) => !gone && setCache((c) => ({ ...c, [id]: { error: (e as Error).message } })));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return id ? cache[id] ?? null : null;
}

export function TrendsPage() {
  const app = useApp();
  // Whose progress: you, or a teammate (the same analysis from their intervals.icu data with coach
  // access; otherwise their rider page from the team data)
  const team = useTeam();
  const riders = (team.team?.riders ?? []).filter((r) => r.state === 'ok' && r.id !== (app.account?.id ?? app.data.profile?.id));
  const [who, setWho] = useState<string | null>(null);
  const rider = riders.find((r) => r.id === who) ?? null;
  const isCoach = team.source === 'url' && app.canPush && (!app.account || app.account.role === 'coach');
  const other = useRiderAnalysis(rider ? rider.id : null);
  const mine = useMemo<ProgressAnalysis>(
    () => ({
      asOf: app.asOf,
      data: app.data,
      profile: app.profile,
      powerCurves: app.powerCurves,
      journal: app.journal,
      effects: app.effects,
      readiness: app.readiness,
      trends: app.trends,
      progression: app.progression,
      loadFocus: app.loadFocus,
      performance: app.performance,
      impacts: app.impacts,
      heat: app.heat,
      status: app.status,
      vo2History: app.vo2History,
      vo2: app.vo2,
      staleness: app.staleness,
      lastRest: app.lastRest,
      upcoming: app.plan.days.filter((d) => d.date > app.asOf).map((d) => ({ date: d.date, tss: d.ride?.tss ?? 0 })),
    }),
    [app],
  );
  const self = !rider;
  const v = rider && other?.view ? other.view : mine;
  const { data, trends, asOf, effects } = v;
  const [toast, showToast] = useToast();
  const [tab, setTab] = useState<Tab>(() => {
    const q = window.location.hash.split('?')[1];
    const t = q ? new URLSearchParams(q).get('tab') : null;
    return t === 'recovery' || t === 'load' ? t : 'performance';
  });
  const days = 90;
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => addDays(asOf, -(days - 1 - i))), [asOf]);
  const byDate = useMemo(() => new Map(data.wellness.map((w) => [w.date, w])), [data.wellness]);
  const labels = dates.map(fmtShort);

  const hrv = dates.map((d) => byDate.get(d)?.hrv ?? null);
  const rhr = dates.map((d) => byDate.get(d)?.rhr ?? null);
  // Journal: explained nights are left out of the 7-day trend and the baseline band
  const inTrend = (d: string) => !effects[d]?.excludeTrend;
  const inBase = (d: string) => !effects[d]?.excludeBaseline;
  const hrv7 = rolling(dates.map((d, i) => (inTrend(d) ? hrv[i] : null)), 7);
  const rhr7 = rolling(dates.map((d, i) => (inTrend(d) ? rhr[i] : null)), 7);
  const markers = dates
    .map((d, i) => (effects[d] ? { index: i, label: `${effects[d].tags.map((t) => TAG_BY_KEY[t]?.short).join(', ')}${effects[d].excludeBaseline ? ' — excluded from baseline' : ''}` } : null))
    .filter((x): x is { index: number; label: string } => x != null);
  // Rolling normal range: 60-day baseline (ending 7 days before) ± 0.5 SD in ln space
  const hrvBand = dates.map((d) => {
    const base = data.wellness
      .filter((w) => w.hrv && inBase(w.date) && diffDays(d, w.date) >= 7 && diffDays(d, w.date) <= 67)
      .map((w) => Math.log(w.hrv as number));
    if (base.length < 14) return { low: null, high: null };
    const mu = mean(base);
    const s = sd(base);
    return { low: round(Math.exp(mu - 0.5 * s), 1), high: round(Math.exp(mu + 0.5 * s), 1) };
  });
  const rhrBand = dates.map((d) => {
    const base = data.wellness.filter((w) => w.rhr && inBase(w.date) && diffDays(d, w.date) >= 7 && diffDays(d, w.date) <= 67).map((w) => w.rhr as number);
    if (base.length < 14) return { low: null, high: null };
    const mu = mean(base);
    const s = Math.max(sd(base), 1.5);
    return { low: round(mu - s, 1), high: round(mu + s, 1) };
  });

  const hasWellnessLoad = data.wellness.some((w) => w.ctl != null);
  const series = hasWellnessLoad
    ? dates.map((d) => ({ ctl: byDate.get(d)?.ctl ?? null, atl: byDate.get(d)?.atl ?? null }))
    : (() => {
        const s = loadSeries(data.activities, addDays(asOf, -200), asOf);
        const m = new Map(s.map((x) => [x.date, x]));
        return dates.map((d) => ({ ctl: m.get(d)?.ctl ?? null, atl: m.get(d)?.atl ?? null }));
      })();
  const ctl = series.map((s) => (s.ctl != null ? round(s.ctl, 1) : null));
  const atl = series.map((s) => (s.atl != null ? round(s.atl, 1) : null));
  const tsb = series.map((_, i) => (i > 0 && series[i - 1].ctl != null && series[i - 1].atl != null ? round(series[i - 1].ctl! - series[i - 1].atl!, 1) : null));

  // PMC with the planned week appended (TrainingPeaks-style projection)
  const future = v.upcoming;
  const lastCtl = ctl[ctl.length - 1];
  const lastAtl = atl[atl.length - 1];
  const proj = lastCtl != null && lastAtl != null ? projectLoad(lastCtl, lastAtl, future.map((d) => d.tss)) : null;
  const pmcLabels = [...labels, ...future.map((d) => fmtShort(d.date))];
  const pad = (arr: (number | null)[]) => [...arr, ...future.map(() => null)];
  const projCtl = proj ? [...ctl.map((_, i) => (i === ctl.length - 1 ? lastCtl : null)), ...proj.ctl.map((v) => round(v, 1))] : [];
  const projAtl = proj ? [...atl.map((_, i) => (i === atl.length - 1 ? lastAtl : null)), ...proj.atl.map((v) => round(v, 1))] : [];
  const tsbAll = proj ? [...tsb, ...proj.tsb.map((v) => round(v, 1))] : tsb;

  const dist = trends.distribution28;
  const ftpAdv = self ? ftpTestAdvice(app.performance.ftp, app.data.activities, app.plan.days, app.asOf) : null;
  const nextTest = ftpAdv ? `${ftpAdv.reason}${ftpAdv.date ? ` Suggested: ${fmtShort(ftpAdv.date)}.` : ''}` : null;
  const hasHrv = hrv.some((v) => v != null);
  const hasRhr = rhr.some((v) => v != null);

  // Whose progress: you, or (like the Calendar) a teammate from the team data — with their readiness,
  // HRV and full-history analysis for the coach once their detailed metrics are loaded
  const picker = riders.length > 0 && (
    <select className="select" style={{ maxWidth: 190 }} value={who ?? ''} onChange={(e) => setWho(e.target.value || null)} aria-label="Whose progress">
      <option value="">My progress</option>
      {[...riders].sort((a, b) => a.rider.localeCompare(b.rider)).map((r) => (
        <option key={r.id} value={r.id}>
          {r.rider}
        </option>
      ))}
    </select>
  );
  // a teammate without coach access (or while their data loads): their rider page from the team data
  if (rider && !other?.view) {
    return (
      <>
        <div className="row">
          <h1 style={{ margin: 0 }}>Progress</h1>
          {picker}
          <span className="spacer" />
          {isCoach && team.deepAvailable && (
            <button className="btn sm" onClick={team.loadDeep} disabled={!!team.deepProgress}>
              {team.deepProgress ? `Loading ${team.deepProgress.done}/${team.deepProgress.total}…` : team.deep[rider.id] ? 'Refresh detailed metrics' : 'Load detailed metrics'}
            </button>
          )}
        </div>
        {!other || (!other.view && !other.error) ? (
          <div className="callout">Loading {rider.rider}’s data from intervals.icu…</div>
        ) : (
          <p className="tiny muted">{rider.rider} hasn’t given you coach access on intervals.icu, so this is their page from the team data. With access, their full Progress shows here — the same as yours.</p>
        )}
        <RiderDetail r={rider} m={team.metrics[rider.id]} riders={riders} onPick={setWho} coach={isCoach} deep={team.deep[rider.id]} picker={false} />
      </>
    );
  }

  return (
    <>
      <div className="row">
        <h1 style={{ margin: 0 }}>Progress</h1>
        {picker}
        <span className="spacer" />
        <StatusChip status={v.status} />
      </div>
      <p className="small ink2" style={{ marginTop: -8 }}>
        <b>{v.status.label}:</b> {v.status.detail}
      </p>
      {self ? <DataGapNotes /> : <p className="tiny muted" style={{ marginTop: -4 }}>{rider!.rider}’s progress, from their intervals.icu data and app settings.</p>}
      <Seg<Tab>
        value={tab}
        onChange={setTab}
        ariaLabel="Progress section"
        options={[
          { value: 'performance', label: 'Performance & FTP' },
          { value: 'recovery', label: 'Recovery & journal' },
          { value: 'load', label: 'Training load' },
        ]}
      />
      {tab === 'performance' && (
        <>
          {self && <GoalTimeStatus card />}
          {self && (
            <GoalCard
              asOf={asOf}
              ftp={app.ftp}
              weightKg={app.profile?.weightKg ?? null}
              targetFtp={app.settings.goal.targetFtp ?? null}
              onTarget={(w) => app.updateSettings((s) => ({ ...s, goal: { ...s.goal, targetFtp: w } }))}
              activities={data.activities}
              ctl={lastCtl}
              atl={lastAtl}
              macro={app.macro}
              eventName={app.settings.goal.eventName}
              typicalWeeklyHours={app.settings.goal.typicalWeeklyHours}
              planned={[...app.plan.days, ...(app.nextPlan?.days ?? [])].filter((d) => d.date > asOf)}
            />
          )}
          <div className="grid-2">
            <FtpHistoryCard asOf={asOf} activities={data.activities} eftp={v.performance.ftp.history} ftp={self ? app.ftp : (v.performance.ftp.current ?? v.performance.ftp.estimate ?? 0)} nextTest={nextTest} />
            <ConsistencyDots asOf={asOf} activities={data.activities} snapshots={self ? app.snapshots : undefined} />
          </div>
          <div className="grid-2">
            <FtpCard
              perf={v.performance}
              onUse={
                self
                  ? (w) => {
                      app.updateSettings((s) => ({ ...s, ftpOverride: w }));
                      showToast(`FTP set to ${w} W in this app. Update it in intervals.icu too so its zones and TSS match.`);
                    }
                  : undefined
              }
            />
            <ImprovementCard perf={v.performance} />
          </div>
          <EfficiencyCard perf={v.performance} />
          <div className="grid-2">
            <Vo2Card vo2={v.vo2} history={v.vo2History} />
            <BestEffortsCard perf={v.performance} />
          </div>
          <PowerProfileCard profile={v.profile} curves={v.powerCurves} />
          <div className="grid-2">
            <DurabilityCard asOf={asOf} activities={data.activities} />
            <AerobicCard trends={trends} />
          </div>
        </>
      )}
      {tab === 'load' && (
      <>
      <div className="grid-2">
        <LoadFocusCard focus={v.loadFocus} />
        <StalenessCard s={v.staleness} />
      </div>
      <LastRestCard last={v.lastRest} who={self ? undefined : rider!.rider} />
      <ProgressionCard progression={v.progression} />
      {trends.notes.length > 0 && (
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>What your data says</h2>
          <ul className="why">
            {trends.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      </>
      )}
      {tab === 'recovery' && (
      <>
      {v.readiness && <LastNightNote r={v.readiness} />}
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2>HRV (rMSSD)</h2>
            <span className="small muted">90 days</span>
          </div>
          {hasHrv ? (
            <LineChart
              title="HRV daily and 7-day average with normal range"
              labels={labels}
              series={[
                { name: 'Daily', color: 'var(--axis)', values: hrv, width: 1.5 },
                { name: '7-day average', color: 'var(--s1)', values: hrv7 },
              ]}
              band={{ low: hrvBand.map((b) => b.low), high: hrvBand.map((b) => b.high), color: 'var(--s1)', name: 'Normal range' }}
              yFormat={(v) => `${Math.round(v)}`}
              markers={markers}
            />
          ) : (
            <p className="muted">No HRV data. Enable Garmin (or Oura/Whoop/HRV4Training) wellness sync in intervals.icu.</p>
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Resting heart rate</h2>
            <span className="small muted">90 days</span>
          </div>
          {hasRhr ? (
            <LineChart
              title="Resting HR daily and 7-day average with baseline range"
              labels={labels}
              series={[
                { name: 'Daily', color: 'var(--axis)', values: rhr, width: 1.5 },
                { name: '7-day average', color: 'var(--s1)', values: rhr7 },
              ]}
              band={{ low: rhrBand.map((b) => b.low), high: rhrBand.map((b) => b.high), color: 'var(--s1)', name: 'Baseline ±1 SD' }}
              markers={markers}
            />
          ) : (
            <p className="muted">No resting HR data yet.</p>
          )}
        </div>
      </div>
      {markers.length > 0 && <p className="tiny muted" style={{ marginTop: -6 }}>▼ = journal-tagged mornings. Excluded nights don’t shape the normal range or the 7-day average.</p>}
      <JournalCard journal={v.journal} onChange={self ? app.setJournalTags : undefined} impacts={v.impacts} asOf={asOf} who={self ? undefined : rider!.rider} />
      </>
      )}
      {tab === 'load' && (
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <h2>Fitness & fatigue</h2>
            <span className="small muted">CTL (42 d) / ATL (7 d)</span>
          </div>
          <LineChart
            title="Fitness and fatigue"
            labels={pmcLabels}
            series={[
              { name: 'Fitness (CTL)', color: 'var(--s1)', values: pad(ctl) },
              { name: 'Fatigue (ATL)', color: 'var(--s2)', values: pad(atl) },
              ...(proj
                ? [
                    { name: 'Planned fitness', color: 'var(--s1)', values: projCtl, opacity: 0.4 },
                    { name: 'Planned fatigue', color: 'var(--s2)', values: projAtl, opacity: 0.4 },
                  ]
                : []),
            ]}
            marker={labels.length - 1}
          />
          <p className="tiny muted">Faded lines = where this week’s plan takes you. Vertical line = today.</p>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Form (TSB)</h2>
            <span className="small muted">with intervals.icu form zones</span>
          </div>
          <LineChart
            title="Form"
            labels={pmcLabels}
            series={[{ name: 'Form', color: 'var(--s1)', values: tsbAll }]}
            zeroLine
            marker={labels.length - 1}
            zones={FORM_ZONES.map((z) => ({ from: z.from, to: z.to, label: z.label, color: z.tone === 'good' ? 'var(--good)' : z.tone === 'bad' ? 'var(--critical)' : 'var(--s-neutral)' }))}
          />
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Weekly training hours</h2>
            <span className="small muted">last 12 weeks</span>
          </div>
          <BarChart
            title="Weekly hours"
            labels={trends.weekly.map((w) => fmtShort(w.weekStart))}
            values={trends.weekly.map((w) => w.hours)}
            format={(v) => (v % 1 ? v.toFixed(1) : String(v))}
            highlight={trends.weekly.length - 1}
            tooltip={(i) => {
              const w = trends.weekly[i];
              return (
                <>
                  <div className="muted">Week of {fmtShort(w.weekStart)}</div>
                  <div>
                    <b className="num">{w.hours} h</b> · <span className="num">{w.tss} TSS</span>
                  </div>
                  <div className="muted">
                    {[
                      [w.rides, 'ride'],
                      [w.runs ?? 0, 'run'],
                      [w.swims ?? 0, 'swim'],
                      [w.strength, 'lift'],
                    ]
                      .filter(([n]) => (n as number) > 0)
                      .map(([n, l]) => `${n} ${l}${n === 1 ? '' : 's'}`)
                      .join(' · ') || 'no sessions'}
                  </div>
                </>
              );
            }}
          />
        </div>
        {dist.source === 'power' ? (
          <ZoneTimeCard asOf={asOf} activities={data.activities} model={self ? app.settings.goal.intensity : 'auto'} macro={self ? app.macro : null} hours={self ? app.week.hours : trends.avgWeeklyHours4} />
        ) : (
        <div className="card">
          <div className="card-head">
            <h2>Intensity distribution</h2>
            <span className="small muted">last 28 days · {dist.source === 'none' ? 'no zone data' : `by ${dist.source}`}</span>
          </div>
          {dist.source !== 'none' ? (
            <div className="stack">
              <div className="segbar" role="img" aria-label={`Easy ${Math.round(dist.low * 100)}%, moderate ${Math.round(dist.mid * 100)}%, hard ${Math.round(dist.high * 100)}%`}>
                {[
                  { v: dist.low, bg: 'var(--z2)', ink: 'var(--on-z2)', name: 'Easy' },
                  { v: dist.mid, bg: 'var(--z4)', ink: 'var(--on-z4)', name: 'Moderate' },
                  { v: dist.high, bg: 'var(--z6)', ink: 'var(--on-z6)', name: 'Hard' },
                ]
                  .filter((s) => s.v > 0)
                  .map((s) => (
                    <div key={s.name} style={{ flex: s.v, background: s.bg, color: s.ink }} title={`${s.name}: ${Math.round(s.v * 100)}%`}>
                      {s.v >= 0.08 ? `${Math.round(s.v * 100)}%` : ''}
                    </div>
                  ))}
              </div>
              <div className="legend">
                <span>
                  <i className="box" style={{ background: 'var(--z2)' }} />
                  Easy (&lt;LT1, Z1-2)
                </span>
                <span>
                  <i className="box" style={{ background: 'var(--z4)' }} />
                  Moderate (Z3-4)
                </span>
                <span>
                  <i className="box" style={{ background: 'var(--z6)' }} />
                  Hard (Z5+)
                </span>
              </div>
              <div className="grid-3" style={{ marginTop: 6 }}>
                <div className="metric">
                  <div className="label">Hard sessions · 14 d</div>
                  <div className="value num">{trends.hardSessions14}</div>
                </div>
                <div className="metric">
                  <div className="label">Longest ride · 28 d</div>
                  <div className="value num">{Math.floor(trends.longestRideMin28 / 60)}h{String(trends.longestRideMin28 % 60).padStart(2, '0')}</div>
                </div>
                <div className="metric">
                  <div className="label">Lifts · 28 d</div>
                  <div className="value num">{trends.strengthSessions28}</div>
                </div>
              </div>
            </div>
          ) : (
            <p className="muted">No zone data yet.</p>
          )}
        </div>
        )}
      </div>
      )}
      <HeatCard heat={v.heat} />
      {toast}
    </>
  );
}
