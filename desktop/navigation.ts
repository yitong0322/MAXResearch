// Where the app window may go. Pure rules; desktop/main.ts applies them to every page it hosts.
//
// The window shows MaxResearch (the local server's pages). Links to the web open in the user's browser.
// One flow has to leave and come back inside the window: the OpenRouter sign-in, which keeps its verifier in this
// window's sessionStorage and returns to the app with ?code=…. While that flow is on a page outside the app, the
// page may move between https sites (OpenRouter hands over to an identity provider) and may return to the app.

export type NavDecision = 'allow' | 'external' | 'deny';

const SIGN_IN_HOSTS = new Set(['openrouter.ai']);

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True for the app's own pages, including blob: pages it created. */
function isApp(url: URL, appOrigin: string): boolean {
  return url.origin === appOrigin;
}

function isOutsideApp(current: string, appOrigin: string): boolean {
  const cur = parse(current);
  return !!cur && (cur.protocol === 'https:' || cur.protocol === 'http:') && !isApp(cur, appOrigin);
}

/** The window is asked to load `target` while it shows `current`. */
export function decideNavigation(target: string, current: string, appOrigin: string): NavDecision {
  const to = parse(target);
  if (!to) return 'deny';
  if (isApp(to, appOrigin) && to.protocol !== 'blob:') return 'allow';
  if (isOutsideApp(current, appOrigin)) return to.protocol === 'https:' ? 'allow' : 'deny';
  if (to.protocol === 'https:' && SIGN_IN_HOSTS.has(to.hostname)) return 'allow';
  if (to.protocol === 'https:' || to.protocol === 'http:' || to.protocol === 'mailto:') return 'external';
  return 'deny';
}

/** The page at `opener` asks for a new window showing `target`. */
export function decideNewWindow(target: string, opener: string, appOrigin: string): NavDecision {
  if (isOutsideApp(opener, appOrigin)) {
    const to = parse(target);
    return to?.protocol === 'https:' ? 'allow' : 'deny';
  }
  if (target === 'about:blank') return 'allow';
  const to = parse(target);
  if (!to) return 'deny';
  if (isApp(to, appOrigin)) return 'allow';
  if (to.protocol === 'https:' || to.protocol === 'http:') return 'external';
  return 'deny';
}
