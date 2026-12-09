# Research: Server-rendered public pages, Russian under `/ru`

Feature: [spec.md](./spec.md) · Task: RANCH-46 · Date: 2026-12-08

Versions in the tree: Nuxt 4.5.2, `@nuxtjs/i18n` 10.6.0, Bun 1.4 in the image.
The app image already runs the Nuxt server (Nitro): the `seo` slice has server
routes and a server plugin, so server rendering needs no new runtime.

## R1. Which pages render on the server, and how the rest stays a SPA

**Decision**: Turn server rendering on for the app (`ssr: true`) and turn it
off per route with `routeRules` (`ssr: false`) for the console behind the
sign-in and for the share page, in both languages. Server-rendered: `/`,
`/install`, `/login`, `/register`, the not-found page, and their `/ru` forms.

The list of routes and how each renders lives once, in a route manifest in the
`setup/i18n` slice (data-model: *App route*), and `routeRules` are generated
from it with both prefixes. A test checks that every page file under
`app/slices/**/pages` has a manifest entry, so a new page cannot be added
without saying how it renders.

**Rationale**: the spec (Q1) keeps the console client-rendered: its server does
not see the session (httpOnly cookie on the API host, path `/auth`), and
nothing behind the sign-in is indexed. Per-route `ssr: false` is the supported
hybrid mode; the client-only routes still get the server-written head (the
`seo` plugin) and still receive a real 404 from the address middleware (R4).

**Alternatives considered**: keep `ssr: false` globally and prerender the two
public pages: rejected, the `seo` ADR forbids freezing run-time settings into a
file. Server-render everything: rejected in Q1.

## R2. Address scheme: `prefix_except_default`

**Decision**: `strategy: 'prefix_except_default'`, `defaultLocale: 'en'`,
`detectBrowserLanguage: { useCookie: true, cookieKey: 'i18n_redirected',
redirectOn: 'root' }`: the configuration the team's other public site runs.
The cookie key is the one the console already writes, so a choice made before
the change carries over (spec, *Remembered choice*).

**Rationale**: every address that exists today stays the English address
(FR-019): share links, bookmarks, links in agent messages and the indexed
sitemap need no redirect. Only the Russian forms are new.

**Root behaviour (FR-011)**: the module's root detection gives a temporary
redirect to `/ru` for a remembered `ru` or, without one, a browser preferring
Russian; a crawler, with neither, gets the English landing. Because the root's
answer now depends on the visitor, the address middleware (R4) adds
`Vary: Cookie, Accept-Language` to the root; pages keep `Cache-Control:
no-cache` as today. The quickstart checks the status codes on a running server:
if the module answers the root on the client instead of with a server
redirect, the middleware takes over the root decision with the same rule
(kept as a pure function either way, so the rule is tested once).

**Alternatives considered**: `prefix` (`/en` and `/ru`): every existing address
would need a permanent redirect (the first draft of the spec). `no_prefix` with
SSR: one address, two languages, not indexable.

## R3. Internal navigation keeps the language

**Decision**: inside `app`, every internal address goes through the i18n
helpers: `<NuxtLinkLocale>` in templates, `useLocalePath()` around every
`navigateTo`/`router.push`/`router.replace` target. The language switchers
(landing header, console layout) use `useSwitchLocalePath()` and navigate,
instead of only `setLocale()`, so the address changes with the language
(FR-008); `setLocale` still writes the cookie.

A new script, `scripts/route-check.ts` (`bun run route:check`), fails when an
`app` file hands a literal internal path (`'/…'`) to `navigateTo`,
`router.push`, `router.replace`, `<NuxtLink to>` or `href` without the helper.
It follows `locale-check.ts`: no network, a JSON allowlist with a reason per
entry, no inline ignores, run in `ci.yaml` and `build-images.yaml` next to
`locale:check` (SC-006). Contract: [contracts/route-check.md](./contracts/route-check.md).

**Rationale**: about 28 files navigate by a literal path today. A one-time
rewrite drifts back the first time someone writes `navigateTo('/agents')`; a
check is a rule (constitution VII).

**Alternatives considered**: an ESLint rule: `app` has no lint step in CI and
console files are not run through the formatter. A router guard that re-adds
the prefix to any unprefixed navigation: hides the defect, navigates twice,
and breaks the rule that the address decides the language.

## R4. One address per page: the address middleware

**Decision**: one Nitro server middleware in `setup/i18n`
(`server/middleware/address.ts`) that calls a pure function
`resolveAddress(path, search)` and answers before any page renders:

| Request | Answer |
| --- | --- |
| a file that is not a page (robots, sitemap, icons, manifest, ownership file, `/_nuxt/**`, `/__nuxt*`, health) | untouched |
| `/en`, `/en/…` in any case | `301` to the path without the prefix |
| trailing slash (not the root) | `301` without it |
| prefix in another case (`/RU/…`) | `301` to lower case |
| any combination of the three | one `301` to the final form |
| `/ru/ru/…`, `/ru/en/…` | `404` |
| a path that matches no manifest route (`/de/install` included) | `404` |
| anything else | untouched (the page renders, or the root detection of R2 runs) |

The query string is copied onto every redirect; the browser keeps the fragment.
The whole table is the contract [contracts/addresses.md](./contracts/addresses.md)
and is a table test over `resolveAddress`, plus a run against a live server in
the quickstart.

**Rationale**: the failure seen on another site (`/en/` answering `200` with
the wrong language) comes from a router that matches loosely and a host that
falls back to the home page. Nuxt's router matches `/install/` as `/install`,
and a client-rendered route answers `200` with the shell for any path, so
without this middleware an unknown console path would be `200`. Doing it in
the app keeps every install correct without a CDN (FR-017). Matching against
the manifest, and not against the router at run time, keeps the function pure
and testable without a Nuxt instance.

**Alternatives considered**: Nitro `routeRules` redirects: cannot express
"any case" or "strip a trailing slash and the `/en` prefix in one hop", and
cannot 404 unknown paths. A CDN rule: rejected by FR-017.

## R5. The not-found page

**Decision**: add an error page (`error.vue`) provided by the `setup/error`
slice layer. The address middleware throws `createError({ statusCode: 404 })`;
the page renders in the language of the prefix, with a link home in that
language. Strings go into `setup/error`'s `en.json` and through `i18n:sync`.

**Rationale**: there is no error page today; Nuxt's default is unstyled and
English.

## R6. The head: one writer per tag

**Decision**: the `seo` server plugin stays the only writer of the crawler-
facing head (description, canonical, link preview, structured data, `noindex`)
and now writes it per language: `lang` from the address, title and description
in that language, `canonical` = the served address, and
`<link rel="alternate" hreflang>` for `en`, `ru` and `x-default` (= English)
on public pages. It loads both languages' messages at start-up (it already
imports `en.json`). `plugins/seoTitle.ts` becomes client-only
(`seoTitle.client.ts`): with server rendering on, a universal `useHead` would
write a second `<title>` and a second `lang` into the server's HTML.

The sitemap lists every public page in both languages with
`xhtml:link rel="alternate"` entries (FR-010, SC-002).

**Rationale**: two writers of the same tag produce duplicates in the HTML a
crawler reads. The server plugin already knows the path and the run-time
settings (FR-004) and has tests (`seoHead.test.ts`).

**Alternatives considered**: move the head into `useHead` in each page: the
client-rendered routes would lose their server-written `noindex` and title,
which crawlers of a private install rely on (RANCH-33).

## R7. Data the server-rendered pages fetch

**Decision**: on the server-rendered pages, fetches that go to the Ranch API
run in the browser only (`useAsyncData(…, { server: false })`): the landing's
public agents and registration flag, and the sign-in pages' registration flag.
The static text of the page is what the server renders.

**Rationale**: FR-003 (nothing personal) holds either way, but a server-side
call makes every page view depend on the app pod reaching the API under the
public `apiUrl`, which differs per install (in-cluster DNS, local `ranch dev`,
a fork behind a proxy). The indexing value is in the text, not in the agent
showcase. It can move to the server later as its own change.

**Alternatives considered**: fetch on the server with a short timeout and a
fallback: more failure modes for little search value now.

## R8. Browser-only code on server-rendered pages

**Decision**: audit the components of the four server-rendered pages and their
layouts (`landing`, `auth`): `window`, `document`, `matchMedia`,
`IntersectionObserver`, `localStorage`, `navigator` must sit in `onMounted`,
an event handler, or a `.client` plugin. Found so far: the landing header, the
hero atmosphere and the runtime section use them inside `onMounted`; the copy
button uses `navigator` in a click handler. `user/auth/plugins/auth.ts`
already returns early on the server. The check in the quickstart is "no
hydration mismatch warning and no server error on the four pages in both
languages".

## R9. Session and visitor-page rules under a prefix

**Decision**: `user/auth/middleware/auth.global.ts` and
`user/auth/domain/sessionRoutes.ts` decide by the route manifest's `access`
after removing the language prefix (`stripLocale` from `setup/i18n/domain`).
Without it, `/ru/share` would restore the owner's session (breaks CLEAN-239,
FR-020) and `/ru/agents` would not be protected. Redirects they make go
through `localePath`. The sign-in return address keeps today's rule (starts
with `/`) and is used as it came, prefix included.

## R10. Addresses produced outside `app`

**Decision**: no change. The API's share links and the admin console's
`useShareLink` produce `/share?token=…`, which stays the English share page
(FR-012 allows it).

## R11. Tests and checks

- `bun test slices/setup/i18n`: `resolveAddress` table, `stripLocale`, manifest
  vs pages directory.
- `bun test slices/seo`: head per language, alternates, sitemap.
- `bun test slices/user/auth`: session routes under `/ru`.
- `bun test scripts/route-check.test.ts`, then `bun run route:check`.
- `bun run i18n:check`, `bun run locale:check`, `npx nuxt typecheck` in `app`
  (`bun run typecheck` regenerates the SDK).
- Live: [quickstart.md](./quickstart.md) with curl (no scripts) and Playwright
  at 390 and 1440 px, both languages.
