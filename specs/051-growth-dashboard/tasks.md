---
description: "Tasks: Growth dashboard in the admin console (RANCH-89)"
---

# Tasks: Growth dashboard in the admin console

**Input**: `specs/051-growth-dashboard/` — spec.md, plan.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: included where the repository requires them: pure math and CSV (numbers people act on), the collector's isolation and one-at-a-time rule, controller roles, agent tools (docs/agent-tools.md requires a spec per tool), the app event catalogue.

**Running tests**: a checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/growth`, `cd admin && bun test slices/growth`, `cd app && bun test slices/analytics`. The whole suite runs once, as the last task. Never `bun run test` in `api` while a dev API runs.

**Names**: fixtures use `example-org/example-repo`, hosts under `example.com`, npm package `@example/example-cli`. The design's real repository and site never appear in code, tests or docs.

> **As built (RANCH-89):** the admin components live flat in `admin/slices/growth/components/growth/*.vue` (`Header`, `GoalProgress`, `TrackerTable`, …) rather than one folder per card; the page service is `domain/growthPage.ts` (pure) plus `domain/growth.service.ts`; the three source clients are one gateway, `data/growthSources.gateway.ts`; the DTOs are `growthInput.dto.ts` and `growthPage.dto.ts`. The admin store calls the SDK directly, as `setup/init/stores/init.ts` does, with no gateway layer of its own.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Create the API slice skeleton `api/src/slices/growth/` (`growth.module.ts` empty module, `domain/index.ts`, `dtos/index.ts`) and register `GrowthModule` in `api/src/app.module.ts` next to `StatsModule`
- [X] T002 [P] Create the admin slice skeleton `admin/slices/growth/` (`nuxt.config.ts` with alias `#growth` and `imports.dirs` for `stores`, as `admin/slices/usage/nuxt.config.ts`; `index.d.ts`), picked up by `registerSlices()` in `admin/nuxt.config.ts`
- [X] T003 [P] Add the sidebar item in `admin/slices/growth/plugins/menu.ts`: `group: MenuGroupTypes.Admin`, title `Growth`, link `growth`, icon `TrendingUp`, `sortOrder: 5` (Users is 10, so Growth comes first in the group, as designed). No page middleware: `admin/slices/user/auth/middleware/auth.global.ts` already admits Owner and Admin only

---

## Phase 2: Foundational (blocks every story)

- [X] T004 Write `api/src/slices/growth/growth.prisma` with `GrowthGoal`, `GrowthWeek`, `GrowthDay`, `GrowthReferrers`, `GrowthActivity`, `GrowthCollectRun` and enums `GrowthSources`, `GrowthChannels`, `GrowthRunTriggers` exactly as data-model.md; then `cd api && bun run generate` and add the migration under `api/prisma/migrations/<timestamp>_growth/` (`bun run migrate` against the local DB, keep only the growth SQL)
- [X] T005 [P] Write the pure week math in `api/src/slices/growth/domain/weeks.ts`: `weeksOf(goal)` (Mondays from the week of `startDate` to the week of `endDate`, labels W1…Wn), `todayIn(zone, now)`, `dayOfWeek`, `planToDate(weeks, plans, today)` (the current week's cumulative plan; a week without a plan carries the last planned figure before it), `statusOf(week, actual, plan, today)` → `on_track | behind | in_progress | null`, `conversion(stars, uniques)` (null when uniques is 0 or null), `neededPerWeek(target, newStars, today, endDate)` (null after the end). Each interval or rounding rule carries its reason in a comment
- [X] T006 [P] Spec `api/src/slices/growth/domain/weeks.spec.ts`: the spec's example (goal 1 Dec–28 Feb, plans 0/10/30/150…, day 4 of W4 → plan to date 150), a Monday 01:00 in Europe/Kyiv that is Sunday in UTC, a goal starting mid-week, negative week gain, before start and after end
- [X] T007 Define the persistence interface `api/src/slices/growth/domain/growth.gateway.ts` (`IGrowthGateway`: goal get/put, weeks list/patch, days by source and range, replace star days, upsert day, referrers latest, activities CRUD, runs start/finish/latest per source/open run/prune older than 90 days) and the Prisma implementation `api/src/slices/growth/data/growth.gateway.ts`; bind them in `growth.module.ts` the way `api/src/slices/stats/stats.module.ts` binds its gateway
- [X] T008 Add the `growth` group to `api/src/slices/setting/domain/settingCatalog.ts`: `github_repo`, `github_token` (`secret: true`), `posthog_host`, `posthog_project_id`, `posthog_api_key` (`secret: true`), `site_host`, `npm_package`, `run_at`, each with a one-line description and `restartRequired: false`; extend the nearest catalogue spec in `api/src/slices/setting/domain/` so the two secrets answer `set` through `settingAsRead`
- [X] T009 Write `api/src/slices/growth/domain/growthSettings.ts`: read the `growth.*` settings through the setting slice's exported gateway, fall back from `growth.github_token` to `integrations.github_pat`, and answer `{ github: { repo, token } | null, site: {…} | null, npm: { pkg } | null, runAt }` with the "connected" rule from data-model.md. Tokens never leave this object except into the clients

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/growth src/slices/setting/domain` passes.

---

## Phase 3: User Story 1 — See whether the goal is on track (P1) 🎯 MVP

**Goal**: an admin opens Growth and sees the headline, This week and GitHub visitors cards, from stored rows.

**Independent test**: insert a goal and a few `github_stars` / `github_traffic` day rows by hand; `/growth` shows 190 / 1 000, "+40 ahead of plan", W4 day 4, conversion.

- [X] T010 [US1] Write `api/src/slices/growth/domain/growthPage.service.ts` `build(period, now)`: the `GET /growth` answer of contracts/api.md from the gateway rows and `weeks.ts`, `null` for anything not collected or not connected, never 0. Later stories add their fields here
- [X] T011 [P] [US1] Spec `api/src/slices/growth/domain/growthPage.service.spec.ts` with an in-memory gateway: the headline example, no goal → `goal: null` and empty sections, a source not connected → its fields null
- [X] T012 [US1] DTOs in `api/src/slices/growth/dtos/`: `growthPage.dto.ts` (every field of the answer with `@ApiProperty`, nullable where the contract says so), `growthQuery.dto.ts` (`period` `week | goal`, default `goal`), `growthGoal.dto.ts` (`startDate`, `endDate`, `target >= 1`, `timeZone` checked with `Intl.DateTimeFormat`, end after start)
- [X] T013 [US1] `api/src/slices/growth/growth.controller.ts` with `@Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)` on the class: `GET /growth`, `PUT /growth/goal`; spec `growth.controller.spec.ts` checks the role metadata and the 400s of the goal body
- [X] T014 [US1] Regenerate the SDK: `cd api && bun run generate:swagger`, then `cd admin && bun run build:api`; revert unrelated generated churn
- [X] T015 [US1] Store `admin/slices/growth/stores/growth.ts` per docs/state.md: `page` (the answer, held once), `period`, `load(period)`, `saveGoal(goal)`, `patch()` with rollback for later optimistic edits; SDK errors read from `res.error` (the hey-api client never throws)
- [X] T016 [US1] Page `admin/slices/growth/pages/growth.vue`: the design's layout (header, progress row, figures row, charts row, cards row, tracker) on the console's `Card`, `Badge`, `Button`, `Tabs`; `useAsyncData` for loading only; renders `goal/Form.vue` when `page.goal` is null
- [X] T017 [P] [US1] `admin/slices/growth/components/growth/header/Provider.vue`: title Growth, the line `repo · site · zone` from the answer (no demo badge), period tabs (This week / goal period with its dates), Export CSV and Refresh now buttons (wired in US2 and US3)
- [X] T018 [P] [US1] `admin/slices/growth/components/growth/progress/Goal.vue`: "New stars since <start>", goal and days left, big figure / target, ahead/behind pill, progress bar with a plan-to-date tick, "Plan to date N · T stars in total, B before <start>", "Needed from here: about N a week"
- [X] T019 [P] [US1] `admin/slices/growth/components/growth/progress/ThisWeek.vue` (Wn, day d of 7, +stars, week plan and difference, seven day marks) and `progress/GithubWeek.vue` (sum of uniques, conversion, last week's, the "sum of daily uniques" footnote)
- [X] T020 [P] [US1] `admin/slices/growth/components/growth/goal/Form.vue`: start, end, target, time zone (options from `Intl.supportedValuesOf('timeZone')` called in a util, not in the template), validation messages, saves through the store; also opened from the header to edit the goal
- [X] T021 [US1] Pure helpers `admin/slices/growth/utils/progress.ts` (bar widths, pill tone, labels; numbers and dates through `#common/utils/format`) with `progress.test.ts`

**Checkpoint**: `jest src/slices/growth`, `cd admin && bun test slices/growth`; `/growth` renders the progress row against hand-set rows.

---

## Phase 4: User Story 2 — Follow the plan week by week and edit it (P1)

**Goal**: the weekly tracker with in-place plan and note edits, statuses, and Export CSV.

**Independent test**: edit W7's plan and note, reload, both kept; the plan to date moves; Export CSV has 13 rows.

- [X] T022 [US2] Add `tracker` rows to `growthPage.service.ts` (week, dates, plan, actual cum., gained, status, ghUniques, conversion, siteVisitors, clicks, topSource, npm, note) and extend its spec
- [X] T023 [US2] `PATCH /growth/weeks/:monday` in `growth.controller.ts` with `dtos/growthWeekPatch.dto.ts` (`plan` integer `>= 0` or null, `note` up to 500 or null; 400 when `:monday` is not a Monday); records `updatedById`
- [X] T024 [P] [US2] `api/src/slices/growth/domain/growthCsv.ts` (columns of contracts/api.md, RFC 4180 quoting, `'` before a leading `=`, `+`, `-`, `@`) with `growthCsv.spec.ts`; `GET /growth/export.csv` in the controller with the `Content-Disposition` filename
- [X] T025 [US2] Regenerate the SDK as in T014 (`api/swagger-spec.json`, `admin/slices/setup/api/data/repositories/api/`)
- [X] T026 [US2] Store actions `savePlan(monday, plan)`, `saveNote(monday, note)` (optimistic through `patch()`, rollback and a toast on failure, `savedLine` "Saved W4 plan · visible to everyone with Growth access"), `exportCsv()` (fetch with the session, save the blob)
- [X] T027 [P] [US2] `admin/slices/growth/components/growth/tracker/Table.vue` on the console's `Table`: the design's columns, current week highlighted, future rows muted, status badge tones, the footnote; scrolls sideways inside its card under 1060 px
- [X] T028 [P] [US2] `admin/slices/growth/components/growth/tracker/PlanCell.vue` and `tracker/NoteCell.vue`: a dashed button that becomes an input; Enter saves and leaves, Escape leaves without saving, blur saves; a plan that is not a whole number `>= 0` is not sent; "Add note" placeholder
- [X] T029 [US2] Wire Export CSV in `admin/slices/growth/components/growth/header/Provider.vue` to `exportCsv()`

**Checkpoint**: `jest src/slices/growth`, `cd admin && bun test slices/growth`.

---

## Phase 5: User Story 3 — Collected figures stay complete (P1)

**Goal**: nightly and on-demand collection from GitHub, site analytics and npm, each source isolated, days replaced not added.

**Independent test**: collect twice on consecutive days with the in-memory gateway; day one's traffic survives; a failing source leaves the others updated.

- [X] T030 [US3] Interface `api/src/slices/growth/domain/growthSource.gateway.ts`: `stargazerDates(repo, token)`, `trafficViews`, `referrers`, `siteDays(range)`, `siteSources(range)`, `npmDays(pkg, range)`; errors as a typed `GrowthSourceError { kind: 'auth' | 'no_push' | 'rate_limited' | 'unavailable', retryAt? }`, never a response body
- [X] T031 [P] [US3] `api/src/slices/growth/data/githubGrowth.client.ts`: stargazers with `Accept: application/vnd.github.star+json`, 100 a page, following `Link`; `traffic/views?per=day`; `traffic/popular/referrers`; 15 s timeout; 403 on traffic → `no_push`, `x-ratelimit-reset` → `retryAt`. Spec `githubGrowth.client.spec.ts` with a stubbed `fetch`
- [X] T032 [P] [US3] `api/src/slices/growth/data/posthogGrowth.client.ts`: HogQL through `POST {host}/api/projects/{id}/query/` with `filterTestAccounts: true`: daily distinct persons with `$pageview` on `site_host`, `github_clicked` by `place`, `video_opened`, `video_finished`, `demo_question_sent`, `install_prompt_copied`, and daily sources (`utm_source`, else `$referring_domain`, else `(direct)`), days cut in the goal's zone; values passed as HogQL placeholders, never spliced into the query text. Spec `posthogGrowth.client.spec.ts` with a stubbed `fetch`
- [X] T033 [P] [US3] `api/src/slices/growth/data/npmGrowth.client.ts`: `api.npmjs.org/downloads/range/{start}:{end}/{pkg}` (scoped name URL-encoded); spec `npmGrowth.client.spec.ts` with a stubbed `fetch`
- [X] T034 [US3] `api/src/slices/growth/domain/growthCollector.service.ts`: `collect(trigger)` runs each connected source in its own try/catch and run row; stars replace all `github_stars` day rows in one transaction; traffic, site and npm upsert their days (last 14 / 14 / 30 days); referrers write today's snapshot; one run at a time (in-memory flag + open run row, an open row older than 15 minutes counts as failed); prunes runs older than 90 days. `onModuleInit` starts a 10-minute `setInterval` that runs `collect('schedule')` once a day after `run_at` in the goal's zone, the pattern of `api/src/slices/chat/domain/chatInsight.service.ts`; `onModuleDestroy` clears it
- [X] T035 [US3] Spec `api/src/slices/growth/domain/growthCollector.service.spec.ts` with an in-memory source gateway: one source throws, the others write; running twice the same day leaves one row per day; a second `collect` while one runs is refused; the schedule does not run twice in one day; stars rebuilt equal the stargazer count (SC-002)
- [X] T036 [US3] `POST /growth/collect` in `growth.controller.ts` (202, or 409 while running), and `sources`, `nextRunAt`, `collecting` in `growthPage.service.ts`
- [X] T037 [US3] Regenerate the SDK as in T014 (`api/swagger-spec.json`, `admin/slices/setup/api/data/repositories/api/`)
- [X] T038 [US3] Store action `refresh()` in `admin/slices/growth/stores/growth.ts`: POST, then poll `load()` every 3 s while `collecting`; Refresh now in `header/Provider.vue` busy with a spinning icon and "Collecting…"
- [X] T039 [P] [US3] Tracker footer in `admin/slices/growth/components/growth/tracker/Table.vue`: per source a dot (ok / failed / not connected), the last good time, the failure in plain words, "Next run …"
- [X] T040 [P] [US3] Settings page `admin/slices/setting/pages/settings/growth.vue` and its entry in the settings menu: repository, GitHub token (secret input from `#common/components/secret`), analytics host, project id, API key (secret), site host, npm package, run time; saved through the existing settings store, as `settings/github.vue` is

**Checkpoint**: `jest src/slices/growth src/slices/setting`, `cd admin && bun test slices/growth`.

---

## Phase 6: User Story 4 — See what drove the numbers (P2)

**Goal**: the stars chart, the 14-day charts, funnel and sources.

**Independent test**: with collected rows and one activity, the week tooltip shows plan, actual, gap and the activity; the day tooltip shows both figures; Sources switches.

- [X] T041 [US4] Add `stars`, `days`, `funnel`, `githubReferrers`, `siteSources`, `figures` to `api/src/slices/growth/domain/growthPage.service.ts` and its spec (period scoping of `figures`, `funnel`, `siteSources`)
- [X] T042 [P] [US4] Geometry helpers `admin/slices/growth/utils/chart.ts` (x per week, y per value, today's x inside its week, activity x by date, tooltip side) with `chart.test.ts`
- [X] T043 [US4] `admin/slices/growth/components/growth/stars/Chart.vue`: plain SVG per research R7 — grid, axis labels, future shaded, today line and label, dashed plan, solid actual with points and the current value, activity markers (hollow when planned) with a label for the next planned one, one focusable button per week with an `aria-label` carrying its figures, tooltip on hover and focus; colours from the theme's chart variables
- [X] T044 [P] [US4] `admin/slices/growth/components/growth/days/Chart.vue`: two rows of 14 bars (visitors, stars) with separate scales, current week shaded, today marked partial, day labels, a focusable button per day with an `aria-label`, tooltip; caption "days in UTC"
- [X] T045 [P] [US4] `admin/slices/growth/components/growth/figures/Row.vue`: four cards (site visitors, site → GitHub clicks with share, npm, install prompt copied with demo questions), each with last week's value; "Not connected" when null
- [X] T046 [P] [US4] `admin/slices/growth/components/growth/funnel/Card.vue` (bars, placement chips, the "not a strict subset" note, video / demo / install lines) and `admin/slices/growth/components/growth/sources/Card.vue` (GitHub / Site tabs, caption, top five with bars)

**Checkpoint**: `jest src/slices/growth`, `cd admin && bun test slices/growth`.

---

## Phase 7: User Story 5 — Log an activity (P2)

**Goal**: activities stored and shared; they show in the list, on the chart and in the week tooltip.

**Independent test**: log an activity for tomorrow; it shows as planned in the list and hollow on the chart; edit and remove it.

- [X] T047 [US5] `POST/PATCH/DELETE /growth/activities` in `growth.controller.ts` with `api/src/slices/growth/dtos/growthActivity.dto.ts` (`date`, `channel` from `GrowthChannels`, `link` http(s) up to 500, `note` up to 300); `planned` computed in `growthPage.service.ts`; controller spec for the 400s and 404
- [X] T048 [US5] Regenerate the SDK as in T014 (`api/swagger-spec.json`, `admin/slices/setup/api/data/repositories/api/`)
- [X] T049 [US5] Store actions `addActivity`, `updateActivity`, `removeActivity` in `admin/slices/growth/stores/growth.ts` (optimistic with rollback)
- [X] T050 [P] [US5] `admin/slices/growth/components/growth/activities/Card.vue` (list with date, channel badge, "planned", note; edit and remove from a row menu, remove behind the console's confirm) and `activities/LogDialog.vue` (date, channel select with the design's labels, optional link with an http(s) check, note; "Add to chart")

**Checkpoint**: `jest src/slices/growth`, `cd admin && bun test slices/growth`.

---

## Phase 8: Site events for the funnel (feeds US3 and US4)

**Goal**: the public site sends the five events the site figures read.

**Independent test**: on the local app landing, each action calls `trackEvent` with the right name and place.

- [X] T051 [US3] Add `github_clicked`, `video_opened`, `video_finished`, `demo_question_sent`, `install_prompt_copied` to `app/slices/analytics/domain/events.ts`, with `place` typed as `RepoLinkPlace` on `github_clicked` and no property on the others; extend `RepoLinkPlace` in `app/slices/common/utils/githubStars.ts` with `'closing'`; update the catalogue's tests in `app/slices/analytics`
- [X] T052 [US3] Send them from their owners in `app/slices/common/components/landing/**`: every link built with `repoLink()` (header, hero, menu, footer; the cta block as `closing`), the video component on first play and on `ended`, the agent dock on send, the install block on copy. Twin check: grep the same components in `admin/slices/common` (the admin console has no landing; the PR says so)
- [X] T053 [P] [US3] One line per new event in the catalogue section of `docs/operations/analytics.md`

**Checkpoint**: `cd app && bun test slices/analytics slices/common`; `bun run test:scripts` (no analytics host or key committed).

---

## Phase 9: User Story 6 — Ask the Ranch agent (P3)

**Goal**: `get_growth` and `log_growth_activity`, admin audience.

**Independent test**: as an Admin in chat, the figures match the page; as a User, refused.

- [X] T054 [US6] `api/src/slices/growth/growth.tool.ts` following docs/agent-tools.md and `api/src/slices/stats/stats.tool.ts`: `topic`, `title`, `template`, `effect`; `requireOperator` on the party the call is made for; `get_growth` (period, optional week as `W4` or a date) returns headline, this week, GitHub week, figures and the week's row, nothing from settings or run errors; `log_growth_activity` (date defaults to today in the goal's zone), not destructive, no `confirm`; register in `growth.module.ts`
- [X] T055 [US6] Spec `api/src/slices/growth/growth.tool.spec.ts`: an Admin gets figures, a User and the agent acting for itself are refused, the answer carries no token or setting value, logging writes one activity

**Checkpoint**: `jest src/slices/growth`.

---

## Phase 10: Polish & cross-cutting

- [X] T056 [P] `docs/operations/growth.md`: what each figure means and where it comes from, connecting the three sources (token scopes: push for traffic; analytics personal key with `query:read`), what "Not connected" and a failed source mean, the nightly run
- [X] T057 [P] `api/src/slices/growth/ADR.md`: why day rows exist (GitHub's 14-day window) while stars are rebuilt from the stargazer list, and why the goal carries its own time zone
- [X] T058 Responsive pass in `admin/slices/growth/pages/growth.vue` and its components at 390 px: cards stack, charts keep proportion, the tracker scrolls inside its card
- [X] T059 Visual check with Playwright on the local admin console, `/growth`, at 1440 and 390 px: no console errors, no failed requests, compared with the design artboard; differences listed in a RANCH-89 comment; screenshots in the scratchpad only. The app landing at 1440 px for the event calls (analytics off locally)
- [X] T060 Run `specs/051-growth-dashboard/quickstart.md` end to end
- [X] T061 Version bump in the root `package.json` (`bun run release patch`: 0.3.190, the project stays on patch bumps), in this PR
- [X] T062 Full gate, once, before the PR: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd admin && bun test slices`, `cd app && bun test slices`, `bun run test:scripts`, `cd admin && npx nuxt typecheck`, `cd app && bun run locale:check && bun run route:check`

---

## Dependencies & execution order

- Setup (T001–T003) → Foundational (T004–T009) → stories.
- **US1** (T010–T021) needs only the foundation. It is the MVP.
- **US2** (T022–T029) needs US1's service, store and page.
- **US3** (T030–T040, T051–T053) needs the foundation; its UI pieces (T038, T039) sit in US1's header and US2's tracker. The site events (T051–T053) are independent of the API and admin.
- **US4** (T041–T046) needs US1's page; useful with hand-set rows, complete with US3.
- **US5** (T047–T050) needs US4's stars chart for the markers; the list works without it.
- **US6** (T054–T055) needs US1's service and US5's activity write.
- Each SDK regeneration (T014, T025, T037, T048) follows its story's controller change and precedes its store work.

## Parallel examples

```text
After T004:  T005 weeks.ts  |  T007 gateway  |  T008 settings catalogue
US1 UI:      T017 header    |  T018 Goal     |  T019 ThisWeek/GithubWeek  |  T020 goal form
US3 clients: T031 GitHub    |  T032 analytics|  T033 npm                  |  T051–T053 app events
US4 UI:      T044 days      |  T045 figures  |  T046 funnel + sources
```

## Implementation strategy

1. **MVP**: Setup + Foundational + US1 — the page answers "are we on plan?" from rows.
2. US2 — the plan becomes editable and exportable; the spreadsheet can go.
3. US3 — real collection, site events included; from here the figures are live.
4. US4 + US5 — the explanation around the headline.
5. US6, docs, visual check, full gate, PR.

A checkpoint comment on RANCH-89 after each numbered step.
