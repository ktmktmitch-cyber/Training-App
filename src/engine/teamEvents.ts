// Team rides and meetings a coach sends: a note on each rider's intervals.icu calendar
// (tacoach-<date>-teamride-<id> / tacoach-<date>-meeting-<id>) with the start time in its
// start_date_local and the details as plain lines in its description, so it reads well in
// intervals.icu too. The rider's app reads it back, puts team rides in their week as a group
// ride (unless they've said they're not going) and offers "Add to calendar" links.
import { addDays } from './dates';
import type { CalendarEvent, GroupIntensity, ISODate } from './types';

export type TeamEventKind = 'ride' | 'meeting';
export type Rsvp = 'going' | 'not';

export interface TeamEvent {
  id: string;
  kind: TeamEventKind;
  date: ISODate;
  /** start time, 24 h "HH:MM" (null = no time set) */
  time: string | null;
  durationMin: number;
  title: string;
  location: string;
  notes: string;
  /** team ride: how hard it is */
  intensity?: GroupIntensity;
  /** team ride: a route link (Strava, RideWithGPS, …) */
  routeUrl?: string;
  /** team ride: the coach workout already sent for the day is the group ride */
  workoutName?: string | null;
  /** meeting: a video-call link */
  videoUrl?: string;
}

const KIND_TAG: Record<TeamEventKind, string> = { ride: 'teamride', meeting: 'meeting' };
const ID_RE = /^tacoach-(\d{4}-\d{2}-\d{2})-(teamride|meeting)-([a-z0-9]+)$/;

export const newTeamEventId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const teamEventExternalId = (ev: Pick<TeamEvent, 'date' | 'kind' | 'id'>) => `tacoach-${ev.date}-${KIND_TAG[ev.kind]}-${ev.id}`;
export const isTeamEventId = (x: string | null | undefined) => ID_RE.test(x ?? '');

export const INTENSITY_LABEL: Record<GroupIntensity, string> = { social: 'social / easy', tempo: 'tempo', hard: 'hard', race: 'race pace' };

export function fmtTime(t: string | null): string {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function fmtLen(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h${m ? String(m).padStart(2, '0') : ''}` : `${m} min`;
}

export const mapUrl = (location: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;

/** Title shown on calendars: "Team ride: Saturday hills" / "Team meeting: Race plan". */
export const teamEventName = (ev: TeamEvent) => `${ev.kind === 'ride' ? 'Team ride' : 'Team meeting'}: ${ev.title}`;

export function teamEventDescription(ev: TeamEvent): string {
  const lines = [
    `${ev.kind === 'ride' ? 'Team ride' : 'Team meeting'}${ev.time ? ` · starts ${fmtTime(ev.time)}` : ''}`,
    ev.location ? `Where: ${ev.location}` : '',
    ev.location ? `Map: ${mapUrl(ev.location)}` : '',
    ev.kind === 'ride' ? `Ride: ${fmtLen(ev.durationMin)} · ${INTENSITY_LABEL[ev.intensity ?? 'social']}` : `Length: ${fmtLen(ev.durationMin)}`,
    ev.workoutName ? `Workout: ${ev.workoutName}` : '',
    ev.routeUrl ? `Route: ${ev.routeUrl}` : '',
    ev.videoUrl ? `Video call: ${ev.videoUrl}` : '',
    ev.notes.trim() ? `Notes: ${ev.notes.trim()}` : '',
    'Reply Going / Not going in Training App.',
  ];
  return lines.filter(Boolean).join('\n');
}

/** The intervals.icu calendar note for a team event. */
export function teamEventIcu(ev: TeamEvent) {
  return {
    category: 'NOTE' as const,
    start_date_local: `${ev.date}T${ev.time ?? '00:00'}:00`,
    type: 'Note',
    name: teamEventName(ev),
    description: teamEventDescription(ev),
    external_id: teamEventExternalId(ev),
  };
}

function parseLen(s: string): number | null {
  const m = s.match(/^(?:(\d+)h(\d{2})?|(\d+) min)/);
  if (!m) return null;
  return m[3] ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2] ?? 0);
}

/** "… · starts 10:00 AM" → "10:00" */
export function timeFromText(s: string): string | null {
  const m = s.match(/starts (\d{1,2}):(\d{2}) (AM|PM)/);
  if (!m) return null;
  const h = (Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** Read a team event back from a calendar note (null if it isn't one). */
export function parseTeamEvent(e: CalendarEvent): TeamEvent | null {
  const m = (e.externalId ?? '').match(ID_RE);
  if (!m) return null;
  const kind: TeamEventKind = m[2] === 'teamride' ? 'ride' : 'meeting';
  const line = (k: string) => (e.description ?? '').split('\n').find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2).trim() ?? '';
  const ride = line('Ride');
  const [len, inten] = ride.split(' · ');
  const intensity = (Object.keys(INTENSITY_LABEL) as GroupIntensity[]).find((k) => INTENSITY_LABEL[k] === inten) ?? 'social';
  return {
    id: m[3],
    kind,
    date: m[1],
    // (intervals.icu keeps notes at midnight, so the time is read back from the description too)
    time: e.time ?? timeFromText(e.description ?? ''),
    durationMin: parseLen(kind === 'ride' ? len ?? '' : line('Length')) ?? (kind === 'ride' ? 120 : 60),
    title: e.name.replace(/^Team (ride|meeting): /, ''),
    location: line('Where'),
    notes: line('Notes'),
    ...(kind === 'ride' ? { intensity, routeUrl: line('Route') || undefined, workoutName: line('Workout') || null } : { videoUrl: line('Video call') || undefined }),
  };
}

export const teamEventsOn = (events: CalendarEvent[], date: ISODate): TeamEvent[] =>
  events
    .filter((e) => e.date === date)
    .map(parseTeamEvent)
    .filter((x): x is TeamEvent => !!x)
    .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));

/** The calendar without team events you've said you're not going to (so they leave your week). */
export function withoutDeclined(events: CalendarEvent[], rsvp: Record<string, Rsvp> | undefined): CalendarEvent[] {
  if (!rsvp || !Object.values(rsvp).includes('not')) return events;
  return events.filter((e) => {
    const t = (e.externalId ?? '').match(ID_RE);
    return !t || rsvp[t[3]] !== 'not';
  });
}

// ---------- calendar links ----------

const pad = (n: number) => String(n).padStart(2, '0');

/** Start and end as local wall-clock times (all-day when there's no start time). */
function span(ev: TeamEvent): { start: string; end: string; allDay: boolean } {
  if (!ev.time) return { start: ev.date, end: addDays(ev.date, 1), allDay: true };
  const [h, m] = ev.time.split(':').map(Number);
  const total = h * 60 + m + ev.durationMin;
  const endDate = addDays(ev.date, Math.floor(total / 1440));
  const em = total % 1440;
  return { start: `${ev.date}T${ev.time}:00`, end: `${endDate}T${pad(Math.floor(em / 60))}:${pad(em % 60)}:00`, allDay: false };
}

const compact = (s: string) => s.replace(/[-:]/g, '');

export function googleCalUrl(ev: TeamEvent): string {
  const s = span(ev);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: teamEventName(ev),
    dates: `${compact(s.start)}/${compact(s.end)}`,
    details: teamEventDescription(ev).replace(/\nReply Going.*$/, ''),
    location: ev.location,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export function outlookCalUrl(ev: TeamEvent): string {
  const s = span(ev);
  const q = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: teamEventName(ev),
    startdt: s.start,
    enddt: s.end,
    body: teamEventDescription(ev).replace(/\nReply Going.*$/, ''),
    location: ev.location,
    ...(s.allDay ? { allday: 'true' } : {}),
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q.toString()}`;
}

const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold long lines at 75 octets-ish (RFC 5545). */
const fold = (line: string) => line.match(/.{1,73}/gu)?.join('\r\n ') ?? line;

/** An .ics file with these events (Apple Calendar, or any calendar app that opens .ics files). */
export function teamEventsIcs(evs: TeamEvent[], stamp = new Date()): string {
  const now = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Training App//Team events//EN', 'CALSCALE:GREGORIAN'];
  for (const ev of evs) {
    const s = span(ev);
    out.push(
      'BEGIN:VEVENT',
      `UID:${teamEventExternalId(ev)}@training-app`,
      `DTSTAMP:${now}`,
      s.allDay ? `DTSTART;VALUE=DATE:${compact(s.start)}` : `DTSTART:${compact(s.start)}`,
      s.allDay ? `DTEND;VALUE=DATE:${compact(s.end)}` : `DTEND:${compact(s.end)}`,
      `SUMMARY:${icsEscape(teamEventName(ev))}`,
      ...(ev.location ? [`LOCATION:${icsEscape(ev.location)}`] : []),
      `DESCRIPTION:${icsEscape(teamEventDescription(ev).replace(/\nReply Going.*$/, ''))}`,
      'END:VEVENT',
    );
  }
  out.push('END:VCALENDAR');
  return out.map(fold).join('\r\n') + '\r\n';
}

/** The subscribe link for a rider's calendar feed, published by the team-dashboard next to team.json. */
export function calendarFeedUrl(teamUrl: string, athleteId: string): string | null {
  const id = athleteId.replace(/^i/, '');
  const raw = teamUrl.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\//);
  if (raw) return `https://${raw[1].toLowerCase()}.github.io/${raw[2]}/cal/i${id}.ics`;
  const pages = teamUrl.match(/^(https:\/\/[^/]+\.github\.io\/[^/]+)\//);
  if (pages) return `${pages[1]}/cal/i${id}.ics`;
  return null;
}
