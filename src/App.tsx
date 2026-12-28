import { useEffect, useState } from 'react';
import { Icon } from './components/ui';
import { AuthProvider, useAuth } from './lib/auth';
import { AppProvider, useApp } from './lib/store';
import { isDemoMode, setDemoMode } from './lib/demoMode';
import { LoginPage } from './pages/LoginPage';
import { CalendarPage } from './pages/CalendarPage';
import { RequireData } from './components/EmptyStates';
import { GuidePage } from './pages/GuidePage';
import { LibraryPage } from './pages/LibraryPage';
import { SeasonPage } from './pages/SeasonPage';
import { SettingsPage } from './pages/SettingsPage';
import { StrengthPage } from './pages/StrengthPage';
import { TeamPage } from './pages/TeamPage';
import { TrendsPage } from './pages/TrendsPage';
import { WeekPage } from './pages/WeekPage';
import { PrivacyPage } from './pages/PrivacyPage';

function MorePage() {
  return (
    <>
      <h1>More</h1>
      <div className="more-links">
        {[
          { id: 'library', label: 'Workout library', icon: 'library' as const },
          { id: 'season', label: 'Season plan', icon: 'season' as const },
          { id: 'strength', label: 'Strength', icon: 'strength' as const },
          { id: 'settings', label: 'Settings', icon: 'settings' as const },
          { id: 'guide', label: 'Guide & science', icon: 'guide' as const },
          { id: 'privacy', label: 'Privacy & terms', icon: 'guide' as const },
        ].map((x) => (
          <a key={x.id} className="card" href={`#/${x.id}`}>
            <Icon name={x.icon} size={20} />
            {x.label}
          </a>
        ))}
      </div>
    </>
  );
}

const ROUTES = [
  { id: 'week', label: 'Week', icon: 'week' as const, el: <RequireData title="Your week" what="your training plan"><WeekPage /></RequireData>, mobile: true },
  { id: 'calendar', label: 'Calendar', icon: 'calendar' as const, el: <RequireData title="Calendar" what="your calendar"><CalendarPage /></RequireData>, mobile: true },
  { id: 'season', label: 'Season', icon: 'season' as const, el: <SeasonPage />, mobile: false },
  { id: 'library', label: 'Library', icon: 'library' as const, el: <LibraryPage />, mobile: false },
  { id: 'progress', label: 'Progress', icon: 'trends' as const, el: <RequireData title="Progress" what="your progress"><TrendsPage /></RequireData>, mobile: true },
  { id: 'team', label: 'Team', icon: 'team' as const, el: <TeamPage />, mobile: true },
  { id: 'strength', label: 'Strength', icon: 'strength' as const, el: <StrengthPage />, mobile: false },
  { id: 'settings', label: 'Settings', icon: 'settings' as const, el: <SettingsPage />, mobile: false },
  { id: 'guide', label: 'Guide', icon: 'guide' as const, el: <GuidePage />, mobile: false },
  { id: 'privacy', label: 'Privacy', icon: 'guide' as const, el: <PrivacyPage />, mobile: false, hidden: true },
  { id: 'more', label: 'More', icon: 'more' as const, el: <MorePage />, mobile: true, hidden: true },
];

function useRoute() {
  const get = () => (window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'week').split('/')[0];
  const [r, setR] = useState(get);
  useEffect(() => {
    const f = () => {
      setR(get());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return r;
}

function Shell() {
  const route = useRoute();
  const app = useApp();
  const current = ROUTES.find((x) => x.id === (route === 'trends' ? 'progress' : route)) ?? ROUTES[0];
  const moreActive = ['season', 'strength', 'settings', 'guide', 'library', 'privacy', 'more'].includes(current.id);
  return (
    <div className="app">
      {app.settings.demo && (
        <div className="demo-bar" role="status">
          <span>
            <b>Demo mode</b> · an example rider and team. None of this is your data, and nothing is sent to intervals.icu.
          </span>
          <button className="btn sm" onClick={() => setDemoMode(false)}>
            Exit demo
          </button>
        </div>
      )}
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#/week" style={{ color: 'inherit', textDecoration: 'none' }}>
            <span className="brand-mark" style={{ color: '#fff' }}>
              <Icon name="bolt" size={15} />
            </span>
            Training App
          </a>
          <nav className="nav" aria-label="Main">
            {ROUTES.filter((x) => !x.hidden).map((x) => (
              <a key={x.id} href={`#/${x.id}`} className={x.id === current.id ? 'active' : ''}>
                {x.label}
              </a>
            ))}
          </nav>
          <div className="topbar-status row">
            {app.account && (
              <a className="chip" href="#/settings" style={{ textDecoration: 'none' }} title={`Signed in with intervals.icu (${app.account.id})`}>
                {app.account.name.split(' ')[0]}
                {app.account.role === 'coach' ? ' · coach' : ''}
              </a>
            )}
            {app.guest && <GuestLogin />}
            {app.settings.demo ? (
              <span className="chip">Demo</span>
            ) : app.data.source !== 'intervals' && !app.syncing ? (
              <a className="chip" href="#/settings" style={{ textDecoration: 'none' }}>
                Connect intervals.icu
              </a>
            ) : (
              <button className="btn sm ghost" onClick={() => app.sync().catch(() => {})} disabled={app.syncing} title="Sync from intervals.icu">
                <Icon name="sync" size={15} />
                {app.syncing ? 'Syncing…' : ''}
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="main">{current.el}</main>
      <nav className="bottom-nav" aria-label="Main">
        {ROUTES.filter((x) => x.mobile).map((x) => (
          <a key={x.id} href={`#/${x.id}`} className={x.id === current.id || (x.id === 'more' && moreActive) ? 'active' : ''}>
            <Icon name={x.icon} size={20} />
            {x.label}
          </a>
        ))}
      </nav>
    </div>
  );
}

function GuestLogin() {
  const auth = useAuth();
  return (
    <button className="btn sm" onClick={() => auth.setGuest(false)}>
      Log in
    </button>
  );
}

function Gate() {
  const auth = useAuth();
  const [demoMode] = useState(isDemoMode);
  if (auth.status === 'checking') return <div className="splash">Loading…</div>;
  if (demoMode)
    return (
      <AppProvider key="demo" demoMode>
        <Shell />
      </AppProvider>
    );
  if (auth.server?.accounts && !auth.user && !auth.guest) return <LoginPage />;
  // One isolated state container per person: switching user remounts everything
  const ns = auth.user ? `u:${auth.user.id}` : auth.guest ? 'guest' : 'local';
  return (
    <AppProvider key={ns}>
      <Shell />
    </AppProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
