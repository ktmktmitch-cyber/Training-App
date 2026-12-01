// Keep an open app current. The app is a static site: a tab left open (or a home-screen app resumed on a
// phone) keeps running the version it loaded, so fixes don't reach it until it's reloaded. This checks
// the deployed page for a newer build when the app opens, when you come back to it and every 15 min.
// Coming back to the app (or opening it) reloads straight away — at most once per new build, in case the
// host still serves the old page for a few minutes; otherwise a small "new version" bar offers a refresh.
const SCRIPT_RE = /<script[^>]+type="module"[^>]+src="([^"]+)"/;

function currentBuild(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  return s ? (s.getAttribute('src') ?? '').split('/').pop() ?? null : null;
}

async function deployedBuild(): Promise<string | null> {
  try {
    const res = await fetch(`./index.html?v=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const m = (await res.text()).match(SCRIPT_RE);
    return m ? m[1].split('/').pop() ?? null : null;
  } catch {
    return null;
  }
}

function showBar() {
  if (document.getElementById('update-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'update-bar';
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>A new version of the app is ready.</span>';
  const btn = document.createElement('button');
  btn.className = 'btn sm primary';
  btn.textContent = 'Refresh';
  btn.onclick = () => location.reload();
  bar.appendChild(btn);
  document.body.appendChild(bar);
}

export function startUpdateChecks(): void {
  const mine = currentBuild();
  if (!mine || /\.tsx?$/.test(mine)) return; // dev server: nothing to check
  const check = async (reloadNow: boolean) => {
    const live = await deployedBuild();
    if (!live || live === mine) return;
    let tried: string | null = null;
    try {
      tried = sessionStorage.getItem('ta.reloadedFor');
    } catch {
      /* storage unavailable */
    }
    if (reloadNow && tried !== live) {
      try {
        sessionStorage.setItem('ta.reloadedFor', live);
      } catch {
        /* storage unavailable */
      }
      location.reload();
    } else showBar();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check(true);
  });
  setInterval(() => void check(false), 15 * 60_000);
  void check(true);
}
