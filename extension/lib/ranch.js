// The popup's rules, as functions of their arguments: no `chrome`, no DOM,
// no storage. `popup.js` draws and talks to Chrome and the API; what may be
// sent and which page may connect is decided here, where `bun test` reaches
// it (`ranch.test.ts`).

export const CONSOLES = ['app', 'admin'];

// ── addresses ────────────────────────────────────────────────────────

export function normalize(raw) {
  const text = (raw ?? '').trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

export function isLocal(hostname) {
  return hostname === 'localhost' || /^[\d.]+$/.test(hostname) || hostname.endsWith('.localhost');
}

// A Ranch deploy serves the API on `api.` of the domain: the admin console
// is `admin.<domain>`, the app the domain itself (ranch.cleanslice.org ↔
// api.ranch.cleanslice.org). Localhost has no such rule — the API has its
// own port, and the person types it.
export function deriveApiUrl(consoleOrigin) {
  try {
    const url = new URL(consoleOrigin);
    if (url.hostname === 'localhost' || /^[\d.]+$/.test(url.hostname)) {
      return consoleOrigin;
    }
    const host = url.hostname.startsWith('admin.')
      ? url.hostname.slice('admin.'.length)
      : url.hostname.replace(/^(app|www)\./, '');
    url.hostname = `api.${host}`;
    return url.origin;
  } catch {
    return consoleOrigin;
  }
}

/**
 * The two consoles of one Ranch, from its API address: `api.<domain>`
 * serves the app at `<domain>` and the admin console at `admin.<domain>`.
 * Empty for a local stack, where each console has a port of its own and is
 * learnt from its tab.
 */
export function consolesOf(apiUrl) {
  try {
    const url = new URL(apiUrl);
    if (isLocal(url.hostname) || !url.hostname.startsWith('api.')) return {};
    const domain = url.hostname.slice('api.'.length);
    const at = (host) => {
      const u = new URL(url.origin);
      u.hostname = host;
      return u.origin;
    };
    return { app: at(domain), admin: at(`admin.${domain}`) };
  } catch {
    return {};
  }
}

/** Which console an address is, when nothing says: `admin.` is the admin's. */
export function consoleOfUrl(origin) {
  try {
    return new URL(origin).hostname.startsWith('admin.') ? 'admin' : 'app';
  } catch {
    return 'app';
  }
}

/** The consoles with one address set, as the console it is. */
export function withConsole(consoles, origin, name = consoleOfUrl(origin)) {
  return origin ? { ...consoles, [name]: origin } : { ...consoles };
}

// The site a host belongs to, approximated by its last two labels. Enough to
// tell ranch.cleanslice.org's API from a stranger's: no public-suffix list
// here, so a two-label suffix (co.uk) only makes the check stricter.
export function siteOf(hostname) {
  return isLocal(hostname) ? hostname : hostname.split('.').slice(-2).join('.');
}

/**
 * Whether a page may name this API (CLEAN-243). Any page can carry a
 * `ranch-api-url` meta; trusting it would send the next site's cookies
 * wherever that page says. Only an API of the page's own site, over https
 * unless it is a local stack.
 *
 * Necessary, and not enough for the Connect card: see `connectOffer`.
 */
export function trustedApiFor(pageOrigin, apiUrl) {
  try {
    const page = new URL(pageOrigin);
    const api = new URL(apiUrl);
    if (api.protocol !== 'https:' && !isLocal(api.hostname)) return false;
    return siteOf(api.hostname) === siteOf(page.hostname);
  } catch {
    return false;
  }
}

export function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return origin ?? '';
  }
}

// ── connecting ───────────────────────────────────────────────────────

/** The origin of a tab that is a website, or null. */
function originOfTab(tabUrl) {
  try {
    const url = new URL(tabUrl);
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * What the one-click Connect card would save for the page in this tab, or
 * null when the page gets no card (RANCH-79).
 *
 * `meta` is what the page says about itself: `{ apiUrl, console }`, read
 * from `<meta name="ranch-api-url">` and `<meta name="ranch-console">`. Any
 * page can carry those tags, and "an API of the page's own site" let in
 * every host under the same parent domain: a page on a sibling host — a
 * file share, a wiki, anything that serves somebody else's HTML — named the
 * real API, was offered as "your Ranch console", and was saved as the
 * address the sign-in button opens.
 *
 * So the page only gets to name the API. The consoles are the two addresses
 * that API's own address derives (`consolesOf`), the tab has to be exactly
 * one of them, scheme and port included, and which console it is comes from
 * which of the two it is. Nothing of the page's is saved: not its address
 * as it stands, not the console it calls itself.
 *
 * A local stack has no addresses to derive (each console is a port), so
 * there the rule is the one from before: a local page names a local API,
 * and the slot is the one the page says, or the app's.
 *
 * An installation whose API is not `api.<domain>` gets no card and uses the
 * typed form; `namesUncheckedRanch` is how the popup says so.
 */
export function connectOffer(tabUrl, meta) {
  const consoleUrl = originOfTab(tabUrl);
  const apiUrl = normalize(meta?.apiUrl);
  if (!consoleUrl || !apiUrl || !trustedApiFor(consoleUrl, apiUrl)) return null;

  const pageIsLocal = isLocal(new URL(consoleUrl).hostname);
  const apiIsLocal = isLocal(new URL(apiUrl).hostname);
  if (pageIsLocal !== apiIsLocal) return null;
  if (apiIsLocal) {
    const console = CONSOLES.includes(meta?.console) ? meta.console : consoleOfUrl(consoleUrl);
    return { apiUrl, console, consoleUrl, consoles: { [console]: consoleUrl } };
  }

  const consoles = consolesOf(apiUrl);
  const console = CONSOLES.find((name) => consoles[name] === consoleUrl);
  if (!console) return null;
  return { apiUrl, console, consoleUrl, consoles };
}

/**
 * A page that names a Ranch API and gets no card: the popup then says to
 * type the addresses, and to take them from whoever runs the Ranch — the
 * tip about one-click connecting would send the person in a circle. True
 * for a console of an installation whose API is not `api.<domain>`, and for
 * any page that only pretends; the popup shows neither's address.
 */
export function namesUncheckedRanch(tabUrl, meta) {
  return !!originOfTab(tabUrl) && !!normalize(meta?.apiUrl) && !connectOffer(tabUrl, meta);
}

// ── the page's cookies ───────────────────────────────────────────────

/**
 * Ranch's own sign-in cookies: one per console, and the one both shared
 * before (`session.types.ts` in the API; the test holds the two lists
 * together). The API leaves the same names out of whatever it is sent.
 */
export const RANCH_SESSION_COOKIE_NAMES = new Set([
  'ranch_session',
  'ranch_session_app',
  'ranch_session_admin',
]);

/**
 * The cookies of a hand-over, without Ranch's own (RANCH-79): every cookie
 * of the API host, and every cookie named like a Ranch session wherever it
 * sits.
 *
 * A hand-over gives an agent a site's sign-in. The session cookie on the
 * API host is the person's own sign-in to Ranch — alone it renews access
 * tokens as that person — and nothing else on that host is a site's
 * either. The popup used to leave Ranch out only by the tab's host name, so
 * on a tab that is a parent domain of the API host "the site's own
 * subdomains" took the API host in.
 */
export function withoutRanchCookies(cookies, apiUrl) {
  let apiHost = null;
  try {
    apiHost = new URL(apiUrl).hostname.toLowerCase();
  } catch {
    // No API address yet: the names still decide.
  }
  return cookies.filter((c) => {
    if (RANCH_SESSION_COOKIE_NAMES.has(c.name)) return false;
    const domain = String(c.domain ?? '').replace(/^\./, '').toLowerCase();
    return !(apiHost && domain === apiHost);
  });
}

export function normalizeSameSite(value) {
  switch ((value ?? '').toLowerCase()) {
    case 'strict':
      return 'Strict';
    case 'no_restriction':
    case 'none':
      return 'None';
    default:
      return 'Lax';
  }
}

export function toStorageStateCookie(c) {
  return {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: typeof c.expirationDate === 'number' ? Math.floor(c.expirationDate) : -1,
    httpOnly: !!c.httpOnly,
    secure: !!c.secure,
    sameSite: normalizeSameSite(c.sameSite),
  };
}

/**
 * Whether the browser sends cookie `c` to `url`'s host, on some path: a
 * host-only cookie to its own host, a domain cookie to that domain and
 * everything under it, a secure one over https only. The path is left out
 * on purpose — a sign-in cookie often lives on `/api/auth` alone and is
 * still what the site's session stands on.
 */
export function sentToHost(c, url) {
  if (c.secure && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  const domain = c.domain.replace(/^\./, '').toLowerCase();
  if (c.hostOnly) return host === domain;
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Every cookie the site's session may stand on: every one the browser sends
 * to this host on any path — parent domains included, where sign-ins like
 * `.google.com` live — and the ones of the site's own subdomains. Never
 * Ranch's own (`withoutRanchCookies`): the list returned here is the one
 * the popup counts, names on hover and sends, so the three cannot differ.
 *
 * Asked of Chrome per domain the host is under, then matched here
 * (CLEAN-243): asking by the page's URL leaves out a cookie scoped to
 * another path, and asking by the host's domain leaves out the parent
 * domains, so a `.example.com` cookie on `/api/auth` — the sign-in of a site
 * whose API shares its host — was in neither. Chrome never stores a cookie
 * on a public suffix, so walking up to the last two labels finds nothing
 * foreign; whatever a parent-domain query returns about sibling hosts is
 * dropped by `sentToHost`.
 *
 * `getAll` is `chrome.cookies.getAll`. `leftOut` is how many of Ranch's own
 * were in reach and are not in `cookies`.
 */
export async function readSiteCookies(tabUrl, apiUrl, getAll) {
  const none = { host: null, cookies: [], leftOut: 0 };
  if (!tabUrl) return none;
  let url;
  try {
    url = new URL(tabUrl);
  } catch {
    return none;
  }
  if (!/^https?:$/.test(url.protocol)) return none;
  const host = url.hostname.toLowerCase();
  const family = host.replace(/^www\./, '');
  const labels = host.split('.');
  const domains = isLocal(host)
    ? [host]
    : labels.slice(0, -1).map((_, i) => labels.slice(i).join('.'));
  const found = (await Promise.all(domains.map((domain) => getAll({ domain })))).flat();
  const seen = new Map();
  for (const c of found) {
    const domain = c.domain.replace(/^\./, '').toLowerCase();
    const ownSubdomain = domain.endsWith(`.${family}`) && (!c.secure || url.protocol === 'https:');
    if (sentToHost(c, url) || ownSubdomain) seen.set(`${c.domain}|${c.path}|${c.name}`, c);
  }
  const inReach = [...seen.values()].map(toStorageStateCookie);
  const cookies = withoutRanchCookies(inReach, apiUrl);
  return { host: url.hostname, cookies, leftOut: inReach.length - cookies.length };
}

// ── what the site is ─────────────────────────────────────────────────

// Catalogue entries claim domains; a page belongs to the one whose domain
// it is or is under.
export function detectService(catalogue, hostname) {
  if (!hostname) return null;
  const host = hostname.toLowerCase().replace(/^www\./, '');
  for (const item of catalogue ?? []) {
    if (item.mechanism !== 'browser' || !Array.isArray(item.domains)) continue;
    if (item.domains.some((d) => host === d || host.endsWith(`.${d}`))) return item;
  }
  return null;
}

// A label guessed from the page title, else the domain's first word.
// Labels allow [a-zA-Z0-9_:.-].
export function suggestLabel(title, host) {
  const apex = (host ?? '').replace(/^www\./, '').split('.')[0] ?? '';
  const guess = (title ?? '')
    .replace(/^\(\d+\)\s*/, '')
    .split(/[|/·•—–-]/)[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const junk = new Set(['', 'home', 'login', 'log-in', 'signin', 'sign-in', 'dashboard', 'feed', 'inbox']);
  return junk.has(guess) ? apex : guess.slice(0, 60);
}

export const LABEL_RE = /^[a-zA-Z0-9_:.-]+$/;
