---

description: "Task list for admin first-run setup on a local install"
---

# Tasks: Admin first-run setup on a local install

**Input**: Design documents from `/specs/044-admin-first-run-setup/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, contracts/ui.md, quickstart.md

**Ticket**: RANCH-31. Every commit carries it: `feat(admin): … (RANCH-31)`, `feat(api): … (RANCH-31)`, `fix(admin): … (RANCH-31)`.

**Tests**: included. The plan names them: pure logic in `admin` gets a `*.test.ts` beside it, the `api` change gets jest specs, written before the code they cover.

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`, `cd admin && bun test slices/<slice>`. The whole suite appears once, as the last task before the PR; CI runs everything on every pull request. Never `bun run test` in `api` beside a running dev API.

**Organization**: Tasks are grouped by user story, in the spec's priority order. US5 and the corrections of US4 (T044 to T046) touch no API and depend on nothing: they may be done first, as the plan's delivery order suggests.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to
- Paths are from the repository root

## House rules that apply to every task

- No Prettier and no ESLint over `admin/` or `app/`: patch by hand, keep the file's style. `bun run lint` in `api` rewrites unrelated files: restore them before staging.
- Generated SDK files are regenerated, never edited. The working tree already holds ten modified generated files from before this branch: do not stage them unless the regeneration in T009 or T036 produced them.
- `admin` is English-only. Copy goes into the slice's `en.json` where the component already uses `t()`, and stays literal where it is literal.
- hey-api clients do not throw: check `res.error`.
- Server text (an error message, an agent's status reason) is shown as received.
- Use `npx nuxt typecheck`, not `bun run typecheck`, in the consoles.

---

## Phase 1: Setup

**Purpose**: a place to prove the feature without touching the demo data

- [X] T001 Run `bun run env:pull` and confirm `.env.project` was rewritten; in a fresh worktree also run `cd api && bun run generate` (Prisma client) and `cd admin && npx nuxt prepare` so jest and `bun test` can start
- [X] T002 Create a scratch database for this feature holding one Owner and nothing else (no LLM credential, no `integrations/*` settings, no template, no agent) and note in `specs/044-admin-first-run-setup/e2e/README.md` how to create it, which side ports the API and admin use against it, and how to reset it to empty. Ask before starting Docker
- [X] T003 [P] Create `specs/044-admin-first-run-setup/e2e/lib.mjs`: the shared Playwright helpers (sign in as Owner, set the viewport to 390 or 1440, collect console errors and failed requests, write a contact sheet to the scratchpad), modelled on `specs/041-agent-turn-indicators/e2e/lib.mjs`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the setup status carries what every story reads, and the admin holds it once

**⚠️ CRITICAL**: no story below can start before this phase is done

### Tests first

- [X] T004 [P] Extend `api/src/slices/rancher/rancher.controller.spec.ts`: the status carries `local`, `rancherLlm` and `templateSeeded` for the Owner and for an Admin; `local` is true with no `RANCH_VERSION` and false with one, whatever `NODE_ENV` says; `rancherLlm` holds only `id`, `provider`, `model`, `label`
- [X] T005 [P] Write `admin/slices/rancher/utils/setupSteps.test.ts` from data-model.md "Setup step": three steps in order; done rules; exactly one `open` step, the first not done; `rancher` is `blocked` and names what is missing; `ownerOnly` for a non-Owner on a step not done; `doneCount`, `finished`, `openStepId`; a null status gives no steps and `finished: false`

### Implementation

- [X] T006 [P] Create `api/src/slices/rancher/domain/localInstall.ts`: a pure `isLocalInstall(env)` that is true when `RANCH_VERSION` is unset or blank, with the reason in its comment (research R2: production runs with `NODE_ENV=dev`; a built image always carries the version; the error-tracking config uses the same signal)
- [X] T007 [P] Create `api/src/slices/rancher/domain/rancherLlm.ts`: a pure `pickRancherLlm(credentials, adminAgent)` returning `{ id, provider, model, label } | null`: the admin agent's own credential when it has one, otherwise the earliest connected active credential that supports chat (research R5)
- [X] T008 Add `local`, `rancherLlm` and `templateSeeded` to `IRancherStatus` in `api/src/slices/rancher/domain/rancher.types.ts`, fill them in `RancherService.getStatus()` in `api/src/slices/rancher/domain/rancher.service.ts` (`templateSeeded`: the template exists and `templateFileGateway.list` is not empty), pass them through `rancherStatusFor` in `api/src/slices/rancher/domain/rancherStatusView.ts`, and name them in the `@ApiOperation` summary of `GET /rancher/status` and in the description of `get_rancher_status` in `api/src/slices/rancher/rancher.tool.ts`. Run T004's spec and `rancher.tool.spec.ts`
- [X] T009 Regenerate the SDK: `cd api && bun run build && bun run generate:swagger`, then `cd admin && bun run build:api` and `cd app && bun run build:api`. Stage only what this regeneration changed
- [X] T010 Add `hasAdmin`, `local`, `rancherLlm` and `templateSeeded` to `IRancherStatus` in `admin/slices/rancher/domain/rancher.types.ts` and map them in `admin/slices/rancher/data/rancher.mapper.ts` (booleans by `=== true`, `rancherLlm` presence-checked field by field)
- [X] T011 Create `admin/slices/rancher/utils/setupSteps.ts` (pure, no Vue, no Nuxt alias) until T005 passes
- [X] T012 Extend `admin/slices/rancher/stores/rancher.ts`: `ensureStatus()` (one request shared by concurrent callers, reused once answered), computed `steps`, `doneCount`, `finished` from `setupSteps` and the signed-in role; keep `fetchStatus()` as the forced re-read
- [X] T013 Rewrite the script of `admin/slices/rancher/components/rancher/Provider.vue` to read `status` from the store through `storeToRefs`; `useAsyncData` keeps only the loading state (docs/state.md). No visible change yet: the four cards stay until US2

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/rancher/rancher.controller.spec.ts src/slices/rancher/rancher.tool.spec.ts`; `cd admin && bun test slices/rancher && npx nuxt typecheck`; `cd app && npx nuxt typecheck`

---

## Phase 3: User Story 1 - Sign-in leads to setup, and what is left is always visible (Priority: P1) 🎯 MVP

**Goal**: an Owner on an unfinished install lands on setup and sees the count in the menu from every page

**Independent Test**: on the empty install sign in as Owner: `/rancher`. Open Agents, Templates, Settings: the menu item reads "Finish setup · 0 of 3". Sign in as Admin: `/agents`. Signed out, open `/templates`, sign in: `/templates` (quickstart scenarios 2 and 3)

### Tests first

- [X] T014 [P] [US1] Write `admin/slices/user/auth/utils/safeRedirect.test.ts`: `/templates` and `/agents/x?tab=y` pass; `//evil.example`, `/\evil`, `https://x`, `javascript:…`, an empty string, an array and `/login` give null

### Implementation

- [X] T015 [P] [US1] Create `admin/slices/user/auth/utils/safeRedirect.ts` (pure) until T014 passes
- [X] T016 [US1] In `admin/slices/user/auth/middleware/auth.global.ts` send a signed-out visit to `{ path: '/login', query: { redirect: to.fullPath } }` (not for `/`), and when a signed-in person is on `/login` go to `safeRedirect(to.query.redirect) ?? '/agents'`
- [X] T017 [US1] In `admin/slices/user/auth/components/authLogin/Provider.vue` navigate after sign-in to `safeRedirect(route.query.redirect) ?? '/agents'` (still `/access-denied` without admin access; the session-ended dialog still stays in place)
- [X] T018 [US1] Create `admin/slices/rancher/middleware/setupLanding.global.ts`: client-side; only when `from.path === '/login'`, `to.path === '/agents'`, no `redirect` in `from.query`, and the user is Owner; `await rancherStore.ensureStatus()` inside try/catch and `navigateTo('/rancher')` when not `finished`; on any error do nothing. Register the middleware directory in `admin/slices/rancher/nuxt.config.ts` if the slice does not pick it up
- [X] T019 [P] [US1] Add optional `badge?: string` and `titleOverride?: string` to `IMenuData` and a `patchSidebar(id, group, patch)` action in `admin/slices/common/stores/menu.ts`; `getSidebar` returns them
- [X] T020 [US1] In `admin/slices/common/components/layout/Sidebar.vue` render `titleOverride ?? title`, the badge beside it, a dot on the icon in the collapsed rail with the count in the tooltip, and `data-setup-progress` when a badge is set (contracts/ui.md "Menu")
- [X] T021 [US1] In `admin/slices/rancher/plugins/menu.ts` (client) watch the store: while the status is known and not `finished`, patch the `rancher` item with `titleOverride: 'Finish setup'` and `badge: '<doneCount> of 3'`; otherwise clear both. Call `ensureStatus()` once when an Owner or Admin is signed in, and again when the signed-in user changes
- [X] T022 [US1] Twin check, stated for the PR in `specs/044-admin-first-run-setup/e2e/README.md` under "Twin consoles": grep `redirect` and `navigateTo('/agents')` in `app/slices/user/auth`, grep `useMenuStore` in `app/slices/common`; record what `app` already does and why it needed nothing
- [X] T023 [US1] Write `specs/044-admin-first-run-setup/e2e/landing.mjs`: quickstart scenarios 2 and 3 plus the Admin landing, at 390 px and 1440 px, asserting `data-setup-progress` and the final URL, with no console error and no failed request

**Checkpoint**: `cd admin && bun test slices/user slices/rancher slices/common && npx nuxt typecheck`; run `landing.mjs`. US1 is usable alone: the Owner is led to the existing four cards

---

## Phase 4: User Story 2 - The model and storage steps are completed on the setup page (Priority: P1)

**Goal**: steps 1 and 2 are filled in on `/rancher`, folded when done, and never lead away

**Independent Test**: on the empty install complete the model step and the storage step without leaving `/rancher`; both count as done; no typing in the storage step (quickstart scenario 1, steps 1 to 3)

### Tests first

- [X] T024 [P] [US2] Write `admin/slices/setting/utils/storageFields.test.ts`: six fields in the order of data-model.md; the two key fields are secrets; the bundled bucket, root user and container host match what `api/docker-compose.yml` declares (read the file in the test and fail if they drift)

### Implementation

- [X] T025 [P] [US2] Create `admin/slices/setting/utils/storageFields.ts`: `STORAGE_FIELDS` (group, name, label, secret flag, bundled value) and `isBundledStorage(storedValues)`; move the list out of `admin/slices/setting/pages/settings/storage.vue`, which now imports it
- [X] T026 [P] [US2] Create `admin/slices/rancher/components/rancher/setup/Step.vue`: props `id`, `state`, `title`, `summary`, `number`; slots `default` (open body), `details`, `blocked`; emits `change`; renders the done line with `Change`, the open body, the `Details` disclosure, the blocked and owner-only texts; `data-setup-step`, `data-step-state`, `data-action="change-step"`, `data-step-details` (contracts/ui.md)
- [X] T027 [US2] Create `admin/slices/rancher/components/rancher/setup/StepModel.vue`: embeds `LlmItemForm` with submit label "Connect"; on submit `llmStore.create` in try/catch/finally, then `rancherStore.fetchStatus()`; the server's message above the form on failure, the typed values kept
- [X] T028 [US2] Create `admin/slices/rancher/components/rancher/setup/StepStorage.vue`: when `status.local`, two options with `bundled` selected (four values as text, "Access keys: bundled", button "Use bundled storage"); the `own` option and the non-local case show the six fields empty with "Save storage" disabled until something is typed; save through `settingStore.upsert` per field, report which field failed if some did, then `rancherStore.fetchStatus()`; `data-storage-option`, `data-action="save-storage"`. Nothing is written to browser storage
- [X] T029 [US2] Create `admin/slices/rancher/components/rancher/setup/Provider.vue`: heading, the one-sentence line on the Rancher, "N of 3 done" with a bar, the three `Step`s driven by `rancherStore.steps`; local `reopened` state for `Change`; step 3 keeps today's two buttons inside its body until US3 replaces them; root `data-setup` and `data-setup-open`. Replace the four cards in `admin/slices/rancher/components/rancher/Provider.vue` with it
- [X] T030 [US2] Write `specs/044-admin-first-run-setup/e2e/steps.mjs`: scenario 1 steps 1 to 3 on the empty install with a real key from the environment, the refused-key case of scenario 5, and the non-local case of scenario 8 (API started with `RANCH_VERSION` set), at both widths

**Checkpoint**: `cd admin && bun test slices/setting slices/rancher && npx nuxt typecheck`; run `steps.mjs`

---

## Phase 5: User Story 3 - The Rancher is created by one action and greets the Owner (Priority: P2)

**Goal**: one button, three stages that follow facts, a retry at the failed stage, and a chat that offers a first request

**Independent Test**: with steps 1 and 2 done press "Create the Rancher"; three lines complete; the page becomes the chat with the welcome. Stop MinIO first: the first line fails with the storage error and a retry (quickstart scenarios 1 and 5)

### Tests first

- [X] T031 [P] [US3] Write `api/src/slices/rancher/rancherSetup.spec.ts` from contracts/api.md: an existing admin agent is returned and nothing is created or redeployed; `setup_incomplete` with `missing` for no model, no storage, both; an empty template is seeded again; a seed that leaves no files answers `template_seed_failed` and creates no agent; two overlapping calls create one agent; the model picked is the earliest active chat credential and skips an embedding-only one; a non-Owner gets 403
- [X] T032 [P] [US3] Extend `api/src/slices/rancher/rancherTemplate.spec.ts`: `ensureTemplate` reseeds a template that exists with no files, leaves a seeded one untouched, and overlapping calls run the seed once
- [X] T033 [P] [US3] Write `admin/slices/rancher/utils/creationStages.test.ts` from data-model.md "Creation stage": each stage's waiting, running, done, failed; monotone completion; `template_seed_failed` fails the first line only; a failed agent status fails `starting` with the reason as received; `overdue` only past the expected time and never when no elapsed time is known

### Implementation

- [X] T034 [US3] In `api/src/slices/rancher/domain/rancher.service.ts`: make `ensureTemplate` single-flight and reseed an existing template that has no files; add `ensureAgent(creatorId)` per contracts/api.md (return existing admin; refuse `setup_incomplete`; ensure the template and refuse `template_seed_failed` with the gateway's message when it still has no files; `pickRancherLlm`; `AgentDeployService.createAgent({ name: RANCHER_AGENT_NAME, templateId, llmCredentialId, createdById }, { isAdmin: true })`), single-flight, with the comment that the guard is valid because the API is one process. Wire `AgentDeployService` into `api/src/slices/rancher/rancher.module.ts` if it is not provided there
- [X] T035 [US3] Add `POST /rancher/agent` to `api/src/slices/rancher/rancher.controller.ts`: `@Roles(UserRoleTypes.Owner)`, 200 for an existing agent and 201 for a created one, the agent presented as `POST /agents` presents it to this caller, `@ApiOperation` saying it is idempotent and why it has no agent tool. Run T031 and T032
- [X] T036 [US3] Regenerate the SDK as in T009 and add `createAgent()` to `admin/slices/rancher/domain/rancher.gateway.ts`, `admin/slices/rancher/data/rancher.gateway.ts` and `admin/slices/rancher/domain/rancher.service.ts`, returning the agent or throwing an error that carries the response's `code` and `message`
- [ ] T037 [US3] Measure the first start (research R6, quickstart "Measuring the first start"): three cold and three warm runs on the scratch install. Create `admin/slices/rancher/utils/creationStages.ts` (pure) until T033 passes, with `RANCHER_START_EXPECTED_MS` set to the slowest warm reading rounded up to a half minute and the six readings in its comment. If the stack cannot be started, stop and say so: do not invent the number
- [X] T038 [US3] Add `createRancher()` to `admin/slices/rancher/stores/rancher.ts`: calls the service, upserts the agent into the agent store, re-reads the status, keeps the last error (`code`, `message`) and the time the button was pressed for the stages
- [X] T039 [US3] Create `admin/slices/rancher/components/rancher/setup/StepRancher.vue`: the model line when several are active (`data-rancher-model`), the button, then the three lines from `creationStages` fed by the store, the status stream's pod facts and `bridleStore.isConnectedFor`; the reason and `Try again` under a failed line; the overdue note; `data-stage`, `data-stage-state`, `data-action="create-rancher"`, `data-action="retry-rancher"`, `data-stage-overdue`. Use it in `setup/Provider.vue` in place of the two old buttons, and delete `onGenerateTemplate` and `onDeploy` from `admin/slices/rancher/components/rancher/Provider.vue`
- [X] T040 [US3] Add a named slot `empty` around the "Start a conversation with the agent" line in `admin/slices/bridle/components/bridle/Provider.vue` (that line stays as the fallback) and expose a way for the slot's content to put text into the composer without sending
- [X] T041 [US3] Create `admin/slices/rancher/components/rancher/chat/Welcome.vue` (greeting, three suggestions that fill the composer, "Create an agent myself" to `/agents/create`; `data-rancher-welcome`, `data-suggestion`) and pass it into the `empty` slot of `BridleProvider` in `admin/slices/rancher/components/rancher/Provider.vue`
- [X] T042 [US3] Twin check for `bridle`, added to the "Twin consoles" section of `specs/044-admin-first-run-setup/e2e/README.md`: locate `app`'s chat empty state; if `app` has the same `Provider.vue`, copy the slot there unused; otherwise record which component `app` uses and why it needed nothing
- [X] T043 [US3] Write `specs/044-admin-first-run-setup/e2e/create.mjs`: scenario 1 steps 4 to 6, and from scenario 5 the failed seed with retry, two browser contexts pressing the button together (one agent named Rancher afterwards), and leaving mid-run; both widths

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/rancher/rancherSetup.spec.ts src/slices/rancher/rancherTemplate.spec.ts src/slices/rancher/rancher.controller.spec.ts`; `cd admin && bun test slices/rancher slices/bridle && npx nuxt typecheck`; `cd app && npx nuxt typecheck`; run `create.mjs`

---

## Phase 6: User Story 4 - An empty Agents page offers a short form for the first agent (Priority: P2)

**Goal**: a first agent from a name and one button, with the model already chosen and failures that let go of the button

**Independent Test**: on an install with a model and a template but no agents open Agents, type a name, create: the agent answers. Stop the API and create: the reason is shown and the button works again (quickstart scenario 6)

### Tests first

- [X] T044 [P] [US4] Write `admin/slices/agent/agent/utils/defaultLlm.test.ts` from data-model.md "Default model for a new agent": none active gives null; one gives it; several with the Rancher's among them gives the Rancher's; several without gives the earliest connected; inactive and embedding-only credentials are never picked

### Implementation

- [X] T045 [P] [US4] Create `admin/slices/agent/agent/utils/defaultLlm.ts` (pure) until T044 passes
- [X] T046 [US4] In `admin/slices/agent/agent/components/agent/create/Provider.vue` wrap `agentStore.create` in try/catch/finally: `submitting` is always released, the reason is shown above the button (`data-create-error`) from `response.data.message ?? message`, the form keeps its values
- [X] T047 [US4] In `admin/slices/agent/agent/components/agent/item/Form.vue`: a `defaultLlmId` prop used when `initialValues` gives no model (so "None" is no longer the silent default); a `notices` prop rendered above the fields (`data-notice="storage|model|template"` with the texts and links of contracts/ui.md); a `variant: 'full' | 'first'` prop where `first` shows templates as cards (`data-template-card`) and folds resources, knowledge and description into rows that print their current value (`data-fold`)
- [X] T048 [US4] Create `admin/slices/agent/agent/components/agent/first/Provider.vue` (`data-first-agent`): loads templates, credentials, knowledge and the setup status as `create/Provider.vue` does, computes `defaultLlm` and the notices, renders `AgentItemForm` with `variant="first"`, submits with the same try/catch/finally and goes to the agent's page. Pass `defaultLlmId` and the notices from `create/Provider.vue` too, sharing the notice computation in `admin/slices/agent/agent/utils/createNotices.ts`
- [X] T049 [US4] In `admin/slices/agent/agent/pages/agents/index.vue` render `AgentFirstProvider` in place of the "No agents yet" block; the "could not be loaded" block stays as it is
- [X] T050 [US4] Twin check for `agent`, added to the "Twin consoles" section of `specs/044-admin-first-run-setup/e2e/README.md`: grep `agentStore.create`, `llmCredentialId` and `No agents yet` in `app/slices/agent`; record that `app` creates no agents, or apply the same model default and released button there if it does
- [X] T051 [US4] Write `specs/044-admin-first-run-setup/e2e/first-agent.mjs`: quickstart scenario 6 at both widths, asserting the preselected model, the folded rows, the storage notice, and the released button after a failed create

**Checkpoint**: `cd admin && bun test slices/agent && npx nuxt typecheck`; run `first-agent.mjs`

---

## Phase 7: User Story 5 - Storage settings say the truth and lead back to setup (Priority: P2)

**Goal**: no "Saved" for nothing, empty fields that look empty, and a way back to setup

**Independent Test**: on the empty install open Settings › Storage: Save is disabled, nothing claims to be saved; apply the local values and "Save and continue setup": six requests, then `/rancher` with step 2 done (quickstart scenario 4)

### Tests first

- [X] T052 [P] [US5] Write `admin/slices/setting/utils/formChanges.test.ts` from data-model.md "Form changes": nothing typed gives no writes; a changed plain field gives one; an unset setting equals the empty string; an empty secret gives none and a typed one gives one; a toggle left at its unsaved default gives none

### Implementation

- [X] T053 [P] [US5] Create `admin/slices/setting/utils/formChanges.ts` (pure) until T052 passes
- [X] T054 [US5] In `admin/slices/setting/components/setting/Form.vue`: build the save from `formChanges`; disable Save while the list is empty (`data-action="save-settings"`); set "Saved at" only after a non-empty list succeeded and clear it when the form becomes dirty (`data-saved-at`); placeholder "Not set" for a field with nothing stored, never a default; hide the `group/name` lines behind one "Show setting keys" toggle (`data-action="toggle-setting-keys"`); "Use localhost values" only fills the fields
- [X] T055 [US5] In the same `admin/slices/setting/components/setting/Form.vue` add an optional `setupStep` prop: while that step is not done in `rancherStore.steps`, show the banner (`data-setup-banner`) and a second button "Save and continue setup" (`data-action="save-and-continue"`) that saves, re-reads the status and navigates to `/rancher`; after any successful save call `rancherStore.fetchStatus()` so the menu count follows. Pass `setup-step="storage"` from `admin/slices/setting/pages/settings/storage.vue`
- [X] T056 [US5] Read the other forms that print a saved mark (`admin/slices/setting/pages/settings/auth.vue`, `admin/slices/setting/pages/settings/knowledge.vue`, `admin/slices/reins/components/knowledge/overview/Provider.vue`, `admin/slices/skill/components/skill/create/Provider.vue`): give the same rule to any that can report a save that sent nothing, and record in `specs/044-admin-first-run-setup/e2e/README.md` under "Saved marks" what each one does
- [X] T057 [US5] Write `specs/044-admin-first-run-setup/e2e/storage.mjs`: quickstart scenario 4 at both widths, counting requests to the settings route (zero before a change, six on the first save) and asserting `data-saved-at` is absent until a save was accepted

**Checkpoint**: `cd admin && bun test slices/setting && npx nuxt typecheck`; run `storage.mjs`

---

## Phase 8: User Story 6 - Setup is written in the words of what the person gets (Priority: P3)

**Goal**: no configuration key in the main text of setup; the names live under Details

**Independent Test**: read `/rancher` on the empty install without opening any Details: no `s3_bucket`, no `IRSA`, no `RANCH_ADMIN`; each step says why it is needed

- [X] T058 [US6] Put the setup copy of contracts/ui.md into `admin/slices/rancher/i18n/locales/en.json` (page head, the three titles and texts, button labels, stage lines, the overdue note, the blocked and owner-only texts) and read it through `t()` in `admin/slices/rancher/components/rancher/setup/*.vue`
- [X] T059 [US6] Fill the `details` slot of each step in `admin/slices/rancher/components/rancher/setup/StepModel.vue`, `StepStorage.vue` and `StepRancher.vue` with the configuration names and where each is changed later; remove the external-link icon from every same-tab link on the page and in `admin/slices/rancher/components/rancher/Provider.vue`
- [X] T060 [US6] Add to `specs/044-admin-first-run-setup/e2e/steps.mjs` an assertion that the visible text of `[data-setup]` with every `[data-step-details]` closed contains none of `s3_bucket`, `aws_`, `IRSA`, `RANCH_ADMIN`, `template-rancher`, and that no `a[href^="/"]` on the page holds an external-link icon

**Checkpoint**: `cd admin && npx nuxt typecheck`; run `steps.mjs`

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T061 [P] Update `docs/agent-tools.md` only if it lists the fields of `get_rancher_status`; update the first-run section of `README.md` or `docs/` only where it describes the old four-card checklist. Check `.specify/memory/constitution.md` and `CLAUDE.md` still agree with what was built; change neither unless a rule became wrong
- [ ] T062 Run quickstart scenarios 7 and 8 by hand against the demo data and an Admin account: an install that was set up shows no count and loses nothing; an Admin lands on Agents and sees owner-only steps
- [ ] T063 Visual check, mandatory: run all scripts in `specs/044-admin-first-run-setup/e2e/` at 390 px and 1440 px in light and dark, read the console and the network, compare each screen with the prototype's matching screen and list what differs; screenshots stay in the scratchpad. Post the result on RANCH-31 in one line
- [X] T064 Full gate, once, before the PR: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd admin && bun test slices`, `cd app && bun test slices`, `bun run test:scripts`, `bun run locale:check`, `cd api && bun run build`, `npx nuxt typecheck` in `admin` and `app`
- [X] T065 Bump the version in the root `package.json` (no bump, no tag, no release), open the PR into `main` with RANCH-31 in the title, the commands that were run, and the twin-console statement from `specs/044-admin-first-run-setup/e2e/README.md` in words; link the PR on the ticket and log the time

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none
- **Foundational (Phase 2)**: after Setup; blocks US1, US2, US3 and the notices of US4
- **US1 (Phase 3)**: after Foundational
- **US2 (Phase 4)**: after Foundational; independent of US1
- **US3 (Phase 5)**: after US2 (it replaces the body of step 3 inside the page US2 builds)
- **US4 (Phase 6)**: T044 to T046 need nothing; T047 to T049 read `rancherLlm` and `hasS3` from the store, so after Foundational
- **US5 (Phase 7)**: T052 to T054 and T056 need nothing; T055 reads `rancherStore.steps`, so after Foundational
- **US6 (Phase 8)**: after US2 and US3 (it words their components)
- **Polish (Phase 9)**: after every story that is going into the PR

### Within Each Story

- Tests are written first and fail before the code they cover
- Pure utils before the store, the store before components, components before the page
- In `api`: the service before the controller, the controller before SDK regeneration, regeneration before the admin gateway

### Parallel Opportunities

- T004 and T005; T006 and T007
- T014, T015 and T019 (three files, three slices)
- T024, T025 and T026
- T031, T032 and T033
- T044 and T045 with T052 and T053
- Once Foundational is done, US1, US2, US4 and US5 touch different slices and can proceed side by side; only US3 and US6 wait for US2

---

## Parallel Example: Foundational

```bash
# Tests first, together:
Task: "Extend api/src/slices/rancher/rancher.controller.spec.ts for local, rancherLlm, templateSeeded"
Task: "Write admin/slices/rancher/utils/setupSteps.test.ts"

# Then the two pure API functions, together:
Task: "Create api/src/slices/rancher/domain/localInstall.ts"
Task: "Create api/src/slices/rancher/domain/rancherLlm.ts"
```

## Parallel Example: after Foundational

```bash
Task: "US1: redirect query, landing middleware, menu badge (admin user, rancher, common)"
Task: "US2: storageFields, Step.vue, StepModel, StepStorage, setup Provider (admin setting, rancher)"
Task: "US5: formChanges and the settings form (admin setting)"   # shares the setting slice with US2: split by file, Form.vue vs utils/storageFields.ts
```

---

## Implementation Strategy

### MVP First

1. Phase 1 and Phase 2
2. Phase 3 (US1): the Owner is led to setup and sees the count. The steps still work as today
3. **Stop and validate** with `landing.mjs`

### Incremental Delivery

1. US5's form fix and US4's released button and preselected model (T052 to T054, T044 to T046): corrections that stand alone and can be a first commit
2. Foundational, then US1: the way in
3. US2: steps in place
4. US3: one button and the welcome
5. US4's first-agent form, US5's banner, US6's copy
6. Polish, the full gate, the PR

Each step leaves the admin working. Everything lands in one PR unless the review asks to split it; the natural split is "corrections" (item 1) and "setup" (the rest).

---

## Notes

- Checkpoints run the affected tests only; the whole suite runs once, in T064
- Commit after each task or logical group, with RANCH-31
- T002 and T037 need Docker and the local cluster: ask before starting them
- T037 is the one task that can block: without a measurement the overdue note has no number, and the number is not to be guessed
- A comment goes on RANCH-31 at each checkpoint: what landed, what is next
