// Coach tools: put a workout on riders' intervals.icu calendars (coach access needed).
import { blocksToIcuText, ICU_TYPE, workoutDescription, type IcuEvent } from '../engine/icuExport';
import { instantiate, isCoachRestEvent } from '../engine/planner';
import type { ExportMode } from '../engine/targets';
import type { TeamRider } from '../engine/team';
import type { AthleteProfile, Block, ISODate, PlannedRace } from '../engine/types';
import type { WorkoutTemplate } from '../engine/workouts';
import { COACH_PREFIX, fetchRiderCalendar, pushEvents, type Connection } from './intervals';
import { isTeamEventId, teamEventExternalId, teamEventIcu, type Rsvp, type TeamEvent } from '../engine/teamEvents';
import { flatten, RACE_PREFIX, readDoc, restamp, unflatten, writeDoc, type SyncDoc } from './cloudSync';

/** tacoach-<date>-<templateId>-L<level>-<rand>: lets the rider's app rebuild the exact workout with their own numbers. */
export function coachExternalId(date: ISODate, templateId: string, level: number): string {
  return `${COACH_PREFIX}-${date}-${templateId}-L${level}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function coachError(e: Error, name: string): string {
  return /403|forbidden|permission/i.test(e.message)
    ? `${name} hasn’t added you as their coach on intervals.icu (or not with permission to edit their calendar).`
    : e.message;
}

export interface SendResult {
  rider: TeamRider;
  ok: boolean;
  detail: string;
}

/**
 * Send one library workout to several riders on the same day. Each rider gets it scaled to
 * their own numbers: power from their FTP in intervals.icu (or eFTP from the team data), heart
 * rate from their LTHR; runs and swims as % of their own threshold pace.
 */
export async function sendToRiders(
  conn: Connection,
  riders: TeamRider[],
  t: WorkoutTemplate,
  durationMin: number,
  level: number,
  date: ISODate,
  mode: ExportMode,
  note: string,
  onProgress?: (done: number) => void,
  /** a resend of a planned week: replaces the coach workout already on that day (no second copy) */
  replaceDay = false,
  /** "if you can't: …": sent as a backup note with its own steps (not a second workout for their Garmin), so their app can swap to it */
  backup?: { name: string; text: string; blocks: Block[] },
): Promise<SendResult[]> {
  const out: SendResult[] = [];
  const queue = [...riders];
  let done = 0;
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift()!;
      try {
        const cal = await fetchRiderCalendar(conn, r.id, date, date);
        const profile: AthleteProfile | null = cal.profile;
        // a resend replaces the coach's workout that day; a workout always replaces a coach rest day
        const earlier = cal.events.filter((e) => e.date === date && (e.externalId ?? '').startsWith(`${COACH_PREFIX}-`) && !isTeamEventId(e.externalId) && (replaceDay || isCoachRest(e))).map((e) => e.externalId!);
        const ftp = Math.round(profile?.ftp ?? profile?.eftp ?? r.eftp_watts ?? 0);
        const lthr = (t.sport === 'run' ? profile?.runLthr : null) ?? profile?.lthr ?? null;
        if ((t.sport ?? 'ride') === 'ride' && mode === 'power' && !ftp) throw new Error(`no FTP for ${r.rider} — set one in intervals.icu`);
        if (mode === 'hr' && !lthr) throw new Error(`no threshold HR for ${r.rider} in intervals.icu — use power/pace instead`);
        const w = instantiate(t, durationMin, level, profile?.weightKg ?? null, undefined, []);
        // Relative targets (% FTP, HR zones, % pace): intervals.icu turns them into each rider's own
        // watts / bpm / pace, and keeps them right if their FTP or zones change later.
        const desc = [note.trim() ? `Coach: ${note.trim()}` : '', workoutDescription(w, mode), backup ? `If you can’t: ${backup.name} (${backup.text})` : ''].filter(Boolean).join('\n\n');
        const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
        const backupEv = backup
          ? [
              {
                category: 'NOTE' as const,
                start_date_local: `${date}T00:00:00`,
                type: ICU_TYPE[backup.blocks.length ? (t.sport ?? 'ride') : 'ride'],
                name: `Backup: ${backup.name}`,
                moving_time: Math.round(backup.blocks.reduce((a, b) => a + b.reps * b.steps.reduce((x, s) => x + s.durationSec, 0), 0)),
                description: [`If you can’t do “${w.name}”: ${backup.text}`, blocksToIcuText(backup.blocks, mode, undefined, t.sport ?? 'ride')].join('\n\n'),
                external_id: `${COACH_PREFIX}-${date}-backup-${stamp}`,
              },
            ]
          : [];
        await pushEvents(
          { ...conn, athleteId: r.id },
          [
            {
              category: 'WORKOUT',
              start_date_local: `${date}T00:00:00`,
              type: ICU_TYPE[t.sport ?? 'ride'],
              name: w.name,
              description: desc,
              moving_time: Math.round(w.durationMin * 60),
              icu_training_load: w.tss,
              external_id: coachExternalId(date, w.templateId, w.level ?? level),
            },
            ...backupEv,
          ],
          // the coach's ride replaces the rider's own app ride that day (no second ride on their Garmin)
          [...((t.sport ?? 'ride') === 'ride' ? [`trainingapp-${date}-ride`] : []), ...earlier],
        );
        out.push({ rider: r, ok: true, detail: `targets follow their ${(t.sport ?? 'ride') === 'ride' ? (mode === 'hr' ? `LTHR (${lthr} bpm now)` : `FTP (${ftp} W now)`) : mode === 'hr' ? `LTHR (${lthr} bpm now)` : 'threshold pace'}` });
      } catch (e) {
        out.push({ rider: r, ok: false, detail: coachError(e as Error, r.rider) });
      }
      onProgress?.(++done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return riders.map((r) => out.find((x) => x.rider.id === r.id)!);
}

/** tacoach-<date>-rest-<rand>: a rest day from the coach (a note on the rider's calendar). */
export const isCoachRest = isCoachRestEvent;

/**
 * Send a rest day: a "Rest day" note on each rider's intervals.icu calendar. It replaces any workout you
 * sent for that day, and the rider's app takes the day off (removing its own ride from their Garmin).
 */
export async function sendRestToRiders(conn: Connection, riders: TeamRider[], date: ISODate, note: string, onProgress?: (done: number) => void): Promise<SendResult[]> {
  const out: SendResult[] = [];
  const queue = [...riders];
  let done = 0;
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift()!;
      try {
        const cal = await fetchRiderCalendar(conn, r.id, date, date);
        const earlier = cal.events.filter((e) => e.date === date && (e.externalId ?? '').startsWith(`${COACH_PREFIX}-`) && !isTeamEventId(e.externalId)).map((e) => e.externalId!);
        await pushEvents(
          { ...conn, athleteId: r.id },
          [
            {
              category: 'NOTE',
              start_date_local: `${date}T00:00:00`,
              type: 'Note',
              name: 'Rest day',
              description: ['Rest day from your coach — no training today.', note.trim() ? `Coach: ${note.trim()}` : ''].filter(Boolean).join('\n\n'),
              external_id: `${COACH_PREFIX}-${date}-rest-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
            },
          ],
          [`trainingapp-${date}-ride`, ...earlier],
        );
        out.push({ rider: r, ok: true, detail: earlier.length ? 'replaces the workout you’d sent' : 'their app takes the day off' });
      } catch (e) {
        out.push({ rider: r, ok: false, detail: coachError(e as Error, r.rider) });
      }
      onProgress?.(++done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return riders.map((r) => out.find((x) => x.rider.id === r.id)!);
}

/** A rider's synced app settings (from the settings note on their intervals.icu calendar). */
export async function readRiderSettings(conn: Connection, athleteId: string): Promise<{ settings: Record<string, unknown>; savedAt: number | null; device: string | null }> {
  const d = await readDoc({ ...conn, athleteId });
  return { settings: (d?.data.settings ?? {}) as Record<string, unknown>, savedAt: d?.savedAt ?? null, device: d?.device ?? null };
}

/**
 * Change a rider's app settings and write them back (re-reads first so nothing the rider changed
 * meanwhile is lost; only the fields you change get new timestamps, so the merge keeps theirs).
 */
export async function updateRiderSettings(conn: Connection, athleteId: string, mutate: (settings: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const c = { ...conn, athleteId };
  const cur: SyncDoc = (await readDoc(c)) ?? { app: 'trainingapp', v: 1, savedAt: 0, device: 'coach', stamps: {}, data: { settings: {} } };
  const before = flatten(cur.data);
  const data = { ...cur.data, settings: mutate(JSON.parse(JSON.stringify(cur.data.settings ?? {}))) };
  const after = flatten(data);
  const stamps = restamp(before, after, cur.stamps ?? {});
  await writeDoc(c, { ...cur, savedAt: Date.now(), device: 'coach', stamps, data: unflatten(after) });
}

/** The intervals.icu race event for a race added in the app (same external id the rider's own app uses, so it never doubles up). */
export function raceEvent(r: PlannedRace): IcuEvent {
  return {
    category: `RACE_${r.priority}`,
    start_date_local: `${r.date}T00:00:00`,
    type: 'Ride',
    name: r.name,
    description: 'Added by your coach in Training App.',
    moving_time: r.durationMin * 60,
    external_id: `${RACE_PREFIX}${r.id}`,
  };
}

/** Coach: add (or change) a race for a rider — in their app settings and straight onto their intervals.icu calendar. */
export async function addRiderRace(conn: Connection, athleteId: string, race: PlannedRace): Promise<void> {
  await updateRiderSettings(conn, athleteId, (s) => {
    const goal = { ...((s.goal as Record<string, unknown>) ?? {}) };
    const races = ((goal.races as PlannedRace[] | undefined) ?? []).filter((x) => x.id !== race.id);
    goal.races = [...races, race].sort((a, b) => a.date.localeCompare(b.date));
    return { ...s, goal };
  });
  await pushEvents({ ...conn, athleteId }, [raceEvent(race)], []);
}

/** Coach: remove a race from a rider's settings and their intervals.icu calendar. */
export async function removeRiderRace(conn: Connection, athleteId: string, raceId: string): Promise<void> {
  await updateRiderSettings(conn, athleteId, (s) => {
    const goal = { ...((s.goal as Record<string, unknown>) ?? {}) };
    goal.races = ((goal.races as PlannedRace[] | undefined) ?? []).filter((x) => x.id !== raceId);
    return { ...s, goal };
  });
  await pushEvents({ ...conn, athleteId }, [], [`${RACE_PREFIX}${raceId}`]);
}

/** The coach workouts already on riders' calendars for a day (to pick one as the team ride): name → riders who have it. */
export async function coachWorkoutsOn(conn: Connection, riders: TeamRider[], date: ISODate): Promise<{ name: string; riderIds: string[] }[]> {
  const found = new Map<string, string[]>();
  await Promise.all(
    riders.map(async (r) => {
      try {
        const cal = await fetchRiderCalendar(conn, r.id, date, date);
        for (const e of cal.events) {
          if (e.date !== date || e.category !== 'WORKOUT' || !(e.externalId ?? '').startsWith(`${COACH_PREFIX}-`)) continue;
          found.set(e.name, [...(found.get(e.name) ?? []), r.id]);
        }
      } catch {
        // no access to this rider's calendar: nothing to offer
      }
    }),
  );
  return [...found].map(([name, riderIds]) => ({ name, riderIds })).sort((a, b) => b.riderIds.length - a.riderIds.length);
}

/**
 * Send (or update) a team ride or meeting: a note on each rider's intervals.icu calendar with the start
 * time, place and details. A team ride that uses the day's coach workout is linked to it only for riders
 * who have that workout; everyone else gets it as a group ride of that length.
 * `previous` (an edit that moved the date) is removed first.
 */
export async function sendTeamEvent(
  conn: Connection,
  riders: TeamRider[],
  ev: TeamEvent,
  previous: TeamEvent | null,
  onProgress?: (done: number) => void,
): Promise<SendResult[]> {
  const out: SendResult[] = [];
  const queue = [...riders];
  let done = 0;
  const stale = previous && teamEventExternalId(previous) !== teamEventExternalId(ev) ? [teamEventExternalId(previous)] : [];
  const worker = async () => {
    while (queue.length) {
      const r = queue.shift()!;
      try {
        let mine = ev;
        let detail = 'on their calendar and in their week';
        if (ev.kind === 'ride' && ev.workoutName) {
          const cal = await fetchRiderCalendar(conn, r.id, ev.date, ev.date);
          const has = cal.events.some((e) => e.date === ev.date && e.category === 'WORKOUT' && e.name === ev.workoutName && (e.externalId ?? '').startsWith(`${COACH_PREFIX}-`));
          if (!has) {
            mine = { ...ev, workoutName: null };
            detail = `they don’t have “${ev.workoutName}”, so it’s in their week as a group ride`;
          } else detail = `“${ev.workoutName}” is the team ride`;
        } else if (ev.kind === 'meeting') detail = 'on their calendar';
        await pushEvents({ ...conn, athleteId: r.id }, [teamEventIcu(mine)], stale);
        out.push({ rider: r, ok: true, detail });
      } catch (e) {
        out.push({ rider: r, ok: false, detail: coachError(e as Error, r.rider) });
      }
      onProgress?.(++done);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return riders.map((r) => out.find((x) => x.rider.id === r.id)!);
}

/** Cancel a team event: remove it from these riders' calendars. */
export async function cancelTeamEvent(conn: Connection, riderIds: string[], ev: TeamEvent): Promise<string[]> {
  const failed: string[] = [];
  await Promise.all(
    riderIds.map(async (id) => {
      try {
        await pushEvents({ ...conn, athleteId: id }, [], [teamEventExternalId(ev)]);
      } catch {
        failed.push(id);
      }
    }),
  );
  return failed;
}

/** Each rider's reply to a team event (from their synced app settings): going, not going, or no reply (null). */
export async function teamEventReplies(conn: Connection, riderIds: string[], eventId: string): Promise<Record<string, Rsvp | null>> {
  const out: Record<string, Rsvp | null> = {};
  await Promise.all(
    riderIds.map(async (id) => {
      try {
        const { settings } = await readRiderSettings(conn, id);
        out[id] = ((settings.teamRsvp as Record<string, Rsvp> | undefined) ?? {})[eventId] ?? null;
      } catch {
        out[id] = null;
      }
    }),
  );
  return out;
}
