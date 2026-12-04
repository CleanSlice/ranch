# Implementation Plan: Admin first-run setup on a local install

**Branch**: `feat/RANCH-31-admin-first-run-setup` | **Date**: 2026-12-04 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/044-admin-first-run-setup/spec.md`

**Ticket**: RANCH-31

## Summary

The admin's `/rancher` page already holds a four-card checklist that sends the
Owner to other sections. It becomes a three-step setup that is completed in
place: the model step embeds the existing credential form, the storage step
offers the bundled local storage as real values saved in one click, and the
last step creates the template and the Rancher by one server call and shows
three stages. The menu item carries the count while setup is unfinished, and an
Owner's sign-in lands there.

The server gains one idempotent operation (`POST /rancher/agent`) and three
fields on the status it already answers (`local`, `rancherLlm`,
`templateSeeded`). Everything else is the admin: a truthful settings form, a
short first-agent form on the empty Agents page, a preselected model, a create
button that is released on failure, and an empty state for the Rancher chat.

Setup state stays what it is today: read from the install by
`GET /rancher/status`, kept once in the `rancher` store, never stored as a flag.

## Technical Context

**Language/Version**: TypeScript 5, Vue 3.5, Nuxt 4 (`admin`); NestJS on Bun (`api`)

**Primary Dependencies**: Tailwind CSS 4, shadcn-nuxt / reka-ui, Pinia, `@tabler/icons-vue`; hey-api generated SDK. No new package.

**Storage**: none new. No table, no column, no new setting. Storage values go to the existing `integrations/*` settings through the existing settings route.

**Testing**: `bun test slices/<slice>` in `admin` (pure utils); jest in `api` by spec file (`rancher.controller.spec.ts`, `rancherTemplate.spec.ts`, `rancher.tool.spec.ts`, a new `rancherSetup.spec.ts`); `npx nuxt typecheck` in `admin` and `app`; `bun run build` in `api`; `bun run test:scripts`; Playwright scripts under `specs/044-admin-first-run-setup/e2e/` at 390 px and 1440 px. The whole api suite runs once, before the PR.

**Target Platform**: browsers, 390 px to 1440 px and wider, light and dark themes; API on a developer's machine (`ranch dev`) and on deployed installs.

**Project Type**: web application: `api/` + two consoles. This feature changes `api/` and `admin/`. `app/` changes only by its regenerated SDK.

**Performance Goals**: the menu count costs one status request per session start and none per navigation; a finished step changes the count without a reload (US1-3); each stage of creation is shown within 5 s of the fact that proves it, which is the poll the page already runs.

**Constraints**: `admin` is English-only; no Prettier or ESLint over `admin/` or `app/`; the status entity lives once in its store; secrets are write-only and never held in browser storage; the API is one process (in-memory single-flight is valid, and its reason is written where it is used); "local" is never decided from `NODE_ENV`.

**Scale/Scope**: one install, one Owner, at most a handful of people in the admin at once. Five admin slices touched (`rancher`, `setting`, `agent`, `common`, `user`) plus `bridle` for one slot; one api slice (`rancher`).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Answer |
|-----------|--------|
| I. The slice is the unit | Setup belongs to `rancher` (api and admin): the steps, their pure logic, the stages, the landing rule and the menu count are all there. `setting` owns the truthful form and the list of storage fields. `agent` owns the first-agent form. `common` gets one generic addition, a badge on a menu item; it learns nothing about setup. `user/auth` gets the `redirect` query and nothing about setup either: the landing rule is a route middleware inside `rancher`. Cross-slice use goes through stores and exported components (`LlmItemForm`, `useSettingStore`, `useRancherStore`). |
| II. Twin consoles | Touched twin slices in `admin`: `agent`, `bridle`, `common`, `user`. For each, the `app` side is looked at and the result stated in the PR. Found at planning: `app` has no agent creation and no menu store; `app`'s auth middleware already carries `redirect` and its login already honours it, so `admin` is the one catching up; `app`'s chat has its own empty state and no Rancher. The `bridle` slot is the one open twin item (research R8). `setup` is touched in `app` by SDK regeneration only. |
| III. Secrets stay behind `api/` | No new credential. The bundled storage values are the public defaults of the local MinIO that `api/docker-compose.yml` starts; they are already in `admin` today. The two keys among them stay write-only fields: after saving they are shown as "set", never read back. Nothing goes to `runtimeConfig.public`. A model key typed into the step lives in component state and is dropped on leave. |
| IV. One entity, one store | The setup status lives in `useRancherStore().status`. Today `rancher/Provider.vue` renders the value `useAsyncData` returns, and the template pages fetch into the store: that is existing debt, and this plan removes it on the page it rewrites. The menu count, the landing middleware, the storage notice on the agent form and the settings banner all read the store. Creating the Rancher upserts the agent into the agent store and patches the status. |
| V. The console is a window, the chat is the hands | The new fields are added to the one function both `GET /rancher/status` and the `get_rancher_status` tool use, so the tool sees them too. Connecting a model, saving a setting and creating a template already have their routes and tools. `POST /rancher/agent` gets no tool: it creates the agent that would have to call it, and when the Rancher exists the call is a no-op. Stated here as the reason, not waived in silence. |
| VI. English is the source | `admin` only, English only. New copy goes into the slices' `en.json` where the page already uses `t()`, and stays literal where the surrounding component is literal. No `app` string is added. |
| VII. A rule stays a rule | Every decision is a rule: which step is open, what counts as done, which model is preselected, what "local" is, when a stage has failed. No model call. |

**Additional constraints**: SDK types are regenerated (`generate:swagger`, then `build:api` in both consoles), never written by hand. Every commit carries `RANCH-31`. The ticket is `[ADMIN]`: the api change exists to serve the admin page.

**Gate**: passes. No waiver, so *Complexity Tracking* is empty.

**Post-design re-check (after Phase 1)**: passes. The design added no store, no table and no second copy of the status; the one new route is Owner-only and idempotent; the only number a reviewer would take on trust (the expected first start time, FR-024) is defined as one constant whose value comes from a measurement that is the first task of its story (research R6).

## Project Structure

### Documentation (this feature)

```text
specs/044-admin-first-run-setup/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1-R10
├── data-model.md        # Phase 1: status view, steps, stages, rules
├── quickstart.md        # Phase 1: how to prove it on a local install
├── contracts/
│   ├── api.md           # status fields, POST /rancher/agent, template retry
│   └── ui.md            # pages, states, data attributes for the e2e scripts
├── e2e/                 # Playwright scripts (written during implementation)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
api/src/slices/rancher/
├── rancher.controller.ts            # + POST /rancher/agent (Owner); status carries the new fields
├── rancher.tool.ts                  # get_rancher_status description names the new fields
├── domain/
│   ├── rancher.service.ts           # ensureTemplate: single-flight, reseeds an empty template,
│   │                                #   fails loudly; ensureAgent: idempotent, picks the model;
│   │                                #   getStatus: local, rancherLlm, templateSeeded
│   ├── rancher.types.ts             # IRancherStatus + the three fields
│   ├── rancherStatusView.ts         # the view passes them through
│   ├── rancherLlm.ts                # NEW pure: which model the Rancher uses or would use
│   └── localInstall.ts              # NEW pure: what "local" is, with its reason
├── rancherSetup.spec.ts             # NEW: ensureAgent, single-flight, refusals
└── (existing specs extended)

admin/slices/rancher/
├── components/rancher/
│   ├── Provider.vue                 # reads the store; setup or chat; no step markup left here
│   ├── setup/Provider.vue           # NEW: heading, count, the three steps
│   ├── setup/Step.vue               # NEW: open / done line with Change / blocked; Details
│   ├── setup/StepModel.vue          # NEW: embeds LlmItemForm
│   ├── setup/StepStorage.vue        # NEW: bundled or own
│   ├── setup/StepRancher.vue        # NEW: one button, three stages
│   └── chat/Welcome.vue             # NEW: greeting, suggestions, "create it myself"
├── utils/
│   ├── setupSteps.ts (+ .test.ts)   # NEW pure: status -> steps, open step, count
│   └── creationStages.ts (+ .test.ts) # NEW pure: facts -> stages; the expected start time
├── middleware/setupLanding.global.ts # NEW: Owner arriving from sign-in, setup unfinished
├── plugins/menu.ts                  # the item's title and badge follow the store
├── stores/rancher.ts                # steps getters, createRancher(), ensureStatus()
├── domain/, data/                   # status type and mapper: the three fields, hasAdmin
└── i18n/locales/en.json             # step copy

admin/slices/setting/
├── components/setting/Form.vue      # dirty tracking, truthful "Saved", keys behind a toggle,
│                                    #   empty fields look empty, setup banner
├── utils/storageFields.ts (+ .test.ts) # NEW: the six storage fields and the bundled values
├── utils/formChanges.ts (+ .test.ts)   # NEW pure: what a save would send
└── pages/settings/storage.vue       # uses storageFields; passes the setup step

admin/slices/agent/agent/
├── pages/agents/index.vue           # empty -> the first-agent form
├── components/agent/first/Provider.vue # NEW
├── components/agent/item/Form.vue   # `variant`: template cards and folded sections for the
│                                    #   first agent; preselected model; notices
├── components/agent/create/Provider.vue # try/catch/finally, the reason shown
└── utils/defaultLlm.ts (+ .test.ts) # NEW pure: the preselection rule

admin/slices/common/
├── stores/menu.ts                   # optional badge and title override per item
└── components/layout/Sidebar.vue    # draws the badge

admin/slices/user/auth/
├── middleware/auth.global.ts        # keeps the asked-for page as ?redirect=
├── components/authLogin/Provider.vue # honours it
└── utils/safeRedirect.ts (+ .test.ts) # NEW pure: an internal path or nothing

admin/slices/bridle/components/bridle/Provider.vue # an `empty` slot around the empty state

admin/slices/setup/api/, app/slices/setup/api/     # regenerated SDK, nothing by hand
```

**Structure Decision**: the existing web-application layout, `api/` plus the two consoles. All new behaviour sits in slices that already exist; no new slice is needed, because setup is what the `rancher` slice is already about.

## Delivery order

The stories are independent enough to land as separate commits in one PR, in this order. Each leaves the admin working.

1. **Truth first (US5, part of US4)**: the settings form stops saying "Saved" for nothing; the agent create button is released on failure; the model is preselected. Small, no API change, each a correction on its own.
2. **Server (US2, US3)**: status fields, `POST /rancher/agent`, the template retry. Specs first. SDK regenerated in both consoles.
3. **Setup in place (US1, US2, US6)**: the store, the pure step logic, the three step components with their copy, the menu badge, the landing middleware and the `redirect` query.
4. **Creation and welcome (US3)**: measure the first start (R6), then the stages, the wait message and the chat's empty state.
5. **First agent (US4)**: the short form on the empty Agents page and the notices.
6. **Proof**: e2e scripts at both widths, the twin statements, the full suite once, the visual check posted on the ticket.

## Complexity Tracking

No violations.
