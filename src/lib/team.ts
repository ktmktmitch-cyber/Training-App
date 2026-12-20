import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDays } from '../engine/dates';
import { riderFromData, riderMetrics, rollTeamData, withLiveActivities, type DeepRider, type RiderMetrics, type TeamData, type TeamFeedItem } from '../engine/team';
import { demoData, type DemoOpts } from './demo';
import { fetchAthleteData, fetchCoachedAthletes, fetchEvents } from './intervals';
import { buildTeam, pickTeamNote, publishTeam, readTeamNotes, teamFeed, type TeamNote } from './teamNote';
import { readDoc } from './cloudSync';
import { load, save } from './storage';
import { useApp } from './store';

/** The original team-dashboard file. The app no longer reads it (teams come privately from each
 * rider's intervals.icu calendar, see teamNote.ts); kept for the calendar-feed link fallback. */
export const DEFAULT_TEAM_URL = 'https://raw.githubusercontent.com/ktmktmitch-cyber/team-dashboard/main/data/team.json';

const K_TEAM = 'ta.team.v1';
const K_DEEP = 'ta.teamdeep.v1';
/** Which team is shown (coach, where it came from, calendar-feed base) — read by Settings too. */
export const K_TEAM_META = 'ta.team.meta.v1';
/** The coach's own publishing: when the app last checked/published, so it runs at most every few hours. */
const K_PUBLISH = 'ta.team.publish.v1';
const HOUR = 3600_000;

export interface TeamMeta {
  coachId: string;
  coachName: string;
  source: 'action' | 'app';
  feed: string | null;
  /** other teams you're on (coach id → name), for the team picker */
  teams: { coachId: string; coachName: string }[];
}
const K_TEAM_PICK = 'ta.team.pick.v1';
// Several components use the team at once; share one read and one publish between them
let reading: { at: number; p: Promise<TeamNote[]> } | null = null;
let publishing: Promise<TeamNote | null> | null = null;
function readShared(conn: Parameters<typeof readTeamNotes>[0]): Promise<TeamNote[]> {
  if (!reading || Date.now() - reading.at > 10_000) reading = { at: Date.now(), p: readTeamNotes(conn) };
  return reading.p;
}

/** intervals.icu refused because the rider hasn't added this key's athlete as a coach. */
export const isNotShared = (e: Error) => /\b(401|403)\b|forbidden|unauthori[sz]ed|permission|access denied/i.test(e.message);

const DEMO_RIDERS: [string, string, DemoOpts][] = [
  ['demo-1', 'Alex', { seed: 11, scale: 1.2, ftp: 300, weightKg: 72 }],
  ['demo-2', 'Sam', { seed: 23, scale: 0.8, ftp: 240, weightKg: 64 }],
  ['demo-3', 'Jordan', { seed: 37, scale: 1.0, ftp: 278, weightKg: 79 }],
  ['demo-4', 'Riley', { seed: 51, scale: 0.6, ftp: 215, weightKg: 70, stopDaysAgo: 11 }],
  ['demo-5', 'Casey', { seed: 67, scale: 1.45, ftp: 322, weightKg: 75 }],
];

export function demoTeam(asOf: string): { team: TeamData; deep: Record<string, DeepRider> } {
  const deep: Record<string, DeepRider> = {};
  const riders = DEMO_RIDERS.map(([id, name, opts]) => {
    const d = demoData(asOf, opts);
    deep[id] = { activities: d.activities, wellness: d.wellness, profile: d.profile, fetchedAt: new Date().toISOString() };
    const r = riderFromData(id, name, d.activities, d.wellness, d.profile, asOf);
    if (id === 'demo-1' || id === 'demo-5') {
      r.p5s_pr = true;
      r.p12m_pr = id === 'demo-5';
      r.prs = [
        { rider: name, duration: '5 s', watts: r.p5s ?? 0, wkg: r.p5s && opts.weightKg ? Math.round((r.p5s / opts.weightKg) * 10) / 10 : null, date: addDays(asOf, -6), ride: 'Group ride' },
        ...(id === 'demo-5' ? [{ rider: name, duration: '12 min', watts: r.p12m ?? 0, wkg: r.p12m ? Math.round((r.p12m / 75) * 10) / 10 : null, date: addDays(asOf, -3), ride: 'Threshold 3×12' }] : []),
      ];
    }
    return r;
  });
  const feed: TeamFeedItem[] = teamFeed(riders, asOf);
  return { team: { updated: 'demo data', today: asOf, riders: riders.concat([{ ...riders[0], id: 'demo-6', rider: 'Taylor', state: 'blocked' }]), feed }, deep };
}

export interface TeamState {
  team: TeamData | null;
  metrics: Record<string, RiderMetrics>;
  deep: Record<string, DeepRider>;
  loading: boolean;
  error: string | null;
  deepProgress: { done: number; total: number } | null;
  deepAvailable: boolean;
  refresh: () => Promise<void>;
  loadDeep: () => Promise<void>;
  source: 'demo' | 'url';
  /** the coach whose team this is, and other teams you could switch to */
  meta: TeamMeta | null;
  pickTeam: (coachId: string) => void;
}

export function useTeam(): TeamState {
  const app = useApp();
  const demo = app.settings.demo;
  const [team, setTeam] = useState<TeamData | null>(() => (demo ? null : load<TeamData | null>(K_TEAM, null)));
  const [deep, setDeep] = useState<Record<string, DeepRider>>(() => (demo ? {} : load<Record<string, DeepRider>>(K_DEEP, {})));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deepProgress, setDeepProgress] = useState<{ done: number; total: number } | null>(null);
  const demoSet = useMemo(() => (demo ? demoTeam(app.asOf) : null), [demo, app.asOf]);

  const [meta, setMeta] = useState<TeamMeta | null>(() => (demo ? null : load<TeamMeta | null>(K_TEAM_META, null)));
  const meId = app.data.profile?.id ?? null;
  const connected = app.canPush;

  const show = useCallback((note: TeamNote | null, all: TeamNote[]) => {
    if (!note) {
      setTeam(null);
      setMeta(null);
      save(K_TEAM, null);
      save(K_TEAM_META, null);
      return;
    }
    const m: TeamMeta = {
      coachId: note.coachId,
      coachName: note.coachName,
      source: note.source,
      feed: note.feed,
      teams: all.map((n) => ({ coachId: n.coachId, coachName: n.coachName })),
    };
    setTeam(note.team);
    setMeta(m);
    save(K_TEAM, note.team);
    save(K_TEAM_META, m);
  }, []);

  /**
   * Coaches without a team-dashboard GitHub Action: build the team from intervals.icu and share it
   * through each rider's calendar. At most every 6 hours, and never while an Action keeps it fresh.
   */
  const publishIfCoach = useCallback(
    (notes: TeamNote[]): Promise<TeamNote | null> => {
      if (!publishing) publishing = publishNow(notes).finally(() => setTimeout(() => (publishing = null), 10_000));
      return publishing;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app, meId],
  );
  const publishNow = async (notes: TeamNote[]): Promise<TeamNote | null> => {
      if (!meId) return null;
      const mine = notes.find((n) => n.coachId === meId);
      const age = mine ? Date.now() - mine.savedAt : Infinity;
      if (mine && (mine.source === 'action' ? age < 26 * HOUR : age < 6 * HOUR)) return null;
      const last = load<{ at: number; athletes: number } | null>(K_PUBLISH, null);
      // Riders (no athletes) are checked once a day; coaches every 6 hours
      if (last && Date.now() - last.at < (last.athletes ? 6 : 24) * HOUR) return null;
      save(K_PUBLISH, { at: Date.now(), athletes: last?.athletes ?? 0 });
      const conn = app.getConnection();
      const athletes = (await fetchCoachedAthletes(conn).catch(() => [])).filter((a) => a.id !== meId);
      save(K_PUBLISH, { at: Date.now(), athletes: athletes.length });
      if (!athletes.length) return null;
      const name = app.data.profile?.name || meId;
      const built = await buildTeam(conn, { id: meId, name }, athletes, app.asOf);
      if (!built.riders.some((r) => r.id !== meId && r.state === 'ok')) return null;
      const res = await publishTeam(conn, { id: meId, name }, built);
      if (!res.ok) return null;
      return { coachId: meId, coachName: name, source: 'app', savedAt: Date.now(), feed: null, team: built };
  };

  const refresh = useCallback(async () => {
    if (demo || !connected) return;
    setLoading(true);
    setError(null);
    try {
      const notes = await readShared(app.getConnection());
      const preferred = load<string | null>(K_TEAM_PICK, null);
      const pickFrom = (list: TeamNote[]) => pickTeamNote(list, meId, preferred);
      show(pickFrom(notes), notes.filter((n) => pickTeamNote([n], meId)));
      // Coaches publish in the background and then show their own team
      publishIfCoach(notes)
        .then((own) => {
          if (!own) return;
          const all = [own, ...notes.filter((n) => n.coachId !== own.coachId)];
          show(pickFrom(all), all.filter((n) => pickTeamNote([n], meId)));
        })
        .catch(() => {});
    } catch (e) {
      setError(`Couldn’t read your team from intervals.icu (${(e as Error).message}).`);
    } finally {
      setLoading(false);
    }
  }, [demo, connected, app, meId, show, publishIfCoach]);

  const pickTeam = useCallback(
    (coachId: string) => {
      save(K_TEAM_PICK, coachId);
      save(`${K_TEAM}.at`, 0);
      refresh();
    },
    [refresh],
  );

  useEffect(() => {
    if (!demo && connected && (!team || Date.now() - (load<number>(`${K_TEAM}.at`, 0) || 0) > 30 * 60_000)) {
      save(`${K_TEAM}.at`, Date.now());
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demo, connected, meId]);

  const currentDeep = demoSet?.deep ?? deep;
  // Add rides synced since the last team update: yours from your live data, coached riders' from their loaded details
  const myId = meId;
  const myActs = app.data.activities;
  const current = useMemo(() => {
    const base = demoSet?.team ?? team;
    if (!base || demoSet) return base;
    const live: Record<string, import('../engine/types').Activity[]> = {};
    for (const [id, d] of Object.entries(deep)) if (!d.error && d.activities.length) live[id] = d.activities;
    if (myId && myActs.length) live[myId] = myActs;
    return withLiveActivities(rollTeamData(base, app.asOf), live);
  }, [demoSet, team, deep, myId, myActs, app.asOf]);
  // Detailed per-rider health data (HRV, readiness) is for the coach only
  const deepAvailable = !demo && app.canPush && (!app.account || app.account.role === 'coach');

  const loadDeep = useCallback(async () => {
    if (!current || demo) return;
    const ids = current.riders.filter((r) => r.state === 'ok').map((r) => r.id);
    const conn = app.getConnection();
    const asOf = app.asOf;
    const out: Record<string, DeepRider> = { ...deep };
    setDeepProgress({ done: 0, total: ids.length });
    let done = 0;
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift()!;
        try {
          // One retry after a short pause for anything but "not shared" (throttling, network blips)
          const d = await fetchAthleteData(conn, id, addDays(asOf, -63), asOf).catch(async (e: Error) => {
            if (isNotShared(e)) throw e;
            await new Promise((r) => setTimeout(r, 1500));
            return fetchAthleteData(conn, id, addDays(asOf, -63), asOf);
          });
          // Calendar (sick/injured/holiday days) and their synced app settings (planned breaks) — best effort
          const rc = { ...conn, athleteId: id };
          const [events, doc] = await Promise.all([fetchEvents(rc, addDays(asOf, -28), addDays(asOf, 90)).catch(() => undefined), readDoc(rc).catch(() => null)]);
          const st = doc?.data;
          const goal = (st?.settings as { goal?: { restWeeks?: string[]; awayWeeks?: string[]; offRanges?: { start: string; end: string; note?: string }[] }; prefs?: { sport?: string } } | undefined) ?? {};
          const sickDays = [
            ...Object.entries((st?.checkins ?? {}) as Record<string, { feel?: string }>).filter(([, c]) => c.feel === 'sick').map(([d]) => d),
            ...Object.entries((st?.journal ?? {}) as Record<string, string[]>).filter(([, t]) => t.includes('illness')).map(([d]) => d),
          ];
          out[id] = {
            ...d,
            events,
            plan: doc ? { restWeeks: goal.goal?.restWeeks ?? [], awayWeeks: goal.goal?.awayWeeks ?? [], offRanges: goal.goal?.offRanges ?? [], sickDays, sport: goal.prefs?.sport } : null,
            fetchedAt: new Date().toISOString(),
          };
        } catch (e) {
          const err = e as Error;
          const prev = out[id];
          // Keep the last good data if this was just a temporary failure
          if (prev && !prev.error && !isNotShared(err)) out[id] = { ...prev, stale: true };
          else out[id] = { activities: [], wellness: [], profile: null, fetchedAt: new Date().toISOString(), error: err.message, notShared: isNotShared(err) };
        }
        done++;
        setDeepProgress({ done, total: ids.length });
      }
    };
    await Promise.all([worker(), worker()]);
    setDeepProgress(null);
    const fresh = ids.map((id) => out[id]);
    if (fresh.length && fresh.every((d) => d.error)) {
      setError('Rider details are coach-only — they need the coach’s intervals.icu key. The standings above are the same for everyone.');
      return;
    }
    setDeep(out);
    save(K_DEEP, out);
  }, [current, demo, app, deep]);

  const metrics = useMemo(() => {
    const m: Record<string, RiderMetrics> = {};
    if (!current) return m;
    const asOf = current.today || app.asOf;
    for (const r of current.riders) if (r.state === 'ok') m[r.id] = riderMetrics(r, asOf, currentDeep[r.id]);
    return m;
  }, [current, currentDeep, app.asOf]);

  return { team: current, metrics, deep: currentDeep, loading, error, deepProgress, deepAvailable, refresh, loadDeep, source: demo ? 'demo' : 'url', meta: demo ? null : meta, pickTeam };
}
