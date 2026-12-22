import { fmtShort } from '../engine/dates';
import { restOverdue, type LastRest } from '../engine/periodization';

/** "Week of Nov 16 · 4 weeks ago (load 45 % of the 3 weeks before)" — or why there isn't one. */
export function restWeekText(l: LastRest | null, short = false): string {
  if (!l) return short ? '—' : 'Not available yet (appears after the next team-data update)';
  if (l.inactive) return short ? 'Not training lately' : 'Not training lately — under 150 TSS in each of the last two weeks, so there’s no rest week due';
  if (l.week) {
    const ago = (l.weeksAgo ?? 0) <= 1 ? 'last week' : `${l.weeksAgo} weeks ago`;
    const dates = l.end ? `${fmtShort(l.week)} – ${fmtShort(l.end)}` : `Week of ${fmtShort(l.week)}`;
    if (short) return `${fmtShort(l.week)} · ${ago}${l.kind === 'break' ? ' (time off)' : ''}`;
    return `${dates} · ${ago} (${l.kind === 'break' ? `time off / very light: ${l.tss} TSS` : `load ${l.pct}% of the 3 weeks before`})`;
  }
  return l.span >= 2 ? `None in the last ${l.span} weeks` : 'Not enough history yet';
}

/** A teammate's last rest week — or why it can't be judged (Strava-only rides carry no load data). */
export function teamRestText(r: { hidden_strava?: number }, l: LastRest | null, short = false): string {
  if (teamRestUnclear(r, l)) return short ? 'Can’t tell (Strava rides)' : 'Can’t tell — Strava-only rides reach intervals.icu without their training load';
  return restWeekText(l, short);
}

/** With Strava-only rides hidden, a light week or "not training" may just be rides we can't see. */
export function teamRestUnclear(r: { hidden_strava?: number }, l: LastRest | null): boolean {
  return !!r.hidden_strava && (!l || l.inactive || l.kind !== 'rest');
}

/** The last week that was a rest week in practice, with a nudge when it's been a long time. */
export function LastRestCard({ last, who }: { last: LastRest; who?: string }) {
  const long = restOverdue(last);
  return (
    <div className="card">
      <div className="card-head">
        <h2>Last rest week</h2>
        {long && <span className="chip warn">Overdue</span>}
      </div>
      <p className="small" style={{ margin: 0 }}>
        <b>{restWeekText(last)}</b>
      </p>
      <p className="tiny muted" style={{ marginTop: 6 }}>
        Any 7 days in a row count as a rest week when {who ? `${who}’s` : 'your'} training load was under 60 % of the three weeks before (or under 75 % with no hard sessions) — the same rule the plan uses, and they don’t have to be a Monday–Sunday week. 7 days of time off (under 150 TSS) count too, and a rest week only becomes due once training averages 300+ TSS a week.
        {long ? ' Most riders need one every 3–5 weeks to absorb training.' : ''}
      </p>
    </div>
  );
}
