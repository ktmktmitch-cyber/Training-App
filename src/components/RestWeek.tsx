import { fmtShort } from '../engine/dates';
import type { LastRest } from '../engine/periodization';

/** "Week of Nov 16 · 4 weeks ago (load 45 % of the weeks before)" — or why there isn't one. */
export function restWeekText(l: LastRest | null, short = false): string {
  if (!l) return short ? '—' : 'Not available yet (appears after the next team-data update)';
  if (l.week) {
    const ago = l.weeksAgo === 1 ? 'last week' : `${l.weeksAgo} weeks ago`;
    return short ? `${fmtShort(l.week)} · ${ago}` : `Week of ${fmtShort(l.week)} · ${ago} (load ${l.pct}% of the 3 weeks before)`;
  }
  return l.span >= 2 ? `None in the last ${l.span} weeks` : 'Not enough history yet';
}

/** The last week that was a rest week in practice, with a nudge when it's been a long time. */
export function LastRestCard({ last, who }: { last: LastRest; who?: string }) {
  const long = last.week ? (last.weeksAgo ?? 0) >= 6 : last.span >= 6;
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
        A week counts as a rest week when {who ? `${who}’s` : 'your'} training load was under 60 % of the three weeks before (or under 75 % with no hard sessions) — the same rule the plan uses.
        {long ? ' Most riders need one every 3–5 weeks to absorb training.' : ''}
      </p>
    </div>
  );
}
