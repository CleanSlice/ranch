# Tasks: Agent Turn Indicators and a Draft That Stays

**Input**: Design documents from `/specs/041-agent-turn-indicators/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, contracts/ui.md, quickstart.md

**Ticket**: [CLEAN-285](https://dreamvention.atlassian.net/browse/CLEAN-285)

**Tests**: requested. Pure rules and stores get unit tests written first. Every story gets a Playwright script that walks it in a real browser against a scripted runtime and saves screenshots of each state, so the result can be looked at, not only asserted.

**Running tests**: a checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path or slice>`, `cd admin && bun test slices/<slice>`, `cd app && bun test slices/<slice>`. Never `bun run test` in `api` while a dev API is up. The whole suite appears once per PR, as its last task.

**Browser scripts**: plain Node, like the earlier specs: `node specs/041-agent-turn-indicators/e2e/<name>.mjs`. Playwright is not a dependency of the repo: `PLAYWRIGHT_DIR` points at a folder with `playwright-core`, and the scripts drive the installed Chrome. They need the API, the app on `APP_URL`, the admin console on `ADMIN_URL` and the scripted runtime. Screenshots go to `E2E_OUT` (default: the system temp folder, `ranch-041-e2e/shots`), never into the repo. Every script takes `--widths 390,1440` (default both) and exits non-zero on a failed check, a console error or a failed request.

**Organization**: by user story, in the spec's priority order. Delivery order differs and is given under *Implementation Strategy*: the draft ships first.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: the user story of spec.md the task belongs to

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: a worktree that builds, and the browser harness every story's script uses.

- [X] T001 Prepare the worktree: `bun install`, `cd api && bun run generate`, `cd app && npx nuxt prepare`, `cd admin && npx nuxt prepare`; confirm the baseline passes with `cd app && bun test slices/bridle slices/agent` and `cd admin && bun test slices/bridle` (root `package.json` scripts)
- [X] T002 [P] Create `specs/041-agent-turn-indicators/e2e/lib.mjs`: re-export the accounts, agents, `api`, `control`, `check` and the seed from `specs/035-tool-reconnect-chat-queue/evidence` (the stack its README describes is the one these scripts run on); add `OUT` and `SHOTS` under `E2E_OUT` (default `os.tmpdir()/ranch-041-e2e`), `ADMIN_URL`, `shot(page, name)` that saves `<story>-<state>-<width>.png` and appends `{ name, story, width, file }` to `shots.json`, `filmstrip(page, name, { everyMs, forMs })` that saves numbered frames of a moving state, `openAgent(page, agentKey)`, `setView(page, 'list' | 'orbit')`, `send(page, text)`, `indicator(page, agentKey)` that reads the `data-activity-kind`, the word and the form of a row, a node and the header, and `runtime` (HTTP client of the scripted runtime's control port)
- [X] T003 [P] Create `specs/041-agent-turn-indicators/e2e/seed.mjs`: run the 035 seed (Front Desk, Back Office, Rancher; an Owner and a User), then upsert an internal link between Front Desk and Back Office, clear `lastSeenAt` marks, pending proposals and waiting delegations of the fixture accounts, and with `--fleet <n>` upsert `n` extra running agents named `fleet-001…` reachable by the Owner (idempotent; prints no secrets)
- [X] T004 Create `specs/041-agent-turn-indicators/e2e/scriptedRuntime.mjs`, modelled on `specs/032-agent-user-access/e2e/fakeRuntime.mjs`: connects every fixture agent to `/ws/agent`; a turn is a script chosen by the message text (`#steps`, `#pause`, `#never`, `#proposal`, `#ask`, anything else: echo) and advances **only when told**, so a screenshot can be taken at each state; control port `SCRIPTED_RUNTIME_PORT` (default 3398, loopback): `GET /health`, `GET /turns`, `POST /turn/<agentId>/next` (emit the next frame of the script: `typing`, `thinking` step active or done, `stream` chunk, `stream_end`, `thinking` done, `session_activity`), `POST /turn/<agentId>/finish`, `POST /turn/<agentId>/run?delayMs=` (play to the end unattended), `POST /reset`; `#proposal` calls the file tool over MCP with the acting token to create a held change; `#ask` calls `ask_agent` for the linked peer and the peer's side answers when told; keeps tokens in memory only

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the one table and the one rule every indicator surface reads. Blocks US1, US2, US4, US5, US6, US7, US8. **US3 (the draft) does not depend on it.**

- [X] T005 [P] Write `app/slices/agent/utils/activityKinds.test.ts` first, then `app/slices/agent/utils/activityKinds.ts`: one table of kinds (`unfinished`, `needs_you`, `waiting_decision`, `new_reply`, `asking`, `writing`, `analysing`, `waiting`, `answering`, `generic`) with urgency, i18n key, `needsPerson`, tone and form class, in the order of data-model.md; `kindMeta(kind)` returns `generic` for an unknown string; tests: the order, every kind has a key and a form distinct from the others, unknown kind falls back
- [X] T006 [P] Write `app/slices/agent/utils/indicator.test.ts` first, then `app/slices/agent/utils/indicator.ts`: pure `indicatorFor({ lifecycle, local, feed, answering })` implementing research R5 (lifecycle other than running, then the live conversation's phase mapped to a kind, then the feed, then answering another agent, then nothing) and returning `{ kind, labelKey, labelParams, tone, form, needsPerson, since, peer }`; tests for each step of the order and for the open agent and the feed disagreeing
- [X] T007 [P] Create `app/slices/common/composables/useSecondTick.ts`: one shared one-second clock aligned to `requestAnimationFrame`, started with the first subscriber and stopped with the last, paused in a hidden tab
- [X] T008 Add the indicator copy to `app/slices/agent/i18n/locales/en.json` (`activity.waiting`, `activity.working`, `activity.writing`, `activity.asking`, `activity.asking_unnamed`, `activity.answering`, `activity.answering_unnamed`, `activity.new_reply`, `activity.needs_you`, `activity.waiting_decision`, `activity.unfinished`, per contracts/ui.md) and run `bun run i18n:sync`; never hand-write `ru.json`

**Checkpoint**: `cd app && bun test slices/agent/utils` passes.

---

## Phase 3: User Story 1 - See what the open agent is doing with my message (Priority: P1) 🎯 MVP

**Goal**: the header of the open agent names the phase of the turn with a running time, a ring carries the finished steps, and the agent's row says the same.

**Independent Test**: open an agent, send `#steps`, advance the scripted runtime frame by frame: the status line shows Sending, Waiting for a reply, each step's text, Writing, Done with the step count and time; the ring is dashed, then gains a mark per step.

### Tests for User Story 1

> Write these first and see them fail.

- [X] T009 [P] [US1] Write `app/slices/bridle/utils/turnPhase.test.ts`: every phase of data-model.md except `quiet` (US7) and the decision kinds (US2) from plain input: sending, sending_slow after 5 s, waiting, step with its label and the count of finished steps, writing, back to step after writing, done with receipt, no_connection and agent_offline taking precedence
- [X] T010 [P] [US1] Write `app/slices/bridle/stores/bridle.turn.test.ts` (Nuxt auto-imports stubbed as in `bridle.reset.test.ts`): `turnStartedAt` set by `transmit` and kept across phases, `tookTurn` set by `typing`, the first step and the first stream frame, `lastFrameAt` updated by every turn frame, all three cleared at turn end and on reset, and the watchdog clearing `streaming` on the messages of the turn it gives up on
- [X] T011 [US1] Create `specs/041-agent-turn-indicators/e2e/turn.mjs`: as the User, open `access-alpha` in list view, send `#steps`, and after each `POST /turn/.../next` assert the header's phase word, step text and ring (dashed, then n marks) and that the row and the feed's step list name the same phase; assert the timer counts from the send and does not restart on a phase change; assert the receipt stays until the next send; assert a 13-step script shows a number instead of marks; save a screenshot of every state at both widths and a filmstrip of one whole turn played with `run?delayMs=600`

### Implementation for User Story 1

- [X] T012 [US1] Create `app/slices/bridle/utils/turnPhase.ts`: pure `turnPhase(input)` returning `{ phase, stepLabel, stepsDone, startedAt, endedAt }` per data-model.md, with the receipt kept until the next send (makes T009 pass)
- [X] T013 [US1] In `app/slices/bridle/stores/bridle.ts`: add `turnStartedAt`, `tookTurn` (reactive) and `lastFrameAt` (plain map, not reactive) per conversation; set and clear them where data-model.md says; clear `streaming` in `onTurnStale`; export `turnFactsFor(key)` returning the plain input `turnPhase` needs; include the new maps in `resetForAccount` (makes T010 pass)
- [X] T014 [US1] Create `app/slices/agent/composables/useAgentIndicator.ts`: for an agent id, read lifecycle from the agent store and `turnFactsFor` from the bridle store, compute `turnPhase` on `useSecondTick`, map it to a kind and return `indicatorFor(...)` plus the fine phase, step label, steps done and elapsed seconds; hold a phase for at least 400 ms before replacing it, except kinds that need the person (the feed input stays null until US4)
- [X] T015 [P] [US1] Create `app/slices/agent/components/agent/workspace/TurnRing.vue`: props `form`, `stepsDone`, `stepActive`, `size`; a ring around its slot, dashed while waiting, one standing mark per finished step from twelve o'clock, the active mark breathing by opacity only, a number above twelve steps; a real border as the forced-colours fallback; `aria-hidden`
- [X] T016 [US1] In `app/slices/agent/components/agent/workspace/Sheet.vue`: wrap the avatar tile in `AgentWorkspaceTurnRing`; turn the class line into the status line during a turn and for the receipt (`PHASE · step text · m:ss`, one line, ellipsis on the step text, tabular digits, one flip of at most 400 ms on a phase change); keep it visible when the sheet is folded and below the 700 px container width; add the header phase copy (`sheet.phase_sending`, `phase_sending_slow`, `phase_waiting`, `phase_writing`, `phase_done`, `phase_no_connection`, `phase_agent_offline`) to `app/slices/agent/i18n/locales/en.json` and sync
- [X] T017 [US1] In `app/slices/agent/components/agent/workspace/RailItem.vue`: for the open agent, show the indicator's short word in place of the lifecycle word while there is a kind, and expose `data-activity-kind` on the row (the edge bar and the other agents come in US4)

**Checkpoint**: `cd app && bun test slices/bridle slices/agent` and `node specs/041-agent-turn-indicators/e2e/turn.mjs` pass; the screenshots show every phase.

---

## Phase 4: User Story 2 - A lost message or a request for a decision cannot be missed (Priority: P1)

**Goal**: a block above the composer holds the agent's request or the lost message with its action, wherever the feed is scrolled; the app can answer a request.

**Independent Test**: as the manager, send `#proposal` and scroll the feed up: the block with Confirm and Decline is still above the composer. Cut the connection, send a message: a block with Retry appears and Retry delivers it.

### Tests for User Story 2

- [X] T018 [P] [US2] Write `app/slices/bridle/utils/alert.test.ts`: pure `alertFor(conversation, { manages })` returns the oldest pending request with the count of the rest, before a lost message; a request without actions for a non-manager; `not_delivered` for a failed last message; `unfinished` with the seconds of silence for an unfinished turn; nothing when all is settled
- [X] T019 [P] [US2] Write `app/slices/bridle/stores/bridle.alert.test.ts`: `answerProposal` patches the proposal's status before the request and rolls back when it fails; `retryTurn` re-sends the person's last message with its attachments through `transmit`; `turnPhase` returns `needs_you` for a manager and `waiting_decision` for anyone else while a request is pending
- [X] T020 [US2] Create `specs/041-agent-turn-indicators/e2e/alert.mjs`: as the Admin who manages `access-alpha`, send `#proposal`, scroll the feed to the top and assert the block is in view above the composer with both buttons, the composer outline and caption, and the header and row saying it waits for a decision; Confirm and assert the block is gone and the card in the feed says confirmed; repeat with Decline; as the User, assert the question without buttons and no "your move" colour; go offline (`context.setOffline(true)`), send, advance `page.clock` past 30 s and assert the lost-message block, then Retry online; send `#never`, advance the clock past 75 s and assert the unfinished block with Retry; assert typing works with a block shown; screenshot each of the four cases at both widths

### Implementation for User Story 2

- [X] T021 [P] [US2] Add proposal answers to the app's bridle data layer: `applyProposal(agentId, proposalId)` and `skipProposal(agentId, proposalId)` in `app/slices/bridle/domain/bridle.gateway.ts` and `app/slices/bridle/data/bridle.gateway.ts`, calling the generated SDK and checking `res.error` (the client never throws)
- [X] T022 [US2] In `app/slices/bridle/stores/bridle.ts`: `answerProposal(conv, proposalId, 'apply' | 'skip')` with an optimistic patch and rollback, `retryTurn(conv)`; extend `turnFactsFor` with the pending requests; in `app/slices/bridle/utils/turnPhase.ts` add `needs_you`, `waiting_decision` and `unfinished` (makes T019 pass)
- [X] T023 [US2] Create `app/slices/bridle/utils/alert.ts`: `alertFor` (makes T018 pass)
- [X] T024 [US2] Create `app/slices/bridle/components/bridle/chat/Alert.vue` per contracts/ui.md: the four cases, `+n more`, Confirm and Decline or Retry and Discard or Dismiss calling the store actions, `role="alert"` for the failure cases, the route's refusal shown in the block; copy in `app/slices/bridle/i18n/locales/en.json` (`chat.alert_*`), then `bun run i18n:sync`
- [X] T025 [US2] In `app/slices/bridle/components/bridle/chat/Provider.vue`: mount `BridleChatAlert` outside the scrolling feed, above the queue and the composer, passing whether the viewer manages the agent (the same source the tool-state line uses); keep the in-feed card and the failed-message line as the record
- [X] T026 [US2] In `app/slices/bridle/components/bridle/chat/Input.vue`: copper outline and the one-line caption `chat.your_move` while the phase is `needs_you`; the block never disables the box

**Checkpoint**: `cd app && bun test slices/bridle` and `node specs/041-agent-turn-indicators/e2e/alert.mjs` pass.

---

## Phase 5: User Story 3 - The message box keeps what I typed (Priority: P1)

**Goal**: unsent text is kept per conversation in both consoles and comes back after any way of leaving the chat.

**Independent Test**: type into agent A's box, open agent B, type something else, return to A and to B: each box holds its own text; the same after a reload.

**Depends on**: Phase 1 only. Ships as the first PR.

### Tests for User Story 3

- [X] T027 [P] [US3] Write `app/slices/bridle/utils/composerDraft.test.ts` and its twin `admin/slices/bridle/utils/composerDraft.test.ts`: the 20,000-character cap, an empty or whitespace draft removes the key, a returned message merges below an existing draft, the write is debounced by 300 ms and flushed on demand
- [X] T028 [P] [US3] Extend `app/slices/bridle/utils/storageKeys.test.ts` and `admin/slices/bridle/utils/storageKeys.test.ts`: `draftKey` carries the account id, returns null without one, and a share-link conversation keeps its `share:` form in the app
- [X] T029 [P] [US3] Write `app/slices/bridle/stores/bridle.draft.test.ts`: `composingFor` reads the stored draft once per conversation, `setComposing` writes it, send, `applyReset` and a vanished conversation clear it, `resetForAccount` empties the map and leaves the stored keys of the account in place
- [X] T030 [US3] Create `specs/041-agent-turn-indicators/e2e/draft.mjs`: in the app as the User, type into `access-bravo`, open `access-charlie`, type another text, go back and forth and assert each box; reload and assert; switch Chat, History, a closed conversation and back; drag a file over the box and away; send and assert empty on return; New chat and assert empty; sign out, sign in as the second User and assert no draft, sign back in as the first and assert it is there; then the agent switch and the reload in the admin console as the Admin; screenshot the box before leaving and after returning, at both widths

### Implementation for User Story 3

- [X] T031 [P] [US3] Create the twin `app/slices/bridle/utils/composerDraft.ts` and `admin/slices/bridle/utils/composerDraft.ts` with the header "Twin of … change them together": `DRAFT_MAX = 20_000`, `DRAFT_WRITE_MS = 300`, each with its reason, `clampDraft`, `mergeIntoDraft`, `draftWriter(storage, key)` (makes T027 pass)
- [X] T032 [P] [US3] Add `draftKey(userId, …)` to `app/slices/bridle/utils/storageKeys.ts` (`bridle:draft:<userId>:<key>`) and `admin/slices/bridle/utils/storageKeys.ts` (`bridle:draft:<userId>:<agentId>:<channel>`); no sweep step is needed, the key carries the account from its first day (makes T028 pass)
- [X] T033 [US3] In `app/slices/bridle/stores/bridle.ts`: `composing` map, `composingFor(key)`, `setComposing(conv, text)`, `clearComposing(conv)`; clear on a sent or queued submit, in `applyReset` and when a conversation is dropped; keep the existing `drafts` hand-back as it is (makes T029 pass)
- [X] T034 [US3] In `app/slices/bridle/components/bridle/chat/Input.vue`: initialise the local `draft` from `composingFor`, write changes through `setComposing`, flush on unmount, merge a handed-back message into it as today, put the cursor at the end on mount; correct the comment in `app/slices/bridle/components/bridle/chat/Provider.vue` that says the text already lives in the store
- [X] T035 [US3] In `admin/slices/bridle/stores/bridle.ts`: a `draft` field on the conversation record read from and written to its key, cleared on send and in `startNewChat`; in `admin/slices/bridle/components/bridle/Input.vue`: initialise `input` from it, write changes back, flush on unmount, and clear the box on New chat
- [X] T036 [US3] Add the draft key to the list of keys in `docs/state.md` (rule 8) for both consoles

**Checkpoint**: `cd app && bun test slices/bridle`, `cd admin && bun test slices/bridle` and `node specs/041-agent-turn-indicators/e2e/draft.mjs` pass. **PR A can be opened here** (T084 to T089).

---

## Phase 6: User Story 4 - The list shows which agents work, which wait for me and which have answered (Priority: P2)

**Goal**: every row of the list says what happens in the viewer's own conversation with that agent; an idle agent is not lit.

**Independent Test**: send `#steps` to agent A, open agent B: A's row says it is working within 5 s and, when finished, that there is a new reply; opening A clears it; a reload keeps it.

### Tests for User Story 4

- [X] T037 [P] [US4] Write `api/src/slices/bridle/domain/turnPhase.spec.ts`: `waiting` from `awaitingSince` alone, `analysing` with an active turn id, `writing` with an open stream, `null` otherwise
- [X] T038 [P] [US4] Extend `api/src/slices/bridle/data/bridle.gateway.spec.ts`: a turn change is emitted only when the phase differs from the last one emitted, never for a stream frame; a channel whose turn is open is kept past its expiry and deleted after the turn closes; a `peer:` conversation emits nothing
- [X] T039 [P] [US4] Extend `api/src/slices/chat/data/chat.gateway.spec.ts` and `api/src/slices/chat/myChat.controller.spec.ts`: `markSeen` only moves forward and only on the caller's own row, answers 204 with no row, 404 for an agent the caller does not reach
- [X] T040 [P] [US4] Write `api/src/slices/activity/domain/activityKind.spec.ts`: each kind of data-model.md from plain facts, the urgency order, `needs_you` for a manager and `waiting_decision` for anyone else
- [X] T041 [P] [US4] Write `api/src/slices/activity/domain/activity.service.spec.ts`: the snapshot lists only reachable agents with something to report; a person gets nothing of another person's conversation, including as Owner; a silent turn becomes `unfinished` once, from the 5 s check, which stops when no turn is open; at most one frame per agent per person in 500 ms with the last state winning and `needs_you` sent at once
- [X] T042 [P] [US4] Write `api/src/slices/activity/handlers/activityWs.handler.spec.ts` and `api/src/slices/activity/activity.controller.spec.ts`: handshake refused without a valid session, frames only to the conversation's person, the socket dropped on a change of access after a clearing frame, `resync` after a restart, the route's guards
- [X] T043 [P] [US4] Write `app/slices/agent/stores/activity.test.ts`: the snapshot replaces, a frame patches one record, `kind: null` removes it, turn kinds are dropped after 10 s without the feed while `new_reply` is kept until the next snapshot, `resetForAccount` empties it and makes a late answer a no-op
- [X] T044 [US4] Create `specs/041-agent-turn-indicators/e2e/fleet.mjs`: as the User, send `#steps` to `access-bravo`, open `access-charlie`; assert bravo's row says working within 5 s with a breathing edge bar, then "New reply" with a time after `finish`; reload and assert the mark; open the same account in a second browser context and assert the same marks; open bravo and assert both contexts clear; as the second User assert bravo's row shows nothing during the first User's turn; assert a running idle row has no pulse; stop the feed (`page.route` aborting `/ws/me` and `/me/activity`) for 12 s and assert turn kinds are gone and lifecycle words remain; with `--slow`, send `#never`, leave, and assert the row says the turn was not finished after the server's 75 s; screenshot the list in each state at both widths

### Implementation for User Story 4: API

- [X] T045 [US4] Add `lastSeenAt DateTime?` to `api/src/slices/chat/chat.prisma`, run `cd api && bun run generate`, and create the migration `api/prisma/migrations/<timestamp>_chat_session_last_seen/migration.sql` that adds the column and sets it to `now()` on existing rows
- [X] T046 [US4] In `api/src/slices/chat/data/chat.gateway.ts` and its interface: `markSeen(agentId, externalUserId, at)` (forward only) and `unseenFor(externalUserId)` returning `{ agentId, lastRole, lastMessageAt }` for the person's current conversations whose last message is later than `lastSeenAt`; add `POST /me/chats/seen` with `api/src/slices/chat/dtos/chatSeen.dto.ts` to `api/src/slices/chat/myChat.controller.ts` under the agent-scoped guard (makes T039 pass)
- [X] T047 [US4] Create `api/src/slices/bridle/domain/turnPhase.ts` (makes T037 pass); in `api/src/slices/bridle/domain/bridle.gateway.ts` and `api/src/slices/bridle/data/bridle.gateway.ts` add `turnChanges$` (agentId, clientId, phase, since), `turnPhaseOf(agentId, clientId)` and `openTurnsOf(clientId)`, emit on change only, and postpone a channel's expiry while its turn is open (makes T038 pass)
- [ ] T048 [P] [US4] In `api/src/slices/agent/file/data/fileProposal.repository.ts` add `pendingForClient(clientId)`; in `api/src/slices/agent/file/domain/fileProposal.service.ts` emit `proposalChanges$` (chatAgentId, clientId) on create and on settle
- [ ] T049 [US4] Create the slice `api/src/slices/activity/`: `domain/activity.types.ts`, `domain/activityKind.ts` (makes T040 pass), `domain/activity.service.ts` (snapshot for a caller; subscriptions to turn, proposal and seen changes; the 5 s silence check that runs only while turns are open; coalescing at 500 ms with the reason in a comment; reach resolved once per socket), `dtos/activity.dto.ts`, `activity.controller.ts` (`GET /me/activity`), `handlers/activityWs.handler.ts` (namespace `/ws/me`, the handshake checks of `/ws/client`, a room per chat identity, `activity` and `resync` events), `activity.module.ts`, and register the module in the API's root module (makes T041 and T042 pass)
- [ ] T050 [US4] In `api/src/slices/rancher/rancher.tool.ts`: `list_agents` returns `activity` (kind and since, or null) for the calling party's own conversation, from `ActivityService`; extend `api/src/slices/rancher/rancher.tool.spec.ts` with the four cases of contracts/api.md
- [X] T051 [US4] Regenerate: `cd api && bun run generate:swagger`, `cd app && bun run build:api`, `cd admin && bun run build:api`; keep only the hunks this feature caused in `app/slices/setup/api/data/repositories/api/*.gen.ts` and `admin/slices/setup/api/data/repositories/api/*.gen.ts`

### Implementation for User Story 4: app

- [X] T052 [US4] Create `app/slices/agent/data/activity.gateway.ts` (snapshot through the SDK, the `/ws/me` socket through `socket.io-client` with the session token) and `app/slices/agent/stores/activity.ts` (`byAgent`, `exchanges`, `connection`, `lostSince`, `applySnapshot`, `applyFrame`, `dropTurnKinds`, `resetForAccount`); add the store to `app/slices/user/auth/plugins/accountScope.client.ts` (makes T043 pass)
- [X] T053 [US4] Create `app/slices/agent/composables/useActivityFeed.ts`: connect once for the workspace, read the snapshot on connect and on every reconnect and on `resync`, apply frames, drop turn kinds after 10 s without the feed; start it in `app/slices/agent/components/agent/workspace/Provider.vue`
- [X] T054 [US4] In `app/slices/agent/composables/useAgentIndicator.ts`: pass the store's record as the feed input of `indicatorFor`; when an agent is opened during a turn, seed `turnStartedAt` in the bridle store from the feed's `since`
- [X] T055 [US4] In `app/slices/bridle/components/bridle/chat/Provider.vue`: call `POST /me/chats/seen` (through `app/slices/chat/data/chat.gateway.ts`) when the chat is on screen: on opening it, when a turn ends while it is visible, and when the tab becomes visible with the chat open; never from a hidden tab
- [X] T056 [US4] In `app/slices/agent/components/agent/workspace/RailItem.vue`: remove the local status table and read `agentStatusMeta` from `app/slices/agent/utils/agentStatus.ts`, which removes the permanent pulse on running agents; add the edge bar as one element with the forms of contracts/ui.md, opacity-only breathing, the kind's word for every agent, and the tile's border form when the list is collapsed (`app/slices/agent/components/agent/workspace/Rail.vue`)

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/activity src/slices/bridle src/slices/chat src/slices/rancher`, `cd app && bun test slices/agent` and `node specs/041-agent-turn-indicators/e2e/fleet.mjs` pass.

---

## Phase 7: User Story 5 - The orbit view shows the fleet at work (Priority: P2)

**Goal**: every node of the map shows what its agent is doing; an idle map is still; the map stays readable with many agents active.

**Independent Test**: give tasks to three agents, open the orbit view and tell from the map which is analysing, which is writing and which has answered; open one and the header agrees.

### Tests for User Story 5

- [ ] T057 [P] [US5] Write `app/slices/agent/utils/motionBudget.test.ts`: at most 8 ids may breathe, ordered by needs the person, then the open agent, then the most recently started; the rest are steady; the result is stable when nothing changed
- [X] T058 [US5] Create `specs/041-agent-turn-indicators/e2e/orbit.mjs`: as the Owner in orbit view, start `#steps` on three agents and stop each at a different state (analysing, writing, finished unseen) and `#proposal` on a fourth; assert each node's `data-activity-kind`, form and accessible name; assert an idle map has no animated node; search for a name that dims the node that waits for a decision and assert its mark is still visible; select a marked node and assert the header says the same; assert the open agent's node carries step marks; save a screenshot of the map in each state at both widths and a filmstrip of three agents working

### Implementation for User Story 5

- [ ] T059 [US5] Create `app/slices/agent/utils/motionBudget.ts` with `MOTION_BUDGET = 8` and its reason (makes T057 pass)
- [X] T060 [US5] In `app/slices/agent/components/agent/workspace/Orbit.vue`: one ring element per node carrying the indicator's form (opacity only), `data-activity-kind`, the kind's word in the node's accessible name and tooltip; `AgentWorkspaceTurnRing` with step marks on the open agent's node; breathing only for ids inside the motion budget; a node whose kind needs the person is exempt from dimming by search and by "Mine"; read reduced motion live, not once at mount; position, base colour and badges unchanged
- [X] T061 [US5] Add the node styles to the scoped styles of `app/slices/agent/components/agent/workspace/Orbit.vue` under the existing reduced-motion block, with a real border as the forced-colours fallback, and the legend entries for the kinds in `app/slices/agent/components/agent/workspace/Provider.vue` (shown only when their count is above zero, like the status legend)

**Checkpoint**: `cd app && bun test slices/agent` and `node specs/041-agent-turn-indicators/e2e/orbit.mjs` pass.

---

## Phase 8: User Story 6 - Conversations between agents are visible (Priority: P2)

**Goal**: when an agent asks another, the asking agent says so by name, the line between the two nodes is lit with a readable direction, and the asked agent shows it is answering.

**Independent Test**: send `#ask` to the agent linked to a peer and watch the orbit view: the line lights in the right direction while the question is open and rests when the answer arrives.

### Tests for User Story 6

- [X] T062 [P] [US6] Extend `api/src/slices/activity/domain/activity.service.spec.ts` and `api/src/slices/activity/handlers/activityWs.handler.spec.ts`: the conversation's person gets the exchange with `own: true`; `to` is null when they do not reach the asked agent or the peer is external or masked; an Admin who reaches both ends and owns neither conversation gets `own: false` and nothing else; a User who owns neither gets nothing; no task, reason or excerpt is in any payload; a waiting row older than the hand-over limit is not in the snapshot
- [X] T063 [P] [US6] Extend `app/slices/agent/stores/activity.test.ts` and `app/slices/agent/utils/indicator.test.ts`: an open exchange makes the asked agent `answering` below any state of the viewer's own conversation; a closed exchange stays for its shortest visible time and is then removed; an exchange missing from a snapshot is dropped
- [X] T064 [US6] Create `specs/041-agent-turn-indicators/e2e/a2a.mjs`: as the Owner, send `#ask` to `access-alpha`; in list view assert the row and the header say it is asking `access-bravo` by name; in orbit view assert the line between the two nodes is lit and thicker toward bravo and bravo's node says answering; let the peer answer and assert the line rests; repeat with the peer failing and assert the steady red line for about 3 s and the words on alpha; as the first User (alpha denied) asking through an agent whose peer they do not reach, assert "asking another agent" with no name and no line; as the Admin watching while the Owner's turn runs, assert the line lights and that no row, header or node shows the Owner's conversation; screenshot each state at both widths and a filmstrip of one exchange

### Implementation for User Story 6

- [X] T065 [P] [US6] In `api/src/slices/agent/peer/data/delegation.gateway.ts` and its interface: `openForClient(clientId, since)` and `openBetween(agentIds, since)`; in `api/src/slices/agent/peer/domain/delegation.service.ts`: export the hand-over limit it already computes and emit `delegationChanges$` on create and on finish
- [X] T066 [US6] In `api/src/slices/activity/domain/activity.service.ts` and `api/src/slices/activity/handlers/activityWs.handler.ts`: the `asking` kind with `peer` masked through `PeerService`, exchanges in the snapshot and as `exchange` frames to the conversation's person and to Owner and Admin sockets that reach both ends, using the reach resolved at the handshake; `api/src/slices/activity/dtos/activity.dto.ts` gains the exchange; regenerate the spec and both SDKs as in T051 (makes T062 pass)
- [X] T067 [US6] In `app/slices/agent/stores/activity.ts` and `app/slices/agent/composables/useAgentIndicator.ts`: keep exchanges by id, the 1.2 s shortest visible time with its reason, removal on close, on the asking turn's end and on a snapshot that no longer lists them; pass the answering exchange and the peer's name into `indicatorFor` (makes T063 pass)
- [X] T068 [US6] In `app/slices/agent/components/agent/workspace/Orbit.vue` and `app/slices/agent/utils/orbitLayout.ts`: light the link of an open exchange, draw a temporary line when the two nodes have none, show direction by the line thickening toward the asked agent (no dependence on motion), a steady red line for 3 s on `refused` or `failed`, and no line when `to` is null
- [X] T069 [US6] In `app/slices/agent/components/agent/workspace/Sheet.vue` and `app/slices/agent/components/agent/workspace/RailItem.vue`: the words for `asking` and `answering` with the peer's name or the unnamed form

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/activity src/slices/agent/peer`, `cd app && bun test slices/agent` and `node specs/041-agent-turn-indicators/e2e/a2a.mjs` pass.

---

## Phase 9: User Story 7 - The indicator goes quiet with the agent, and motion can be paused (Priority: P2)

**Goal**: an indicator dims and names the silence when the agent stops reporting; one switch pauses all indicator motion and every state stays readable.

**Independent Test**: send `#pause` and watch the header say Quiet with a running silence and the ring dim; turn on Pause motion and walk through every phase: each is told apart by its word and form.

### Tests for User Story 7

- [X] T070 [P] [US7] Extend `app/slices/bridle/utils/turnPhase.test.ts`: `quiet` at 30 s without a frame with the length of the silence, back to the reported phase on the next frame, `unfinished` when the watchdog gives up
- [X] T071 [P] [US7] Write `app/slices/common/composables/useMotionPref.test.ts`: absent preference follows the system setting and a later change of it, a stored choice wins, the value is mirrored to `html[data-motion]`, storage that throws is survived
- [X] T072 [US7] Create `specs/041-agent-turn-indicators/e2e/calm.mjs`: send `#pause`, advance `page.clock` to 31 s and assert Quiet with its timer and a dimmer ring, then the next frame restoring the phase; turn on Pause motion and assert no running animation on the header, the list and the map (`getAnimations()` is empty), every kind still has its own form and word, and the timer reads "since HH:mm"; with `emulateMedia({ reducedMotion: 'reduce' })` in a fresh profile assert the switch starts on; with `emulateMedia({ forcedColors: 'active' })` assert every kind is still told apart; assert the status region announces the start and the end of a turn once and not the steps; assert a phase shorter than 400 ms does not flicker and that `needs_you` appears at once; screenshot the quiet state, the paused list, the paused map and the forced-colours pass at both widths

### Implementation for User Story 7

- [X] T073 [US7] In `app/slices/bridle/utils/turnPhase.ts`: `QUIET_MS = 30_000` with its reason and the `quiet` phase from `lastFrameAt` read on the shared tick; in `app/slices/agent/components/agent/workspace/Sheet.vue`, `TurnRing.vue`, `RailItem.vue` and `Orbit.vue`: the dimmed look and the header copy `sheet.phase_quiet` (makes T070 pass)
- [X] T074 [P] [US7] Create `app/slices/common/composables/useMotionPref.ts`: `ui:motion` in `localStorage`, `html[data-motion]`, following the system setting until the person chooses (makes T071 pass)
- [X] T075 [US7] Add the switch "Pause motion" to the workspace toolbar in `app/slices/agent/components/agent/workspace/Provider.vue`, beside the list and orbit switch, with `aria-pressed`; copy in `app/slices/agent/i18n/locales/en.json`
- [X] T076 [US7] In `app/slices/setup/theme/assets/css/tailwind.css`: under `html[data-motion="off"]` and `prefers-reduced-motion`, stop every indicator animation and transition; put the unguarded `animate-ping` of `app/slices/agent/components/agent/workspace/Sheet.vue`, `Orbit.vue` and `app/slices/agent/components/agent/chat/Provider.vue` under the same rule; with motion paused, show "since HH:mm" from the console's format module instead of the running time
- [X] T077 [US7] Create `app/slices/common/components/layout/Announcer.vue`: one polite status region present from the first render, mounted in `app/slices/common/components/layout/Provider.vue`; announce the start of a turn, its end, a failure and a request for the viewer, once each, from the indicator's changes; copy in `app/slices/common/i18n/locales/en.json`

**Checkpoint**: `cd app && bun test slices/bridle slices/common` and `node specs/041-agent-turn-indicators/e2e/calm.mjs` pass.

---

## Phase 10: User Story 8 - The browser tab tells me the agent is done (Priority: P3)

**Goal**: with the console's tab in the background, its title says that an agent replied, waits for the person or did not finish.

**Independent Test**: send a message, switch to another tab, and watch the title change when the agent answers; return and the title is normal.

### Tests for User Story 8

- [X] T078 [P] [US8] Write `app/slices/common/composables/useTabTitle.test.ts`: the title for each of the three events, the most urgent with a count when several, no change in a visible tab, reset on return, no change on a step
- [X] T079 [US8] Create `specs/041-agent-turn-indicators/e2e/tab.mjs`: send `#steps`, open a second page in the same context so the console's tab is hidden, finish the turn and assert `document.title`; bring the tab back and assert the plain title; repeat for `#proposal` as the manager and for `#never`; assert the title does not change with the tab in front; write the observed titles to `titles.json` beside the screenshots and screenshot the page after returning

### Implementation for User Story 8

- [X] T080 [US8] Create `app/slices/common/composables/useTabTitle.ts`: a plain title set once through `useHead`, and a marked title set on the indicator's events only while `document.hidden`, reset on `visibilitychange`; never on a timer; copy in `app/slices/common/i18n/locales/en.json`; use it in `app/slices/common/components/layout/Provider.vue` (makes T078 pass)

**Checkpoint**: `cd app && bun test slices/common` and `node specs/041-agent-turn-indicators/e2e/tab.mjs` pass.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: the whole thing seen at once, measured, documented and shipped.

- [X] T081 Create `specs/041-agent-turn-indicators/e2e/all.mjs`: run `seed.mjs`, then `draft`, `turn`, `alert`, `fleet`, `orbit`, `a2a`, `calm`, `tab` in order (`--only <names>` to pick), stop at the first failure with its name, and write `index.html` in `E2E_OUT`: a contact sheet built from `shots.json`, grouped by story with each state's screenshots at 390 px and 1440 px side by side and the filmstrips as rows of frames; print the path of the sheet
- [ ] T082 Create `specs/041-agent-turn-indicators/e2e/scale.mjs`: `seed.mjs --fleet 200`, 30 turns played by the scripted runtime for one account, then for the fixture accounts at once; measure frame times while scrolling the list, panning the map and typing in the composer, count the elements animating on the map (at most 8), count `activity` frames per second on the socket, and compare with the idle baseline; print a table and save a screenshot of the busy list and the busy map
- [ ] T083 [P] Update `docs/state.md` (the activity store as a worked example of a feed that patches one record; the open conversation and the feed meeting in `indicatorFor`) and `docs/agent-tools.md` (`list_agents` now tells the party's own conversation state)
- [ ] T084 Twin check, in words, for the PR: grep `composerDraft`, `draftKey`, `turnPhase`, `Alert`, `activity`, `useMotionPref` in `admin/slices` and `app/slices` and write down which console each landed in and why the other needed nothing (`specs/041-agent-turn-indicators/plan.md`, Constitution Check, row II)
- [ ] T085 Copy and locale gate: `bun run i18n:sync`, `bun run i18n:check`, `bun run locale:check`, `bun run test:scripts`; confirm no `ru.json` was written by hand and no `toLocale*String` or `Intl.*` entered a component (`app/slices/*/i18n/locales/en.json`)
- [ ] T086 Typecheck every console touched: `cd app && npx nuxt typecheck`, `cd admin && npx nuxt typecheck`, and `cd api && bun run build`; restore any generated file the app typecheck rewrote beyond this feature's hunks (`app/slices/setup/api/data/repositories/api/`)
- [ ] T087 Visual check with the Playwright plugin at 390 px and 1440 px on the local dev servers: the routes touched by the PR, the console for errors and the network for failed requests, compared with `agent-activity-prototype.html` (variant A for the status line, B for the ring, D for the list and the alert); list what differs and post the one-line result on CLEAN-285; screenshots stay in the scratchpad
- [ ] T088 Full gate, once, before each PR: the whole suite of every project the PR touched (`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd admin && bun test slices`, `cd app && bun test slices`) and `node specs/041-agent-turn-indicators/e2e/all.mjs`; attach the contact sheet's path and the scale table to the PR description
- [ ] T089 Bump the version in the root `package.json`, open the PR into `main` with `CLEAN-285` in the title, put its URL on the ticket, merge when CI is green, watch `Release Platform` for that push and confirm the tag exists; after the last of the three PRs has shipped, move CLEAN-285 to Done with the release tag in a comment

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: nothing before it.
- **Foundational (Phase 2)**: after Setup. Blocks US1, US2, US4, US5, US6, US7, US8. Does not block US3.
- **US3 (Phase 5)**: after Setup only.
- **US1 (Phase 3)**: after Foundational.
- **US2 (Phase 4)**: after US1 (it extends `turnPhase` and the store facts).
- **US7 (Phase 9)** and **US8 (Phase 10)**: after US1; each is complete for the open agent without the feed and gains the rest of the fleet when US4 lands.
- **US4 (Phase 6)**: after US1. The API tasks (T045 to T051) can start as soon as Setup is done.
- **US5 (Phase 7)**: after US4.
- **US6 (Phase 8)**: after US4 and US5.
- **Polish (Phase 11)**: T081 after the story scripts it runs; T084 to T089 once per PR.

### Within Each User Story

- Unit tests first, failing, then the code that makes them pass.
- API before app where a story has both: types and pure rules, services, routes and the socket, SDK regeneration, then the console.
- The story's browser script is written with the story and passes at its checkpoint.

### Parallel Opportunities

- T002 and T003; T005, T006 and T007.
- US1: T009 and T010; T015 beside T012 to T014.
- US3: T027, T028 and T029; T031 and T032.
- US4: T037 to T043 together; T048 beside T046 and T047; the API tasks and the store task T052 by two people once the DTO shape is agreed from contracts/api.md.
- US6: T062 and T063; T065 beside the app tasks.
- US3 as a whole runs beside Foundational and US1.

---

## Parallel Example: User Story 4

```bash
# The failing tests first, together:
Task: "turnPhase.spec.ts in api/src/slices/bridle/domain/"
Task: "bridle.gateway.spec.ts cases for turn changes and channel expiry"
Task: "chat.gateway.spec.ts and myChat.controller.spec.ts cases for markSeen"
Task: "activityKind.spec.ts in api/src/slices/activity/domain/"
Task: "activity.service.spec.ts in api/src/slices/activity/domain/"
Task: "activity.test.ts in app/slices/agent/stores/"

# Then, in parallel: the proposal repository change (T048) beside the chat (T046) and hub (T047) changes.
```

---

## Implementation Strategy

### Delivery: three PRs, each shippable alone

1. **PR A, the draft**: Phase 1, then Phase 5 (US3), then T084 to T089. Both consoles, no API. First because it is a plain loss of work and waits for nothing.
2. **PR B, the open agent**: Phase 2, Phase 3 (US1), Phase 4 (US2), Phase 9 (US7), Phase 10 (US8), then T081 for these scripts and T084 to T089. No new API surface.
3. **PR C, the fleet**: Phase 6 (US4), Phase 7 (US5), Phase 8 (US6), then T081 complete, T082, T083 and T084 to T089. API and app in one release; the app treats a missing feed as lifecycle only.

### MVP

US1 alone already answers "is it working, finished or stuck" for the agent in front of the person. With US3 shipped beside it, the two P1 losses the ticket began with are gone.

### What the screenshots are for

Each story's script leaves a picture of every state it checks, at phone and desktop width, and `all.mjs` lays them out on one page next to each other. That page is what goes into the PR and onto the ticket: the feature seen working, state by state, not a description of it.

---

## Notes

- A task marked [P] touches files no unfinished task touches.
- Server text (a step's label, a refusal's message) is shown as received and never translated.
- Never run a formatter or `eslint --fix` over `admin/` or `app/` files; patch them by hand.
- Numbers that a reviewer would have to take on trust carry their reason where they are defined: 30 s, 10 s, 5 s, 500 ms, 400 ms, 1.2 s, 3 s, 8, 300 ms, 20,000.
- Commit after each task or small group, with `CLEAN-285` in the subject.

## As built: where the second part differs from the list above

Recorded so the list and the code can be read together.

- **Who may decide** (T022, T024, T025): a held change is about an agent, and not always the one being talked to: the assistant proposes changes to other agents. "May decide" is therefore asked per request, for the agent the request names (`requestAgentId` in the turn facts, `canDecideFor` on the chat), not once for the open agent.
- **T019**: the store's `answerProposal` and `retryTurn` are tested in `app/slices/bridle/stores/bridle.turn.test.ts`, beside the turn facts they share a harness with, instead of a file of their own.
- **T020**: the browser check does not drive a viewer who may not decide. The seed has no account that reaches the assistant without managing every agent; that side is covered by `utils/alert.test.ts` and `utils/turnPhase.test.ts`.
- **T075**: the "Pause motion" switch is in the console's header, beside the language switch, not in the workspace toolbar: the toolbar is hidden on a phone and absent on other pages, and motion is paused for the whole console.
- **T077, T080**: the status region and the tab title are driven from `app/slices/agent/composables/useTurnEvents.ts` and the region is in the workspace provider, since both speak of the open agent and need its indicator. `common` holds the motion preference and the plain tab title only. The pure rules are in `app/slices/agent/utils/turnEvents.ts`.
- **T072**: the quiet state and the unfinished turn need real time, so they are asserted and photographed by `alert.mjs --only slow`; `calm.mjs` covers the motion switch, the system setting, forced colours and the announcements.
- **T081**: `all.mjs` runs the five scripts that exist so far (`draft`, `turn`, `alert`, `calm`, `tab`); `fleet`, `orbit` and `a2a` join it with the third part.

## As built: the third part, first increment (the list)

- **Where the feed lives** (T049): in `api/src/slices/bridle/activity/`, not in a slice of its own. The handshake of the personal socket needs the hub's identity and reach helpers, which the bridle module does not export; a sub-folder of the slice that owns them reaches them without widening its surface.
- **What the feed reports so far**: working (`waiting`, `analysing`, `writing`), `new_reply` and `unfinished`. Not yet: `needs_you` and `waiting_decision` for a chat that is closed (T048), the agent tool (T050), the socket handler's own spec (T042), the scale script (T082). The open agent's request for a decision is shown as before, from the conversation itself.
- **Reach per frame**: a frame asks `ConsoleReachService.admits` for each socket of the identity instead of resolving a person's agents once at the handshake. Frames are coalesced to one per agent per 500 ms, so the question is asked rarely; caching it is left for the increment that adds exchanges, where it is asked per manager.
- **A hub fix found by the browser check**: the hub forgets a conversation's step list when its last socket leaves, so a person who opened another agent was told the first one was only `waiting`. "A step list is open" is now kept on the conversation (`thinkingOpen`).
- **The pencil** (added on request): a row whose message box holds an unsent draft shows a pencil; the list primes the stored drafts of the agents it shows.
- **Exchanges between agents** (T062 to T069, RANCH-3): built differently from the plan in three ways. (1) Nothing is read from `AgentDelegation`: `DelegationService` tells the hub when a question is asked and how it ended (`noteExchange`), and `ActivityService` keeps the open ones in memory. A restart forgets them, which is the cheaper mistake; a question nobody closed is dropped when its longest life (answer timeout plus slack) is over, and one is closed with the turn it was asked in. (2) The `activity` frame carries no `peer`: the console takes the asked agent from the `exchange` frame and its name from the agent list it already has, so the server never sends a name. (3) A fifth status, `closed`, for a question whose turn ended before an outcome was known; it rests without a mark. The rule of who sees what is one function, `exchangeView.ts`, used by the snapshot and by the socket. A manager is an Owner or Admin who manages both agents. On the map the question is a filled shape that widens toward the asked agent (`taperedCurve`), drawn whether or not the two nodes have a line. New kind `ask_failed` for the words "did not answer". The header shows these words in place of the step's own label while a question is open. e2e: `a2a.mjs` (41 checks); the seed links Front Desk to Back Office and opens the connection to visitors, so the User account drives the unnamed case.
