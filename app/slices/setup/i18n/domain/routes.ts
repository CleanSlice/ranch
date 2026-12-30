/**
 * Every page of the app console, once, without a language prefix (RANCH-46).
 *
 * Three things are read from this list and from nowhere else:
 *   - how a page renders: `server` pages arrive as complete documents a
 *     crawler can read; `client` pages are the console behind the sign-in and
 *     the share page, rendered in the browser as before (`app/nuxt.config.ts`
 *     turns server rendering off for them by `routeRules`);
 *   - who may open it: `signed-in` pages send a signed-out person to the
 *     sign-in page; the `visitor` page never restores the owner's session
 *     (CLEAN-239);
 *   - whether an address exists at all: an address that matches no entry is
 *     answered 404 by the server (`server/middleware/address.ts`), where a
 *     client-rendered app would otherwise answer 200 with its shell.
 *
 * A new page file without an entry here fails `routes.test.ts`.
 */

export type RouteRender = 'server' | 'client';
export type RouteAccess = 'public' | 'signed-in' | 'visitor';

export interface IAppRoute {
  /** Nuxt-style path without a language: `/agents/:id`. */
  pattern: string;
  render: RouteRender;
  access: RouteAccess;
}

export const APP_ROUTES: readonly IAppRoute[] = [
  { pattern: '/', render: 'server', access: 'public' },
  { pattern: '/install', render: 'server', access: 'public' },
  { pattern: '/blog', render: 'server', access: 'public' },
  { pattern: '/blog/:slug', render: 'server', access: 'public' },
  { pattern: '/login', render: 'server', access: 'public' },
  { pattern: '/register', render: 'server', access: 'public' },
  // The first screens after signing up (RANCH-156).
  { pattern: '/onboarding', render: 'client', access: 'signed-in' },
  { pattern: '/agents', render: 'client', access: 'signed-in' },
  { pattern: '/agents/create', render: 'client', access: 'signed-in' },
  { pattern: '/agents/:id', render: 'client', access: 'signed-in' },
  { pattern: '/chats', render: 'client', access: 'signed-in' },
  { pattern: '/chats/:id', render: 'client', access: 'signed-in' },
  { pattern: '/templates', render: 'client', access: 'signed-in' },
  { pattern: '/profile', render: 'client', access: 'signed-in' },
  { pattern: '/profile/connect', render: 'client', access: 'signed-in' },
  // Where an MCP client sends a person to sign in (RANCH-123). Public: the
  // page says who asks before anybody is signed in, and signs them in itself.
  { pattern: '/connect/authorize', render: 'client', access: 'public' },
  { pattern: '/share', render: 'client', access: 'visitor' },
];

function segmentsOf(path: string): string[] {
  return path.split('/').filter(Boolean);
}

/**
 * The entry a path without a language belongs to, or null. Static segments
 * match exactly (case included: `/Install` is not `/install`), a `:param`
 * matches any one segment. A static match wins over a parameter
 * (`/agents/create` over `/agents/:id`), as in the router.
 */
export function matchRoute(path: string): IAppRoute | null {
  const target = segmentsOf(path);
  let best: IAppRoute | null = null;
  let bestStatic = -1;
  for (const route of APP_ROUTES) {
    const pattern = segmentsOf(route.pattern);
    if (pattern.length !== target.length) continue;
    let statics = 0;
    let ok = true;
    for (let i = 0; i < pattern.length; i++) {
      const part = pattern[i]!;
      if (part.startsWith(':')) continue;
      if (part !== target[i]) {
        ok = false;
        break;
      }
      statics++;
    }
    if (ok && statics > bestStatic) {
      best = route;
      bestStatic = statics;
    }
  }
  return best;
}

/**
 * The `routeRules` that keep the client-rendered pages in the browser, in
 * every language. Rules go by first segment (`/agents` and `/agents/**`);
 * `routes.test.ts` checks no server page shares one with a client page.
 */
export function clientRouteRules(prefixes: readonly string[]): Record<string, { ssr: false }> {
  const rules: Record<string, { ssr: false }> = {};
  const firsts = new Set(
    APP_ROUTES.filter((r) => r.render === 'client').map((r) => segmentsOf(r.pattern)[0]!),
  );
  for (const prefix of prefixes) {
    for (const first of firsts) {
      rules[`${prefix}/${first}`] = { ssr: false };
      rules[`${prefix}/${first}/**`] = { ssr: false };
    }
  }
  return rules;
}
