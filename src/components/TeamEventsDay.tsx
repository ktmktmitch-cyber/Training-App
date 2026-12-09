import { fmtTime, googleCalUrl, mapUrl, outlookCalUrl, teamEventsIcs, teamEventsOn, type Rsvp, type TeamEvent } from '../engine/teamEvents';
import type { ISODate } from '../engine/types';
import { useApp } from '../lib/store';

function downloadIcs(ev: TeamEvent) {
  const blob = new Blob([teamEventsIcs([ev])], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ev.title.replace(/[^\w -]+/g, '').trim() || 'team-event'}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Team rides and meetings your coach sent for this day: time, place, your reply and calendar links. */
export function TeamEventsDay({ date }: { date: ISODate }) {
  const app = useApp();
  const evs = teamEventsOn(app.data.events, date);
  if (!evs.length) return null;
  const rsvp = app.settings.teamRsvp ?? {};
  const reply = (id: string, v: Rsvp) =>
    app.updateSettings((s) => {
      const cur = { ...(s.teamRsvp ?? {}) };
      if (cur[id] === v) delete cur[id];
      else cur[id] = v;
      return { ...s, teamRsvp: cur };
    });
  return (
    <div className="team-events" onClick={(e) => e.stopPropagation()}>
      {evs.map((ev) => {
        const mine = rsvp[ev.id];
        return (
          <div key={ev.id} className={`team-event ${mine === 'not' ? 'declined' : ''}`}>
            <div>
              <b>
                👥 {ev.kind === 'ride' ? 'Team ride' : 'Team meeting'}: {ev.title}
              </b>
              <span className="tiny muted">
                {ev.time ? ` · ${fmtTime(ev.time)}` : ''}
                {ev.location ? (
                  <>
                    {' · '}
                    <a href={mapUrl(ev.location)} target="_blank" rel="noreferrer">
                      {ev.location}
                    </a>
                  </>
                ) : null}
                {ev.routeUrl ? (
                  <>
                    {' · '}
                    <a href={ev.routeUrl} target="_blank" rel="noreferrer">
                      route
                    </a>
                  </>
                ) : null}
                {ev.videoUrl ? (
                  <>
                    {' · '}
                    <a href={ev.videoUrl} target="_blank" rel="noreferrer">
                      video call
                    </a>
                  </>
                ) : null}
              </span>
            </div>
            {ev.notes && <div className="tiny">{ev.notes}</div>}
            {mine === 'not' && ev.kind === 'ride' && (
              <div className="tiny muted">{ev.workoutName ? `Not going: do “${ev.workoutName}” on your own.` : 'Not going: it’s out of your week and the plan fills the day.'}</div>
            )}
            <div className="row">
              <div className="seg" role="radiogroup" aria-label="Your reply">
                <button type="button" role="radio" aria-checked={mine === 'going'} className={mine === 'going' ? 'on' : ''} onClick={() => reply(ev.id, 'going')}>
                  Going
                </button>
                <button type="button" role="radio" aria-checked={mine === 'not'} className={mine === 'not' ? 'on' : ''} onClick={() => reply(ev.id, 'not')}>
                  Not going
                </button>
              </div>
              <span className="tiny muted">Add to:</span>
              <a className="btn sm" href={googleCalUrl(ev)} target="_blank" rel="noreferrer">
                Google
              </a>
              <button type="button" className="btn sm" onClick={() => downloadIcs(ev)}>
                Apple
              </button>
              <a className="btn sm" href={outlookCalUrl(ev)} target="_blank" rel="noreferrer">
                Outlook
              </a>
            </div>
          </div>
        );
      })}
    </div>
  );
}
