import { useState } from 'react';
import { addDays, today as todayISO } from '../engine/dates';
import { EXTERNAL_PREFIX } from '../engine/icuExport';
import { SYNC_EXTERNAL_ID } from '../lib/cloudSync';
import { fetchEvents, pushEvents } from '../lib/intervals';
import { useApp } from '../lib/store';

const UPDATED = 'December 28, 2026';

/** Every key this app keeps in the browser starts with "ta." */
export function clearLocalData() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('ta.'))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // storage disabled: nothing stored either
  }
}

/** Remove what the app put in your intervals.icu calendar: the settings note and upcoming planned workouts. */
export async function removeIcuData(conn: Parameters<typeof fetchEvents>[0]): Promise<number> {
  const today = todayISO();
  const evs = [...(await fetchEvents(conn, today, addDays(today, 70))), ...(await fetchEvents(conn, '2099-12-31', '2099-12-31'))];
  const ids = evs.map((e) => e.externalId ?? '').filter((id) => id === SYNC_EXTERNAL_ID || (id.startsWith(`${EXTERNAL_PREFIX}-`) && !id.startsWith('trainingapp-team-')));
  const unique = [...new Set(ids)];
  if (unique.length) await pushEvents(conn, [], unique);
  return unique.length;
}

export function RemoveDataCard() {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (app.settings.demo) return null;
  const connected = app.canPush;
  const run = async () => {
    const msg = connected
      ? 'Remove your Training App data?\n\n• Deletes the app’s settings note and upcoming planned workouts from your intervals.icu calendar\n• Clears everything the app saved in this browser (settings, plan history, journal, your API key)\n\nYour rides, wellness data and anything your coach added stay in intervals.icu. This can’t be undone.'
      : 'Clear everything the Training App saved in this browser (settings, plan history, journal)? This can’t be undone.';
    if (!confirm(msg)) return;
    setBusy(true);
    setErr(null);
    try {
      if (connected) await removeIcuData(app.icuConnection());
      clearLocalData();
      window.location.hash = '#/week';
      window.location.reload();
    } catch (e) {
      setErr(`Couldn’t reach intervals.icu (${(e as Error).message}). Nothing was removed; try again.`);
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h2>Remove my app data</h2>
      <p className="small ink2">
        Deletes what this app saved: in this browser, and{connected ? '' : ' (when connected)'} the settings note and upcoming planned workouts it put in your intervals.icu calendar. Your rides and wellness data in
        intervals.icu aren’t touched. Using the app on another device too? Run it there as well to clear that browser.
      </p>
      <div className="row">
        <button className="btn sm" onClick={run} disabled={busy}>
          {busy ? 'Removing…' : 'Remove my app data'}
        </button>
        <a className="small" href="#/privacy">
          Privacy & terms
        </a>
      </div>
      {err && <p className="small" style={{ color: 'var(--critical-ink)' }}>{err}</p>}
    </div>
  );
}

export function PrivacyPage() {
  return (
    <>
      <h1>Privacy & terms</h1>
      <p className="small muted">Last updated {UPDATED}</p>
      <div className="card guide stack">
        <h2>The short version</h2>
        <ul>
          <li>Training App is free and non-commercial: no ads, no payments, no analytics or tracking, and your data is never sold or shared for marketing.</li>
          <li>Your data stays in your browser and in your own intervals.icu account. The app has no database of its own.</li>
          <li>Your coach and teammates see what’s described under “Who can see what”.</li>
          <li>You can remove the app’s data at any time (Settings → Remove my app data).</li>
        </ul>

        <h2>What the app stores, and where</h2>
        <ul>
          <li>
            <b>In this browser</b> (local storage on your device): your intervals.icu athlete ID and API key, your settings and availability, plan history, check-ins and journal, and a cache of your
            intervals.icu data so the app opens quickly. It only leaves your device to talk to intervals.icu.
          </li>
          <li>
            <b>In your intervals.icu account</b>: the planned workouts the app sends, races you add in the app, a hidden note dated Dec 31, 2099 that syncs your settings between devices, and, if you’re on a
            team, a team note dated Dec 30, 2099 holding the team standings.
          </li>
          <li>
            The app reads your activities, wellness (HRV, resting heart rate, sleep, weight), power curves and calendar from intervals.icu to plan your training. Requests go straight from your browser to
            intervals.icu.
          </li>
        </ul>

        <h2>Who can see what</h2>
        <ul>
          <li>
            <b>You</b> see everything.
          </li>
          <li>
            <b>Your coach</b> sees what intervals.icu shares with coaches you’ve added in intervals.icu (your activities, wellness and calendar), and your app settings. Remove a coach in intervals.icu
            → Settings to stop this.
          </li>
          <li>
            <b>Your teammates</b> (riders with the same coach) see the team standings: your first name, weekly hours and miles, fitness and form, power bests and W/kg, and recent rides (name, date,
            start time, duration, distance, power). They don’t see your HRV, sleep, readiness or journal.
          </li>
          <li>
            <b>Calendar feed links</b> (Settings → Your calendar app) are web addresses anyone with the link can open: they show that rider’s team rides, races and planned workouts. Only share yours
            with your own calendar app.
          </li>
          <li>
            The team standings are built by an automated job in the coach’s GitHub repository. Older copies of the standings may remain in that repository’s history.
          </li>
        </ul>

        <h2>Cookies and tracking</h2>
        <ul>
          <li>No cookies, analytics, ads or tracking pixels. The app only uses your browser’s local storage for the data above, which it needs to work, so there’s nothing to consent to.</li>
          <li>Fonts are bundled with the app, so loading it doesn’t contact Google or other font services.</li>
        </ul>

        <h2>Services involved</h2>
        <ul>
          <li>
            <b>intervals.icu</b> holds your training data, under{' '}
            <a href="https://intervals.icu/privacy-policy.html" target="_blank" rel="noreferrer">
              its own privacy policy
            </a>
            .
          </li>
          <li>
            <b>GitHub Pages</b> hosts the website. Like any web host, GitHub may log basic request details such as IP addresses (
            <a href="https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement" target="_blank" rel="noreferrer">
              GitHub’s privacy statement
            </a>
            ).
          </li>
          <li>Strava is only used on a self-hosted copy of the app, and only if you connect it.</li>
        </ul>

        <h2>Removing your data</h2>
        <ul>
          <li>
            <b>Settings → Remove my app data</b> deletes the app’s settings note and upcoming planned workouts from your intervals.icu calendar and clears this browser. Do it on each device you use.
          </li>
          <li>To stop your coach and team seeing your data, remove the coach in intervals.icu → Settings. Your data in intervals.icu itself is managed there.</li>
        </ul>

        <h2>Terms of use</h2>
        <ul>
          <li>
            <b>Not medical advice.</b> Training plans, readiness scores, estimates (FTP, VO2max) and fuelling targets are general fitness guidance generated automatically, not medical advice. Check with a
            doctor before starting a new training programme, and stop and get help if you feel unwell, dizzy or have chest pain.
          </li>
          <li>You train at your own risk. Ride safely and follow traffic laws; the app doesn’t know your conditions on the road.</li>
          <li>The app is provided as is, free of charge, without guarantees that it’s error-free or always available.</li>
          <li>Not intended for children under 13.</li>
        </ul>

        <h2>Questions</h2>
        <p className="small ink2">Ask your team coach. Changes to this page are shown by the date at the top.</p>
      </div>
    </>
  );
}
