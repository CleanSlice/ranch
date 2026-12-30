---

description: "Task list for Agent connections"
---

# Tasks: Agent connections

**Input**: Design documents from `/specs/055-agent-connections/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api.md, contracts/ui.md, contracts/runtime.md, quickstart.md

**Tests**: included. contracts/api.md names the specs each pull request writes or extends ("What each pull request must extend"), and docs/agent-tools.md asks for a spec with every tool.

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path or slice>` (or `--changedSince=origin/main`), `cd admin && bun test slices/<slice>`, `cd app && bun test slices/<slice>`. The whole suite appears once per pull request, as the last task before it is opened; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Organization**: by user story, in the order the plan delivers them. There are five pull requests, and each ends with its own gate: phases 1 to 5 are pull request 1, phase 6 is pull request 2, phase 7 is pull request 3, phase 8 is pull request 5 (it needs nothing and may go at any time), phases 9 to 12 are pull request 4.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1 to US8 of spec.md)
- Exact file paths are in the descriptions

## Path Conventions

`api/src/slices/…` (NestJS), `admin/slices/…` and `app/slices/…` (Nuxt), `scripts/` (root tests), `docs/`, `specs/055-agent-connections/`. "R6" and the like are sections of research.md; "FR" and "SC" are in spec.md.

---

## Phase 1: Setup (pull request 1)

**Purpose**: a branch and a tree that can run the affected tests

- [x] T001 Branch `fix/RANCH-126-channel-token-check` from fresh `origin/main` with the spec commits; `bun install` at the root, in `api/` and in `admin/`; `cd api && bun run generate`; `cd admin && npx nuxt prepare`
- [x] T002 [P] Read before touching what they rule: `docs/agent-tools.md` (tools), `docs/state.md` (the admin store), `docs/operations/error-tracking.md` (sentry rules), `docs/adr/upgrade-start-rules.md` (start checks), `docs/adr/outside-addresses.md` (why the check does not use it, R3)

---

## Phase 2: Foundational (pull request 1)

**Purpose**: what both stories of pull request 1 stand on

**⚠️ CRITICAL**: User Stories 2 and 3 start after this phase

- [x] T003 [P] The shape of a bot token, pure and without imports, with its spec: `api/src/slices/agent/agentChannel/domain/channelTokenShape.ts`, `channelTokenShape.spec.ts` (R1: digits, a colon, 30 or more of letters, digits, hyphen, underscore)
- [x] T004 [P] The same text in `admin/slices/agent/agentChannel/utils/channelTokenShape.ts`, and `scripts/agent-channel-twin.test.ts` comparing the copies by text, as `scripts/origin-twin.test.ts` does (R11, FR-036)
- [x] T005 [P] The stand-in for Telegram, `specs/055-agent-connections/e2e/telegramStandIn.mjs`: answers `getMe` and `getWebhookInfo` on a loopback port it prints, accepts any token of the right shape as `docs_helper_bot`, knows one refused token and one with a webhook, and one request to its own address makes it refuse every token (R3)
- [x] T006 `ChannelCheckService` and its spec in `api/src/slices/agent/agentChannel/domain/channelCheck.service.ts`, `channelCheck.service.spec.ts`: shape, cap, `getMe`, then `getWebhookInfo` when asked; `https://api.telegram.org` fixed in code, `redirect: 'error'`, 10 s; `CHANNEL_CHECK_TELEGRAM_API` honoured only when `isReleasedBuild` is false and the host is a loopback one; the caught error never rethrown or logged, Telegram's description through `scrubSecrets`; the caps of R4 in memory; the codes of R2 (depends on T003)
- [x] T007 [P] Two kinds in the start report for the stand-in variable, in force and set but not honoured, by name and never by value: `api/src/slices/setup/startChecks/startReport.service.ts`, `startReport.spec.ts`; one line in `docs/guides/deploy.md`
- [x] T008 [P] A bot token's shape is masked in a path and in a text: `api/src/slices/setup/sentry/sentry.rules.ts` and its byte-for-byte copies `admin/slices/setup/sentry/sentry.rules.ts`, `app/slices/setup/sentry/sentry.rules.ts`; three fixtures in `api/src/slices/setup/sentry/sentry.rules.spec.ts`; `docs/operations/error-tracking.md` (R5)
- [x] T009 [P] The tool server's request log holds the method and the tool's name, nothing of the arguments: `api/src/slices/mcp/transport/streamable-http.controller.factory.ts`, `api/src/slices/mcp/utils/summarize-request.ts` (it replaces `redact-actor.ts`), with a spec beside the helper (R5, SC-009)

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel/domain src/slices/setup/sentry src/slices/setup/startChecks src/slices/mcp/utils`; `bun run test:scripts`

---

## Phase 3: User Story 2 - A token Telegram does not accept is refused before it is saved (Priority: P1) 🎯 MVP

**Goal**: every path that saves a token checks it with Telegram first; the bot's name comes from that check; a state read says what a connection really is

**Independent Test**: save a mistyped token, a refused one and an accepted one through the route and through the tool, against the stand-in; only the accepted one is stored (quickstart, pull request 1, steps 1 to 6)

### Tests for User Story 2

- [x] T010 [P] [US2] Extend `api/src/slices/agent/agentChannel/data/agentChannel.gateway.spec.ts`: `savedAt` written on a change; `adminIds` absent keeps, a string sets, `""` clears; a disconnect stores `{ removed, adminIds, savedAt }` and drops the token, the name and the groups; the effective channel of an agent that has only `data/channels.json` (R6, data-model.md)
- [x] T011 [P] [US2] `api/src/slices/agent/agentChannel/domain/channelConnect.service.spec.ts`: a refused token saves nothing; an unreachable provider answers `CHANNEL_CHECK_UNREACHABLE` and saves nothing; a webhook answers `CHANNEL_BOT_IN_USE`; the stored name is the one `getMe` gave; an empty token keeps the stored one and calls nobody; admin chat ids come out with one comma between them
- [x] T012 [P] [US2] `api/src/slices/agent/agentChannel/domain/channelState.service.spec.ts`: the five states of R9 in their order, a disconnect not yet taken reads `waiting`, over the cap reads `unchecked`, and the read writes nothing

### Implementation for User Story 2

- [x] T013 [US2] Storage: `api/src/slices/agent/agentChannel/data/agentChannel.gateway.ts`, `data/agentChannel.mapper.ts`, `domain/agentChannel.types.ts`, `domain/agentChannel.gateway.ts` (the rules T010 pins; `connected`, `statusReason`, `statusUpdatedAt` leave the list)
- [x] T014 [US2] `ChannelConnectService` in `api/src/slices/agent/agentChannel/domain/channelConnect.service.ts`: what a save does, for the route and the tool; takes whether the caller is an operator (R1, R6, R7)
- [x] T015 [US2] `ChannelStateService` in `api/src/slices/agent/agentChannel/domain/channelState.service.ts`: Telegram's answer about the stored token, `savedAt` against `Agent.lastDeployStartedAt`, the agent's status (R9)
- [x] T016 [US2] DTOs in `api/src/slices/agent/agentChannel/dtos/`: the save loses `botName`, the list loses the three status fields, a state answer, the refusal body `{ code, message }` (contracts/api.md)
- [x] T017 [US2] Routes in `api/src/slices/agent/agentChannel/agentChannel.controller.ts`: the save goes through the connect service, `GET /agents/:id/channels/state` is new, the refusals carry their status and are not reported to error tracking
- [x] T018 [US2] Tools in `api/src/slices/agent/agentChannel/agentChannel.tool.ts` with `agentChannel.tool.spec.ts`: `set_agent_channels` goes through the connect service, loses `botName`, answers the refusal's code; `check_agent_channels` is new, with `topic`, `title`, `template`, `effect`
- [x] T019 [US2] Wiring in `api/src/slices/agent/agentChannel/agentChannel.module.ts`; `api/src/slices/agent/agentChannel/ADR.md`: a provider's token is checked before it is saved, by a call to an address fixed in code
- [x] T020 [US2] The admin form stays truthful: `admin/slices/agent/agentChannel/data/agentChannel.gateway.ts` throws a refused write with the server's code and sentence; `domain/agentChannel.types.ts`, `data/agentChannel.mapper.ts` and `agentChannel.mapper.test.ts` follow the changed answer; `components/agentChannel/Provider.vue` shows the refusal and draws nothing as saved, sends an emptied Admin chat IDs field as empty, loses the status badge and its sentence, and shows the bot's name as read instead of asking for it (plan.md, "What the admin form that exists does between 1 and 3")

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel`; `cd admin && bun test slices/agent/agentChannel`

---

## Phase 4: User Story 3 - What is an operator's stays with operators (Priority: P1)

**Goal**: a caller who is not an operator neither sets nor reads admin chat ids, cannot reach the agent's store of who is let in through the assistant, and nobody saves that store while the agent runs

**Independent Test**: as a User on an agent they created, through the assistant: connect with admin chat ids in the request, read the channels, ask for the environment and for `data/access.json` (quickstart, pull request 1, step 7)

### Tests for User Story 3

- [x] T021 [P] [US3] In `api/src/slices/agent/agentChannel/agentChannel.tool.spec.ts` and `domain/channelConnect.service.spec.ts`: a non-operator's admin chat ids are left out and named in `leftOut`; an operator's stored ids survive a non-operator's replace, disconnect and reconnect; a non-operator's read has none; a grant-only caller is refused by all three tools, the read included
- [x] T022 [P] [US3] One block in `api/src/slices/agent/file/file.tool.spec.ts`, beside the transcripts matrix: a grant-only caller, the creator and an operator against `data/access.json` for list, read, write, create, the confirmation of a proposal, delete and a recursive delete of `data`
- [x] T023 [P] [US3] `api/src/slices/agent/file/domain/workspaceArchive.service.spec.ts`: an import that holds the file leaves it out; a replace that lacks it leaves the stored one
- [x] T024 [P] [US3] `api/src/slices/agent/file/file.controller.spec.ts` and `domain/fileProposal.service.spec.ts`: saving or deleting the store answers `AGENT_RUNNING` (409) unless the agent is `stopped` (while it is `pending`, `deploying`, `running`, `unreachable` or `failed`), and works while it is `stopped` (FR-038)
- [x] T025 [P] [US3] `api/src/slices/agent/agent/agentAdmin.tool.spec.ts`: `get_agent_env` withholds `TELEGRAM_BOT_ADMIN_IDS` from a non-operator and shows it to an operator

### Implementation for User Story 3

- [x] T026 [US3] `api/src/slices/agent/agentChannel/domain/agentChannelAsRead.ts` takes the viewer; the controller, the state read and the tools pass it; in a tool the viewer is the party the call is made for (R6)
- [x] T027 [US3] `operatorOnly(` calls in `get_agent_channels` and `check_agent_channels` in `api/src/slices/agent/agentChannel/agentChannel.tool.ts`; both in `CREATOR_OR_OPERATOR_TOOLS` in `api/src/slices/mcp/tooling.ts`; the answer to a non-operator says in one sentence that an operator decides who is let in
- [x] T028 [US3] A path predicate for the store beside `isTranscriptPath` in `api/src/slices/agent/file/domain/importPath.ts`, with its table in the neighbouring spec; the rule in `api/src/slices/agent/file/file.tool.ts` at list, read, write, create, confirm and delete, asking `callerIsOperator` (contracts/api.md, "The store of who is let in")
- [x] T029 [US3] An import leaves the store out, both ways, for every caller: `api/src/slices/agent/file/domain/workspaceArchive.service.ts`
- [x] T030 [US3] `AGENT_RUNNING` in `api/src/slices/agent/file/file.controller.ts` (save, delete, delete of a selection or of a folder that holds the file), in `api/src/slices/agent/file/domain/fileProposal.service.ts` when a proposal that touches it is applied, and in `api/src/slices/agent/file/file.tool.ts`
- [x] T031 [US3] `get_agent_env` masks the one name for a non-operator: `api/src/slices/agent/agent/agentAdmin.tool.ts`
- [x] T032 [US3] The pinned lists: a row for the state route in `api/src/slices/mcp/toolCoverage.table.ts`; the state route among the managed routes in `api/src/slices/agent/agent/guards/agentManage.guard.spec.ts`; `check_agent_channels` and the now-refusing `get_agent_channels` in `api/src/slices/mcp/toolAudience.spec.ts`, `toolReach.spec.ts`, `assistantGrantReach.spec.ts`, `creatorOrOperatorTools.spec.ts`; the new answers and fixture tokens of the real shape in `api/src/slices/mcp/tool-secrets.spec.ts` and `tool-secrets.files.spec.ts`

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel src/slices/agent/file src/slices/agent/agent/agentAdmin.tool.spec.ts src/slices/agent/agent/guards/agentManage.guard.spec.ts src/slices/mcp`

---

## Phase 5: Pull request 1 - gate and delivery

- [x] T033 [P] `docs/mcp-tools.md` through `UPDATE_TOOL_LIST=1` and `api/src/slices/mcp/toolList.spec.ts`; `docs/agent-tools.md`: the creator is no longer "not affected" on the channel tool, the store is edited with the agent stopped and Connections is the supported way
- [x] T034 [P] The e2e scripts that plant tokens or copy pinned lists: `specs/032-agent-user-access/e2e/secrets.mjs`, `leak-sweep.fixtures.mjs` (tokens of the real shape, and a stop with one sentence when the API was not started with the stand-in), `specs/034-rancher-access/e2e/badge.mjs` (its copy of `CREATOR_OR_OPERATOR_TOOLS`), `specs/032-agent-user-access/e2e/http.mjs` (the state route), and the assistant's tables of tools in `rancher/.agent/SOUL.md` and `rancher/.agent/skills/ranch/SKILL.md`
- [x] T035 Both consoles' generated SDKs: `cd admin && bun run build:api`, `cd app && bun run build:api`; keep only what this pull request changed
- [x] T036 Quickstart, pull request 1, steps 1 to 11 by hand against the stand-in
- [x] T037 Playwright on a local console: the agent's Channels section at 390 and 1440 px, console and network clean; a Before and After pair for the pull request, never committed
- [x] T038 Full gate, once: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd api && bun run build`, `cd admin && bun test slices && npx nuxt typecheck`, `cd app && bun test slices`, `bun run test:scripts`, `bun run locale:check`
- [x] T039 Version bump in the root `package.json`, the pull request into `main` with its description and screenshots, the link on RANCH-126

---

## Phase 6: User Story 4, the API half (Priority: P1), pull request 2

**Goal**: who an agent answers is read from its own store and set by an operator, and reaches the agent with the restart without being undone

**Independent Test**: quickstart, pull request 2, steps 1 to 4, and step 5 on a real pod before the merge

### Tests for User Story 4 (API)

- [x] T040 [P] [US4] `api/src/slices/agent/agent/domain/answerRule.spec.ts`: the rule of a store (`public` and `open` read `everyone`, `approval` or none `let_in`, anything else `other` with its name), a store with a rule keeps `users` and the rest, a store that is not JSON is left alone
- [x] T041 [P] [US4] `api/src/slices/agent/agent/domain/agentDeploy.service.spec.ts`: with a record, the order is stamp, pod gone, write, submit; a pod still there after 35 s writes no rule, lets the creator in and keeps the record; an agent stopped or deleted during the wait gets no write and no start; no record, no wait and no pod removed; the Ranch assistant and an agent with no creator get the rule too
- [x] T042 [P] [US4] `api/src/slices/agent/agentChannel/domain/answerRule.service.spec.ts` and the tool's cases in `agentChannel.tool.spec.ts`: a choice is recorded in `data/channels/answer-rule.json`, the state read answers `rule`, `chosen` and `alsoDecides`, a non-operator is refused on the route and in the tool

### Implementation for User Story 4 (API)

- [x] T043 [US4] Pure functions in `api/src/slices/agent/agent/domain/answerRule.ts`, beside `creatorAccess.ts`
- [x] T044 [US4] `AnswerRuleService` in `api/src/slices/agent/agentChannel/domain/answerRule.service.ts` and the record in `api/src/slices/agent/agentChannel/data/agentChannel.gateway.ts`
- [x] T045 [US4] The deploy step in `api/src/slices/agent/agent/domain/agentDeploy.service.ts`: a waiting rule is written once the old instance is gone (R8, contracts/api.md "Deploy")
- [x] T046 [US4] `PUT /agents/:id/channels/answers` for operators in `api/src/slices/agent/agentChannel/agentChannel.controller.ts`; `answers` in the state read (`domain/channelState.service.ts`, `dtos/`)
- [x] T047 [US4] `set_agent_answer_rule`, audience `admin`, with `confirm`, in `api/src/slices/agent/agentChannel/agentChannel.tool.ts`; `set_agent_channels` also answers `answers.rule`
- [x] T048 [US4] The pinned lists and docs for the new route and tool: `api/src/slices/mcp/toolCoverage.table.ts`, the guard and audience specs of T032, `docs/mcp-tools.md`, `docs/agent-tools.md`; the second decision in `api/src/slices/agent/agentChannel/ADR.md`; both SDKs
- [x] T049 [US4] On a real pod, before the merge: quickstart, pull request 2, step 5
- [x] T050 [US4] Gate and delivery as T038 and T039, for this pull request

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel src/slices/agent/agent/domain/answerRule.spec.ts src/slices/agent/agent/domain/agentDeploy.service.spec.ts`

---

## Phase 7: User Stories 1 and 4 in the admin console (Priority: P1), pull request 3

**Goal**: the Channels section becomes Connections: a tab, a row per messenger, a guided dialog, admin chat ids as chips, who the bot answers with its choice

**Independent Test**: quickstart, pull request 3, steps 1 to 10, at 390 and 1440 px

### Tests

- [x] T051 [P] [US1] `admin/slices/agent/agentChannel/utils/chatIds.test.ts`: a comma, a space and Enter make a chip; a pasted list makes one per id; text that is not an id makes none and is quoted; an id still typed counts; untouched is not sent, emptied is sent empty
- [x] T052 [P] [US1] `admin/slices/agent/agentChannel/utils/connectionView.test.ts`: each state's words and action, "Checking" until the read answers, the restart offered only while the page's banner is not up
- [x] T053 [P] [US4] `admin/slices/agent/agentChannel/stores/agentChannel.test.ts`: the list and the state are kept by agent, a refused save leaves the store as it was, `setAnswers` patches `chosen`

### Implementation

- [x] T054 [P] [US1] `admin/slices/agent/agentChannel/utils/messengers.ts`, without imports, held by `scripts/agent-channel-twin.test.ts` once the app has its copy; `utils/messengerCopy.ts` for the admin's sentences
- [x] T055 [P] [US1] `admin/slices/agent/agentChannel/utils/chatIds.ts` and `utils/connectionView.ts`
- [x] T056 [US1] The store, the gateway and the types: `admin/slices/agent/agentChannel/stores/agentChannel.ts`, `data/`, `domain/` (`channelsByAgent`, `stateByAgent`, `fetchState`, `save`, `disconnect`, `setAnswers`; docs/state.md)
- [x] T057 [US1] `admin/slices/agent/agentChannel/components/agentChannel/Dialog.vue`: the guide, the link, the token field with its shape check, who the bot will answer, Advanced with reka-ui's `TagsInput`, the refusal line (contracts/ui.md)
- [x] T058 [US1] `admin/slices/agent/agentChannel/components/agentChannel/Row.vue`: the mark and name, the handle, the state, who it answers and how a person gets in, Edit, Disconnect, Change
- [x] T059 [US1] `admin/slices/agent/agentChannel/components/agentChannel/Provider.vue` rewritten: the tab bar with one tab, the list, the dialogs, the shared confirm dialog for a disconnect and a change of rule
- [x] T060 [US1] The section keeps its value and becomes Connections, and its count follows the store: `admin/slices/agent/agent/components/agent/workspace/sections.ts`, `Canvas.vue`, `admin/slices/agent/agent/composables/useAgentSectionCounts.ts`
- [x] T061 [US4] The change of rule on the row: the select, the confirmation with what "everyone" opens and what either choice does to an embed's visitors (put to the rule) and to a share link's (never asked for a code; guests with fewer tools unless the rule is "everyone"), in the sentences of contracts/ui.md, "Changes at the next restart", `markPendingRestart`
- [x] T062 [P] [US1] A person's own tools are called clients in both consoles, in this one pull request: `admin/slices/user/mcpConnection/components/mcpConnection/Provider.vue`, `app/slices/user/mcpConnection/i18n/locales/en.json` and `bun run i18n:sync` (decision 14)
- [x] T063 [US1] Playwright at 390 and 1440 px with a Before and After pair; quickstart, pull request 3; gate and delivery as T038 and T039

**Checkpoint**: `cd admin && bun test slices/agent && npx nuxt typecheck`; `bun run test:scripts`

---

## Phase 8: User Story 8 - An agent's tool servers show in the user console (Priority: P2), pull request 5

**Goal**: the Tool servers block lists the agent's servers and their state for whoever manages the agent. Needs nothing from the other pull requests.

**Independent Test**: quickstart, pull request 5, steps 1 to 7

### Tests for User Story 8

- [x] T064 [P] [US8] The reducer's cases in the spec beside `api/src/slices/agent/agent/domain/toolState.ts`: an operator reads the record whole, anyone else with `lastError` null on every server, no report stays no report
- [x] T065 [P] [US8] The route opens to an agent's creator: `OPEN_TO_ITS_CREATOR` in `api/src/slices/agent/agent/guards/agentManage.guard.spec.ts`, `EXPECTED_USER_ROUTES` in `api/src/slices/user/auth/guards/userRoutes.spec.ts`, the roles pinned in `api/src/slices/agent/agent/agent.controller.spec.ts`; `get_agent_status` for a non-operator in `api/src/slices/agent/agent/agentAdmin.tool.spec.ts`
- [x] T066 [P] [US8] `app/slices/agent/utils/toolServers.test.ts`: a state maps to `{ name, state }` rows, none without a state

### Implementation for User Story 8

- [x] T067 [US8] The reducer in `api/src/slices/agent/agent/domain/toolState.ts`; the route's roles and the reducer in `api/src/slices/agent/agent/agent.controller.ts`; the same reducer in `get_agent_status`, `api/src/slices/agent/agent/agentAdmin.tool.ts` (R18)
- [x] T068 [US8] `app/slices/agent/utils/toolServers.ts` takes the state and stays free of imports; `app/slices/agent/stores/agent.ts` drops an agent's state when the API answers that there is no report
- [x] T069 [US8] `app/slices/agent/components/agent/workspace/ToolServers.vue` renders from the store, reads on mount and when the agent's id, running status or tool-state word changes, and again after 5 s, three times at most, while the agent runs and nothing is held; `Sheet.vue` draws it only for whoever manages the agent
- [x] T070 [US8] `docs/operations/agent-tools-state.md`, `docs/agent-tools.md`; Playwright at 390 and 1440 px with a Before and After pair; gate and delivery as T038 and T039, with the twin-console line saying the admin console has no such block

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agent/domain src/slices/agent/agent/agent.controller.spec.ts src/slices/agent/agent/agentAdmin.tool.spec.ts src/slices/agent/agent/guards/agentManage.guard.spec.ts src/slices/user/auth/guards/userRoutes.spec.ts`; `cd app && bun test slices/agent`

---

## Phase 9: Foundational for the user console (pull request 4)

**Purpose**: Ranch's half of contracts/runtime.md. Starts once RANCH-128 is released.

- [x] T071 `agentChannel` joins the twin slices in `CLAUDE.md` and in `.specify/memory/constitution.md` together, in a pull request of its own merged before this one; `docs/adr/runtime-capabilities.md` and its row in `docs/adr/README.md`
- [x] T072 `Agent.runtimeCapabilities`, `String[]`: `api/src/slices/agent/agent/agent.prisma`, the migration `agent_runtime_capabilities`, the agent's readers (`agent.controller.readers.spec.ts`), and the agent's type and mapper in `admin/slices/agent/agent/domain`, `data` and `app/slices/agent/domain`, `data`
- [x] T073 The hub keeps `auth.capabilities` from a socket that proved itself with the agent's own token and says `messenger_message` back: `api/src/slices/bridle/handlers/bridleAgentWs.handler.ts` and its spec
- [x] T074 The hub answers `messenger_message`: the reach of `by` and `ended`, the person's allowance under an open rule, the agent's limits, the count; one method in `api/src/slices/bridle/data/bridle.gateway.ts` called by the handler; a key that is not an address in `api/src/slices/agent/limit/domain/visitorLimit.ts`; specs for each (R14)
- [x] T075 [P] `forgetBefore` at a disconnect and `channels_saved` after a save: `api/src/slices/agent/agentChannel/data/agentChannel.gateway.ts`, `domain/channelConnect.service.ts`, with their specs (R15, R16)
- [x] T076 The read, the save and the state open to an agent's creator: `api/src/slices/agent/agentChannel/agentChannel.controller.ts`, `api/src/slices/user/auth/guards/userRoutes.spec.ts`, `api/src/slices/agent/agent/guards/agentManage.guard.spec.ts`; a spec that the rule's route stays an operator's; both SDKs

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/bridle src/slices/agent/limit src/slices/agent/agentChannel src/slices/user/auth/guards/userRoutes.spec.ts src/slices/agent/agent/agent.controller.readers.spec.ts`

---

## Phase 10: User Story 5 - A User connects their own agent to Telegram and confirms it is them (Priority: P2), pull request 4

**Goal**: a Connections block in the agent's configuration, a window with one field, a change that applies itself, and the step that says how to confirm

**Independent Test**: quickstart, pull request 4, steps 1 to 9

### Tests for User Story 5

- [x] T077 [P] [US5] `app/slices/agentChannel/utils/applyPlan.test.ts`: save, restart, read; a refused token stops at the first step; a stopped agent is not restarted; an agent that is already starting is followed, and restarted only if the state then says waiting
- [x] T078 [P] [US5] `app/slices/agent/utils/agentMenu.test.ts` and the test of `canConnectAgent`: Connections after Personality for whoever manages the agent, never on the Ranch assistant, only with `messenger_access`, and Disconnect only on an agent that has a bot and whose runtime does not name it
- [x] T079 [P] [US5] `scripts/agent-channel-twin.test.ts` extended to the app's copies of `messengers.ts` and `channelTokenShape.ts`

### Implementation for User Story 5

- [x] T080 [US5] The slice `app/slices/agentChannel`: `nuxt.config.ts` with the alias `#agentChannel`, `plugins/di.ts`, `domain/`, `data/`, `stores/agentChannel.ts`, `utils/messengers.ts`, `utils/channelTokenShape.ts`, `utils/applyPlan.ts`, `i18n/locales/en.json` (docs/i18n.md: names as placeholders, refusals by code) (R12)
- [x] T081 [US5] `app/slices/agentChannel/components/agentChannel/Mark.vue`, `Row.vue`, `List.vue`, `Dialog.vue`: one field, who the bot will answer, that the agent will be away for a moment; the Telegram mark from Simple Icons named in `NOTICE`
- [x] T082 [US5] `app/slices/agentChannel/components/agentChannel/Window.vue`: four views (the list, a messenger's step, applying, what to do next, with its line for a chat the bot answers instead of giving a code, User Story 5.14), a fixed header and footer at 390 px, closing when the agent can no longer be managed
- [x] T083 [US5] `app/slices/agentChannel/components/agentChannel/Block.vue` in the configuration, between Personality and Tool servers: `app/slices/agent/components/agent/workspace/Sheet.vue`; the window mounted in `workspace/Provider.vue`, which closes the configuration panel on a phone
- [x] T084 [US5] `connections` in `app/slices/agent/utils/agentMenu.ts` and `app/slices/agent/components/agent/workspace/NodeMenu.vue`
- [x] T085 [US5] `bun run i18n:sync`; `bun run i18n:check`, `bun run locale:check`, `bun run route:check`

**Checkpoint**: `cd app && bun test slices/agentChannel slices/agent && npx nuxt typecheck`; `bun run test:scripts`

---

## Phase 11: User Story 6 - Other people on the agent confirm themselves, and get out (Priority: P3), pull request 4

**Goal**: the same step taken by anyone who reaches the agent, one chat each, and the ways out. The runtime does the work (RANCH-128); Ranch says the words and answers the hub's question.

**Independent Test**: quickstart, pull request 4, steps 10 to 16, with a real bot

- [x] T086 [P] [US6] The admin row's line on who confirms, where the agent's runtime named `messenger_access`, and the disconnect's line about new codes: `admin/slices/agent/agentChannel/components/agentChannel/Row.vue`, `utils/messengerCopy.ts`
- [x] T087 [P] [US6] The user console's line on how a person gets in, a group included, and what the window says where an operator opened the agent to everyone: `app/slices/agentChannel/i18n/locales/en.json`, `components/agentChannel/Row.vue`, `Window.vue`
- [ ] T088 [US6] With a real bot on a runtime that has RANCH-128: quickstart, pull request 4, steps 10 to 16 and step 18 (an older Ranch). Run for this pull request against the released runtime 0.48.0 as a process, with a stand-in for Telegram: steps 6 to 8, 10 (6.1 and 6.5), 14 and 16; a real bot was not at hand, so the task stays open for whoever has one

---

## Phase 12: User Story 7 - A new agent offers to be connected (Priority: P3), pull request 4

**Goal**: Connect a messenger beside Open chat on the screen of a new agent that is ready

**Independent Test**: quickstart, pull request 4, step 17

- [x] T089 [US7] `app/slices/agent/components/agent/launch/FirstLaunch.vue`: the button on outcome `ready` only, where `canConnectAgent` allows, opening the window through `workspace/Provider.vue`; its key in `app/slices/agent/i18n/locales/en.json`
- [x] T090 [US7] Playwright at 390 and 1440 px with a Before and After pair of the agent's configuration; gate and delivery as T038 and T039 for pull request 4; `agentChannel` named in the pull request's twin-console line

---

## Phase 13: Polish & Cross-Cutting Concerns

- [ ] T091 [P] `specs/055-agent-connections/quickstart.md` run end to end on one local installation once all five pull requests are in, and corrected where a step no longer reads true
- [x] T092 [P] SC-008 is written into RANCH-129 and RANCH-130: the next messenger is one entry in `messengers.ts` and one dialog's content
- [x] T093 RANCH-126 moves to Done when pull request 4 is merged and released; RANCH-127 gets the pointer to the Tools tab's place in the tab bar

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phases 1 to 5 (pull request 1)**: nothing before them. Phase 2 blocks phases 3 and 4.
- **Phase 6 (pull request 2)**: after pull request 1.
- **Phase 7 (pull request 3)**: after pull requests 1 and 2.
- **Phase 8 (pull request 5)**: nothing before it; any time.
- **Phases 9 to 12 (pull request 4)**: after pull requests 1 to 3 and the release of RANCH-128. Phase 9 blocks 10 to 12.

### User Story Dependencies

- **US2** and **US3**: together in pull request 1; US3's tool cases stand on US2's connect service (T014).
- **US4**: its API half needs US2's state read (T015); its screen is in phase 7 with US1.
- **US1**: needs US2 and the API half of US4.
- **US8**: independent.
- **US5**: needs US1's shared files (T054) for the twin test, and phase 9.
- **US6** and **US7**: need US5.

### Within Each User Story

- A spec is written first and fails before its implementation.
- Storage before services, services before routes and tools, routes before the consoles.

### Parallel Opportunities

- Phase 2: T003, T004, T005, T007, T008 and T009 touch different files.
- Phase 3: T010 to T012 together; then T013 before T014 to T018.
- Phase 4: T021 to T025 together; T028 to T031 touch different files.
- Pull request 5 (phase 8) alongside any other pull request.

---

## Parallel Example: Pull request 1

```bash
# Foundational, together:
Task: "The stand-in for Telegram in specs/055-agent-connections/e2e/telegramStandIn.mjs"
Task: "A bot token's shape is masked in the three copies of sentry.rules.ts"
Task: "Two kinds in the start report for the stand-in variable"
Task: "The tool server's request log holds no tool arguments"

# User Story 3, after the connect service exists:
Task: "The rule for data/access.json in api/src/slices/agent/file/file.tool.ts"
Task: "An import leaves the store out in workspaceArchive.service.ts"
Task: "get_agent_env masks the one name in agentAdmin.tool.ts"
```

---

## Implementation Strategy

### MVP First

Pull request 1 alone is worth shipping: it stops a wrong token being saved and shown as connected, and closes two doors the assistant's tools leave open. Nothing else has to exist for it.

### Incremental Delivery

1. Pull request 1 → released.
2. Pull request 2 → checked on a real pod → released.
3. Pull request 3 → the admin console has Connections.
4. Pull request 5 whenever convenient.
5. RANCH-128 in the runtime → pull request 4 → the user console has Connections.

Each pull request carries its own version bump and leaves `main` working without the next.

---

## Notes

- [P] tasks touch different files and wait on nothing unfinished
- Checkpoints run the affected tests only; the whole suite runs once per pull request, in its gate
- No real name in any fixture: `Docs Helper`, `Bakery`, `docs_helper_bot`, tokens of the real shape made of filler
- Commit after each task or logical group
