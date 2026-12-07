---

description: "Task list for fast page transitions in the admin console"
---

# Tasks: Fast page transitions in the admin console

**Input**: Design documents from `/specs/045-admin-fast-navigation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/page-states.md, contracts/transition-check.md, quickstart.md

**Tests**: Included. The spec asks for a repeatable check (FR-010, FR-011), and the plan puts two rules into code that are worth nothing without a test (`loadState`, the form seed).

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd admin && bun test slices/<slice>`, `bun run test:scripts`. The whole suite appears once, as the last task before the PR; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Organization**: Tasks are grouped by user story. Story 1 is the complaint and ships on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- Paths are from the repository root

## Rules for every component task

These hold for each task that touches a component in the inventory (research R5). They are stated once here instead of in every line.

- Read the whole `<script setup>` first, and everything that follows the `await` in particular: code after it may assume the data is there (research R6).
- The request becomes `useAsyncData(key, fn, { lazy: true })` with no `await`. Keep `key`, `watch`, `immediate` and `refresh` as they are.
- The part's state comes from `loadState` and is put on the part's root as `data-load-state` (contracts/page-states.md). Do not write a new `v-if="pending"`.
- `admin` has no formatter. Change only the lines the task needs; do not reflow a file.
- Do not change what the page shows once loaded, its address or its permissions (FR-009).
- After a component task: `cd admin && npx nuxt typecheck`, and open the page in the browser.

---

## Phase 1: Setup (the check, and the "before")

**Purpose**: Have a check that reproduces the complaint before anything is changed. A check that passes on `main` is not measuring it.

- [X] T001 Bring up the scratch stack of `specs/045-admin-fast-navigation/quickstart.md` section 2 (database `ranch-e2e-40`, API on 3340, admin on 3140). Ask before starting Docker if it is not running.
- [X] T002 Create `specs/045-admin-fast-navigation/e2e/lib.mjs`: Playwright launch from `PLAYWRIGHT_CORE`, creating the Owner through the first-run route, sign-in, seeding one of each listed thing through the API (agent, template, skill, model credential, MCP server, user, API key, conversation), a `delayApi(page, ms)` helper that holds every answer of the API origin by request interception, and a `failApi(page, urlPattern)` helper. Follow `specs/044-admin-first-run-setup/e2e/lib.mjs`.
- [X] T003 Create `specs/045-admin-fast-navigation/e2e/transitions.mjs` with the destination list (every navigation entry plus one detail and one edit page per section), the assertion that every menu entry the console renders is in that list, and pass 1 of `contracts/transition-check.md`: time to frame, frozen time, time to filled, three visits each, worst value counts. Options `DELAY_MS`, `--only=`, `E2E_OUT`. Until Phase 2 lands there is no `data-load-state` in the DOM: "filled" falls back to network idle.
- [X] T004 Run pass 1 against `main` built for production (`nuxt build`, `nuxt preview`) with `DELAY_MS=3000`. It must fail on most destinations with a time to frame near 3000 ms. Save the JSON to `E2E_OUT` and put the table in a comment on RANCH-40. If it passes, the check is wrong: fix the check before going on.
- [X] T005 [P] Create `specs/045-admin-fast-navigation/e2e/README.md`: what the script proves per pass, the stack, how to run it, and what it cannot show. Follow the README of spec 044.

**Checkpoint**: the complaint is reproduced as a number.

---

## Phase 2: Foundational (the two rules)

**Purpose**: The rules every component task uses. Nothing in Phase 3 starts before these exist.

- [X] T006 [P] Write `admin/slices/common/utils/loadState.spec.ts` first, from the table and rules in `data-model.md` ("Load state"): content wins over any status; `idle` and `pending` without content are `loading`; `error` without content is `failed`; `success` without content is `empty`; `error` with content is `shown` with `refreshFailed: true`. Use only `toBe` / `toEqual`. It must fail.
- [X] T007 Create `admin/slices/common/utils/loadState.ts`: a pure function taking `{ status, hasContent }` and returning `{ state: 'loading' | 'shown' | 'empty' | 'failed', refreshFailed: boolean }`. No Vue import. Make T006 pass with `cd admin && bun test slices/common`.
- [X] T008 [P] Write `admin/slices/common/utils/formSeed.spec.ts` first, from `data-model.md` ("Form seed"): fields are filled when a record arrives for the first time; not filled again for the same record; never filled when the operator has touched a field for that record; filled again when the record's identity changes; filled again after a successful save. It must fail.
- [X] T009 Create `admin/slices/common/utils/formSeed.ts`: a small state holder (`seededFor`, `touched`) with `shouldSeed(identity)`, `markSeeded(identity)`, `markTouched()`, `reset()`. No Vue import, so it is tested without mounting anything. Make T008 pass.
- [X] T010 Extend `specs/045-admin-fast-navigation/e2e/transitions.mjs`: "filled" is now "no `data-load-state="loading"` left", and add the false-state assertion of pass 1 (no `data-load-state="empty"` and no "not found" text before the part's request has answered).

**Checkpoint**: `cd admin && bun test slices/common` passes. Both specs fail if their rule is reverted.

---

## Phase 3: User Story 1 - The next page appears at once (Priority: P1) 🎯 MVP

**Goal**: No page of the admin console waits for its data. The destination's frame is on screen within 0.3 s of the click, with placeholders where the data will be.

**Independent Test**: Pass 1 of `transitions.mjs` with every answer held 3 s: every destination within 300 ms, no "empty" or "not found" before an answer.

### Class A: only the wait goes

- [X] T011 [P] [US1] `admin/slices/agent/agent/pages/agents/index.vue`: stop awaiting the agents request. The resolver must still redirect as soon as `landing` is known and show its skeleton until then, never the "No agents yet" block while `loading`.
- [X] T012 [P] [US1] `admin/slices/agent/template/components/template/list/Provider.vue`: stop awaiting the templates request and the assistant-status request (two in a row today). `refreshAll` keeps working.
- [X] T013 [P] [US1] `admin/slices/agent/template/components/template/item/Provider.vue`: stop awaiting the template request. Check the three `watch(..., { immediate: true })` blocks below it: each must cope with `template` being undefined on its first run. "Template not found." only in the `empty` state.
- [X] T014 [P] [US1] `admin/slices/agent/templateFile/components/templateFile/Provider.vue`: stop awaiting the file-list request; the existing `listLoading` drives the placeholder.
- [X] T015 [P] [US1] `admin/slices/skill/components/skill/list/Provider.vue`: stop awaiting the skills request; the component's own `'loading'` view state must include `idle`.
- [X] T016 [P] [US1] `admin/slices/user/user/components/user/list/Provider.vue` and `admin/slices/user/user/components/user/item/Provider.vue`: stop awaiting; "User not found." only in the `empty` state.
- [X] T017 [P] [US1] `admin/slices/reins/pages/knowledges/index.vue`: stop awaiting the knowledge status. The page decides what to render from that status: show a placeholder until it has answered, never the "not set up" view while `loading`.

### Class B: the wait goes (the render source moves in Phase 4)

- [X] T018 [P] [US1] `admin/slices/llm/components/llm/list/Provider.vue`, `admin/slices/mcpServer/components/mcpServer/list/Provider.vue`, `admin/slices/user/apiKey/components/apiKey/Provider.vue`, `admin/slices/sessions/components/session/Provider.vue`: stop awaiting. Each must treat `data` being null as `loading`, not as an empty list. The sessions poll keeps running.
- [X] T019 [P] [US1] `admin/slices/paddock/components/paddock/evaluation/list/Provider.vue` and `admin/slices/paddock/components/paddock/scenario/list/Provider.vue`: stop awaiting (three in a row in the first). `defineExpose({ refresh, pending })` keeps its meaning for the parent.
- [X] T020 [US1] `admin/slices/chat/components/chat/list/Provider.vue`: stop awaiting the rows, the counts and the agents (three in a row, six requests). The counts and the agent filter fill in on their own; the rows keep their "Loading…". The left-out note stays hidden until the rows have answered.
- [X] T021 [P] [US1] `admin/slices/chat/components/chat/detail/Provider.vue`: stop awaiting the conversation. "Not found" and "could not be loaded" stay two different things, and neither is said while the request is open.

### Class C: forms that fill themselves after the wait

- [X] T022 [US1] `admin/slices/setting/components/setting/Form.vue`: stop awaiting the settings. Fill the fields through `formSeed` when the settings arrive; disable Save while `loading`; never write over a field the operator changed. Every settings page built on this form is covered by it: list them in the task's commit message.
- [X] T023 [P] [US1] `admin/slices/setting/pages/settings/auth.vue` and `admin/slices/setting/components/setting/github/StatusCheck.vue`: stop awaiting the settings; same seeding rule for the one switch on the auth page.
- [X] T024 [P] [US1] `admin/slices/skill/components/skill/edit/Provider.vue`: stop awaiting the skill; seed the edit form through `formSeed` keyed by the skill id.
- [X] T025 [P] [US1] `admin/slices/user/user/components/user/edit/Provider.vue`: stop awaiting the user; seed through `formSeed` keyed by the user id.
- [X] T026 [P] [US1] `admin/slices/llm/components/llm/edit/Provider.vue`: stop awaiting the credential; seed through `formSeed` keyed by the credential id; "Credential not found." only in the `empty` state.

### The guard and the proof

- [X] T027 [P] [US1] Write `scripts/async-data-check.test.ts` first, with the fixtures of `contracts/transition-check.md` section 1: an awaited call, a non-awaited call, `} = await useAsyncData(` split across lines, the word inside a comment, and each allow-list fault (missing field, stale entry, missing file). It must fail.
- [X] T028 [US1] Create `scripts/async-data-check.ts` in the shape of `scripts/locale-check.ts`: scans `.vue` files under `admin/slices` and `app/slices` for an awaited `useAsyncData`, `useLazyAsyncData` or `useFetch`; reads `scripts/async-data-check.allow.json`; prints file, line and what to do instead. Write this file with the Write tool, not a heredoc: it holds regular expressions.
- [X] T029 [US1] File the task for the other console in Plane (title prefix `[APP]`, label `app`): the ten components of research R9, and the open question of what a visitor sees before the registration setting has answered. Then create `scripts/async-data-check.allow.json` with those ten files, each with a reason and that task's id. `admin` has no entry.
- [X] T030 [US1] Run pass 1 of `transitions.mjs` on this branch, production build, `DELAY_MS=3000`. Every destination within 300 ms to frame, no false state. Fix what fails. Put the before and after tables in a comment on RANCH-40.
- [X] T031 [US1] By eye at 390 px and 1440 px, network throttled, per `quickstart.md` section 4 steps 1, 3 and 5: every page appears at once with placeholders, typed input in a settings form survives the late answer, no console error. Screenshots to `E2E_OUT`, one line with the result on RANCH-40.

**Checkpoint**: `cd admin && bun test slices/common`, `bun run test:scripts`, `cd admin && npx nuxt typecheck`, pass 1 green. Story 1 can ship here.

---

## Phase 4: User Story 2 - A page seen before shows what is known (Priority: P2)

**Goal**: A list or record already loaded in the session is on screen within 0.3 s on return, and is refreshed behind what is shown.

**Independent Test**: Pass 2 of `transitions.mjs`: every destination visited a second time shows `data-load-state="shown"` within 300 ms with no `loading` in between.

### Stores keep what they fetch

- [ ] T032 [P] [US2] `admin/slices/llm/stores/llm.ts`: `fetchById` upserts into `items`; add `byId(id)`. Add `admin/slices/llm/stores/llm.spec.ts` for the upsert (a second fetch of the same id replaces, does not append).
- [ ] T033 [P] [US2] `admin/slices/chat/stores/chat.ts`: add `sessions` by id, `views` keyed by scope and query (ordered ids, total, scope), `counts`, the cap of 20 views with its reason in a comment, and `resetForAccount`; `list`, `listOwn` and `getById` upsert. Register the reset where the other stores register theirs (`admin/slices/user/auth/plugins/accountScope.client.ts`). Add `admin/slices/chat/stores/chat.spec.ts`: a view is replaced whole per key; rows are shared across views by id; the 21st view evicts the oldest; reset clears all three.
- [ ] T034 [P] [US2] `admin/slices/paddock/stores/paddockEvaluation.ts` and `admin/slices/paddock/stores/paddockScenario.ts`: keep rows by id and `views` keyed by the filter (template id, agent id). Extend or add their `.spec.ts`: a list scoped to one template does not show another's rows after both were fetched.

### Components draw from the store

- [ ] T035 [P] [US2] `admin/slices/llm/components/llm/list/Provider.vue` and `admin/slices/llm/components/llm/edit/Provider.vue`: draw `storeToRefs(llmStore).items` and `llmStore.byId(id)`; the request's `data` is no longer read.
- [X] T036 [P] [US2] `admin/slices/mcpServer/components/mcpServer/list/Provider.vue`, `admin/slices/user/apiKey/components/apiKey/Provider.vue`, `admin/slices/sessions/components/session/Provider.vue`: draw the store's `items`; the request's `data` is no longer read.
- [ ] T037 [US2] `admin/slices/paddock/components/paddock/evaluation/list/Provider.vue` and `admin/slices/paddock/components/paddock/scenario/list/Provider.vue`: draw the store's view for the component's filter (depends on T034).
- [ ] T038 [US2] `admin/slices/chat/components/chat/list/Provider.vue`: rows, total and counts from the store's view for the current query; a filter or page change keeps the current rows on screen while the new view loads (depends on T033).
- [ ] T039 [US2] `admin/slices/chat/components/chat/detail/Provider.vue`: the conversation from `chatStore` by id (depends on T033).
- [X] T040 [US2] Add pass 2 to `specs/045-admin-fast-navigation/e2e/transitions.mjs` and run it. It also settles the open point of research R3: record in `research.md` what was observed about a page drawn from the request's own value.

**Checkpoint**: `cd admin && bun test slices/llm slices/chat slices/paddock`, `cd admin && npx nuxt typecheck`, pass 1 and pass 2 green.

---

## Phase 5: User Story 3 - A slow or failed answer is said, not hidden (Priority: P3)

**Goal**: A part that could not be loaded says so and offers a retry; the rest of the page and the navigation stay usable; a failure never reads as an empty list.

**Independent Test**: Pass 3 of `transitions.mjs`: a failed list is `failed` with "Try again", the menu still navigates within 300 ms, the retry fills the list; a second click 100 ms after the first wins.

- [X] T041 [P] [US3] Create `admin/slices/common/components/loadFailed/LoadFailed.vue`: one line saying the part could not be loaded and a "Try again" button emitting `retry`; and a `quiet` variant for a refresh that failed behind content. Model the wording on the block already in `admin/slices/agent/agent/pages/agents/index.vue` ("… could not be loaded. Nothing was changed.").
- [X] T042 [P] [US3] Lists of `agent` and `skill`: `admin/slices/agent/template/components/template/list/Provider.vue`, `admin/slices/agent/templateFile/components/templateFile/Provider.vue`, `admin/slices/skill/components/skill/list/Provider.vue`: the `failed` state shows `LoadFailed` wired to `refresh`; the empty state and the "create the first" call only in `empty`.
- [X] T043 [P] [US3] Lists of `llm`, `mcpServer`, `user`, `sessions`: `admin/slices/llm/components/llm/list/Provider.vue`, `admin/slices/mcpServer/components/mcpServer/list/Provider.vue`, `admin/slices/user/user/components/user/list/Provider.vue`, `admin/slices/user/apiKey/components/apiKey/Provider.vue`, `admin/slices/sessions/components/session/Provider.vue`: same.
- [X] T044 [P] [US3] Lists of `paddock` and `chat`: `admin/slices/paddock/components/paddock/evaluation/list/Provider.vue`, `admin/slices/paddock/components/paddock/scenario/list/Provider.vue`, `admin/slices/chat/components/chat/list/Provider.vue`: same; in the chats list a failed counts request leaves the rows alone.
- [X] T045 [P] [US3] Single records and forms: `admin/slices/agent/template/components/template/item/Provider.vue`, `admin/slices/skill/components/skill/edit/Provider.vue`, `admin/slices/user/user/components/user/item/Provider.vue`, `admin/slices/user/user/components/user/edit/Provider.vue`, `admin/slices/llm/components/llm/edit/Provider.vue`, `admin/slices/setting/components/setting/Form.vue`, `admin/slices/setting/pages/settings/auth.vue`, `admin/slices/reins/pages/knowledges/index.vue`: `failed` shows `LoadFailed`, never "not found" and never an empty form that can be saved.
- [X] T046 [US3] Add pass 3 to `specs/045-admin-fast-navigation/e2e/transitions.mjs` (quick second click; a failed list on three list pages, then a successful retry) and run it.
- [X] T047 [US3] By eye at 390 px and 1440 px, `quickstart.md` section 4 step 4: stop the API, open a list, retry after starting it. One line with the result on RANCH-40.

**Checkpoint**: `cd admin && bun test slices/common`, `cd admin && npx nuxt typecheck`, passes 1 to 3 green.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T048 Add pass 4 to `specs/045-admin-fast-navigation/e2e/transitions.mjs` (no delay; per page, every data request with its duration; anything over 1 s listed) and run it. For each request listed as slow on its own, file a task in Plane with the number (FR-011). Do not fix it here.
- [X] T049 [P] `docs/state.md`, section "The first frame": the rule now holds for every page component of both consoles, not for one; name `loadState`, `data-load-state`, the static check and its allow list; say that a form seeds once and never over typed input. Check that `CLAUDE.md` (*Client state*) and `.specify/memory/constitution.md` (principle IV) still agree with it; if a sentence there is now wrong, fix it in the same commit.
- [X] T050 [P] Twin consoles: grep `loadState`, `formSeed` and `LoadFailed` in `app/slices`; confirm nothing there imports from `admin`. Write the paragraph for the PR: which twin slices were touched in `admin` (`agent`, `chat`, `common`, `user`), what was looked at in `app`, and that its ten components are the task filed in T029.
- [ ] T051 Remove what is left over: any `data` destructured from a request and no longer read, any `v-if="pending"` replaced by `data-load-state`. `git diff --stat origin/main` must show no file outside the plan's list.
- [ ] T052 Run `quickstart.md` from top to bottom on a production build. Record the four tables on RANCH-40.
- [X] T053 Full gate, once, before the PR: `cd admin && bun test slices`, `bun run test:scripts`, `cd admin && npx nuxt typecheck`. `api` and `app` are not touched; if `git diff --stat origin/main` shows otherwise, add their suites.
- [ ] T054 Bump the version in the root `package.json` (no bump, no tag, no release), commit with `RANCH-40`, open the PR into `main` with the twin-console paragraph and the commands that were run, link it on the task. After the merge, watch `Release Platform`, check the tag exists, then ask the reporter to walk the deployed console (SC-006) before moving RANCH-40 to Done.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1** first. T004 (the baseline) needs T001 to T003 and must run on `main`, before any component changes.
- **Phase 2** blocks every story: T007 and T009 are imported by the component tasks.
- **Phase 3 (US1)** needs Phase 2. It is the MVP and can ship alone.
- **Phase 4 (US2)** needs Phase 3 for the nine class B components: the same files, changed again.
- **Phase 5 (US3)** needs Phase 3. It does not need Phase 4, but touches the same files: do it after Phase 4 or rebase carefully.
- **Phase 6** last.

### Within the stories

- A spec task (T006, T008, T027) is written and seen to fail before the task that makes it pass.
- Class C (T022 to T026) after class A and B in Phase 3: it is where input can be lost, and by then the pattern is settled.
- T020 (chats list) after T018 and T019: it is the same change on the page with the most requests.
- In Phase 4, stores (T032 to T034) before the components that read them (T035 to T039).
- T029 before T028 can pass in CI: the allow list needs the task id.

### Same-file tasks (never in parallel with each other)

- `chat/list/Provider.vue`: T020, T038, T044
- `chat/detail/Provider.vue`: T021, T039
- `llm/list` and `llm/edit`: T018, T026, T035, T043, T045
- `paddock` lists: T019, T037, T044
- `setting/Form.vue` and `settings/auth.vue`: T022, T023, T045
- `transitions.mjs`: T003, T010, T040, T046, T048

### Parallel Opportunities

- T006 and T008 together; T007 and T009 after their specs.
- All of class A (T011 to T017) together: seven tasks, different files.
- T018, T019, T021 together; T023 to T026 together after T022 has set the pattern.
- T032, T033, T034 together; then T035 and T036 together.
- T042 to T045 together.

---

## Parallel Example: User Story 1, class A

```bash
Task: "T011 agents/index.vue: stop awaiting the agents request"
Task: "T012 template/list/Provider.vue: stop awaiting two requests"
Task: "T013 template/item/Provider.vue: stop awaiting, check the immediate watchers"
Task: "T014 templateFile/Provider.vue: stop awaiting the file list"
Task: "T015 skill/list/Provider.vue: stop awaiting, idle counts as loading"
Task: "T016 user list and item: stop awaiting"
Task: "T017 knowledges/index.vue: stop awaiting the status"
```

Each agent gets the "Rules for every component task" section with its task.

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1: the check exists and fails on `main` with the reported numbers.
2. Phase 2: the two rules.
3. Phase 3: no page waits. Pass 1 green, visual pass done.
4. **Stop and decide**: this already removes the frozen screen. It can be released while Phases 4 and 5 follow in their own PRs on the same task.

### Incremental Delivery

1. US1: the page appears at once, with placeholders.
2. US2: a page seen before appears filled.
3. US3: a failure is said and can be retried.

After US1 alone a failed request shows a placeholder that never ends on the pages that had no error state before. That is no worse than today, where the same failure showed an empty list, but it is the reason US3 should not wait long.

---

## Notes

- 54 tasks: 5 setup, 5 foundational, 21 for US1, 9 for US2, 7 for US3, 7 polish.
- Comments on RANCH-40 at each checkpoint: what landed, what is next.
- Log the worked interval through Shadow each time the work stops.
- Screenshots and JSON reports go to `E2E_OUT` or the scratchpad, never into the repository.
- No customer name, internal address or key in any file, commit or PR: the repository is public.

## What changed while doing it

- The rule is `partState` in `admin/slices/common/utils/partState.ts`, not `loadState`: the peer store has a method of that name that means something else. Tests are `*.test.ts`, as in the rest of `admin/slices/common/utils`.
- Four more components waited for their data through `await Promise.all([useAsyncData(...)])` and were not in the first inventory: `agent/template/components/template/create/Provider.vue`, `agent/template/components/template/edit/Provider.vue`, `reins/components/knowledge/list/Provider.vue`, `setting/pages/settings/knowledge.vue`; `template/item/Provider.vue` waited a second time the same way. They were changed with T011 to T026. 26 components in all (research R1, R5).
- The edit pages (T024 to T026, and the template edit page) needed no seeding: their form is mounted when the record is there. They show the form only once the request for the record has answered.
- T018 and T036 were done together for the four lists whose store already kept the rows (`llm`, `mcpServer`, `apiKey`, `sessions`).
- T029: the other console's task is RANCH-42.
- T003: the destinations are read from the console's own menu and settings page, so there is no list in the script to go out of date.
- Story 3 (T041 to T047): the failed state is `LoadingFailed` in `admin/slices/common/components/loading/Failed.vue`, next to the skeletons, not `loadFailed/LoadFailed.vue`. Building it showed that it could never appear: the generated client does not throw, and twelve gateways turned a failed read into an empty list or a missing record. `admin/slices/common/data/readOrThrow.ts` is the check they now make after every read; for one record a 404 is still "not found". The browser check for it is `e2e/failures.mjs`, not a pass of `transitions.mjs`.
- The loading placeholders are skeletons in the shape of the content (`LoadingTable`, `LoadingRows`, `LoadingForm`, `LoadingRecord`), after the first version showed the bare word "Loading…".
