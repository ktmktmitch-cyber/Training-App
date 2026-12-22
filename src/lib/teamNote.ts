// The team, shared privately through intervals.icu. A coach's team standings live in a hidden note
// on 2099-12-30 in the coach's and each coached rider's own calendar, so only that coach and their
// riders can read them. The note is written by the coach's team-dashboard GitHub Action when there
// is one, or by the coach's own app (below) — both use the same id, so they update the same note.
import { addDays, diffDays, mondayOf } from '../engine/dates';
import { parseTeamData, riderFromData, type TeamData, type TeamFeedItem, type TeamRider } from '../engine/team';
import { countsForHours, isHardSession } from '../engine/trends';
import { dailyLoads, REST_LOOKBACK_DAYS } from '../engine/periodization';
import type { Activity, AthleteProfile, CalendarEvent, ISODate, Wellness } from '../engine/types';
import type { IcuEvent } from '../engine/icuExport';
import { fetchAthleteData, fetchEvents, pushEvents, type Connection } from './intervals';

export const TEAM_NOTE_DATE = '2099-12-30';
export const TEAM_NOTE_PREFIX = 'trainingapp-team-';
/** A team note this old is ignored (the coach stopped updating it). */
export const TEAM_NOTE_MAX_AGE_DAYS = 21;

export interface TeamNote {
  coachId: string;
  coachName: string;
  source: 'action' | 'app';
  savedAt: number;
  /** where the coach's team-dashboard publishes riders' calendar feeds (Action only) */
  feed: string | null;
  team: TeamData;
}

// ---------- gzip + base64 (built into browsers and Node 18+) ----------

async function streamBytes(input: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([input as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function encodeTeam(team: TeamData): Promise<string> {
  return toBase64(await streamBytes(new TextEncoder().encode(JSON.stringify(team)), new CompressionStream('gzip')));
}

export async function decodeTeam(gz: string): Promise<TeamData> {
  const bytes = await streamBytes(fromBase64(gz), new DecompressionStream('gzip'));
  return parseTeamData(JSON.parse(new TextDecoder().decode(bytes)));
}

// ---------- reading ----------

export async function parseTeamNote(e: CalendarEvent): Promise<TeamNote | null> {
  if (!e.externalId?.startsWith(TEAM_NOTE_PREFIX) || !e.description) return null;
  try {
    const d = JSON.parse(e.description) as { app?: string; coach?: { id?: string; name?: string }; source?: string; savedAt?: number; feed?: string; gz?: string };
    if (d.app !== 'trainingapp-team' || !d.gz || !d.coach?.id) return null;
    return { coachId: d.coach.id, coachName: d.coach.name ?? d.coach.id, source: d.source === 'action' ? 'action' : 'app', savedAt: Number(d.savedAt) || 0, feed: typeof d.feed === 'string' && /^https:\/\//.test(d.feed) ? d.feed : null, team: await decodeTeam(d.gz) };
  } catch {
    return null;
  }
}

/** Every team note in this athlete's own calendar (one per coach). */
export async function readTeamNotes(conn: Connection): Promise<TeamNote[]> {
  const evs = await fetchEvents(conn, TEAM_NOTE_DATE, TEAM_NOTE_DATE);
  const notes = await Promise.all(evs.map(parseTeamNote));
  return notes.filter((n): n is TeamNote => !!n);
}

/**
 * The team to show from the recent notes whose roster includes you: the one you picked, else your
 * own (you're its coach), else the biggest (a co-coach's smaller group loses to the main team),
 * newest first on a tie.
 */
export function pickTeamNote(notes: TeamNote[], meId: string | null, preferredCoach: string | null = null, now = Date.now()): TeamNote | null {
  const ok = notes
    .filter((n) => now - n.savedAt < TEAM_NOTE_MAX_AGE_DAYS * 86400_000)
    .filter((n) => !meId || n.coachId === meId || n.team.riders.some((r) => r.id === meId));
  const rank = (n: TeamNote) => [n.coachId === preferredCoach ? 1 : 0, meId && n.coachId === meId ? 1 : 0, n.team.riders.length, n.savedAt];
  return (
    ok.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return rb[i] - ra[i];
      return 0;
    })[0] ?? null
  );
}

// ---------- writing (coaches) ----------

export function teamNoteEvent(coach: { id: string; name: string }, gz: string, savedAt = Date.now()): IcuEvent {
  return {
    category: 'NOTE',
    start_date_local: `${TEAM_NOTE_DATE}T00:00:00`,
    type: 'Note',
    name: 'Training App team (used by the app — please keep)',
    description: JSON.stringify({ app: 'trainingapp-team', v: 1, coach, source: 'app', savedAt, gz }),
    external_id: `${TEAM_NOTE_PREFIX}${coach.id}`,
  };
}

/** Short names like the dashboard: first names, plus a last initial when two match. */
export function shortNames(people: { id: string; name: string }[]): Record<string, string> {
  const first = Object.fromEntries(people.map((p) => [p.id, (p.name.trim().split(/\s+/)[0] || p.id)]));
  return Object.fromEntries(
    people.map((p) => {
      const parts = p.name.trim().split(/\s+/);
      const clash = Object.values(first).filter((f) => f === first[p.id]).length > 1;
      return [p.id, clash && parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : first[p.id]];
    }),
  );
}

const round1 = (x: number) => Math.round(x * 10) / 10;

/** A team row from one athlete's intervals.icu data, with real distances and weekly load. */
export function riderFromLive(id: string, name: string, activities: Activity[], wellness: Wellness[], profile: AthleteProfile | null, asOf: ISODate): TeamRider {
  const r = riderFromData(id, name, activities, wellness, profile, asOf);
  const counted = activities.filter(countsForHours);
  const miles = (list: Activity[]) => list.reduce((s, a) => s + (a.distanceM ?? (a.movingSec / 3600) * 17 * 1609.34), 0) / 1609.34;
  const yearStart = `${asOf.slice(0, 5)}01-01`;
  const monday = mondayOf(asOf);
  r.miles_ytd = Math.round(miles(counted.filter((a) => a.date >= yearStart && a.date <= asOf)));
  r.weeks = r.weeks.map((w) => ({ ...w, miles: Math.round(miles(counted.filter((a) => diffDays(a.date, w.week) >= 0 && diffDays(addDays(w.week, 7), a.date) > 0))) }));
  r.recent_rides = r.recent_rides.map((x) => {
    const a = counted.find((c) => (c.startTime ?? `${c.date}T08:00:00`) === x.start && c.name === x.name);
    return a?.distanceM ? { ...x, miles: round1(a.distanceM / 1609.34) } : x;
  });
  r.weekly_load = Array.from({ length: 26 }, (_, i) => addDays(monday, -7 * (26 - i))).map((ws) => {
    const wk = activities.filter((a) => diffDays(a.date, ws) >= 0 && diffDays(addDays(ws, 7), a.date) > 0);
    return { week: ws, load: Math.round(wk.reduce((s, a) => s + (a.tss ?? 0), 0)), hard: wk.filter(isHardSession).length };
  });
  // daily loads for the rest-week rule on any 7 days in a row (the same days their own app looks at)
  const days = dailyLoads(activities, addDays(asOf, -REST_LOOKBACK_DAYS), addDays(asOf, -1));
  r.daily_load = { from: days[0].date, load: days.map((d) => Math.round(d.load)), hard: days.map((d) => d.hard) };
  return r;
}

export function teamFeed(riders: TeamRider[], asOf: ISODate): TeamFeedItem[] {
  return riders
    .flatMap((r) => r.recent_rides.filter((a) => diffDays(asOf, a.date) < 14).map((a) => ({ rider: r.rider, start: a.start, date: a.date, name: a.name, type: a.type, hours: a.hours, miles: a.miles, load: a.load })))
    .sort((a, b) => b.start.localeCompare(a.start))
    .slice(0, 30);
}

function updatedLabel(d = new Date()): string {
  return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(',', '');
}

/** Build the coach's team from intervals.icu (coach + every coached athlete). */
export async function buildTeam(conn: Connection, me: { id: string; name: string }, athletes: { id: string; name: string }[], asOf: ISODate): Promise<TeamData> {
  const people = [{ id: me.id, name: me.name }, ...athletes.filter((a) => a.id !== me.id)];
  const names = shortNames(people);
  const yearStart = `${asOf.slice(0, 5)}01-01`;
  const oldest = [yearStart, addDays(mondayOf(asOf), -7 * 26)].sort()[0];
  const riders: TeamRider[] = [];
  for (const p of people) {
    try {
      const d = await fetchAthleteData(conn, p.id === me.id ? '0' : p.id, oldest, asOf);
      riders.push(riderFromLive(p.id, names[p.id], d.activities, d.wellness, d.profile, asOf));
    } catch {
      riders.push({ ...riderFromData(p.id, names[p.id], [], [], null, asOf), state: 'blocked' });
    }
  }
  return { updated: updatedLabel(), today: asOf, riders, feed: teamFeed(riders.filter((r) => r.state === 'ok'), asOf) };
}

/** Write the team note to every coached rider's calendar, then the coach's own (only if a rider got it). */
export async function publishTeam(conn: Connection, coach: { id: string; name: string }, team: TeamData): Promise<{ ok: number; failed: string[] }> {
  const ev = teamNoteEvent(coach, await encodeTeam(team));
  let ok = 0;
  const failed: string[] = [];
  for (const r of team.riders) {
    if (r.state !== 'ok' || r.id === coach.id) continue;
    try {
      await pushEvents({ ...conn, athleteId: r.id }, [ev], []);
      ok++;
    } catch {
      failed.push(r.rider);
    }
  }
  if (ok) await pushEvents({ ...conn, athleteId: '0' }, [ev], []).catch(() => failed.push(coach.name));
  return { ok, failed };
}
