# Implementation Plan: Server-rendered public pages, Russian under `/ru`

**Branch**: `feat/RANCH-46-app-ssr-locale-routes` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/046-app-ssr-locale-routes/spec.md`

## Summary

Turn on server rendering in the `app` console for the public and sign-in pages
and keep the console behind the sign-in and the share page client-rendered,
per route. Move the language into the address the way the team's other public
site does: English without a prefix, Russian under `/ru`, the browser's
language consulted only at the bare root. One server middleware, driven by a
pure `resolveAddress` and a route manifest, gives every page exactly one
address: `/en/…`, trailing slashes and prefix case get one `301`; doubled or
unknown prefixes and unknown paths get a real `404`. The `seo` plugin writes
the head per language (lang, canonical, `hreflang` alternates) and the sitemap
lists both languages. Every internal link goes through the locale helpers,
enforced by a new `route:check`. Existing addresses keep answering `200`.

## Technical Context

**Language/Version**: TypeScript 5, Vue 3, Nuxt 4.5.2 on Bun 1.4 (image) / Node (Nitro server output)

**Primary Dependencies**: `@nuxtjs/i18n` 10.6.0 (already installed; strategy changes), Nitro server middleware; no new dependency

**Storage**: N/A (one existing cookie, `i18n_redirected`)

**Testing**: `bun test` per slice in `app`, `bun test scripts` for repo checks, `npx nuxt typecheck`; live checks with curl and Playwright (quickstart)

**Target Platform**: the `app` container (Nitro node server) on Linux, behind any proxy or none

**Project Type**: web application: the `app` console of the monorepo (`api/`, `admin/`, `app/`)

**Performance Goals**: the landing's heading is in the first response (SC-008); server rendering adds no request from the app server to the API (research R7)

**Constraints**: no rule at a CDN (FR-017); run-time settings stay run-time (FR-004, `seo` ADR); no personal data in server HTML (FR-003); existing addresses keep `200` (FR-019)

**Scale/Scope**: 12 page files in 8 slices; about 28 files with internal navigation to route through the helpers; 2 languages

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Status | How |
| --- | --- | --- |
| I. The slice is the unit | Pass | Address rules, the route manifest and `stripLocale` live in `setup/i18n` (it already owns `LOCALES`); the head and sitemap stay in `seo`; the session rules stay in `user/auth`; the not-found page in `setup/error`. Other slices only switch their links to the locale helpers. `user/auth` imports the manifest through `setup/i18n`'s public `domain` export. |
| II. Twin consoles | Pass, stated | Touches the twin slices `common`, `setup`, `share`, `user` in `app` only. `admin` needs nothing: it is English-only by decision (`docs/i18n.md`), client-rendered, has no public page and no prefix; its `useShareLink` keeps producing `/share?token=…`, which stays valid (R10). The PR repeats this per slice after grepping both trees for each changed symbol (`stripLocale`, `restoresSession`, `PROTECTED_PREFIXES`, `setLocale`). |
| III. Secrets behind `api/` | Pass | No credential. No new `runtimeConfig.public` key. |
| IV. One entity, one store | Pass | No new store or entity. Server rendering hydrates the existing Pinia stores; the server-rendered pages do not fetch entities on the server (R7). |
| V. Console window, chat hands | N/A | No new console capability: addresses and rendering only. Agent tools return no console address that changes (R10). |
| VI. English source | Pass | New strings (not-found page) go into `en.json` and `i18n:sync`; `i18n:check` in CI. |
| VII. A rule stays a rule | Pass | Every decision is a lookup or a rule: `resolveAddress`, the manifest, the root detection, `route:check`. No model call. |
| Quality gate 4 (magic numbers) | Pass | The only numbers are HTTP statuses (301 permanent, 302 per-visitor, 404) with their reasons in the contract. |

Re-check after Phase 1: unchanged; the contracts add no store, credential or
capability.

## Project Structure

### Documentation (this feature)

```text
specs/046-app-ssr-locale-routes/
├── plan.md              # this file
├── research.md          # Phase 0: R1–R11
├── data-model.md        # Phase 1: Language, App route, Address resolution
├── quickstart.md        # Phase 1: live validation
├── contracts/
│   ├── addresses.md     # what the server answers for each address
│   ├── head.md          # head tags per page and the sitemap
│   └── route-check.md   # the route:check script
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code

```text
app/
├── nuxt.config.ts                         # ssr: true; routeRules from the manifest
└── slices/
    ├── setup/
    │   ├── i18n/
    │   │   ├── nuxt.config.ts             # strategy prefix_except_default, detection on root
    │   │   ├── locales.ts                 # + prefix per language
    │   │   ├── domain/
    │   │   │   ├── routes.ts              # NEW route manifest (pattern, render, access)
    │   │   │   ├── address.ts             # NEW resolveAddress, stripLocale, localeOf
    │   │   │   └── *.test.ts              # NEW table tests; manifest vs pages dir
    │   │   └── server/middleware/address.ts   # NEW 301 / 404 / Vary
    │   └── error/
    │       ├── error.vue (layer)          # NEW localized not-found page
    │       └── i18n/locales/en.json       # NEW strings
    ├── seo/
    │   ├── domain/seoHead.ts, seoPages.ts # per-language head, alternates, sitemap
    │   ├── server/plugins/seoHead.ts      # lang + translator per address
    │   └── plugins/seoTitle.client.ts     # renamed: client-only
    ├── user/auth/
    │   ├── middleware/auth.global.ts      # access from manifest, localePath redirects
    │   ├── domain/sessionRoutes.ts        # visitor page under /ru too
    │   └── components/auth/*/Provider.vue # localePath, registration flag client-only
    ├── common/
    │   ├── components/landing/**          # NuxtLinkLocale, switcher via switchLocalePath,
    │   │                                  #   API fetches client-only
    │   └── components/layout/Provider.vue # console switcher via switchLocalePath
    └── agent/ chat/ profile/ share/ template/ bridle/
                                           # literal paths → locale helpers
scripts/
├── route-check.ts                         # NEW
├── route-check.test.ts                    # NEW
└── route-check.allow.json                 # NEW
package.json                               # + "route:check"
.github/workflows/ci.yaml, build-images.yaml   # + route:check step
docs/i18n.md                               # addresses section: prefix rule, helpers, route:check
```

**Structure Decision**: all changes are in the `app` console, its slices, and
the repository's check scripts. `api/` and `admin/` are unchanged.

## Order of work (for /speckit-tasks)

1. `setup/i18n` domain: manifest, `resolveAddress`, `stripLocale`, tests first.
2. Strategy switch + server middleware + `routeRules`; error page.
3. `seo`: head and sitemap per language; `seoTitle` client-only.
4. `user/auth`: access and visitor rules through the manifest.
5. Links: `route:check` first (it lists the work), then every slice until it is clean; switchers.
6. Server-rendered pages: client-only fetches, browser-only code audit.
7. `docs/i18n.md`; CI steps; quickstart on a build; Playwright at 390/1440 px.

## Risks

- **Root detection on the server.** If `@nuxtjs/i18n` decides the root in the
  browser, the root would answer `200` and then switch: research R2 has the
  fallback (the middleware decides with the same rule).
- **Hydration mismatches** on the landing (time, motion, brand variant from a
  cookie). The brand variant cookie is readable on the server; time-dependent
  text must render in `onMounted` (R8).
- **A page added later without a manifest entry** would be 404. Guarded by the
  manifest-vs-pages test, which fails in CI, not in production.
- **Proxies that add a trailing slash**: would loop with FR-014. None known in
  our deployments; noted in `docs/i18n.md` for installers.

## Complexity Tracking

No violations.
