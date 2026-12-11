# Implementation Plan: Product analytics for the app console

**Branch**: `feat/RANCH-56-app-product-analytics` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/047-app-product-analytics/spec.md`

## Summary

The app console gets product analytics on the self-hosted analytics service,
in place of Google Analytics, and only on installs that ask for it. A new
app-only slice, `analytics`, holds a client plugin that does nothing unless
`NUXT_PUBLIC_ANALYTICS_HOST` and `NUXT_PUBLIC_ANALYTICS_KEY` are set at run
time. When they are set, it lazy-loads the SDK and counts visitors
cookielessly until they accept the consent banner. It sends page views built
from the route pattern, so no ids or tokens leave the browser, plus a closed
catalogue of eight named events, called from the store actions that own them.
After consent, a signed-in user is identified by account id and role.
Recording, autocapture, heatmaps, surveys, flags and remote config are
switched off in code. The public install sets both variables from a cluster
secret. A "Ranch" dashboard in the team's shared analytics project is an
operational step, kept on the task.

## Technical Context

**Language/Version**: TypeScript 5, Vue 3.5, Nuxt 4 (`app/`)

**Primary Dependencies**: `posthog-js` (new, exact version pinned, the one
already sent by the team's other products at planning time), `@nuxtjs/i18n` 10
(existing)

**Storage**: browser only: one localStorage key, `ranch.analytics.consent`,
plus the SDK's own storage after consent. No API, no database, no migration.

**Testing**: `bun test slices/analytics` (pure domain: settings, path cleaning,
consent state, event types, `before_send`); a Playwright e2e script against a
local stub collector (`specs/047-app-product-analytics/e2e/`); `npx nuxt
typecheck`; `bun run i18n:check`, `locale:check`, `route:check`.

**Target Platform**: the browsers the app console supports; Kubernetes
deployment `k8s/platform/app/deployment.yaml` for the public install

**Project Type**: web application, frontend only (`app/`) plus deployment
manifest and an operator doc

**Performance Goals**: zero added bytes and requests when off; with analytics
on, the SDK chunk loads after hydration, and the p75 page load grows by no
more than 100 ms (SC-005)

**Constraints**: nothing in the repository or image names the team's
analytics host or key; no event carries text, ids, tokens or personal data;
the console behaves identically when the service is unreachable

**Scale/Scope**: 1 new slice (about 10 files), 7 one-line `track()` calls in
5 slices, 1 footer link, 1 profile row, 2 env vars, 1 ops doc

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
|---|---|---|
| I. The slice is the unit | ✅ | New slice `app/slices/analytics` owns settings, SDK, consent, catalogue, banner, i18n. Others call its public `useAnalytics().track()` only (R9). |
| II. Twin consoles | ✅ stated | `analytics` and `profile` are app-only. Calls land in twin slices `user`, `bridle`, `share` and in `common` (footer, app-only landing). Admin twins get nothing because admin is out of scope (spec Assumptions); the PR names each file and the reason. |
| III. Secrets stay behind `api/` | ✅ | Both variables are a public ingest address and key, like `NUXT_PUBLIC_SENTRY_DSN`. They can only write events. The personal read key (`POST_HOG_TOKEN`, Infisical) is never in the console or the repo; it is used only for the dashboard step (R10). |
| IV. One entity, one store | ✅ | No server entity. Consent is one composable-held ref backed by one storage key; no Pinia store needed, no second copy. |
| V. Console window, chat hands | ✅ n/a | Not an admin-console capability; nothing an agent should operate. |
| VI. English source, generated ru | ✅ | `analytics/i18n/locales/en.json`, `bun run i18n:sync` for `ru`. The footer link and profile row use the analytics slice's keys. |
| VII. A rule stays a rule | ✅ | No model call. Privacy is enforced by rules: route pattern instead of path, closed event catalogue, autocapture off (R3, R4, R5). |
| Constraint: no real names | ✅ | Spec, plan and docs name no client, and not the team's analytics host; examples use `analytics.example.com`. |
| Constraint: generated code | ✅ n/a | No OpenAPI change. |
| Gate 4: numbers carry reasons | ✅ | The 100 ms (SC-005), 10% (SC-001, R8), `v: 1` consent version (data-model) and pinned SDK version each carry their reason where defined. |

**Post-design re-check**: unchanged. Phase 1 added no store, no API and no
twin-slice logic beyond the one-line calls listed in R5.

## Project Structure

### Documentation (this feature)

```text
specs/047-app-product-analytics/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── config.md        # the two install settings
│   └── ui.md            # banner, footer link, profile switch
├── e2e/                 # stub collector + Playwright script (tasks phase)
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
app/slices/analytics/                     # new, app-only
├── nuxt.config.ts                        # alias #analytics, runtimeConfig.public.analyticsHost / analyticsKey = ''
├── ADR.md                                # off by default, cookieless until consent, no autocapture/replay
├── domain/
│   ├── settings.ts      (+ .test.ts)     # readAnalyticsSettings(pub) → { enabled, host, key }
│   ├── events.ts        (+ .test.ts)     # closed catalogue + property unions
│   ├── pagePath.ts      (+ .test.ts)     # route pattern → cleaned path, locale, utm
│   ├── scrub.ts         (+ .test.ts)     # before_send: clean URL-shaped props, drop unknown events
│   └── consent.ts       (+ .test.ts)     # parse/serialize the stored choice, versioning
├── composables/
│   ├── useAnalytics.ts                   # track(), no-op when off or not loaded
│   └── useAnalyticsConsent.ts            # state, allow(), decline(), reopen()
├── plugins/
│   └── analytics.client.ts               # decide on/off, lazy-load SDK, init options (R3), page views, identity watcher
├── components/analytics/consent/
│   ├── Banner.vue
│   └── Switch.vue
└── i18n/locales/en.json, ru.json

app/slices/user/auth/pages/register.vue                     # signup_viewed
app/slices/user/auth/components/auth/register/Provider.vue  # signup_submitted, signup_completed
app/slices/user/auth/components/auth/login/Provider.vue     # login_completed
app/slices/bridle/stores/bridle.ts                          # chat_started
app/slices/agent/stores/agent.ts                            # agent_created, agent_pinned
app/slices/share/stores/share.ts                            # agent_shared
app/slices/common/components/landing/footer/Provider.vue    # "Analytics settings" link
app/app.vue                                                 # mount <AnalyticsConsentBanner> once, beside <NuxtLayout>, so every layout (default, landing, auth) has it
app/slices/profile/pages/profile.vue                        # <AnalyticsConsentSwitch>
app/package.json, bun.lock                                  # posthog-js, exact version

k8s/platform/app/deployment.yaml          # two env vars from secret ranch-analytics, optional
docs/operations/analytics.md              # switch on, what is and is not sent, cookieless setting
```

**Structure Decision**: a single new app slice; every other change is a call
site, a mount point or configuration (R9). The ops doc sits next to
`error-tracking.md` and `seo.md`, which describe the same "off until the
install says so" rule.

## Delivery order

1. **Domain + tests**: settings, pagePath, scrub, consent, events.
2. **Plugin + `useAnalytics`**: page views and the switch, without consent
   UI (everything cookieless). This delivers Story 3 and the cookieless half
   of Story 1.
3. **Consent banner, footer link, profile switch, i18n**: Story 4 and the
   returning-visitor half of Story 1. Visual check.
4. **Named events and identity**: Story 2.
5. **e2e stub-collector script**, ops doc, k8s env, ADR.
6. **Team install**: create the `ranch-analytics` secret, release, verify
   events, build the "Ranch" dashboard filtered by host (R10), on the task.

## Risks

- **The SDK fills a URL property `before_send` does not clean.** Mitigated by
  the e2e collector failing on any request body that contains an id, a
  token, `@` or a `?token=`, not on a list of known fields.
- **Ad blockers hide part of the traffic** (R8). Measured in the first week
  against SC-001; the proxy is the prepared follow-up.
- **SDK upgrade changes defaults.** Every capture option is set explicitly
  (R3), and the version is pinned exactly.

## Complexity Tracking

No violations.
