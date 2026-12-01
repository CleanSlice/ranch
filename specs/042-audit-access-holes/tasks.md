---

description: "Task list for RANCH-8: close the access-control holes found by the security audit"
---

# Tasks: Close the access-control holes found by the security audit

**Input**: Design documents from `specs/042-audit-access-holes/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: Requested (FR-023: every rule is pinned by a regression check that fails when it is broken; every story is exercised end to end in the browser as the roles it concerns). In each story the specs come first and are run red once before the fix (SC-007).

**Running tests**: A checkpoint names the affected specs, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <paths> --maxWorkers=2`, `cd admin && bun test slices/<slice>`. The whole api suite runs once, in the last phase (T070). Reason: `CLAUDE.md`, *Running tests*. One heavy process at a time on this machine: jest, nuxt typecheck and Playwright never run together.

**Ticket**: [RANCH-8](https://tasks.dreamvention.com/dreamvention/browse/RANCH-8/) `[ADMIN][APP]`. `S/` = `api/src/slices/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 … US5, the user stories of spec.md

---

## Phase 1: Setup

**Purpose**: the branch, the local database, the generated client.

- [X] T001 Confirm the worktree is on `fix/RANCH-8-audit-access-holes` from `origin/main` 1d5f07d8, and leave the four line-ending-only files under `api/src/slices/paddock/evaluation/` and `specs/039-resource-ownership/` untouched (never staged)
- [X] T002 Start the local Postgres (`docker compose` service `postgres-local`, container `ranch-postgres`, db `ranch-local`) and check that `api/.env` points `DATABASE_URL` at it

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the one migration and the schema both US4 and US5 read; the shared refusal helpers.

- [X] T003 Add `grantedById String?` to `AssistantAccountAccess` in `S/user/assistantAccess/assistantAccess.prisma` (comment as in data-model.md)
- [X] T004 Add `startedById String?` and `startedVia String @default("runtime")` to `McpOauthState` in `S/mcpServer/mcpServer.prisma`
- [X] T005 Create `api/prisma/migrations/20261201120000_audit_access_holes/migration.sql`: add `grantedById`, backfill `grantedById = updatedById WHERE level = 'custom'`, add `startedById`/`startedVia`, `DELETE FROM "McpOauthState"`; regenerate `api/prisma/schema.prisma` and the client with `cd api && bun run generate`
- [X] T006 Apply the migration to the local database (`npx prisma migrate deploy` with `api/.env`) and check `SELECT count(*) FROM "McpOauthState"` is 0 after it

**Checkpoint**: `cd api && npx tsc --noEmit -p tsconfig.json` compiles against the new client.

---

## Phase 3: User Story 1 — A limited Admin cannot create or take over an account wider than themselves (P1) 🎯 MVP

**Goal**: a limited Admin's new account gets a copy of the creator's lists in the creating transaction; changing the password or sign-in email of an account that reaches beyond the Admin is refused; widening stays refused; the admin form warns above "Create user".

**Independent Test**: quickstart.md §3 Story 1, steps 1–8.

### Tests for User Story 1 (write first, run red)

- [X] T007 [P] [US1] `seedCreated` / `copyCeiling` cases (copy as stored for `only`, `all_except`, limited-with-nothing; no row for Owner, trusted, open Admin; assistant switch withheld when the creator's is off) and `reachesBeyond` cases (beyond by agent, beyond by assistant switch, exactly the ceiling, self, Owner, open Admin) in `S/user/agentAccess/domain/agentAccess.created.spec.ts` (new), with the memory gateway extended in `S/user/agentAccess/domain/__fixtures__/agentAccess.ts`
- [X] T008 [P] [US1] FR-005 pins in `S/user/agentAccess/domain/agentAccess.created.spec.ts`: a limited Admin cannot clear or widen the lists of an account seeded from their ceiling (`ACCESS_EXCEEDS_CEILING`), nor edit the lists of an Admin they created (`otherAdmin`)
- [X] T009 [P] [US1] `POST /users` as a limited Admin answers `agentAccess.kind: "only"`, as the Owner `"all"`; `PUT /users/:id` with `password` or `email` on a wider User → 403 `reachesBeyond`, name/status not gated, User within the ceiling → 200, in `S/user/user/user.ceiling.spec.ts` (new; route and tool side by side)
- [X] T010 [P] [US1] `create_user` as a limited Admin seeds the copy and adds the note (and the `none` sentence), as the Owner answers as today; `update_user` password/email on a wider User → `err(reachesBeyond)` and no update, in `S/user/user/user.ceiling.spec.ts`; existing `user.controller.spec.ts` / `user.tool.spec.ts` expect the new `within` option

### Implementation for User Story 1

- [X] T011 [US1] `IAgentAccessGateway.copyCeiling(tx, creatorId, newUserId)` in `S/user/agentAccess/domain/agentAccess.gateway.ts` and its Prisma implementation (lock creator then new account, `loadWith(tx)`, write row + entries) in `S/user/agentAccess/data/agentAccess.gateway.ts`
- [X] T012 [US1] `IAssistantAvailability.withholdFor(tx, userId, role, creator)` in `S/user/agentAccess/domain/agentAccess.types.ts`, implemented in `S/user/assistantAccess/assistantAccess.wiring.ts` through a new `AssistantAccessService.withholdFor` / gateway `saveAccountWith(tx, …)` (`S/user/assistantAccess/domain/assistantAccess.service.ts`, `domain/assistantAccess.gateway.ts`, `data/assistantAccess.gateway.ts`)
- [X] T013 [US1] `AgentAccessService.seedCreated(tx, creator, newUser)` and `reachesBeyond(editor, targetId)` in `S/user/agentAccess/domain/agentAccess.service.ts`
- [X] T014 [US1] `IUserGateway.create(data, opts?: { within })` in `S/user/user/domain/user.gateway.ts`; `UserGateway.create` runs `prisma.$transaction` and calls `within(tx, user)` before commit in `S/user/user/data/user.gateway.ts`
- [X] T015 [US1] `USER_EDIT_REFUSALS.reachesBeyond` in `S/user/user/domain/userEdit.ts`
- [X] T016 [US1] `UserController.create` seeds through `within`, `UserController.update` asks `reachesBeyond` when `password`/`email` change, in `S/user/user/user.controller.ts`
- [X] T017 [US1] `create_user` seeds and adds the ceiling note; `update_user` refuses with `reachesBeyond`, in `S/user/user/user.tool.ts`
- [X] T018 [US1] Admin console: `isLimitedAdmin(viewer)` in `admin/slices/user/user/stores/user.ts`; `UserCreateProvider` fetches the viewer's own row and passes `ceiling-warning` in `admin/slices/user/user/components/user/create/Provider.vue`; amber `[data-user-ceiling-warning]` block between the card and the button row in `admin/slices/user/user/components/user/item/Form.vue`
- [X] T019 [US1] The rule as a pure function `admin/slices/user/user/utils/viewer.ts` with `viewer.test.ts`, used by the store getter

**Checkpoint**: `npx jest src/slices/user/user src/slices/user/agentAccess src/slices/user/assistantAccess --maxWorkers=2`; `cd admin && bun test slices/user`.

---

## Phase 4: User Story 2 — Only a real sign-in can speak as a person in chat (P1)

**Goal**: `clientIdFromJwtPayload` is an allowlist (console session, embed, the agent's own token); purpose tokens carry a `typ` their own endpoints tolerate; chat paths re-read whether the account is live; disabling closes its sockets.

**Independent Test**: quickstart.md §3 Story 2, steps 1–6.

### Tests for User Story 2 (write first, run red)

- [X] T020 [P] [US2] Allowlist table in `S/bridle/domain/chatIdentity.allowlist.spec.ts` (new; old console-token fixtures in `chatIdentity.spec.ts` and the bridle specs gain the `sid` every console token carries): VNC (old and `typ: 'vnc'`), both extension tokens, open-link, `scope` with roles, roles without `sid`, `sub: 'open-link'` → null; console, embed, agent token → unchanged
- [X] T021 [P] [US2] `ConsoleReachService.admits` / `manages` refuse a disabled or deleted account, the Owner's session included, in `S/bridle/domain/consoleReach.service.spec.ts`
- [X] T022 [P] [US2] Purpose tokens on chat paths: transcript/message via the controller (`S/bridle/bridle.controller.spec.ts` or `bridle.acting.spec.ts`), the attachment guard (`S/bridle/guards/bridleChatAuth.guard.spec.ts`) and the `/ws/client` handshake (`S/bridle/handlers/bridleClientWs.handler.spec.ts`) answer as an invalid credential (cases in `bridleChatAuth.guard.spec.ts` and `bridleClientWs.handler.spec.ts`; the controller routes share the same function and are covered by `audit-chat-credentials.mjs`)
- [X] T023 [P] [US2] `JwtAuthGuard` refuses the four purpose `typ`s in `S/user/auth/guards/purposeTokens.spec.ts` (new)
- [X] T024 [P] [US2] Own endpoints: VNC payload carries `typ: 'vnc'` (`S/browser/data/browserless.client.spec.ts`), extension tokens carry and accept their `typ` and refuse another (`S/browser/browser.extension.controller.spec.ts`, `S/integration/integration.extension.controller.spec.ts`), open link carries `typ: 'open-link'` and refuses another `typ` (`S/user/auth/guards/purposeTokens.spec.ts`)

### Implementation for User Story 2

- [X] T025 [US2] Extend the `typ` union and add `PURPOSE_TOKEN_TYPES` / `isPurposeToken` in `S/user/auth/domain/auth.types.ts`; refuse them in `S/user/auth/guards/jwtAuth.guard.ts`
- [X] T026 [US2] Allowlist in `clientIdFromJwtPayload`, and `consoleSessionOf` refuses a `scope`, in `S/bridle/domain/chatIdentity.ts`
- [X] T027 [US2] `typ: 'vnc'` in `S/browser/data/browserless.client.ts`; `typ: 'ext-browser'` sign + verify in `S/browser/browser.extension.controller.ts`; `typ: 'ext-integration'` in `S/integration/integration.extension.controller.ts`; `typ: 'open-link'` in `S/agent/file/domain/openLink.service.ts`
- [X] T028 [US2] `ConsoleReachService.admits` / `manages` ask `AgentAccessService.liveAccount` first, in `S/bridle/domain/consoleReach.service.ts`; `/ws/me` refuses a dead account at the handshake in `S/bridle/activity/activityWs.handler.ts`
- [X] T029 [US2] `AgentAccessService.accountDisabled(userId)` with its own `onDisabled` listeners (the removed listeners would also drop the assistant exception), which `ConsoleReachService.onRemoved` subscribes to as well, in `S/user/agentAccess/domain/agentAccess.service.ts`, called by `UserController.update` and `update_user` on `status: 'disabled'` (`S/user/user/user.controller.ts`, `S/user/user/user.tool.ts`), with spec cases in `S/user/user/user.ceiling.spec.ts`

**Checkpoint**: `npx jest src/slices/bridle src/slices/user/auth src/slices/browser src/slices/integration src/slices/agent/file/domain/openLink.service.spec.ts src/slices/agent/file/file.controller.raw.spec.ts src/slices/user/user --maxWorkers=2`.

---

## Phase 5: User Story 3 — Stored secrets stay write-only through the workspace files (P2)

**Goal**: one `WorkspaceFiles` facade for every caller-facing file surface refuses or skips `data/secrets/`, `data/channels/`, `data/channels.json` and `browser-state/` however spelled; export skips them and leaves a note; import never writes or removes them; the census refuses a new raw holder.

**Independent Test**: quickstart.md §3 Story 3, steps 1–9.

### Tests for User Story 3 (write first, run red)

- [X] T030 [P] [US3] Spelling table (`./`, `//`, `\`, case, `%2F`, `%5C`, trailing `/`, the folder itself) and ancestors in `S/agent/file/domain/secretStorePaths.spec.ts`
- [X] T031 [P] [US3] Facade cases in `S/agent/file/domain/workspaceFiles.spec.ts`: read/readRange/streamRaw/headEtag/save/saveRaw/delete/putObjectRaw refuse; list/listWithEtags drop; deletePrefix of `data` skips secret keys; exportZip passes the skip and the note
- [X] T032 [P] [US3] Route cases in `S/agent/file/file.controller.spec.ts` (new): read/save/delete/open-link on secret paths → 403 with the sentence, list leaves them out, selection delete skips them; raw with an older link → 403 in `S/agent/file/file.controller.raw.spec.ts`
- [X] T033 [P] [US3] Tool cases with planted canaries in `S/mcp/tool-secrets.files.spec.ts` (new: `read_agent_file`, `list_agent_files`, `export_agent_files`, `write_agent_file`, `create_agent_file`, `delete_agent_file`, over the real `WorkspaceFiles` and `FileProposalService`, by an operator agent and by the Owner, on an ordinary agent and on the assistant)
- [X] T034 [P] [US3] Import plan skips archive entries under secret stores and replace mode never removes one, in `S/agent/file/domain/workspaceArchive.service.spec.ts`
- [X] T035 [P] [US3] Census section "a controller or tool that holds `IFileGateway` is filed" in `S/setup/writeOnly/writeOnly.census.spec.ts`
- [X] T036 [P] [US3] `S3FileGateway.exportZip` honours `skip` and writes the note only when something was skipped, in `S/agent/file/data/file.gateway.export.spec.ts`

### Implementation for User Story 3

- [X] T037 [US3] `SECRET_STORE_PATHS`, `normaliseWorkspacePath`, `isSecretStorePath`, `mayHoldSecretStore`, `SECRET_STORE_REFUSAL`, `SECRET_STORES_NOTE` in `S/agent/file/domain/secretStorePaths.ts`
- [X] T038 [US3] `exportZip(agentId, paths?, opts?: { skip, note })` in `S/agent/file/domain/file.gateway.ts` and `S/agent/file/data/file.gateway.ts`
- [X] T039 [US3] `WorkspaceFiles` facade in `S/agent/file/domain/workspaceFiles.ts`, exported from `S/agent/file/domain/index.ts`, provided in `S/agent/file/file.module.ts`
- [X] T040 [US3] Switch `FileController`, `FileImportController`, `FileTool`, `FileProposalService`, `WorkspaceArchiveService`, `SyncGuardService` to `WorkspaceFiles`; `OpenLinkService.mint` refuses a secret path; `WorkspaceArchiveService.plan`/`actionsFor` skip secret stores with a reason (`S/agent/file/file.controller.ts`, `fileImport.controller.ts`, `file.tool.ts`, `domain/fileProposal.service.ts`, `domain/workspaceArchive.service.ts`, `domain/syncGuard.service.ts`, `domain/openLink.service.ts`)
- [X] T041 [US3] Tool descriptions say that secret stores are write-only and never listed (`list_agent_files`, `read_agent_file`, `export_agent_files`) in `S/agent/file/file.tool.ts`; `delete_agent_file` answers `err(SECRET_STORE_REFUSAL)`
- [X] T042 [US3] Update existing specs that build these classes over a raw gateway stub to wrap it in `WorkspaceFiles` (`file.tool.spec.ts`, `file.tool.proposals.spec.ts`, `fileImport.controller.spec.ts`, `file.controller.raw.spec.ts`, `domain/fileProposal.service.spec.ts`, `domain/syncGuard.service.spec.ts`, `domain/workspaceArchive.service.spec.ts`, any other found by `tsc`)

**Checkpoint**: `npx jest src/slices/agent/file src/slices/setup/writeOnly src/slices/mcp/tool-secrets.spec.ts --maxWorkers=2`.

---

## Phase 6: User Story 4 — An ability an Admin ticks stays within the Admin's ceiling (P2)

**Goal**: the granter of the custom pick in force is recorded; at call time line 4 of `canManage` also needs a live granter who is the Owner or an Admin reaching the agent today; the refusal names the ability and the agent only; the admin editor shows a note to a limited Admin.

**Independent Test**: quickstart.md §3 Story 4, steps 1–6.

### Tests for User Story 4 (write first, run red)

- [X] T043 [P] [US4] `setAccount` sets `grantedById` on a new or changed custom pick, clears it for a level, carries it over on a switch toggle; `grantFor` returns `grantedBy` (null for a role pick) in `S/user/assistantAccess/domain/assistantAccess.service.spec.ts`
- [X] T044 [P] [US4] `canManage` line 4 with a granter: limited Admin's grant on A works, on B refused; Owner / open Admin / null granter works; granter narrowed, disabled, deleted, demoted → refused, through the real `AgentAccessService.granterReaches`, in `S/agent/agent/domain/agentPermission.granter.spec.ts` (new)
- [X] T045 [P] [US4] The `not_covered` refusal through the tools (names the ability and agent, never the granter) for every `manage-agent` tool that answers `agentNotFound`, in `S/mcp/assistantGrantReach.spec.ts`; `manageCaller` carries `grantedBy` in `S/mcp/assistantGrantCaller.spec.ts`

### Implementation for User Story 4

- [X] T046 [US4] `grantedById` through the domain (`IAssistantSettingData`/`IAssistantAccountData`, gateway write type, mapper, Prisma gateway) and `setAccount`'s granter rule, `IAssistantGrant.grantedBy`, in `S/user/assistantAccess/domain/assistantAccess.types.ts`, `domain/assistantAccess.gateway.ts`, `domain/assistantAccess.service.ts`, `data/assistantAccess.gateway.ts`, `data/assistantAccess.mapper.ts`
- [X] T047 [US4] `IAssistantGrantResolver.grantedByFor` (optional, beside `grantedToolsFor`), implemented by `AssistantToolPolicyService`, in `S/mcp/interfaces/assistant-grant.interface.ts` and `S/user/assistantAccess/domain/assistantToolPolicy.service.ts`
- [X] T048 [US4] `ICallerParty` person gains `grantedBy?: string | null` in `S/user/auth/domain/auth.types.ts`; `noteAssistantGrant` notes the granter and the called tool's title (`S/mcp/services/handlers/mcp-tools.handler.ts`); `manageCaller` sets it on one cached party per call view, `noteGrantNotCovering` / `grantNotCoveringOf` beside `ICallerParty`, `grantNotCoveringRefusal` in `agentNotFound` (`S/mcp/tooling.ts`) and in the peer tools' own guard (`S/agent/peer/peerAdmin.tool.ts`)
- [X] T049 [US4] `IAgentReach.granterReaches` and the line-4 rule in `S/agent/agent/domain/agentPermission.service.ts`; `AgentAccessService.granterReaches` in `S/user/agentAccess/domain/agentAccess.service.ts`; the refusal is noted on the request through a hook the MCP layer gives the permission service
- [X] T050 [US4] Admin console note `[data-grant-ceiling-note]` "Abilities you tick here work only on agents you can see." in `admin/slices/user/assistantAccess/components/assistantAccess/AccountRow.vue` and `Advanced.vue`, shown when `useUserStore().isLimitedAdmin(auth.user)`

**Checkpoint**: `npx jest src/slices/user/assistantAccess src/slices/agent/agent/domain/agentPermission.service.spec.ts src/slices/mcp/assistantGrantReach.spec.ts src/slices/mcp/assistantGrantCaller.spec.ts src/slices/mcp/assistantGrant.spec.ts src/slices/agent/peer/domain/peer.service.spec.ts src/slices/user/agentAccess --maxWorkers=2`; `cd admin && bun test slices/user`.

---

## Phase 7: User Story 5 — Nobody but the Owner connects a tool-server account for someone else on the assistant (P2)

**Goal**: `start_mcp_oauth` refuses every non-Owner on the Ranch assistant and any `subject` not the caller's own; the runtime route accepts only the Owner's identity on the assistant; the state records who started it; the callback re-checks before the code exchange.

**Independent Test**: quickstart.md §3 Story 5, steps 1–6.

### Tests for User Story 5 (write first, run red)

- [X] T051 [P] [US5] Tool table in `S/mcpServer/oauth/mcpOauth.tool.spec.ts` (invert "lets an Admin start a connection for another user"; Admin on the assistant with own/Owner's/no subject → `owner_only`; other subject → `SUBJECT_NOT_YOURS`; own and agent-wide on an ordinary agent → URL; Owner anywhere → URL; the start records `startedById` / `startedVia: 'tool'`)
- [X] T052 [P] [US5] Service cases in `S/mcpServer/oauth/domain/mcpOauth.service.spec.ts`: `runtimeRefusal` (assistant: `admin` and a live Owner id pass, another id / none refused; other agents pass); callback refuses a state whose starter is demoted, disabled, gone, or whose rule no longer holds, before the exchange and without `secrets.set`; a `runtime` state on the assistant for a non-Owner subject refused

### Implementation for User Story 5

- [X] T053 [US5] `SUBJECT_NOT_YOURS`, `SIGNIN_NO_LONGER_ALLOWED`, `personRefusal(starterId, agentId, subject)`, `runtimeRefusal(agentId, subject)`; `start` stores `startedById` / `startedVia`; `handleCallback` re-checks after the TTL check and before discovery/exchange, in `S/mcpServer/oauth/domain/mcpOauth.service.ts` (inject `AgentAccessService`)
- [X] T054 [US5] `start_mcp_oauth` applies the table (non-Owner: `forChanges` reach whatever the subject, own-subject check), passes the starter; remove the unreachable sentence, in `S/mcpServer/oauth/mcpOauth.tool.ts`
- [X] T055 [US5] `POST mcp-servers/:serverId/oauth/start` answers 403 with the runtime refusal before starting, in `S/mcpServer/oauth/mcpOauth.controller.ts`

**Checkpoint**: `npx jest src/slices/mcpServer/oauth src/slices/mcp/narrowedLists.spec.ts src/slices/mcp/toolReach.spec.ts --maxWorkers=2`.

---

## Phase 8: Polish & cross-cutting

**Purpose**: docs that state the old rules, generated code, consoles, e2e, visual check, the full gate.

- [X] T056 [P] RANCH-8 amendment to the CLEAN-254 text ("works on every agent the person reaches, whoever ticked it") in `specs/034-rancher-access/spec.md` and `specs/032-agent-user-access/contracts/acting-party.md`
- [X] T057 [P] `docs/agent-tools.md`: the grant's granter clause, the workspace-files part of "Secrets" and the census section, `subject` in the review checklist; `docs/guides/auth.md`: accepted chat credential kinds and purpose `typ`s; the comment block above `canManage` and `CLEAN-254` comments in `S/mcp/tooling.ts`
- [X] T058 Constitution/doc consistency: re-read `.specify/memory/constitution.md` against the change (no amendment expected) and say so in the PR notes
- [X] T059 `cd api && bun run build && bun run generate:swagger`; `cd admin && bun run build:api`; `cd app && bun run build:api` (expected: no DTO change)
- [X] T060 `cd admin && npx nuxt typecheck`, then `cd app && npx nuxt typecheck` (one at a time)
- [X] T061 Root: `bun run locale:check`, `bun run i18n:check`, `bun run test:scripts`; eslint on the changed api files only
- [X] T062 Local stack: migrate `ranch-local`, API on 3333 (`node dist/main`), fake runtime on 3397, admin on 3001, app on 3002 (`APP_URL=http://localhost:3002`); `node specs/032-agent-user-access/e2e/all.mjs --skip assistant` passes as before (SC-006)
- [X] T063 [P] e2e `specs/032-agent-user-access/e2e/audit-accounts.mjs` (US1: route + `create_user` + password refusal + widening refusal)
- [X] T064 [P] e2e `specs/032-agent-user-access/e2e/audit-chat-credentials.mjs` (US2: every purpose token on transcript GET/DELETE, archive, message, `/ws/client`; console still works; disabled account refused and its socket closed)
- [X] T065 [P] e2e `specs/032-agent-user-access/e2e/audit-files.mjs` (US3: every spelling refused on read, write, delete and open link for the limited Admin and the Owner, on bravo and on the assistant, through the routes and the file tools). The local stack has no S3 bucket: no marker can be planted, so the `files` canary class of `leak-sweep.lib.mjs` is not added here; list, export and import are pinned by the API specs instead 
- [X] T066 [P] e2e `specs/032-agent-user-access/e2e/audit-grants.mjs` (US4: fake-runtime tool calls with a limited Admin's grant)
- [X] T067 [P] e2e `specs/032-agent-user-access/e2e/audit-signin.mjs` (US5: tool and runtime starts, callback re-check)
- [X] T068 Register the five scripts in `specs/032-agent-user-access/e2e/all.mjs` and run them
- [X] T069 Visual check with playwright-core (`C:/Users/maxim/pw`): `/users/create` as the limited Admin and as the Owner, and the assistant-access editor note, at 390×844 and 1440×900; console errors and failed requests checked; screenshots in the session scratchpad only
- [X] T070 Full gate, once: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest --maxWorkers=2`; `cd admin && bun test slices/user`
- [X] T071 Stop every server started for this work; commit in logical Conventional Commits with `RANCH-8`, files staged by path

---

## Dependencies & Execution Order

- Setup (Phase 1) → Foundational (Phase 2) → stories.
- US1 and US2 depend only on Phase 2 (US1 adds `withholdFor` to the assistant slice; US2 reuses `liveAccount`).
- US3 is independent of the others.
- US4 needs the `grantedById` column (T003/T005); US5 needs the `McpOauthState` columns (T004/T005).
- US2's `accountDisabled` (T029) touches the same user controller/tool as US1: done after T016/T017.
- Polish after all stories; T070 is the only full suite run.

### Within each story

- Specs first, run red once, then the code; the checkpoint runs only the named specs.

## Parallel opportunities

- T007–T010, T020–T024, T030–T036, T043–T045, T051–T052 are spec files of their own.
- T056/T057 docs; T063–T067 e2e scripts.

## Implementation strategy

1. Phase 1–2, then US1 (MVP: the only high-severity finding) and US2 (P1).
2. US3, US4, US5 in turn, each with its checkpoint.
3. Polish: docs, generated SDKs, typecheck, e2e and visual check, the full gate once.
