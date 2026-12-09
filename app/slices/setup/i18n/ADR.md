# The language is in the address, and the public pages render on the server (ADR)

**Date:** 2026-12-08
**Ticket:** RANCH-46
**Status:** accepted

## Problem

The `app` console was a client-only application, and its language lived in a
cookie. Two things followed:

- a crawler or a messenger that runs no JavaScript saw no page text, only the
  head the `seo` slice writes on the server. Search found the repository, not
  the site;
- one address carried two languages, so search could index at most one of
  them, and which one depended on a cookie a crawler does not keep.

## Decision

**Server rendering per route.** `ssr: true`, and `routeRules` turn it off for
the console behind the sign-in and the share page, in every language. The
landing, the install guide and the sign-in pages arrive as complete
documents. The console stays in the browser because its server does not see
the session (an httpOnly cookie on the API host), and nothing behind the
sign-in is indexed. The server-rendered pages ask the API nothing on the
server, so a page view does not depend on the app server reaching the API
under this install's address.

**English without a prefix, other languages under their code**
(`prefix_except_default`): `/install` is English, `/ru/install` Russian. Every
address that existed before stays valid as the English page: share links,
bookmarks, links in agent messages and the sitemap search had already read
need no redirect. The team's other public site uses the same scheme. Only the
bare root looks at the visitor: a remembered choice (the cookie the switcher
writes), or failing that the browser's language, sends them to `/ru` with a
302. A crawler sends neither and always gets the English landing.

**One page, one address, decided in the app.** A server middleware
(`server/middleware/address.ts`, rules in `domain/address.ts`) answers before
any page renders: `/en/…`, a trailing slash and a prefix in another case get
one 301 to the page's address; an unknown path, an unknown language and a
doubled prefix get a real 404. The failure this prevents was seen on another
site with language prefixes: an address with a trailing slash answered 200
with the default language's page, the canonical named yet another address,
and the fix was a redirect rule at the CDN. Ranch is installed by other
people, often with nothing in front of it, so the rules cannot live at a CDN.

**One route manifest** (`domain/routes.ts`) says, once per page, how it
renders and who may open it. The route rules, the auth middleware, the 404
rule and the share page's visitor status are all read from it, and a test
fails when a page file has no entry.

**Every internal address goes through the locale helpers**
(`<NuxtLinkLocale>`, `useLocalePath()`), enforced by `bun run route:check` in
CI.

## Consequences

- A new page is a page file plus a manifest entry. Without the entry the
  server answers 404 and `routes.test.ts` fails.
- Code that compares the current path (`route.path === '/share'`) must take
  the prefix off first (`stripLocale`). The share page under `/ru` must not
  restore the owner's session any more than `/share` does (CLEAN-239).
- A component on a server-rendered page renders its signed-out variant on the
  server and in the first browser render (`useSignedInView`), or hydration
  breaks for a signed-in visitor.
- A plugin that runs on the server runs once per request: anything it adds to
  a process-wide object (axios interceptors) belongs in the browser.
- A proxy that appends a trailing slash to every address would loop with the
  app's rule. None of ours does; an installer who adds one should not.
- `admin` is unchanged: it is English-only by decision (`docs/i18n.md`),
  client-rendered, and has no public page.

## Alternatives rejected

- Both languages prefixed (`/en`, `/ru`): every existing address would have
  needed a permanent redirect.
- Prerendering the public pages: the `seo` ADR forbids freezing run-time
  settings into a file.
- Rendering the whole console on the server: the session would have to move
  to a cookie the console's server can read, for no gain in search.
