---

description: "Task list for spec 047: product analytics for the app console"
---

# Tasks: Product analytics for the app console

**Input**: Design documents from `/specs/047-app-product-analytics/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/config.md, contracts/ui.md, quickstart.md

**Tests**: included. The plan makes privacy a set of rules (route pattern, closed catalogue, scrubbing) and SC-003/SC-004 are only provable by tests, so each pure module gets a unit test and the stories share one e2e script against a stub collector.

**Running tests**: a checkpoint names the affected tests, never the whole suite: `cd app && bun test slices/analytics` (plus the slice a task touched, e.g. `bun test slices/agent`). The whole suite runs once, as the last task before the PR. The reason is in `CLAUDE.md`, *Running tests*.

**Working directory**: the RANCH-56 worktree, branch `feat/RANCH-56-app-product-analytics`. Fresh worktree: `cd app && bun install && npx nuxt prepare` before the first `bun test`.

**Repository rules that apply to every task**: no real client name, no team analytics host and no `phc_` key anywhere in the repo (examples use `https://analytics.example.com`); `admin/` and `app/` have no Prettier, so patch surgically and never run a formatter over a file; user-visible strings go through `app/slices/analytics/i18n/locales/en.json` and `bun run i18n:sync`, never a literal and never a hand-written `ru.json`; internal links use `NuxtLinkLocale` / `useLocalePath()`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: the user story from spec.md (US1–US4)

---

## Phase 1: Setup

**Purpose**: the dependency and the empty slice

- [X] T001 Add `posthog-js` to `app/package.json` `dependencies` pinned to an exact version (no `^`): use the version the team's other products send (`1.456.7` at planning time; check `npm view posthog-js versions` and take that one if it is still listed). Run `bun install` at the repo root so `bun.lock` updates; commit only `app/package.json` and `bun.lock`.
- [X] T002 Create the slice skeleton `app/slices/analytics/nuxt.config.ts` following `app/slices/setup/sentry/nuxt.config.ts` and `app/slices/share/nuxt.config.ts`: alias `#analytics` to the slice dir; `imports.dirs` for `composables`; `modules: ['@nuxtjs/i18n']` with `i18n: { langDir: 'locales', locales: LOCALES }` (import `LOCALES` from `../setup/i18n/locales`); `runtimeConfig.public.analyticsHost: process.env.NUXT_PUBLIC_ANALYTICS_HOST ?? ''` and `analyticsKey: process.env.NUXT_PUBLIC_ANALYTICS_KEY ?? ''`, with a comment saying both are public ingest values read at run time and empty means off (contracts/config.md). Add `app/slices/analytics/i18n/locales/en.json` with `{}` and run `bun run i18n:sync` to create `ru.json`.
- [X] T003 [P] Create `app/slices/analytics/index.d.ts` declaring nothing yet but the slice's public types export point, mirroring `app/slices/share/index.d.ts`, so later tasks import types from `#analytics/domain/...`.

---

## Phase 2: Foundational (blocks every story)

**Purpose**: the on/off switch, the closed catalogue, the scrubber and a `track()` that is a no-op when off. Nothing is sent yet.

### Tests first

- [X] T004 [P] Write `app/slices/analytics/domain/settings.test.ts` for `readAnalyticsSettings(pub)`: both empty → `{ enabled: false }`; host only or key only → disabled; host `https://analytics.example.com/` → trailing slash removed; host without scheme, `ftp://`, or with spaces → disabled; `http://localhost:8010` allowed, any other `http://` → disabled; key not starting with `phc_` → disabled; non-string values (`undefined`, numbers) → disabled. Only `toBe` / `toEqual` matchers (typecheck quirk in this repo).
- [X] T005 [P] Write `app/slices/analytics/domain/events.test.ts`: the catalogue has exactly the eight names from data-model.md; `isCatalogueEvent('anything_else')` is false; a type-level check that `track('chat_started', { text: 'x' })` does not compile (use a `// @ts-expect-error` line).
- [X] T006 [P] Write `app/slices/analytics/domain/scrub.test.ts` for `scrubEvent(event, origin)` (the `before_send` hook): `$current_url`, `$initial_current_url`, `$referrer`, `$initial_referrer` on the console's own origin lose query (except `utm_source|utm_medium|utm_campaign|utm_term|utm_content`) and hash; `/share?token=abc` → `/share`; an external referrer `https://news.example.org/a?b=1` is kept; `$pathname` stripped of the `/ru` prefix; any other string property that contains the console origin is cleaned the same way; an event name outside the catalogue and outside `$pageview|$identify|$set|$opt_in` returns `null`; `$set` properties other than `role` are removed; any property value containing `@` is removed.

### Implementation

- [X] T007 [P] Implement `app/slices/analytics/domain/settings.ts`: `export interface AnalyticsSettings { enabled: boolean; host: string; key: string }` and `readAnalyticsSettings(pub: { analyticsHost?: unknown; analyticsKey?: unknown }): AnalyticsSettings` per data-model.md *AnalyticsSettings*. Pure, no Nuxt imports. Makes T004 pass.
- [X] T008 [P] Implement `app/slices/analytics/domain/events.ts`: `export const ANALYTICS_EVENTS = ['signup_viewed','signup_submitted','signup_completed','login_completed','chat_started','agent_created','agent_shared','agent_pinned'] as const`; `export type AnalyticsEvents = (typeof ANALYTICS_EVENTS)[number]`; `export type AnalyticsEventProps = { [K in AnalyticsEvents]: Record<string, never> }` (no event carries properties in v1; adding one means widening this map with a boolean or a string union, never `string`); `isCatalogueEvent(name)`. A header comment says the list is closed on purpose (FR-009, FR-010). Makes T005 pass.
- [X] T009 [P] Implement `app/slices/analytics/domain/scrub.ts`: `cleanUrl(url, origin)`, `UTM_KEYS`, `scrubEvent(event, origin)` per T006 and data-model.md *Path cleaning*. Pure. Makes T006 pass.
- [X] T010 Implement `app/slices/analytics/composables/useAnalytics.ts`: module-level `let client: PostHogLike | null = null` with `setAnalyticsClient(c)` for the plugin, and `useAnalytics()` returning `{ enabled: computed, track<K extends AnalyticsEvents>(name: K, props?: AnalyticsEventProps[K]) }`. `track` is a no-op while `client` is null, swallows any thrown error (FR-013), never awaits. `PostHogLike` is a minimal local interface (`capture`, `identify`, `reset`, `opt_in_capturing`, `opt_out_capturing`) so tests and callers do not import the SDK.
- [X] T011 Implement the plugin `app/slices/analytics/plugins/analytics.client.ts` (`defineNuxtPlugin({ name: 'analytics', ... })`): read settings with `readAnalyticsSettings(useRuntimeConfig().public)`; if disabled, return immediately (no import, no request); if enabled, after `app:mounted` do `const { default: posthog } = await import('posthog-js')` inside try/catch (on failure: stay disabled, no error report) and `posthog.init(key, { api_host: host, cookieless_mode: 'on_reject', opt_out_capturing_by_default: true, person_profiles: 'identified_only', autocapture: false, capture_pageview: false, capture_pageleave: false, disable_session_recording: true, capture_performance: false, capture_heatmaps: false, capture_dead_clicks: false, capture_exceptions: false, disable_surveys: true, advanced_disable_flags: true, before_send: (e) => scrubEvent(e, window.location.origin) })`, each option with a one-line reason comment pointing at research.md R2/R3; then `setAnalyticsClient(posthog)`. No page views yet (US1). Do not read or apply consent yet (US4): `opt_out_capturing_by_default` already makes every visitor cookieless.

**Checkpoint**: `cd app && bun test slices/analytics` green; `npx nuxt typecheck` (not `bun run typecheck`, which regenerates the SDK) clean; dev server with no env vars loads no analytics chunk (network panel).

---

## Phase 3: User Story 1 — traffic and sign-ups on the public install (P1) 🎯 MVP

**Goal**: cookieless page views with clean paths, language and campaign tags, plus the sign-up funnel.

**Independent Test**: quickstart.md run 2, then register a new account and see `signup_viewed → signup_submitted → signup_completed` in the test project.

### Tests

- [X] T012 [P] [US1] Write `app/slices/analytics/domain/pagePath.test.ts` for `pageViewProps(route, origin)` where `route` is `{ name, matched: [{ path }], query }`: `/agents/:id` pattern from matched (never the real id); `/ru/chats/:id` → `$pathname: '/chats/:id'`, `locale: 'ru'`; route name `agents-id___ru` → `route: 'agents-id'`; no match → `/:unknown`; `utm_*` copied from query, other query keys dropped; `/share` with `token` in query → no token anywhere in the result; `$current_url` is origin + cleaned path + utm query.

### Implementation

- [X] T013 [US1] Implement `app/slices/analytics/domain/pagePath.ts` (`pageViewProps`) using the language codes from `app/slices/setup/i18n/locales.ts` (`LANGUAGE_CODES`, `localePrefix`) and the `___<code>` route-name suffix @nuxtjs/i18n adds. Pure. Makes T012 pass.
- [X] T014 [US1] In `app/slices/analytics/plugins/analytics.client.ts`, after init: send one `$pageview` for the current route (`router.currentRoute.value`) and register `router.afterEach((to, from, failure) => { if (!failure && to.fullPath !== from.fullPath) capture('$pageview', pageViewProps(to, origin)) })`. Same-path query changes that only differ outside `utm_*` do not send a second view.
- [X] T015 [P] [US1] Call `useAnalytics().track('signup_viewed')` in `onMounted` of `app/slices/user/auth/pages/register.vue`.
- [X] T016 [US1] In `app/slices/user/auth/components/auth/register/Provider.vue`, around the existing `await authStore.register(values.name, values.email, values.password)` (line ~25): `track('signup_submitted')` immediately before, `track('signup_completed')` after it resolves. Pass nothing from `values`.
- [X] T017 [P] [US1] In `app/slices/user/auth/components/auth/login/Provider.vue`, `track('login_completed')` after `authStore.login()` resolves and before the redirect.
- [X] T018 [US1] Twin check for T015–T017: grep `register.vue`, `register/Provider.vue`, `login/Provider.vue` under `admin/slices/user/auth/`; add nothing there (admin is out of scope, spec Assumptions) and note the files checked for the PR text in `specs/047-app-product-analytics/twin-check.md`.

**Checkpoint**: `cd app && bun test slices/analytics`; quickstart run 2 by hand against a test project.

---

## Phase 4: User Story 2 — which parts of the console are used (P2)

**Goal**: console actions as named events; signed-in users identified by id + role after consent.

**Independent Test**: quickstart.md run 3, steps 2–5.

### Tests

- [X] T019 [P] [US2] Write `app/slices/analytics/domain/identity.test.ts` for `identityAction(prevId, nextId, consent)` → `'none' | 'identify' | 'reset' | 'reset-identify'`: no consent → always `'none'`; `null → id` → `'identify'`; `id → null` → `'reset'`; `a → b` → `'reset-identify'`; same id → `'none'`.

### Implementation

- [X] T020 [US2] Implement `app/slices/analytics/domain/identity.ts` (`identityAction`). Pure. Makes T019 pass.
- [X] T021 [US2] In `app/slices/analytics/plugins/analytics.client.ts`, watch `useAuthStore().user?.id ?? null` (synchronous flush, as in `app/slices/user/auth/plugins/accountScope.client.ts`) and apply `identityAction` with the current consent (until US4 lands consent is always `unset`, so this is inert): `identify(user.id, { role: user.role })` — never `email` or `name`; on reset call `posthog.reset()` and then re-apply the stored consent (`reset()` returns consent to the default, research R2).
- [X] T022 [P] [US2] `track('chat_started')` in `app/slices/bridle/stores/bridle.ts` `startNewChat()` (line ~2968) on the success path only.
- [X] T023 [P] [US2] In `app/slices/agent/stores/agent.ts`: `track('agent_created')` in `create()` when `created` is truthy; `track('agent_pinned')` in `setPinned()` after the service call succeeds and only when `pinned === true` (not for the Ranch assistant early return).
- [X] T024 [P] [US2] `track('agent_shared')` in `app/slices/share/stores/share.ts` `share()` after `run(...)` resolves successfully (await the result, keep the return value unchanged).
- [X] T025 [US2] Twin check for T022–T024: grep `startNewChat`, `setPinned`, `function share(` under `admin/slices/`; add nothing; append the result to `specs/047-app-product-analytics/twin-check.md`. Run `cd app && bun test slices/bridle slices/agent slices/share` to prove the stores' existing tests are unaffected (`track` is a no-op without a client).

**Checkpoint**: `cd app && bun test slices/analytics slices/bridle slices/agent slices/share`.

---

## Phase 5: User Story 3 — an operator decides for themselves (P2)

**Goal**: provably off by default; the public install switched on from a cluster secret; operators know what is sent.

**Independent Test**: quickstart.md run 1.

- [X] T026 [P] [US3] Write `scripts/analytics-off.test.ts` (runs under `bun run test:scripts`): fails if any tracked file outside `specs/` matches `/phc_[A-Za-z0-9]{8,}/`, or names an analytics host other than `analytics.example.com` in `k8s/`, `app/`, `docs/` (look for `NUXT_PUBLIC_ANALYTICS_HOST` assigned a literal `value:`); asserts `app/slices/common/utils/embedSnippet.ts` contains no `posthog` (FR-003, research R7).
- [X] T027 [P] [US3] Add to `k8s/platform/app/deployment.yaml`, after `NUXT_PUBLIC_SENTRY_DSN`, the two env entries from contracts/config.md (`secretKeyRef` `ranch-analytics`, keys `HOST` and `APP_KEY`, `optional: true`) with a comment in the style of the Sentry one pointing at `docs/operations/analytics.md`. Do not add them to `k8s/deploy/` (admin-only manifests).
- [X] T028 [P] [US3] Write `docs/operations/analytics.md` modelled on `docs/operations/error-tracking.md` and `docs/operations/seo.md`: what is collected and what never is (data-model.md *Excluded data*), the two variables, that cookieless tracking must be enabled in the analytics project's settings, how consent works, that the widget never carries analytics, how to verify (quickstart run 1 and 2), how to turn it off. No real host, no key.
- [X] T029 [P] [US3] Write `app/slices/analytics/ADR.md` in the format of `app/slices/seo/ADR.md`: problem (one image, many installs), decision (off until the install's run-time settings; cookieless until consent; no autocapture/recording; closed catalogue), alternatives (Google Analytics, hosted snippet, autocapture with masking, `cookieless_mode: always`), consequences (ad-blocker loss, R8 proxy follow-up). Ticket RANCH-56.
- [X] T030 [US3] Link the new doc from wherever `docs/operations/error-tracking.md` is listed (grep for it in `README.md`, `docs/`, `AGENTS.md`) and add one line to `CLAUDE.md` *Engineering rules* only if the reviewer would otherwise miss the rule "no analytics host or key in the repo; new events go through `analytics/domain/events.ts`" — keep it to two sentences.

**Checkpoint**: `bun run test:scripts`; quickstart run 1 by hand.

---

## Phase 6: User Story 4 — a visitor chooses and can change their mind (P3)

**Goal**: the consent banner, the footer link, the profile switch; accepted visitors are remembered, withdrawal removes the id.

**Independent Test**: quickstart.md runs 2 and 3, step 6.

### Tests

- [X] T031 [P] [US4] Write `app/slices/analytics/domain/consent.test.ts` for `parseConsent(raw)` / `serializeConsent(choice, now)`: missing, malformed JSON, unknown `choice`, older `v` → `'unset'`; valid → `'accepted' | 'declined'`; serialize writes `{ choice, at: ISO UTC, v: 1 }`.

### Implementation

- [X] T032 [US4] Implement `app/slices/analytics/domain/consent.ts` (`CONSENT_KEY = 'ranch.analytics.consent'`, `CONSENT_VERSION = 1` with a comment: bump it to ask everyone again when what is collected changes). Pure. Makes T031 pass. Confirm `sweepUnscopedKeys` in `app/slices/bridle/utils/storageKeys.ts` does not match this key (it removes only unscoped `bridle:` keys); no change there.
- [X] T033 [US4] Implement `app/slices/analytics/composables/useAnalyticsConsent.ts`: a single module-level `ref<'unset'|'accepted'|'declined'>` loaded from localStorage in try/catch (blocked storage → `'unset'`, choice kept in memory only); `allow()` → store, `client.opt_in_capturing()`; `decline()` → store, `client.opt_out_capturing()` (which clears the SDK's stored id); `reopen()` → a `bannerOpen` ref set true; `visible = enabled && (state === 'unset' || bannerOpen)`. In the plugin, after init apply the stored choice (`accepted` → `opt_in_capturing()`), and make T021's identity watcher read this state.
- [X] T034 [US4] Add i18n keys from contracts/ui.md to `app/slices/analytics/i18n/locales/en.json` (`analytics.consent.text`, `.allow`, `.decline`, `.more`, `.settingsLink`, `.statusAccepted`, `.statusDeclined`, `.switchLabel`): plain sentences, no tag-like text and no `@` (app i18n message limits). Run `bun run i18n:sync`; do not hand-edit `ru.json`.
- [X] T035 [US4] Build `app/slices/analytics/components/analytics/consent/Banner.vue` per contracts/ui.md: rendered inside `<ClientOnly>`, only when `visible`; bottom inset 16 px, max-width 420 px, full width minus gutter at 390 px; two buttons of the same component, size and variant (use the console's existing button component — find it with a grep in `app/slices/common/components`); the "more" link to the ops doc's section on GitHub via a script constant (no URL in en.json); `role="region"` + `aria-label` from i18n; `data-testid`s from the contract; on `/chats/*` and `/agents/*` offset above the composer.
- [X] T036 [US4] Mount `<AnalyticsConsentBanner />` once in `app/app.vue`, beside `<NuxtLayout>`, so landing, default and auth layouts all have it.
- [X] T037 [P] [US4] Add the "Analytics settings" link (`analytics.consent.settingsLink`, `data-testid="analytics-consent-settings"`) to `app/slices/common/components/landing/footer/Provider.vue`, rendered only when analytics is enabled, calling `useAnalyticsConsent().reopen()`. Twin check: `admin/` has no landing footer; note in `twin-check.md`.
- [X] T038 [P] [US4] Build `app/slices/analytics/components/analytics/consent/Switch.vue` (row with label, current state text, a switch; `data-testid="analytics-consent-switch"`) and place it in `app/slices/profile/pages/profile.vue` next to the existing account/session sections, only when analytics is enabled.
- [X] T039 [US4] Visual check with Playwright (mandatory UI rule): with both env vars pointing at a local stub, banner on `/`, `/register`, `/agents` and a chat page, footer link, profile switch — at 390 px and 1440 px, light and dark, `en` and `/ru`; console free of errors, no failed requests other than the stub; screenshots in the session scratchpad, never in the repo. Post the one-line result on RANCH-56.

**Checkpoint**: `cd app && bun test slices/analytics`; `bun run i18n:check && bun run locale:check && bun run route:check`.

---

## Phase 7: Polish & cross-cutting

- [X] T040 Write the e2e harness in `specs/047-app-product-analytics/e2e/`: `collector.mjs` (a local HTTP server that accepts the SDK's ingest paths, answers 200, decodes gzip/base64 bodies and appends each event to a JSON-lines file) and `analytics.mjs` (Playwright, uses the repo's playwright-core): run 1 with env unset → zero collector hits and no analytics chunk; run 2 → cookieless page views with clean paths, `locale`, `utm_source`; run 3 → funnel and console events, identify with `role` only, sign-out resets. It fails on any captured body containing an agent/chat id seen during the run, a share token, `@`, `?token=` or an email. Follow `specs/041-agent-turn-indicators/e2e/` for structure and use a scratch DB / side ports as that spec did.
- [X] T041 Run quickstart.md runs 1–4 through the e2e harness and by hand for run 4 (`NUXT_PUBLIC_ANALYTICS_HOST=https://127.0.0.1:9`): no error toast, no Sentry event, pages load.
- [ ] T042 [P] Measure SC-005 locally: landing and `/agents` load with analytics off vs on (Playwright `performance.timing`, 10 runs each, p75); record the numbers on RANCH-56. Over 100 ms → move the dynamic import to `requestIdleCallback`.
- [X] T043 Full gate, once, before the PR: `cd app && bun test slices`, `cd app && npx nuxt typecheck`, `bun run test:scripts`, `bun run i18n:check`, `bun run locale:check`, `bun run route:check`. Revert any SDK files the typecheck regenerated.
- [X] T044 Commit with `feat(app): product analytics, off until the install sets it (RANCH-56)`; open the PR into `main`; in the description, the twin-console statement from `twin-check.md` (then delete that file from the branch), the commands run, and "UI checked at 390/1440"; link the PR on RANCH-56.
- [ ] T045 Team install, after merge and release (needs a version bump in the root `package.json` for a tag): create the cluster secret `ranch-analytics` (`HOST`, `APP_KEY` = the shared project's public `phc_` key, read from the project settings with `POST_HOG_TOKEN` from `.env.project`, never printed), restart the app deployment, verify page views arrive with `$host` of the public install, then create the "Ranch" dashboard filtered by that host (tiles: daily visitors and page views, top pages, referrers and UTM sources, sign-up funnel, active users DAU/WAU, key actions, weekly retention). Report the dashboard link on RANCH-56 only.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (T001–T003)** → **Foundational (T004–T011)** → stories.
- **US1 (T012–T018)** needs Foundational.
- **US2 (T019–T025)** needs Foundational; T021 touches the same plugin file as T014, so run it after T014.
- **US3 (T026–T030)** needs only Setup; can run beside US1/US2.
- **US4 (T031–T039)** needs Foundational; T033 edits the plugin after T014 and T021.
- **Polish (T040–T045)** after the stories you ship; T045 after merge and release.

### Within a story

Test task first, watch it fail, then the pure module, then the plugin or call sites.

### Parallel opportunities

- T004, T005, T006 together; then T007, T008, T009 together.
- US1: T015 and T017 beside T016.
- US2: T022, T023, T024 together (three different stores).
- US3: T026–T029 together.
- US4: T037 and T038 beside T035.

## Parallel example: User Story 2

```text
Task: "track('chat_started') in app/slices/bridle/stores/bridle.ts startNewChat()"
Task: "track('agent_created'/'agent_pinned') in app/slices/agent/stores/agent.ts"
Task: "track('agent_shared') in app/slices/share/stores/share.ts share()"
```

## Implementation strategy

### MVP

Setup + Foundational + US1 + US3: the public install counts visitors cookielessly with clean paths and the sign-up funnel, and every other install stays silent. That alone replaces what Google Analytics would have given.

### Incremental delivery

1. MVP (above), one PR if the review stays small.
2. US2: console actions and identity, which matter only once US4 lets people consent.
3. US4: banner, footer link, profile switch. Returning visitors and identified users appear from here on.
4. Polish: e2e harness, performance check, release, secret, dashboard.

## Notes

- Every story's checkpoint runs only the affected tests; the whole suite runs once, in T043.
- Commit per phase on the branch; the PR carries RANCH-56.
- Log time through Shadow at each stop (`RANCH-56 · [APP] Product analytics on self-hosted PostHog in place of Google Analytics`).
