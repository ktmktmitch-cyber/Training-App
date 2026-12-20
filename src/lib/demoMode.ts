/**
 * Demo mode: the app with an example rider and team, for showing it to people. It runs in its own storage
 * (nothing of yours is loaded or changed) and never talks to intervals.icu. It lasts for this browser tab;
 * open the site with ?demo=1 to start it, ?demo=0 (or "Exit demo") to leave.
 */
const KEY = 'ta.demoMode';
const NS = 'ta.demo.';

export function isDemoMode(): boolean {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get('demo') === '0') sessionStorage.removeItem(KEY);
    else if (q.has('demo')) {
      if (sessionStorage.getItem(KEY) !== '1') clearDemoStorage();
      sessionStorage.setItem(KEY, '1');
    }
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** Every demo starts fresh: edits made while showing the app aren't kept for next time. */
function clearDemoStorage() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(NS)) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

/** The link that opens the app in demo mode. */
export function demoLink(): string {
  return `${window.location.origin}${window.location.pathname}?demo=1#/week`;
}

export function setDemoMode(on: boolean) {
  try {
    if (on) {
      clearDemoStorage();
      sessionStorage.setItem(KEY, '1');
    } else sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  const url = `${window.location.origin}${window.location.pathname}#/week`;
  if (window.location.search) window.location.replace(url);
  else {
    window.location.hash = '#/week';
    window.location.reload();
  }
}
