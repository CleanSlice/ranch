# Implementation Plan: Growth dashboard in the admin console

**Branch**: `feat/RANCH-89-growth-dashboard` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/051-growth-dashboard/spec.md`. Task: RANCH-89.

## Summary

A new `growth` slice in the API and the admin console. The API keeps the goal,
week plans and notes, activities, and day rows collected from GitHub (stars
rebuilt from the stargazer list; traffic and referrers, which GitHub forgets
after 14 days), the site's product analytics and npm, by a nightly in-process
collector and on Refresh now. It answers the whole page in one `GET /growth`
and exports the tracker as CSV. The admin console draws the design with its
own components: cards, a plain SVG stars chart, the 14-day bars, funnel,
sources, activities with a log dialog, and the editable weekly tracker. The
`app` landing gains five analytics events (GitHub click by place, video
opened and finished, demo question, install prompt copied) that the site
figures need. The Ranch agent gets `get_growth` and `log_growth_activity`.

## Technical Context

**Language/Version**: TypeScript; NestJS API on Bun/Node, Nuxt 3 consoles (Vue 3).

**Primary Dependencies**: Prisma, class-validator, `#mcp` tool decorator (API); Pinia, shadcn-vue (`#theme/components/ui/*`), hey-api SDK (admin); `trackEvent()` (app). No new dependency.

**Storage**: PostgreSQL: `GrowthGoal`, `GrowthWeek`, `GrowthDay`, `GrowthReferrers`, `GrowthActivity`, `GrowthCollectRun` ([data-model.md](data-model.md)); settings in the existing `Setting` table, group `growth`.

**Testing**: API: jest on `src/slices/growth` (pure week/plan/status math, CSV, collector with an in-memory source gateway, controller roles, tool audience). App: `bun test slices/analytics`. Admin: `bun test slices/growth` for pure helpers; Playwright visual check.

**Target Platform**: The existing single-process API and the admin console; the app landing.

**Project Type**: Web application (API + two consoles).

**Performance Goals**: `GET /growth` reads at most ~100 day rows for a 13-week goal plus a few small tables; under 100 ms locally. A collection makes ~15 outbound calls.

**Constraints**: No credential leaves the API (Constitution III). Outbound calls time out at 15 s each; a source's failure is isolated. One collection at a time.

**Scale/Scope**: One goal, about 13 weeks, about 90 day rows per source.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How this plan meets it |
|---|---|
| I. The slice is the unit | New slices `api/src/slices/growth` and `admin/slices/growth`. Settings go through the setting slice's catalogue and its exported gateway; time math reuses the stats slice's exported zone helpers or lives in growth's own domain. The app events are added in `app/slices/analytics` (the catalogue) and sent from the landing components that own the clicks (`app/slices/common`). |
| II. Twin consoles | `growth` is admin-only, not a twin slice. The app change touches `common` (a twin): the landing exists only in `app`; the admin console has no landing and no product analytics, so it needs nothing. The PR says so. |
| III. Secrets stay behind `api/` | `growth.github_token` and `growth.posthog_api_key` are catalogue entries with `secret: true`; `settingAsRead` already answers `set` for them. Run errors are written in plain words without response bodies or headers. Nothing in `runtimeConfig.public`. |
| IV. One entity, one store | Admin store `growth` holds the page answer once; plan/note edits and activity changes go through the store's `patch()` with rollback; components render from it. `useAsyncData` only for the loading state. |
| V. Console window, chat hands | `get_growth` and `log_growth_activity` in `growth.tool.ts`, audience `admin`, with `topic`/`title`/`template`/`effect`, and a spec. Goal and source settings are reachable through the existing settings tools once the keys are in the catalogue. Plan edits and activity removal are left to the console, stated in the spec (FR-025). |
| VI. English is the source | Admin is English-only; dates and numbers through `#common/utils/format`. The app change adds no visible string. |
| VII. A rule stays a rule | All figures are sums, differences and ratios; no model call. |

Additional: no real names — fixtures use `example-org/example-repo`, `example.com` hosts, a made-up npm package; the design's repository and site names stay out of code (spec, "What changes against the design"). Licence: core, no new dependency.

Gate: **pass**.

## Project Structure

### Documentation (this feature)

```text
specs/051-growth-dashboard/
├── spec.md
├── plan.md            # this file
├── research.md        # decisions R1–R9
├── data-model.md
├── quickstart.md
├── contracts/api.md   # routes, tools, app events
└── checklists/requirements.md
```

### Source Code (repository root)

```text
api/src/slices/growth/
├── growth.prisma                     # the six tables
├── growth.module.ts
├── growth.controller.ts              # @Roles(Owner, Admin): GET, PUT goal, PATCH week, activities, collect, export.csv
├── growth.tool.ts                    # get_growth, log_growth_activity
├── dtos/                             # page, goal, week, activity, query
├── domain/
│   ├── weeks.ts                      # week derivation, plan to date, status, conversion (pure)
│   ├── growthPage.service.ts         # builds the GET /growth answer from rows
│   ├── growthCollector.service.ts    # schedule tick, collect(), run rows, isolation
│   ├── growthSource.gateway.ts       # interface: stars, traffic, referrers, site, npm
│   ├── growthCsv.ts                  # rows → CSV, formula-safe
│   └── growth.gateway.ts             # persistence interface
└── data/
    ├── growth.gateway.ts             # Prisma
    ├── githubGrowth.client.ts
    ├── posthogGrowth.client.ts       # HogQL queries
    └── npmGrowth.client.ts

api/src/slices/setting/domain/settingCatalog.ts   # + growth.* entries

admin/slices/growth/
├── nuxt.config.ts, index.d.ts
├── plugins/menu.ts                   # Admin group, first item
├── middleware/                       # Owner/Admin only, as other admin pages
├── stores/growth.ts
├── utils/                            # pure helpers for chart geometry, tested
├── pages/growth.vue
└── components/growth/
    ├── header/Provider.vue           # title, repo · site · zone, period tabs, Export CSV, Refresh now
    ├── progress/{Goal,ThisWeek,GithubWeek}.vue
    ├── figures/Row.vue
    ├── stars/Chart.vue               # SVG, keyboard hit areas, tooltip
    ├── days/Chart.vue                # two bar rows, one day axis
    ├── funnel/Card.vue, sources/Card.vue
    ├── activities/{Card,LogDialog}.vue
    ├── tracker/{Table,PlanCell,NoteCell}.vue
    └── goal/Form.vue                 # empty state and edit

admin/slices/setting/pages/settings/growth.vue    # repo, analytics, npm, run time

app/slices/analytics/domain/events.ts             # + five events, `place` union
app/slices/common/components/landing/**           # send them where the action happens
app/slices/common/utils/githubStars.ts            # RepoLinkPlace + 'closing'
```

**Structure Decision**: one new slice per side, settings in the existing setting
slice, app events in the existing analytics catalogue. No shared code between
consoles.

## Delivery order

1. API data and math: schema, `weeks.ts`, page service, routes, SDK regen (US1, US2 readable with hand-set rows).
2. Admin page with the design's layout on real responses (US1, US2, US4), goal form, tracker editing, export.
3. Collector and the three clients, settings entries and the settings page (US3).
4. Activities and the log dialog (US5).
5. App events (feeds US3's site figures).
6. Agent tools (US6), docs: `docs/operations/growth.md` (connecting sources, token scopes, what each figure means).

Each step is a checkpoint comment on RANCH-89.

## Constitution Check (after design)

Unchanged, **pass**. The design added no cross-slice read: the growth slice
reads its own tables and settings through the setting slice's gateway.

## Complexity Tracking

None.
