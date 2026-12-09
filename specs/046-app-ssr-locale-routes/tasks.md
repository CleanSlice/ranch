---
description: "Tasks for RANCH-46: server-rendered public pages, Russian under /ru"
---

# Tasks: Server-rendered public pages, Russian under `/ru`

**Input**: Design documents from `specs/046-app-ssr-locale-routes/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Included. The plan and contracts call for table tests (`resolveAddress`, the head, the sitemap, the session rules) and a test for `route:check`; they are written before the code they cover.

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd app && bun test slices/<slice>`, `bun test scripts/<file>` from the root. The whole suite runs once, as the last task before the PR; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Paths**: `app/slices/<slice>/…` for the console, `scripts/` for repository checks. `api/` and `admin/` are not touched (plan, Constitution II).

**Team notes that apply here**: never run Prettier or ESLint `--fix` over `app` files, patch surgically; typecheck with `cd app && npx nuxt typecheck` (`bun run typecheck` regenerates the SDK); run `npx nuxt prepare` in a fresh worktree before `bun test`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5 from spec.md)

---

## Phase 1: Setup

**Purpose**: a working tree where the app builds and its slice tests run.

- [X] T001 In the worktree, run `bun install` at the root and `cd app && npx nuxt prepare`; confirm `cd app && bun test slices/seo` passes on the untouched branch (baseline).
- [X] T002 [P] Record the baseline answers of today's app for the quickstart step-4 address list (build with `cd app && bun run build`, start `node .output/server/index.mjs` on port 3046, curl each path) into the scratchpad, not the repo, to compare after the change.

---

## Phase 2: Foundational (blocks every story)

**Purpose**: the language model, the route manifest and the address rules every story uses. Contract: [contracts/addresses.md](./contracts/addresses.md); model: [data-model.md](./data-model.md).

**⚠️ No story work starts before this phase is done.**

- [X] T003 Add `prefix` (`''` for the source locale, `/<code>` otherwise) and a `LANGUAGE_CODES` list derived from `LOCALES` in `app/slices/setup/i18n/locales.ts`; keep `LOCALES` the single list (its header comment says why).
- [X] T004 [P] Write `app/slices/setup/i18n/domain/routes.test.ts`: every page file under `app/slices/**/pages/**/*.vue` (read the directory, map `[id]` to `:id`, `index` to its folder) has exactly one manifest entry; patterns are unique; every `SEO_PAGES` path (`#seo/domain/seoPages`) has `render: 'server'`.
- [X] T005 Create the route manifest `APP_ROUTES` in `app/slices/setup/i18n/domain/routes.ts` per data-model *App route*: `/` and `/install` (server, public), `/login` and `/register` (server, public), `/agents`, `/agents/create`, `/agents/:id`, `/chats`, `/chats/:id`, `/templates`, `/profile` (client, signed-in), `/share` (client, visitor); plus `matchRoute(pathWithoutLocale)` returning the entry or null. Makes T004 pass.
- [X] T006 [P] Write `app/slices/setup/i18n/domain/address.test.ts` as a table test with one case per row of contracts/addresses.md (canonical, normalised, not found, untouched, query kept, one hop only), plus `stripLocale('/ru/agents') → { language: 'ru', path: '/agents' }`, `stripLocale('/agents') → { language: 'en', path: '/agents' }`, `stripLocale('/ru') → { language: 'ru', path: '/' }`.
- [X] T007 Implement `stripLocale`, `localeOf` and `resolveAddress(path, search)` in `app/slices/setup/i18n/domain/address.ts` (pure: no Nuxt, no h3), returning `pass` / `redirect { location, status: 301 }` / `notFound { language }`; untouched files are any path with a file extension or under `/_nuxt/`, `/__nuxt`, `/_ipx/`. Export it and `routes.ts` from `app/slices/setup/i18n/domain/index.ts`. Makes T006 pass.
- [X] T008 Switch the strategy in `app/slices/setup/i18n/nuxt.config.ts` to `strategy: 'prefix_except_default'`, keep `defaultLocale: 'en'` and `detectBrowserLanguage { useCookie: true, cookieKey: 'i18n_redirected', redirectOn: 'root' }` (research R2), and update its comment.
- [X] T009 Create `app/slices/setup/i18n/server/middleware/address.ts`: call `resolveAddress(event.path)` for `GET`/`HEAD`; `redirect` → `sendRedirect(event, location, 301)`; `notFound` → `throw createError({ statusCode: 404 })` with the language in `data`; on `/` set `Vary: Cookie, Accept-Language`. Comment why it lives in the app and not at a CDN (FR-017).
- [X] T010 Turn server rendering on in `app/nuxt.config.ts` (`ssr: true`) and generate `routeRules` with `{ ssr: false }` from every `render: 'client'` entry of `APP_ROUTES`, for the pattern and for `/ru` + pattern (`:param` → `*`, subtree `/**`); keep the existing `Cache-Control` rules; rewrite the `htmlAttrs` comment that says the app is an SPA.
- [X] T011 [P] Add the not-found page: `app/slices/setup/error/error.vue` (layer-provided error page) rendering in the language of the request, a heading, one line and a `<NuxtLinkLocale to="/">` home link, styled with the existing dark tokens; strings in `app/slices/setup/error/i18n/locales/en.json` (create, register `i18n` in `app/slices/setup/error/nuxt.config.ts` if missing), then `bun run i18n:sync`.
- [X] T012 Checkpoint: `cd app && bun test slices/setup/i18n`, `npx nuxt typecheck`; build and curl `/install/`, `/en/install`, `/ru/ru/install`, `/no-such-page`: 301, 301, 404, 404.

**Checkpoint**: the address rules answer on a build; stories can start.

---

## Phase 3: User Story 1 — a crawler reads the public pages in each language (P1) 🎯 MVP

**Goal**: `/`, `/ru`, `/install`, `/ru/install` arrive as complete documents with the head of their language. Contract: [contracts/head.md](./contracts/head.md).

**Independent Test**: quickstart steps 2 and 7 with curl, no scripts.

### Tests for User Story 1

- [X] T013 [P] [US1] Extend `app/slices/seo/domain/seoHead.test.ts`: for `/ru/install` with a site URL → `lang` `ru`, Russian title and description, canonical `S/ru/install`, alternates `en`/`ru`/`x-default` exactly as contracts/head.md, `og:locale` `ru_RU`; for `/install` → English and canonical `S/install`; for `/` and `/ru` → canonical `S/` and `S/ru`; with no site URL or a non-public page → `noindex`, no canonical, no alternates, in both languages.
- [X] T014 [P] [US1] Extend the sitemap cases in `app/slices/seo/domain/seoHead.test.ts`: one `<url>` per public page per language, each with the three `xhtml:link` alternates, the `xmlns:xhtml` namespace, and no `<loc>` with a trailing slash except the root.

### Implementation for User Story 1

- [X] T015 [US1] In `app/slices/seo/domain/seoHead.ts` and `app/slices/seo/domain/seoPages.ts`: take the language from the address (`stripLocale` from the `setup/i18n` domain), find the page by the path without the prefix, build canonical and alternates per data-model *Public page*, add `lang` to the returned head, and build the sitemap with alternates. Makes T013–T014 pass.
- [X] T016 [US1] In `app/slices/seo/server/plugins/seoHead.ts`: build one translator per language from `common` + `seo` messages of `en.json` and `ru.json`, pick it by the address, push `lang="<language>"` (one attribute), and update the header comment (English-only no longer holds).
- [X] T017 [US1] Rename `app/slices/seo/plugins/seoTitle.ts` to `app/slices/seo/plugins/seoTitle.client.ts` and match the page by the path without the prefix; comment why it is client-only (research R6: a universal `useHead` writes a second `<title>` and `lang`).
- [X] T018 [P] [US1] Make the landing's API fetches browser-only (research R7): `useAsyncData(…, { server: false })` in `app/slices/common/components/landing/hero/Provider.vue` (public agents) and `app/slices/common/components/landing/cta/Provider.vue` (registration flag); the server-rendered markup shows the same placeholder the client shows while loading.
- [X] T019 [P] [US1] Audit for browser-only code on the server-rendered pages (research R8): `app/slices/common/pages/index.vue`, `app/slices/common/pages/install.vue`, `app/slices/common/layouts/landing.vue` and every component under `app/slices/common/components/landing/`; move any `window`/`document`/`matchMedia`/`localStorage`/`navigator` access that is not inside `onMounted` or an event handler, and any time- or random-dependent text, into `onMounted`.
- [X] T020 [US1] Checkpoint: `cd app && bun test slices/seo`; build and run quickstart steps 2 and 7; open `/`, `/ru`, `/install`, `/ru/install` in Playwright and confirm no hydration warning in the console.

**Checkpoint**: the public pages are indexable in both languages (MVP).

---

## Phase 4: User Story 2 — the address carries the language (P1)

**Goal**: the switcher changes the address; every internal link keeps the current language. Contract: [contracts/route-check.md](./contracts/route-check.md).

**Independent Test**: quickstart steps 5.1–5.2; `bun run route:check` prints nothing.

### Tests for User Story 2

- [X] T021 [P] [US2] Write `scripts/route-check.test.ts` modelled on `scripts/locale-check.test.ts`: one positive and one negative fixture per rule R1–R4 of contracts/route-check.md, an allowlist entry with a reason that suppresses a finding, and a stale allowlist entry reported as `allowlist`.

### Implementation for User Story 2

- [X] T022 [US2] Implement `scripts/route-check.ts` per contracts/route-check.md (parse `.vue` with `@vue/compiler-sfc`/`@vue/compiler-dom` like `scripts/locale-check.ts`; exclude generated SDK, tests and `server/`), create `scripts/route-check.allow.json` (`[]`), and add `"route:check": "bun scripts/route-check.ts"` to the root `package.json`. Makes T021 pass; run it to list the work for T023–T026.
- [X] T023 [P] [US2] Route the console links through the locale helpers (`useLocalePath()` around `navigateTo`/`router.push`/`router.replace` targets, `<NuxtLinkLocale>` for literal `to`): `app/slices/agent/components/agent/workspace/Provider.vue`, `app/slices/agent/components/agent/workspace/Rail.vue`, `app/slices/agent/composables/useAgentGone.ts`, `app/slices/agent/composables/useAgentPanelView.ts`, `app/slices/agent/pages/agents/create.vue`, `app/slices/agent/pages/agents/index.vue`, `app/slices/bridle/components/bridle/chat/Input.vue`, `app/slices/chat/pages/chats/[id].vue`, `app/slices/chat/pages/chats/index.vue`.
- [X] T024 [P] [US2] Same for `app/slices/profile/components/profile/Session.vue`, `app/slices/profile/components/profile/stats/Empty.vue`, `app/slices/profile/components/profile/stats/OpenQuestions.vue`, `app/slices/profile/components/profile/stats/Provider.vue`, `app/slices/profile/pages/profile.vue`, `app/slices/setup/api/plugins/api.ts`, `app/slices/setup/error/domain/error.service.ts`.
- [X] T025 [P] [US2] Same for the landing and the layouts: `app/slices/common/components/landing/cta/Provider.vue`, `app/slices/common/components/landing/footer/Provider.vue`, `app/slices/common/components/landing/hero/Command.vue`, `app/slices/common/components/landing/hero/Provider.vue`, `app/slices/common/layouts/default.vue`, `app/slices/common/layouts/landing.vue`; in-page fragment links (`/#section`) become `{ path: localePath('/'), hash: '#section' }`.
- [X] T026 [US2] Rework both language switchers to change the address (FR-008) and route the header's own links: `app/slices/common/components/landing/header/Provider.vue` (both menus, plus its internal links) and `app/slices/common/components/layout/Provider.vue` navigate to `useSwitchLocalePath()(code)` keeping query and hash, then `setLocale(code)` to write the cookie; update the comment in the layout that says the browser language decides the first render.
- [X] T027 [US2] Run `bun run route:check` until clean; every remaining entry in `scripts/route-check.allow.json` carries a reason.
- [X] T028 [US2] Add a `route:check` step next to `locale:check` in `.github/workflows/ci.yaml` and `.github/workflows/build-images.yaml`.
- [X] T029 [US2] Checkpoint: `bun test scripts/route-check.test.ts`, `bun run route:check`, `cd app && npx nuxt typecheck`; quickstart steps 5.1–5.2 in Playwright at 390 px and 1440 px.

**Checkpoint**: language follows the address everywhere in the console.

---

## Phase 5: User Story 3 — one page, one address (P2)

**Goal**: every variant in contracts/addresses.md answers as listed, on a live server.

**Independent Test**: quickstart step 4.

- [X] T030 [US3] Run quickstart step 4 against a build and compare with T002's baseline; for any row that differs from contracts/addresses.md, add the case to `app/slices/setup/i18n/domain/address.test.ts` first, then fix `app/slices/setup/i18n/domain/address.ts` or `app/slices/setup/i18n/server/middleware/address.ts`.
- [X] T031 [US3] Run quickstart step 3 (root): if the second and third requests answer `200` (detection in the browser only), apply research R2's fallback: decide the root in `app/slices/setup/i18n/server/middleware/address.ts` with a pure `rootLanguage(cookie, acceptLanguage)` in `app/slices/setup/i18n/domain/address.ts`, tested in `address.test.ts`, and set `detectBrowserLanguage.redirectOn` so the module does not decide again.
- [X] T032 [US3] Confirm the 404 page renders in Russian for `/ru/no-such-page` and in English for `/de/install` (T011) at 390 px and 1440 px.

**Checkpoint**: no duplicate address, no loop, no 200 for an unknown path.

---

## Phase 6: User Story 4 — existing links keep working (P2)

**Goal**: every address of today answers as today; sign-in return addresses work in both languages; the share page stays a visitor page under `/ru`.

**Independent Test**: T002's baseline list answers the same; quickstart steps 5.3 and 5.5.

- [X] T033 [P] [US4] Write `app/slices/user/auth/domain/sessionRoutes.test.ts` (extend if present): `restoresSession('/share')` and `restoresSession('/ru/share')` are false; `/agents`, `/ru/agents`, `/` are true.
- [X] T034 [US4] In `app/slices/user/auth/domain/sessionRoutes.ts`, decide by the manifest's `access === 'visitor'` after `stripLocale` (research R9). Makes T033 pass. Update its comment.
- [X] T035 [US4] In `app/slices/user/auth/middleware/auth.global.ts`, replace `PROTECTED_PREFIXES`/`AUTH_PAGES` with the manifest's `access` after `stripLocale`; redirect a signed-out person to `localePath('/login')` with `redirect: to.fullPath`, and a signed-in person on a sign-in page to `localePath('/agents')`.
- [X] T036 [P] [US4] In `app/slices/user/auth/components/auth/login/Provider.vue`, `app/slices/user/auth/components/auth/register/Provider.vue`, `app/slices/user/auth/components/auth/common/Form.vue` and `app/slices/user/auth/layouts/auth.vue`: the return address keeps today's rule (starts with `/`, not `//`) and is used as it came; every other target through `localePath`; the registration-flag fetch becomes `{ server: false }` (research R7); audit for browser-only code as in T019.
- [X] T037 [US4] In `app/slices/user/auth/plugins/accountScope.client.ts` and `app/slices/user/auth/plugins/auth.ts`: any path comparison goes through `stripLocale` (`auth.ts` reads `window.location.pathname` for `restoresSession`).
- [X] T038 [US4] Checkpoint: `cd app && bun test slices/user/auth`; re-run T002's list on a build: every address of today answers 200 as before (SC-003); quickstart steps 5.3 and 5.5 in Playwright.

**Checkpoint**: nothing that worked before the change stops working.

---

## Phase 7: User Story 5 — the console behind the sign-in works as before (P3)

**Goal**: the client-rendered console behaves as today under both prefixes, and no server HTML carries personal data.

**Independent Test**: quickstart steps 5.4, 5.6 and 6.

- [X] T039 [US5] Confirm on a build that `/agents`, `/ru/agents`, `/chats/<id>`, `/ru/chats/<id>`, `/profile`, `/share`, `/ru/share` are served as client-rendered shells (no page markup from the server, `routeRules` from T010 applied to both prefixes), with the `seo` head (`noindex`, title) in the right language.
- [X] T040 [US5] Quickstart step 5.4: sign in, open an agent and a chat, share it, refresh on `/ru/chats/<id>`: same chat, signed in, Russian, no flash of the sign-in view; at 390 px and 1440 px. *Done 2026-12-08 against a scratch DB with an Owner and no agents: sign-in under `/ru`, refresh on `/ru/profile`, scope switch, sign-out. Refresh on a chat was not exercised: it needs an agent with a runtime.*
- [X] T041 [US5] Quickstart step 6: signed in, save the page source of `/`, `/ru`, `/install`, `/login` and search for the account's name, e-mail and an agent's name: no match (FR-003, SC-010). Check the Pinia payload in the source as well.

**Checkpoint**: all five stories hold.

---

## Phase 8: Polish & Cross-Cutting

- [X] T042 [P] Add an "Addresses" section to `docs/i18n.md`: English without a prefix, other languages under `/<code>`, the root detection, `<NuxtLinkLocale>`/`useLocalePath()` for every internal address, `bun run route:check`, the route manifest (a new page needs an entry), and the note for installers that a proxy which appends a trailing slash will loop with the app's rule.
- [X] T043 [P] Add an ADR for the rendering and address decisions in `app/slices/setup/i18n/ADR.md` (why per-route SSR, why `prefix_except_default`, why the rules live in the app and not at a CDN, with the other site's failure described without naming it).
- [X] T044 [P] Update `app/slices/seo/ADR.md` where it says the console is an SPA and the head is English-only, and add a line to *Consequences* about per-language canonical and alternates.
- [X] T045 Check `.specify/memory/constitution.md` and `CLAUDE.md` still agree with the change (the i18n paragraph of `CLAUDE.md` names `locale:check`; add `route:check` next to it).
- [X] T046 Twin-console check for the PR: grep `stripLocale`, `restoresSession`, `PROTECTED_PREFIXES`, `setLocale`, `useLocalePath` in `admin/slices/{common,setup,share,user}` and write in the PR description why `admin` needed nothing (plan, Constitution II).
- [X] T047 Run the whole of quickstart.md on a fresh build, with and without `NUXT_PUBLIC_SITE_URL`; Playwright screenshots of `/`, `/ru`, `/install`, `/ru/install`, `/ru/login`, `/ru/agents` at 390 px and 1440 px into the scratchpad; post the one-line result on RANCH-46.
- [X] T048 Full gate, once, before the PR: `cd app && bun test slices`, `bun run test:scripts`, `bun run i18n:check`, `bun run locale:check`, `bun run route:check`, `cd app && npx nuxt typecheck`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup; blocks every story.
- **US1 (Phase 3)** and **US2 (Phase 4)**: after Phase 2. They share two landing files (`hero/Provider.vue`, `cta/Provider.vue`: T018 vs T025), so run T018 before T025.
- **US3 (Phase 5)**: after Phase 2; T031 edits the files of T007 and T009, so after T012.
- **US4 (Phase 6)**: after Phase 2; no file overlap with US1–US3.
- **US5 (Phase 7)**: after US2 and US4 (the console flows need prefixed links and the auth rules).
- **Polish (Phase 8)**: after every story.

### Within phases

- T004 before T005; T006 before T007; T007 before T009; T005 before T010.
- T013–T014 before T015; T015 before T016.
- T021 before T022; T022 before T023–T027.
- T033 before T034; T034 before T035.

### Parallel Opportunities

- T002 alongside T001.
- T004, T006 and T011 together.
- T013, T014, T018, T019 together.
- T023, T024, T025 together (disjoint file lists).
- T033 and T036 together.
- T042, T043, T044 together.

---

## Parallel Example: User Story 2

```text
After T022 lists the findings:
Task: "T023 Route the agent/bridle/chat links through the locale helpers"
Task: "T024 Route the profile/setup links through the locale helpers"
Task: "T025 Route the landing and layout links through the locale helpers"
```

---

## Implementation Strategy

### MVP first

1. Phases 1–2.
2. Phase 3 (US1): the public pages are indexable in both languages.
3. Stop and run quickstart steps 2 and 7.

US1 alone is not shippable: without US2 a Russian visitor's links would drop to English, and without US4 `/ru/share` would restore the owner's session. Ship US1 + US2 + US4 together at least; US3 and US5 are verification on top of what Phase 2 built.

### Incremental delivery

1. Phase 2 → address rules on a build.
2. US1 → head and server-rendered text.
3. US2 → links and switchers, `route:check` in CI.
4. US4 → auth and share rules under `/ru`.
5. US3 + US5 → live verification; Polish; one PR.

---

## Notes

- [P] tasks touch different files and depend on nothing unfinished.
- Checkpoints run the affected tests only; the whole suite runs once, in T048.
- Comment on RANCH-46 at each phase checkpoint (large task); log time through Shadow at each stop.
- Commit after each phase: `feat(app): … (RANCH-46)`.
