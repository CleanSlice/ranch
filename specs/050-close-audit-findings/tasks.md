---

description: "Task list: close the confirmed findings of the security audit"
---

# Tasks: Close the confirmed findings of the security audit

**Input**: Design documents from `specs/050-close-audit-findings/`

**Prerequisites**: plan.md, spec.md, research.md and the six files under `research/`, data-model.md, contracts/, quickstart.md

**Tests**: included. FR-056 asks for a check that fails before each fix and passes after, so every finding starts with its failing check.

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path or slice>` (or `--changedSince=origin/main`), `cd admin && bun test slices/<slice>`, `cd app && bun test slices/<slice>`. The whole suite appears once per pull request, in its gate task; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Organization**: Tasks are grouped by user story, as the spec is. Delivery is by pull request (plan.md, Delivery), and four pull requests carry findings of more than one story, so every task also names its pull request as `PR n`. An implementer takes one pull request: the table "Tasks by pull request" at the end lists its tasks.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1 … US12)
- **PR n**: the pull request of plan.md that carries the task
- **A n / K n**: the finding; its sites, fix and test are in the research file named in the phase header, under the heading of that finding

## Path Conventions

`api/src/slices/<slice>/…` for the API, `admin/slices/<slice>/…` and `app/slices/<slice>/…` for the consoles, `extension/` for the browser extension, `k8s/`, `terraform/`, `Makefile` for recipes. Line numbers in research are a snapshot of `main` at `790a023d`: re-locate by symbol.

## Rules every task inherits

- The failing check is written and seen to fail before the fix (quickstart.md, Per pull request).
- A rule holds the same on the route and on the tool, because it sits in the service both call (FR-054).
- A refusal says what was refused in words a person can act on and reveals nothing they could not see (FR-055).
- A slice that exists in both consoles is changed in both, or the pull request says why the twin needed nothing (FR-057).
- No real name in code, tests, fixtures, commit or pull request: hosts under `example.com`, made-up names.
- Never `bun run lint` (it rewrites the tree) and never `bun run test` beside a running API: `npx eslint --quiet <touched files>`, and jest directly.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: a worktree per pull request in which the gates mean something

- [X] T001 For each pull request, cut a branch `fix/RANCH-79-<slug>` from current `origin/main` in its own worktree and run the prerequisites of `specs/050-close-audit-findings/quickstart.md` (`api/.env`, `cd api && bun run generate`, `npx nuxt prepare` in `admin` and `app`)
- [X] T002 Before the first edit of a pull request, re-locate every site of its findings by symbol on that branch and note in the pull request any site that moved or closed since `790a023d` (index of findings: `specs/050-close-audit-findings/research.md`, Where the detail is)
- [X] T003 [P] Confirm the order of the three shared files before parallel work starts: `api/src/slices/mcp/tooling.ts` (PR 2 before PR 7), `api/src/main.ts` (PR 1 before PR 4, and PR 4 after RANCH-44), `api/src/slices/setting/domain/ownerOnlySettings.ts` (PR 5 before PR 10)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: the two pieces that later pull requests import. They ship inside PR 1.

**⚠️ CRITICAL**: PR 10 and PR 12 import the predicate; PR 5, 6, 10, 12 and 13 add lines to the start report. PR 5 and PR 6 can be written beside PR 1 and take their report line after rebasing onto it.

- [X] T004 [P] PR 1: failing spec `api/src/slices/setup/releasedBuild.spec.ts`: true for any baked `RANCH_VERSION` (the value `dev` included), false when absent or blank (research.md R1)
- [X] T005 PR 1: add `isReleasedBuild(env)` in `api/src/slices/setup/releasedBuild.ts` and make `isLocalInstall` in `api/src/slices/rancher/domain/localInstall.ts` its inverse, keeping its spec green
- [X] T006 [P] PR 1: failing spec `api/src/slices/setup/startChecks/startReport.spec.ts`: a contributor adds lines by kind and name, never a value; the report is logged once at start and readable by the Owner (contracts/start-rules.md, Start report)
- [X] T007 PR 1: add the start report collector in `api/src/slices/setup/startChecks/startReport.service.ts` and register it in the `setup` module, with an Owner-only read

**Checkpoint**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/setup src/slices/rancher/domain` is green

---

## Phase 3: User Story 1 - An installation cannot run on a signing secret that anyone can read (Priority: P1) 🎯 MVP

**Goal**: a released build refuses to start without a private signing secret, and every token door names its algorithm (A1, K4). Research: `research/auth-tools-sessions.md`. Pull request: PR 1.

**Independent Test**: start a released build with the secret missing, empty and set to each printed value; present tokens naming another signing method at each door.

### Tests for User Story 1 ⚠️

- [X] T008 [P] [US1] PR 1, A1: failing spec `api/src/slices/setup/startChecks/signingSecret.spec.ts`: table of environments; a released build with a missing, blank, short or printed `JWT_SECRET` throws and the message names the setting; a run from source returns the development value with one warning
- [X] T009 [P] [US1] PR 1, A1 and K4: failing source-scan spec `api/src/slices/user/auth/ranchJwtOptions.scan.spec.ts`, modelled on `api/src/slices/user/auth/guards/publicRoutes.spec.ts`: every `JwtModule.register*` under `api/src` goes through `ranchJwtOptions`, and the printed literal appears in exactly one file
- [X] T010 [P] [US1] PR 1, K4: failing spec `api/src/slices/user/auth/ranchJwtOptions.spec.ts`: a token with `alg: none` and a token signed with another algorithm are refused by a service built from the helper's options

### Implementation for User Story 1

- [X] T011 [US1] PR 1, A1: add `resolveSigningSecret(env)` with the list of printed values and the reason beside it in `api/src/slices/setup/startChecks/signingSecret.ts`
- [X] T012 [US1] PR 1, A1 and K4: add `ranchJwtOptions(config, signOptions?)` in `api/src/slices/user/auth/ranchJwtOptions.ts`: resolved secret, signing algorithm, `verifyOptions.algorithms` with that one algorithm
- [X] T013 [US1] PR 1: route the five registrations through the helper, each keeping its own expiry: `api/src/slices/user/auth/auth.module.ts`, `api/src/slices/agent/file/file.module.ts`, `api/src/slices/bridle/bridle.module.ts`, `api/src/slices/browser/browser.module.ts`, `api/src/slices/integration/integration.module.ts`
- [X] T014 [US1] PR 1, K4: walk the verify, decode and sign sites listed in `research/auth-tools-sessions.md` (Token checks: every verify, decode and sign site) and remove any option that would widen the algorithm at the call
- [X] T015 [US1] PR 1, A1: call `resolveSigningSecret(process.env)` as the first line of `bootstrap()` in `api/src/main.ts`, exit non-zero with the one-line message, and remove the old warning there
- [X] T016 [P] [US1] PR 1, FR-004: `Makefile` target `k8s-secrets` writes a generated `JWT_SECRET` when the secret holds none and keeps the one it holds
- [X] T017 [P] [US1] PR 1, FR-004: a `validation` block on `jwt_secret` in `terraform/modules/apps/main.tf` (minimum length, not the placeholder) and an empty value with a comment in the environment's `terraform.tfvars.example`
- [X] T018 [P] [US1] PR 1, FR-004: quick install: `scripts/ensure-env.mjs` writes a generated secret when it creates the env file; `api/docker-compose.yml` and `api/.env.example` carry the development value for a run from source only
- [X] T019 [P] [US1] PR 1: the one command that creates `ranch-secrets` with a generated value in `docs/guides/deploy.md`, and in `docs/operations/secret-rotation.md` the paragraph that a new signing secret ends every token, the agents' included, so agents are restarted after the API
- [X] T020 [US1] PR 1: check that swagger generation and both console image builds still boot the module graph with no secret and no `RANCH_VERSION` (`cd api && bun run build && bun run generate:swagger`)
- [X] T021 [US1] PR 1 gate: whole `api` suite once, `bun run test:scripts`, version bump in `package.json`, pull request into `main` whose description carries release note point 1 of `contracts/start-rules.md`

**Checkpoint**: `npx jest src/slices/setup src/slices/user/auth` green; a locally built image started without `JWT_SECRET` exits with the one line

---

## Phase 4: User Story 2 - A tool call carries only what the tool declares (Priority: P1)

**Goal**: the dispatcher parses arguments with the tool's own schema (A2, research.md D2). Research: `research/auth-tools-sessions.md`. Pull request: PR 2.

**Independent Test**: call every registered tool with one undeclared argument and with one declared argument of the wrong type; compare the stored record before and after.

### Tests for User Story 2 ⚠️

- [X] T022 [P] [US2] PR 2, A2: failing cases in `api/src/slices/mcp/services/handlers/mcp-tools.handler.spec.ts`: an undeclared key never reaches the tool method, a wrong type is refused as a tool error, a missing `confirm` answers today's "ask the person" sentence
- [X] T023 [P] [US2] PR 2, A2: failing walk spec `api/src/slices/mcp/tool-arguments.spec.ts`, modelled on `api/src/slices/mcp/tool-metadata.spec.ts`: for each of the registered tools, an undeclared argument is dropped and a wrong-typed declared one refuses

### Implementation for User Story 2

- [X] T024 [US2] PR 2, A2: parse `request.params.arguments` with the tool's schema in `api/src/slices/mcp/services/handlers/mcp-tools.handler.ts` (undeclared keys dropped, wrong shape refused, the `confirm` sentence said by the dispatcher) before the tool method is called
- [X] T025 [US2] PR 2, A2: fix, without weakening, the handler-driven specs that now meet real schemas: `api/src/slices/mcp/assistantBuiltFrom.spec.ts`, `assistantConversations.spec.ts`, `assistantGrantReach.spec.ts`, `narrowedLists.spec.ts`, `assistantBuild.di.spec.ts`, `assistantGrant.di.spec.ts` in the same folder, and `api/src/slices/agent/toolCatalog/toolListingRecorder.di.spec.ts`
- [X] T026 [US2] PR 2: add the dispatcher rule to the checklist in `docs/agent-tools.md` (a tool receives only what its schema declares)
- [X] T027 [US2] PR 2 gate: whole `api` suite once, version bump in `package.json`, pull request into `main`

**Checkpoint**: `npx jest src/slices/mcp src/slices/agent/toolCatalog` green

---

## Phase 5: User Story 3 - Uploaded content never runs as a console page (Priority: P1)

**Goal**: one rule for bytes sent to a browser; attachments served only when they are uploads (A3, A9, research.md D7). Research: `research/content-assistant.md`. Pull request: PR 3.

**Independent Test**: add an HTML and an SVG source carrying script, write a file among an agent's attachments through the workspace, open each as the Owner: nothing runs, nothing is sent.

### Tests for User Story 3 ⚠️

- [X] T028 [P] [US3] PR 3, D7: failing spec `api/src/slices/setup/browserContent/browserContent.spec.ts`: a type off the safe list is sent as a download, `nosniff`, the sandbox policy and `private, no-store` are always set, the type is never guessed
- [X] T029 [P] [US3] PR 3, D7: failing census spec `api/src/slices/setup/browserContent/browserContent.census.spec.ts`: every handler under `api/src` that takes the raw response and writes stored bytes goes through the helper (routes table in `research/content-assistant.md`, Shared helpers)
- [X] T030 [P] [US3] PR 3, A3: failing spec `api/src/slices/reins/source/source.content.spec.ts`: an HTML and an SVG source answer as a download with the headers above
- [X] T031 [P] [US3] PR 3, A9: failing cases in `api/src/slices/bridle/data/attachment.gateway.spec.ts` (an id that is not a UUID, and an object without the upload's metadata, are not found) and in `api/src/slices/bridle/bridle.controller.spec.ts` (the route sends through the shared rule)
- [X] T032 [P] [US3] PR 3, A9: failing case in `api/src/slices/agent/file/domain/transcriptReader.service.spec.ts`: an attachment id that is not a UUID is dropped from a transcript

### Implementation for User Story 3

- [X] T033 [US3] PR 3, D7: add `sendStoredContent` with the safe type list, file name cleaning and headers in `api/src/slices/setup/browserContent/browserContent.ts`, moving `INLINE_SAFE_TYPES` and `sanitizeFilename` out of `api/src/slices/bridle/bridle.controller.ts`, `contentTypeForBrowser` out of `api/src/slices/bridle/domain/sourceAccess.service.ts` and `contentDisposition` out of `api/src/slices/reins/source/source.controller.ts`
- [X] T034 [US3] PR 3, A3: `content()` in `api/src/slices/reins/source/source.controller.ts` sends through the helper
- [X] T035 [US3] PR 3, A9: `fetch()` in `api/src/slices/bridle/data/attachment.gateway.ts` accepts only a UUID id whose object carries the upload's metadata; `downloadAttachment` in `api/src/slices/bridle/bridle.controller.ts` sends through the helper; `sanitizeAttachments` in `api/src/slices/agent/file/domain/transcriptReader.service.ts` keeps UUID ids only
- [X] T036 [US3] PR 3, A9: an agent export leaves `data/attachments/` out (`api/src/slices/agent/file/domain/workspaceArchive.service.ts`), with a case in its spec
- [X] T037 [US3] PR 3, D7: move every other route of the census table through the helper, or record in the census why a route is exempt (`api/src/slices/setup/browserContent/browserContent.census.spec.ts`)
- [X] T038 [P] [US3] PR 3, A3: admin preview: an explicit list of viewable types, a sandboxed frame and no "open in a tab" for other types in `admin/slices/reins/components/knowledge/sources/PreviewSheet.vue` and `admin/slices/reins/stores/knowledge.ts`, with a `bun test` case for the type list
- [X] T039 [P] [US3] PR 3, A9: the same list of viewable types in both consoles as `admin/slices/bridle/utils/viewableTypes.ts` and `app/slices/bridle/utils/viewableTypes.ts` (byte for byte), used by `admin/slices/bridle/components/bridle/Message.vue`, `admin/slices/bridle/stores/bridle.ts` (`_hydrateAttachments`) and `app/slices/bridle/components/bridle/chat/AttachmentList.vue`; other types get `download`
- [X] T040 [US3] PR 3: browser check at 390 px and 1440 px of the knowledge preview in admin and of a chat with an image and a file attachment in both consoles; console and network clean; screenshots outside the repository
- [X] T041 [US3] PR 3 gate: whole `api` suite once, `bun test slices/reins slices/bridle` in admin and `bun test slices/bridle` in app, `npx nuxt typecheck` in both, version bump in `package.json`, pull request into `main` naming both consoles

**Checkpoint**: `npx jest src/slices/setup/browserContent src/slices/reins/source src/slices/bridle src/slices/agent/file/domain` green

---

## Phase 6: User Story 4 - The assistant runs only on what the Owner approved (Priority: P2)

**Goal**: template ids cannot nest (A18, PR 6); standing is read from the agent's row, promotion is one accepted act, indirect routes enter the approved scope, pooled search is filtered (A13, A5, A4, A14, PR 7). Research: `research/content-assistant.md`. PR 7 follows PR 2 (shared `mcp/tooling.ts`) and PR 6.

**Independent Test**: as an Admin change a live setting, a base the assistant is not attached to and an agent's files; as the Owner promote that agent and demote it; at each step ask the assistant what it runs on and use the demoted agent's old credential.

### Tests for User Story 4 ⚠️

- [X] T042 [P] [US4] PR 6, A18: failing cases in `api/src/slices/agent/templateInstall/data/manifest.gateway.spec.ts` (an id with a separator, a leading dot or more than 64 characters is refused) and in `api/src/slices/agent/templateFile/data/templateFile.gateway.spec.ts` (no storage key is built from such an id)
- [X] T043 [P] [US4] PR 7, A13: rewrite `api/src/slices/mcp/effectiveCaller.spec.ts` to the new rule, failing first: a token that says Owner for an agent whose row is not the assistant gets an ordinary agent's standing; a deleted agent gets none
- [X] T044 [P] [US4] PR 7, A5: failing cases in `api/src/slices/mcp/assistantBuiltFrom.spec.ts` and `api/src/slices/agent/assistantBuild/guards/assistantBuildRoutes.spec.ts`: promotion without the current fingerprint is refused on the route and on `set_agent_admin`; with it, the flag, the ingredients becoming the Owner's and the redeploy follow in that order; `set_agent_admin` asks for `confirm`
- [X] T045 [P] [US4] PR 7, A4: failing cases in `api/src/slices/agent/assistantBuild/domain/assistantSettings.spec.ts`: sign-in completion, an evaluation rerun and a conversation read by id, each for the assistant, read approved values and not live ones
- [X] T046 [P] [US4] PR 7, A14: failing cases in `api/src/slices/reins/knowledge/knowledge.isolation.spec.ts` and `api/src/slices/reins/knowledge/knowledge.tool.spec.ts`: a passage or a fact of a pooled base that was not asked is not returned, by `retrieveContext`, by `query()` and by the graph reads

### Implementation for User Story 4

- [X] T047 [US4] PR 6, A18: one `isTemplateId` rule (letters, digits, `-`, `_`, `.`; no leading dot; 64 at most, with the reason for the length) in `api/src/slices/agent/template/domain/templateId.ts`, applied where an id is accepted (`api/src/slices/agent/templateInstall/data/manifest.gateway.ts`) and where a key is built (`api/src/slices/agent/templateFile/data/templateFile.gateway.ts` `prefix()`, `api/src/slices/agent/file/data/file.gateway.ts` `seedFromTemplate` and `resyncFromTemplate`, `api/src/slices/agent/template/data/template.gateway.ts` `delete`)
- [X] T048 [US4] PR 6, A18: after rebasing onto PR 1, list stored templates whose id fails the rule in the start report (`api/src/slices/agent/template/` contributor to `api/src/slices/setup/startChecks/startReport.service.ts`); rows are not rewritten
- [X] T049 [US4] PR 7, A13: `tokenLevel` in `api/src/slices/mcp/tooling.ts` reads the standing from the calling agent's current row, once per call, through `callRequestFor` in `api/src/slices/mcp/services/handlers/mcp-tools.handler.ts`; a missing row has no standing
- [X] T050 [US4] PR 7, A13: say what deletion really does in `admin/slices/agent/agent/components/agent/overview/DangerCard.vue` and the two other texts named in the research section, and add the deleted-agent case to `api/src/slices/user/auth/guards/agentRoutes.spec.ts` and `api/src/slices/bridle/domain/chatIdentity.spec.ts`
- [X] T051 [US4] PR 7, A5: "what would this candidate be built from" with a fingerprint in `api/src/slices/agent/assistantBuild/domain/assistantBuild.service.ts` (templates, skills, tool servers, model credential, knowledge, workspace files, secret names, channels)
- [X] T052 [US4] PR 7, A5: one promotion method in the agent service used by `promoteAdmin` and the create-as-assistant path in `api/src/slices/agent/agent/agent.controller.ts`, by `api/src/slices/rancher/rancher.service.ts` and by `set_agent_admin` and `create_agent` in `api/src/slices/rancher/rancher.tool.ts`; the tool gains `confirm` and its metadata
- [X] T053 [US4] PR 7, A5: the acceptance dialog that shows what the agent is built from and sends the fingerprint, in `admin/slices/agent/agent/components/agent/overview/AdvancedCard.vue`; regenerate the admin SDK (`cd api && bun run build && bun run generate:swagger`, `cd admin && bun run build:api`); the pull request says the app console offers no promotion
- [X] T054 [US4] PR 7, A4: the handlers that learn the agent from another record enter the approved scope through `servingAgentId`: `api/src/slices/mcpServer/oauth/domain/mcpOauth.service.ts` (`handleCallback`), `api/src/slices/paddock/evaluation/domain/evaluation.service.ts` and `api/src/slices/paddock/evaluation/data/paddockReport.gateway.ts`, and the chat reads by conversation id in `api/src/slices/chat/chat.controller.ts`, `api/src/slices/chat/myChat.controller.ts`, `api/src/slices/chat/chat.tool.ts` and the three chat services named in the research section
- [X] T055 [US4] PR 7, A14: filter pooled answers by the sources of the asked base in `api/src/slices/reins/knowledge/domain/knowledge.service.ts` (`retrieveContext`, `query`, facts from relations) and in `api/src/slices/reins/knowledge/knowledge.tool.ts`; the graph routes of `api/src/slices/reins/knowledge/knowledge.controller.ts` and `list_knowledge_graph_labels` in `api/src/slices/reins/knowledge/knowledgeAdmin.tool.ts` follow; the same-file-name residual is written in `docs/` beside the knowledge guide
- [X] T056 [US4] PR 7: browser check at 390 px and 1440 px of the promotion dialog in admin
- [X] T057 [US4] PR 7 gate: whole `api` suite once, `bun test slices/agent` and `npx nuxt typecheck` in admin, version bump in `package.json`, pull request into `main`

**Checkpoint**: `npx jest src/slices/mcp src/slices/agent/assistantBuild src/slices/agent/template src/slices/agent/templateInstall src/slices/agent/templateFile src/slices/reins/knowledge` green

---

## Phase 7: User Story 5 - An Admin's ceiling holds on every door (Priority: P2)

**Goal**: keys, self-registration, transcripts, deleted agents and both ceilings obey the issuer's reach (A19, A20, A21, A26, A40, A41). Research: `research/ceiling-knowledge.md`. Pull request: PR 5, which also carries A16 of story 10.

**Independent Test**: as an Admin limited to agent A, try each door and check what the resulting key, account or view reaches.

### Tests for User Story 5 ⚠️

- [X] T058 [P] [US5] PR 5, A19: failing cases in `api/src/slices/user/apiKey/apiKey.tool.spec.ts` and `api/src/slices/user/apiKey/apiKey.controller.spec.ts`: an account with access lists is refused a key and told who can issue one; the chat-administrator scopes go to the Owner only; a key issued by the assistant counts as the Owner's
- [X] T059 [P] [US5] PR 5, A20 and A16: failing table-driven spec `api/src/slices/setting/domain/ownerOnlySettings.spec.ts` over the route and both settings tools (`api/src/slices/setting/setting.controller.ts`, `api/src/slices/setting/setting.tool.ts`, `api/src/slices/rancher/rancher.tool.ts`): an Admin is refused self-registration and each of the nine destination keys of research.md D14
- [X] T060 [P] [US5] PR 5, A21: failing cases in `api/src/slices/agent/file/file.tool.spec.ts` and `api/src/slices/mcp/assistantGrantReach.spec.ts`: a transcript path is neither listed nor read for a person who manages only by a granted ability
- [X] T061 [P] [US5] PR 5, A26: failing cases in `api/src/slices/stats/domain/installationStats.service.spec.ts` (the pinned expectation flips, with the reason written in the test), `api/src/slices/stats/domain/personalStats.service.spec.ts`, `api/src/slices/usage/usage.tool.spec.ts` and `api/src/slices/agent/event/agentEvent.tool.spec.ts`: an account with lists on record sees no deleted agent
- [X] T062 [P] [US5] PR 5, A40: failing cases in `api/src/slices/user/agentAccess/domain/agentAccess.ceiling.spec.ts`, leaving its pinned case as it is, and in `agentAccess.created.spec.ts` beside it: a limited editor cannot take an account from limited to unlimited
- [X] T063 [P] [US5] PR 5, A41: failing cases in `api/src/slices/user/assistantAccess/domain/assistantAccess.service.spec.ts` and `api/src/slices/user/user.ceiling.spec.ts`: the ceiling judges the state that would result (switch, abilities, reset), not names

### Implementation for User Story 5

- [X] T064 [US5] PR 5, A19: the issuer rule in the `ApiKeyService` of `api/src/slices/user/apiKey/`, built on `liveAccount` and the issuer's reach, used by the key route in `api/src/slices/user/auth/auth.controller.ts` and by the key tools; existing keys untouched
- [X] T065 [US5] PR 5, A19: after rebasing onto PR 1, list in the start report the keys with administrator scopes that the Owner did not issue (`api/src/slices/user/apiKey/` contributor to `api/src/slices/setup/startChecks/startReport.service.ts`)
- [X] T066 [US5] PR 5, A20: add self-registration to `api/src/slices/setting/domain/ownerOnlySettings.ts` with its reason and code
- [X] T067 [US5] PR 5, A21: `isTranscriptPath` beside `isSecretStorePath` in `api/src/slices/agent/file/domain/importPath.ts`, built from `RUNTIME_OWNED_PREFIXES`, applied in the list and read of `api/src/slices/agent/file/file.tool.ts` for `managesByGrantOnly`
- [X] T068 [US5] PR 5, A26: the "has lists on record" flag with `existingOnly` in `api/src/slices/user/agentAccess/domain/agentAccess.types.ts` and `recordsReach` in the access service, then every reader of the research section: `api/src/slices/stats/domain/installationStats.service.ts`, `api/src/slices/stats/domain/personalStats.service.ts`, `api/src/slices/stats/stats.tool.ts`, `api/src/slices/usage/usage.controller.ts`, `api/src/slices/usage/usage.tool.ts`, `api/src/slices/llm/llm.tool.ts`, `api/src/slices/agent/event/data/agentEvent.gateway.ts`, `api/src/slices/agent/peer/domain/peerAccess.ts`, `api/src/slices/chat/chat.controller.ts`
- [X] T069 [US5] PR 5, A40: `AgentReach.closed` in `api/src/slices/user/agentAccess/domain/agentAccess.types.ts` and the refusal of limited-to-unlimited by a limited editor in `api/src/slices/user/agentAccess/domain/agentAccess.service.ts`
- [X] T070 [US5] PR 5, A41: the resulting-state check in `api/src/slices/user/assistantAccess/domain/assistantAccess.service.ts`, with `reachesBeyond` wired the reverse way in `AssistantAccessWiring`; the route `api/src/slices/user/assistantAccess/assistantAccess.controller.ts` and the tool beside it share it
- [X] T071 [US5] PR 5: show the Owner-only state of the newly protected settings, and the key refusal as received, in `admin/slices/setting/` and the key page of `admin/slices/user/`; browser check at 390 px and 1440 px as a limited Admin
- [X] T072 [US5] PR 5 gate (with the A16 task of story 10): whole `api` suite once, `bun test slices/setting slices/user` and `npx nuxt typecheck` in admin, the app `user` twin checked and named, version bump in `package.json`, pull request into `main` carrying release note point 5

**Checkpoint**: `npx jest src/slices/user src/slices/setting src/slices/stats src/slices/usage src/slices/agent/event src/slices/agent/file` green

---

## Phase 8: User Story 6 - A conversation is read only by its own party (Priority: P2)

**Goal**: a share conversation opens to its visitor or a managing console session; counts go to managers; a proposal's outcome goes to its channel (A6, A30, A33, PR 8); a visitor is proven by a proof, not by the visible name (A39, PR 9). Research: `research/conversations-credentials.md`.

**Independent Test**: open a share conversation as a visitor, then try to read it with another agent's service credential, an embed token and its visible id alone; watch a second visitor's socket while the first receives a file-change proposal.

### Tests for User Story 6 ⚠️

- [X] T073 [P] [US6] PR 8, A6: failing cases in `api/src/slices/bridle/bridle.controller.spec.ts`, `api/src/slices/bridle/domain/attachment.service.spec.ts` and `api/src/slices/bridle/guards/bridleChatAuth.guard.spec.ts`: another agent's token, an embed token and a console session that does not manage the agent are refused the transcript and the attachments of a share conversation
- [X] T074 [P] [US6] PR 8, A30: failing cases in `api/src/slices/bridle/bridle.controller.spec.ts` and `api/src/slices/agent/limit/limitPrivacy.spec.ts`: connection counts are absent for anyone who does not manage the agent
- [X] T075 [P] [US6] PR 8, A33: failing cases in `api/src/slices/agent/file/domain/fileProposal.service.spec.ts` and `api/src/slices/bridle/data/bridle.gateway.spec.ts`: a proposal's outcome reaches the channel recorded on it and no other conversation of the agent
- [X] T076 [P] [US6] PR 9, A39: failing cases in `api/src/slices/agent/shareLink/domain/shareLink.service.spec.ts`: the visible name alone is not proof; a legacy id is accepted once and answered with a proof; the same id after 30 days from the release is refused

### Implementation for User Story 6

- [X] T077 [US6] PR 8, A6: one private "console session that manages this agent" check on `api/src/slices/bridle/bridle.controller.ts` (through `ConsoleReachService.manages`), used by the transcript route, the attachment routes (`api/src/slices/bridle/domain/attachment.service.ts`) and `api/src/slices/bridle/guards/bridleChatAuth.guard.ts`
- [X] T078 [US6] PR 8, A30: drop the counts from `api/src/slices/bridle/dtos/bridleHealth.dto.ts` and `api/src/slices/bridle/domain/bridle.types.ts` for non-managers, using the same check
- [X] T079 [US6] PR 8, A33: send a proposal's outcome to its recorded channel in `api/src/slices/bridle/domain/bridle.gateway.ts` and `api/src/slices/bridle/data/bridle.gateway.ts`
- [X] T080 [US6] PR 9, A39: the share visitor table of data-model.md in `api/src/slices/agent/shareLink/shareLink.prisma`, with its migration (`cd api && bun run generate`)
- [X] T081 [US6] PR 9, A39: issue and check the proof in `api/src/slices/agent/shareLink/domain/shareLink.service.ts` and `shareLink.types.ts` beside it, with the 30-day legacy door and its reason next to the number; the proof replaces the name as proof in `api/src/slices/bridle/domain/chatIdentity.ts`, `api/src/slices/bridle/guards/bridleChatAuth.guard.ts` and `api/src/slices/bridle/handlers/bridleClientWs.handler.ts`
- [X] T082 [US6] PR 9, A39: the app keeps and presents the proof: `app/slices/share/composables/useShareVisitorId.ts`, `app/slices/share/components/share/page/Provider.vue`, `app/slices/bridle/utils/storageKeys.ts`, `app/slices/bridle/data/bridle.gateway.ts`, `app/slices/bridle/stores/bridle.ts`; the returning-visitor message goes into the slice's `en.json` and through `bun run i18n:sync`
- [X] T083 [US6] PR 9: check `admin/slices/share/` and `admin/slices/chat/utils/chatList.ts` and say in the pull request why the admin twin needs nothing; browser check of the share page at 390 px and 1440 px, new visitor and returning legacy visitor
- [X] T084 [US6] PR 9 gate: whole `api` suite once, `bun test slices/share slices/bridle`, `bun run locale:check` and `npx nuxt typecheck` in app, version bump in `package.json`, pull request into `main` naming the 30 days

**Checkpoint**: `npx jest src/slices/bridle src/slices/agent/shareLink src/slices/agent/file/domain` green

---

## Phase 9: User Story 7 - A credential works only for the party it was issued to (Priority: P2)

**Goal**: lookups use live operators' connections, a person's secret name is theirs, the pool's control address goes to the agent alone (A34, A23, A11, PR 8); the agent's own token is accepted on every hub-key surface and one session holds the display (A8 step A, A10, PR 13). Research: `research/conversations-credentials.md`, contract `contracts/runtime-hub.md`.

**Independent Test**: with one agent's runtime credentials call the service routes naming a second agent; write a connection under another person's name; as a User ask the tools for a browser session and read the answer; open two browser sessions and follow the first view link.

### Tests for User Story 7 ⚠️

- [X] T085 [P] [US7] PR 8, A34: failing cases in `api/src/slices/integration/domain/integration.service.spec.ts` and `api/src/slices/integration/integration.tool.spec.ts`: a row of a deleted, disabled or non-operator account is never used for a lookup
- [X] T086 [P] [US7] PR 8, A23: failing cases in `api/src/slices/agent/secret/secret.tool.spec.ts` and `api/src/slices/agent/secret/secret.controller.spec.ts`: a secret name that belongs to another person is refused on all six writing sites
- [X] T087 [P] [US7] PR 8, A11: failing cases in `api/src/slices/browser/browser.tool.spec.ts`, `api/src/slices/browser/browser.controller.spec.ts`, `api/src/slices/browser/data/browser.gateway.spec.ts` and a pin in `api/src/slices/mcp/tool-secrets.spec.ts`: the control address is returned to the agent's own token and to nobody else
- [X] T088 [P] [US7] PR 13, A8: failing spec `api/src/slices/bridle/guards/agentService.guard.spec.ts` and cases in `api/src/slices/bridle/handlers/bridleAgentWs.handler.spec.ts` and `api/src/slices/usage/usage.controller.spec.ts`: with the agent's token present the agent is the token's subject and a request naming another agent is refused; with the key alone the call works and a warning names the agent
- [X] T089 [P] [US7] PR 13, A10: failing cases in `api/src/slices/browser/data/browser.gateway.spec.ts` and in `k8s/browser-pool-image/verify-vnc.mjs`: a view link is honoured only while its session is the one on the display; a second session waits

### Implementation for User Story 7

- [X] T090 [US7] PR 8, A34: one "usable owner of an integration row" helper (`liveAccount` and at least Admin) in `api/src/slices/integration/domain/`, used by `api/src/slices/integration/integration.tool.ts`, `integration.controller.ts`, `integration.extension.controller.ts` and the service
- [X] T091 [US7] PR 8, A23: `personalSecretRefusal` on top of `parseMcpOauthSecretKey`, applied in `api/src/slices/agent/secret/secret.controller.ts`, `api/src/slices/agent/secret/secret.tool.ts` and the other writing sites of the research section
- [X] T092 [US7] PR 8, A11: remove the control address from what people and tools receive in `api/src/slices/browser/browser.tool.ts`, `api/src/slices/browser/browser.controller.ts` and `api/src/slices/browser/dtos/sessionResponse.dto.ts`; it stays on the agent-token door only
- [X] T093 [US7] PR 8: regenerate swagger and both console SDKs once for A30 and A11 (`cd api && bun run build && bun run generate:swagger`, `bun run build:api` in `admin` and `app`) and fix what the consoles read from the removed fields
- [X] T094 [US7] PR 8 gate (with the A6, A30, A33 tasks of story 6): whole `api` suite once, `npx nuxt typecheck` in both consoles, version bump in `package.json`, pull request into `main` carrying release note point 4 (rotate the pool token)
- [X] T095 [US7] PR 13, A8 step A: one agent service check shared by a REST guard `api/src/slices/bridle/guards/agentService.guard.ts` and the socket handshake in `api/src/slices/bridle/handlers/bridleAgentWs.handler.ts`, built on `callerAgentId`; the token is preferred, the key alone still passes
- [X] T096 [US7] PR 13, A8 step A: put the guard on every hub-key surface of the research section: `api/src/slices/bridle/guards/bridleApiKey.guard.ts` users, `api/src/slices/browser/browser.internal.controller.ts`, `api/src/slices/integration/integration.internal.controller.ts`, `api/src/slices/mcpServer/oauth/mcpOauth.controller.ts`, `api/src/slices/usage/usage.controller.ts`; a person is taken only from an acting token, accepting either id form for existing browser profiles
- [X] T097 [US7] PR 13, A8 step A: the key-only warning naming the agent, as a start report line and a log line, and the route census specs updated: `api/src/slices/user/auth/guards/publicRoutes.spec.ts`, `routeRoles.spec.ts` and `agentRoutes.spec.ts` beside it, `api/src/slices/user/agentAccess/guards/agentScopedRoutes.spec.ts`, `api/scripts/audit-routes.mjs`
- [X] T098 [US7] PR 13, A10 interim: one session holds the display in `api/src/slices/browser/data/browser.gateway.ts`; the proxy honours a view link only for that session in `k8s/browser-pool-image/auth-proxy.mjs` and `k8s/browser-pool-image/start.sh`; `api/src/slices/browser/README.md` says the pool is a queue until it has a display per session
- [X] T099 [US7] PR 13: open a follow-up task for a display per session (the pool image redesign) and name it in the pull request
- [X] T100 [US7] PR 13 gate: whole `api` suite once, `bun run test:scripts`, version bump in `package.json`, pull request into `main` naming the runtime release it waits for

**Checkpoint**: `npx jest src/slices/integration src/slices/agent/secret src/slices/browser src/slices/bridle src/slices/usage src/slices/user/auth/guards` green

---

## Phase 10: User Story 8 - The API calls only the addresses it is meant to call (Priority: P2)

**Goal**: one check for every outside address, no certificate switch in a released build (A15, A24, A35, K7, K6, PR 10); a template install stays inside its archive (A17, PR 6). Research: `research/outside-addresses.md`. PR 10 follows PR 1 (the predicate) and PR 5 (`ownerOnlySettings.ts`).

**Independent Test**: save and trigger each kind of outside address with a file address, an internal one, an unencrypted one and a public encrypted one; install a template whose manifest points outside its archive.

### Tests for User Story 8 ⚠️

- [X] T101 [P] [US8] PR 10, D24: failing spec `api/src/slices/setup/outsideAddress/outsideAddress.spec.ts`: not https, credentials in the address, a private or failed resolution, and a redirect are each refused; a host on the internal list passes; a run from source may call the developer's machine over plain HTTP and a released build may not
- [X] T102 [P] [US8] PR 10, D24: failing source-scan spec `api/src/slices/setup/outsideAddress/outsideAddress.scan.spec.ts`: no bare `fetch` or http client call in the listed call sites of `research/outside-addresses.md`
- [X] T103 [P] [US8] PR 10, A15: failing cases in `api/src/slices/reins/lightrag/data/lightragHttp.client.spec.ts`, `api/src/slices/reins/source/data/sitemap.fetcher.spec.ts` and `api/src/slices/reins/source/source.tool.spec.ts`: a url source and a sitemap entry that fail the check are refused at save and at fetch
- [X] T104 [P] [US8] PR 10, A24: failing cases in `api/src/slices/agent/peer/domain/a2a.client.spec.ts`, `peer.service.spec.ts` and `delegation.service.spec.ts` beside it: a card address of another scheme is refused, and `A2A_ALLOW_PRIVATE_PEERS` changes nothing
- [X] T105 [P] [US8] PR 10, A35: failing cases in `api/src/slices/mcpServer/oauth/data/oauthDiscovery.spec.ts`, `api/src/slices/mcpServer/oauth/data/mcpOauth.client.spec.ts` and `api/src/slices/mcpServer/oauth/mcpOauth.controller.spec.ts`: announced endpoints pass the check before they are called, and a failed answer is not echoed on the public page
- [X] T106 [P] [US8] PR 10, K7: failing cases in `api/src/slices/mcpServer/mcpServer.tool.spec.ts`, the DTO specs of `api/src/slices/mcpServer/dtos/` and `api/src/slices/agent/templateInstall/data/git.gateway.spec.ts`: a new or edited tool server address must pass the check; an existing row is still handed to a pod; a repository over `ssh` is refused by a released build
- [X] T107 [P] [US8] PR 10, K6: failing cases in `api/src/slices/setting/data/infraConfig.gateway.spec.ts` and `api/src/slices/setting/domain/settingCatalog.spec.ts`: the setting is gone from the catalogue; `KUBE_INSECURE` is not honoured by a released build and a warning names `NODE_EXTRA_CA_CERTS`
- [X] T108 [P] [US8] PR 6, A17: failing first spec `api/src/slices/agent/templateInstall/domain/templateInstall.service.spec.ts` and a case in `api/src/slices/agent/templateInstall/templateInstall.tool.spec.ts`: a manifest path, or a link, that resolves outside the unpacked archive is refused

### Implementation for User Story 8

- [X] T109 [US8] PR 10, D24: prove first, on the image's Bun, whether `node:https` honours a pinned lookup and whether the tool protocol SDK's transport accepts a custom fetch; write the result at the top of `api/src/slices/setup/outsideAddress/outsideAddress.ts` and fall back to "resolve, check, then call" where it does not hold
- [X] T110 [US8] PR 10, D24: the helper and its fetch in `api/src/slices/setup/outsideAddress/outsideAddress.ts`, merging the three existing checks (`api/src/slices/agent/peer/domain/a2a.client.ts`, `api/src/slices/mcpServer/oauth/data/oauthDiscovery.ts`, `api/src/slices/agent/file/file.tool.ts`) with one error type that the slices catching the peer error switch to
- [X] T111 [US8] PR 10: the internal host list as an Owner-only setting in `api/src/slices/setting/domain/ownerOnlySettings.ts` and `api/src/slices/setting/domain/settingCatalog.ts`, seeded at first start from the environment and the built-in tool server rows only; reachable through the existing settings tools; shown in `admin/slices/setting/components/setting/nav/Menu.vue` and its page
- [X] T112 [US8] PR 10, A15: route the knowledge fetches through the helper: `api/src/slices/reins/lightrag/data/lightragHttp.client.ts`, `api/src/slices/reins/source/data/sitemap.fetcher.ts`, the save paths of `api/src/slices/reins/source/domain/source.service.ts`, and the DTOs `createSource.dto.ts` and `addFromSitemap.dto.ts` under `api/src/slices/reins/source/dtos/`
- [X] T113 [US8] PR 10, A24: the peer calls go through the helper in `api/src/slices/agent/peer/domain/a2a.client.ts`, `peer.service.ts` and `delegation.service.ts` beside it; remove `A2A_ALLOW_PRIVATE_PEERS` from the code, `cli/src/utils/localEnv.ts` and `docs/guides/a2a.md`
- [X] T114 [US8] PR 10, A35: check announced endpoints in `api/src/slices/mcpServer/oauth/data/oauthDiscovery.ts`, `api/src/slices/mcpServer/oauth/data/mcpOauth.client.ts` and `api/src/slices/mcpServer/domain/mcpProbe.service.ts`; a fixed sentence on the public page of `api/src/slices/mcpServer/oauth/mcpOauth.controller.ts`
- [X] T115 [US8] PR 10, K7: the check at save in `api/src/slices/mcpServer/dtos/createMcpServer.dto.ts`, `updateMcpServer.dto.ts` beside it, `api/src/slices/mcpServer/mcpServer.tool.ts` and `mcpServer.controller.ts`; on template sources in `api/src/slices/agent/templateInstall/data/git.gateway.ts` and `dtos/installFromGit.dto.ts`; on skill search in `api/src/slices/skill/data/github.search.ts`; on notification destinations in `api/src/slices/agent/event/domain/notificationDestination.service.ts`; the hint in `admin/slices/mcpServer/components/mcpServer/item/Form.vue`
- [X] T116 [US8] PR 10, R6: list in the start report the stored addresses that no longer pass, each with the host to add if it is the installation's own (contributors in `api/src/slices/mcpServer/` and `api/src/slices/agent/peer/` to `api/src/slices/setup/startChecks/startReport.service.ts`); such rows keep being handed to pods
- [X] T117 [US8] PR 10, K6: remove the certificate setting from `api/src/slices/setting/domain/settingCatalog.ts`, `api/src/slices/setting/data/infraConfig.gateway.ts` and its three readers (`api/src/slices/agent/pod/data/pod.gateway.ts`, `api/src/slices/log/domain/log.service.ts`, `api/src/slices/reins/instance/data/argoInstance.gateway.ts`); the environment switch is honoured only when `isReleasedBuild` is false; `k8s/deploy/30-api.yaml`, `k8s/platform/api/deployment.yaml` and `docs/guides/deploy.md` say so
- [X] T118 [US8] PR 6, A17: resolve every manifest path against the unpacked root, links included, in `api/src/slices/agent/templateInstall/domain/templateInstall.service.ts`, `api/src/slices/agent/templateInstall/data/manifest.gateway.ts` and `api/src/slices/agent/templateInstall/data/archive.gateway.ts`; the same rule for the scenario reader `api/src/slices/paddock/scenario/domain/scenario.service.ts` if the research section's site still reads by manifest path
- [X] T119 [US8] PR 10: browser check at 390 px and 1440 px of the internal host list and of a refused tool server address in admin
- [X] T120 [US8] PR 10 gate: whole `api` suite once, `bun test slices/setting slices/mcpServer` and `npx nuxt typecheck` in admin, version bump in `package.json`, pull request into `main` carrying release note point 3

**Checkpoint**: `npx jest src/slices/setup/outsideAddress src/slices/reins src/slices/agent/peer src/slices/mcpServer src/slices/setting src/slices/agent/templateInstall` green

---

## Phase 11: User Story 9 - Signing in, signing out and first setup mean what they say (Priority: P2)

**Goal**: sessions end when the account changes, sign-out reaches other tabs, embed tokens have a ceiling, first setup cannot be raced or driven from another site (A7, A27, A28, A29, A31). Research: `research/auth-tools-sessions.md`. Pull request: PR 4, after PR 1 and after RANCH-44 (same lines of `api/src/main.ts`).

**Independent Test**: sign in from two browsers, change the password in one, use the other; sign out in one of two tabs; ask for the longest embed token; send two first-setup requests at once, and one from a form on another site.

### Tests for User Story 9 ⚠️

- [X] T121 [P] [US9] PR 4, A7: failing cases in `api/src/slices/user/session/data/session.gateway.spec.ts`, `api/src/slices/user/session/domain/session.service.spec.ts`, `api/src/slices/user/user/user.controller.spec.ts` and `api/src/slices/user/user/user.tool.spec.ts`: a password change ends every other session of the account, a disable and a delete end all of them, and an ended session's access token is refused at once
- [X] T122 [P] [US9] PR 4, A27: failing case in `api/src/slices/setup/init/domain/init.service.spec.ts`: two first-setup calls at once create one Owner
- [X] T123 [P] [US9] PR 4, A28: failing spec `api/src/slices/setup/origin/crossSiteWrite.spec.ts`: a form-encoded body is refused everywhere, a public route that writes refuses a request from an origin the CORS matcher does not allow, uploads and the tool protocol route still work; `api/src/slices/setup/proxy/trust-proxy.spec.ts` stays green
- [X] T124 [P] [US9] PR 4, A29: failing cases in `api/src/slices/user/auth/domain/auth.service.spec.ts`: a plain embed token asking for more than 7 days gets 7; the admin kind keeps its refusal
- [X] T125 [P] [US9] PR 4, A31: failing `bun test` cases beside `admin/slices/user/auth/stores/auth.ts` and `app/slices/user/auth/stores/auth.ts`: a storage event that removes the session marker signs the tab out

### Implementation for User Story 9

- [X] T126 [US9] PR 4, A7: `revokeAllForUser(userId, exceptSessionId?)` in `api/src/slices/user/session/domain/session.service.ts`, `session.gateway.ts` beside it and `api/src/slices/user/session/data/session.gateway.ts`; called on password change, disable and delete in `api/src/slices/user/user/user.controller.ts` and `api/src/slices/user/user/user.tool.ts`
- [X] T127 [US9] PR 4, A7: an in-process set of ended session ids that lives as long as an access token, consulted by `api/src/slices/user/auth/guards/jwtAuth.guard.ts`, with the session id on the person party in `api/src/slices/user/auth/domain/auth.types.ts` and `callerPerson` of `api/src/slices/mcp/tooling.ts`; open sockets of an ended session close; the reason it is in process (one API process) is written beside it
- [X] T128 [US9] PR 4, A27: an advisory lock around "no Owner yet, create one" in `api/src/slices/setup/init/domain/init.service.ts`, in the idiom of `api/src/slices/user/agentAccess/data/agentAccess.gateway.ts`
- [X] T129 [US9] PR 4, A28: lift the allowed-origin matcher out of `api/src/main.ts` into `api/src/slices/setup/origin/allowedOrigin.ts`, shared by CORS and the cross-site check; remove the form-body parser; apply the check to public routes that write, `api/src/slices/setup/init/init.controller.ts` first
- [X] T130 [US9] PR 4, A29: the 7-day ceiling in `mintEmbedToken` of `api/src/slices/user/auth/domain/auth.service.ts` and in `api/src/slices/user/auth/dtos/embedToken.dto.ts`, one number for both kinds with its reason
- [X] T131 [P] [US9] PR 4, A31: a `storage` listener in `admin/slices/user/auth/plugins/auth.ts` that calls the store's sign-out path in `admin/slices/user/auth/stores/auth.ts`
- [X] T132 [P] [US9] PR 4, A31: the same in `app/slices/user/auth/plugins/auth.ts` and `app/slices/user/auth/stores/auth.ts`, client side only and not on the share page
- [X] T133 [US9] PR 4: read the change against an installation whose `JWT_EXPIRES_IN` is 7 days (research.md, Where the two values come from) and size the ended-session set by the configured life, not by 15 minutes
- [X] T134 [US9] PR 4: browser check at 390 px and 1440 px in both consoles: two tabs, sign out in one; two browsers, change the password in one
- [X] T135 [US9] PR 4 gate: whole `api` suite once, `bun test slices/user` and `npx nuxt typecheck` in both consoles, version bump in `package.json`, pull request into `main` naming both consoles

**Checkpoint**: `npx jest src/slices/user src/slices/setup/init src/slices/setup/origin src/slices/setup/proxy` green

---

## Phase 12: User Story 10 - Stored secrets are unreadable at rest and never echoed back (Priority: P2)

**Goal**: destination settings are the Owner's (A16, PR 5); templates neither reach a secret store nor return a credential (A22, A25, PR 6); passwords use argon2id and weak digests are named (K2, K1, PR 11); stored secrets are sealed once a key is set (K3, PR 12). Research: `research/secrets-extension.md`, `contracts/start-rules.md`, `data-model.md`. PR 12 follows PR 1 and PR 6.

**Independent Test**: read the database after saving one secret of each kind and after signing in with an old account; read a template installed with a credential in its manifest; put a file on a secret-store path into a template and create an agent from it; as an Admin try to change where the API sends agent manifests.

### Tests for User Story 10 ⚠️

- [X] T136 [P] [US10] PR 6, A22: failing cases in `api/src/slices/agent/file/data/file.gateway.resync.spec.ts` and `api/src/slices/agent/templateFile/data/templateFile.gateway.spec.ts`, and section 6 of `api/src/slices/setup/writeOnly/writeOnly.census.spec.ts`: a template write to a secret-store path is refused and the copy into an agent skips such paths
- [X] T137 [P] [US10] PR 6, A25: failing cases in `api/src/slices/agent/templateInstall/templateInstall.tool.spec.ts`, `api/src/slices/agent/template/data/template.mapper.spec.ts`, `api/src/slices/mcp/tool-secrets.spec.ts` and the `SECRET_BEARING` and `PRESENTERS` lists of `api/src/slices/setup/writeOnly/writeOnly.census.spec.ts`: no read of a template returns a credential literal
- [X] T138 [P] [US10] PR 11, K2: failing spec `api/src/slices/user/auth/domain/passwordHash.spec.ts` and cases in `api/src/slices/user/auth/domain/auth.service.spec.ts`: a new hash is argon2id with the parameters of research.md D28; a `$2` hash still signs in and is re-saved in the new form; one sign-in stays under a second
- [X] T139 [P] [US10] PR 11, K1: failing source-scan case beside `api/src/slices/agent/file/domain/selectedFiles.spec.ts`: every use of a weak digest under `api/src` goes through a function whose name says it is a checksum, not protection
- [X] T140 [P] [US10] PR 12, K3: failing spec `api/src/slices/setup/prisma/secretColumns/secretEnvelope.spec.ts`: seal and open round-trip, a fresh nonce per value, a tampered value or a wrong key refuses, a legacy value is recognised by the missing prefix
- [X] T141 [P] [US10] PR 12, K3: failing census spec `api/src/slices/setup/prisma/secretColumns/secretColumns.census.spec.ts`: every secret-bearing column of the `.prisma` files is in the table (data-model.md, Stored secret columns), and a share link's token is listed as deliberately not sealed
- [X] T142 [P] [US10] PR 12, K3: failing spec `api/src/slices/setup/startChecks/sealedState.spec.ts` for each row of the table in `contracts/start-rules.md`: no key and never sealed starts and reports; a key seals and records; sealed without the key or with another refuses and names the setting; the pass is safe to run twice

### Implementation for User Story 10

- [X] T143 [US10] PR 5, A16: add the nine destination keys of research.md D14 to `api/src/slices/setting/domain/ownerOnlySettings.ts`, each with its reason and code, and change the fixtures of `api/src/slices/agent/assistantBuild/domain/assistantSettings.spec.ts` that relied on an Admin writing four of them
- [X] T144 [US10] PR 6, A22: refuse a secret-store path in the template write paths (`api/src/slices/agent/templateFile/data/templateFile.gateway.ts`, its controller, the template tools of `api/src/slices/rancher/rancher.tool.ts`, `api/src/slices/agent/templateInstall/domain/templateInstall.service.ts`) with `SECRET_STORE_REFUSAL` of `api/src/slices/agent/file/domain/secretStorePaths.ts`, and skip such paths in the copy of `api/src/slices/agent/file/data/file.gateway.ts`
- [X] T145 [US10] PR 6, A25: move `manifestAsRead` to `api/src/slices/agent/template/domain/manifestAsRead.ts` and apply it in `api/src/slices/agent/template/data/template.mapper.ts`, so that `api/src/slices/agent/template/template.controller.ts`, `api/src/slices/agent/template/templateAdmin.tool.ts` and the template reads of `api/src/slices/rancher/rancher.tool.ts` return the masked form
- [X] T146 [US10] PR 6, A25 and A22: after rebasing onto PR 1, a one-time pass at start that rewrites stored manifests without the literal and reports template files on secret-store paths, as a contributor in `api/src/slices/agent/template/` to `api/src/slices/setup/startChecks/`
- [X] T147 [US10] PR 6 gate (with the A18 task of story 4 and the A17 task of story 8): whole `api` suite once, version bump in `package.json`, pull request into `main`
- [X] T148 [US10] PR 11, K2: prove `@node-rs/argon2` on the Bun image and under jest on Windows, or take `hash-wasm`; add the chosen one to `api/package.json` and write the choice and its licence in the pull request
- [X] T149 [US10] PR 11, K2: `passwordHash` (hash, verify, `needsRehash`) in `api/src/slices/user/auth/domain/passwordHash.ts` with the parameters and their reason, used by the five sites: `api/src/slices/user/auth/domain/auth.service.ts`, `api/src/slices/user/user/data/user.gateway.ts`, `api/src/slices/setup/init/domain/init.service.ts` and the two others of the research section; re-save at the next successful sign-in
- [X] T150 [US10] PR 11, K1: name the checksum uses in `api/src/slices/agent/file/domain/selectedFiles.ts`, `api/src/slices/agent/file/domain/workspaceArchive.service.ts`, the import types beside them and `api/src/slices/skill/domain/skillOrder.service.ts`, keeping the stored values unchanged
- [X] T151 [US10] PR 11 gate: whole `api` suite once, the image built once to prove the hash library loads, version bump in `package.json`, pull request into `main`
- [X] T152 [US10] PR 12, K3: prove first that an extended Prisma client still works as the injected service (lifecycle hooks, interactive transactions, narrowed selects, the specs that fake the service); write the result in `api/src/slices/setup/prisma/secretColumns/README.md`, and take the mapper-layer fallback of research.md D27 if it does not hold
- [X] T153 [US10] PR 12, K3: `secretEnvelope` (seal, open, `isSealed`; AES-256-GCM, key version, prefix no legacy value can start with) in `api/src/slices/setup/prisma/secretColumns/secretEnvelope.ts` and the column table in `secretColumns.ts` beside it
- [X] T154 [US10] PR 12, K3: the client extension in `api/src/slices/setup/prisma/secretColumns/secretColumns.extension.ts`, wired where the Prisma service is built, sealing on write and opening on read for the table's columns
- [X] T155 [US10] PR 12, K3: schema: the sealed-state row in `api/src/slices/setup/prisma/` and `tokenHash` on the peer in `api/src/slices/agent/peer/peer.prisma`, with migrations; the peer lookup by token in `api/src/slices/agent/peer/data/peer.gateway.ts` uses the hash
- [X] T156 [US10] PR 12, K3: the start check and pass in `api/src/slices/setup/startChecks/sealedState.service.ts`: read `RANCH_SECRETS_KEY` (32 bytes, base64; a printed value refused in a released build), seal every column, backfill `tokenHash`, write the marker, refuse a sealed database without its key, and report unsealed secrets by kind and name when no key is set
- [X] T157 [US10] PR 12, K3: walk the readers of the research section that bypass the client or copy a secret (raw SQL, scripts such as `api/src/scripts/purgeRussianChats.ts` and `api/src/slices/chat/calibration/main.ts`, the workflow manifest in `api/src/slices/workflow/data/argo-workflow.gateway.ts`) and make each read through the sealed layer
- [X] T158 [US10] PR 12, R4: the decrypt script `api/src/scripts/unsealSecrets.ts` with a spec, and its paragraph in `docs/operations/secret-rotation.md`
- [X] T159 [P] [US10] PR 12, FR-042: recipes: `Makefile` `k8s-secrets` generates the key, `k8s/platform/api/deployment.yaml` names `Recreate`, an optional `secretKeyRef` in `k8s/deploy/30-api.yaml`, an optional variable in `terraform/modules/apps/main.tf`, a commented example in `api/.env.example`
- [ ] T160 [US10] PR 12, FR-042: an ops workflow `.github/workflows/ops-secrets-key.yaml` in the shape of `ops-error-tracking.yaml` (repository secret into the cluster secret, optional reference patched on, restart); it needs a token with the workflow scope or a push by a person, so it is handed over as a file in the pull request description if it cannot be pushed
- [X] T161 [US10] PR 12: a decision record `api/src/slices/setup/prisma/secretColumns/ADR.md` (opt-in key, envelope, what is not sealed and why) and the start rules in `docs/operations/`
- [X] T162 [US10] PR 12: run the start-rule table and the upgrade rehearsal of `specs/050-close-audit-findings/quickstart.md` on a scratch database with a locally built image, and put the outcome in the pull request
- [X] T163 [US10] PR 12 gate: whole `api` suite once, `bun run test:scripts`, version bump in `package.json`, pull request into `main` carrying release note point 2

**Checkpoint**: `npx jest src/slices/setup src/slices/setting src/slices/user/auth src/slices/agent/template src/slices/agent/templateFile src/slices/agent/peer` green

---

## Phase 13: User Story 11 - The browser extension sends only what the person meant to send (Priority: P3)

**Goal**: a hand-over carries no cookie of Ranch itself, and the extension offers to save only a Ranch console (A12, A32). Research: `research/secrets-extension.md`. Pull request: PR 14.

**Independent Test**: use the extension on a page of the domain above the API's own and on an unrelated page; inspect what is sent and what is offered.

### Tests for User Story 11 ⚠️

- [X] T164 [P] [US11] PR 14, A12 and A32: failing `bun test` file `extension/lib/ranch.test.ts`: cookies of the API host and of Ranch's own sessions are left out of a hand-over; a page that is not a Ranch console is not offered for saving
- [X] T165 [P] [US11] PR 14, A12: failing case in `api/src/slices/integration/domain/integration.service.spec.ts`: the API drops Ranch's own cookies from a hand-over whatever the extension sent

### Implementation for User Story 11

- [X] T166 [US11] PR 14, A12 and A32: move the pure functions out of `extension/popup.js` into `extension/lib/ranch.js` and fix both rules there; the console detection reads what `admin/slices/setup/api/plugins/apiBaseUrl.ts` and `app/slices/setup/api/plugins/api.ts` expose
- [X] T167 [US11] PR 14, A12: `isRanchSessionCookie` beside `api/src/slices/user/session/domain/session.types.ts`, applied in `api/src/slices/browser/browser.extension.controller.ts`, `api/src/slices/integration/integration.extension.controller.ts`, `api/src/slices/integration/integration.controller.ts` and `api/src/slices/integration/domain/integration.service.ts`
- [X] T168 [US11] PR 14: add the extension test to the scripts run in CI (`package.json`, `test:scripts`) and bump the extension's own version in `extension/manifest.json`

**Checkpoint**: `bun test extension/lib` and `npx jest src/slices/integration src/slices/browser` green

---

## Phase 14: User Story 12 - Deleted knowledge is gone (Priority: P3)

**Goal**: a deletion stops an indexing run, reaches both pools during a move, and is not reported done when the index did not confirm (A36, A37, A38, research.md D18). Research: `research/ceiling-knowledge.md`. Pull request: PR 14. A38's result type comes first: A36 and A37 build on it.

**Independent Test**: delete a source while it is being indexed, a base during its move between pools, and a source while the search service is failing; then search for its text.

### Tests for User Story 12 ⚠️

- [X] T169 [P] [US12] PR 14, A38: failing cases in `api/src/slices/reins/lightrag/data/lightragHttp.client.spec.ts`, `api/src/slices/reins/source/domain/source.service.spec.ts`, `api/src/slices/reins/source/source.tool.spec.ts` and `api/src/slices/reins/knowledge/knowledgeAdmin.tool.spec.ts`: an unconfirmed index deletion keeps the row and tells the operator; the Owner's forced delete, with `confirm`, removes it
- [X] T170 [P] [US12] PR 14, A36: failing spec `api/src/slices/reins/knowledge/domain/indexRun.spec.ts` and cases in `api/src/slices/reins/source/data/source.gateway.spec.ts`: a deletion waits for or cancels an upload in flight, within a bound, and says so when the bound is hit
- [X] T171 [P] [US12] PR 14, A37: failing cases in `api/src/slices/reins/knowledge/knowledge.isolation.spec.ts` and `api/src/slices/reins/source/data/source.gateway.spec.ts`: during a move a deletion reaches the shared pool and the base's own

### Implementation for User Story 12

- [X] T172 [US12] PR 14, A38: an index delete that returns confirmed or not in `api/src/slices/reins/lightrag/data/lightragHttp.client.ts`; `api/src/slices/reins/source/domain/source.service.ts` and `api/src/slices/reins/knowledge/domain/knowledge.service.ts` keep the row when it is not confirmed; the Owner-only forced delete on the existing delete tools of `api/src/slices/reins/source/source.tool.ts` and `api/src/slices/reins/knowledge/knowledgeAdmin.tool.ts` and on their routes
- [X] T173 [US12] PR 14, A36: a registry of uploads in progress in `api/src/slices/reins/source/data/source.gateway.ts`; deletion in `api/src/slices/reins/knowledge/domain/knowledge.service.ts` waits for or cancels them with the bound and its reason
- [X] T174 [US12] PR 14, A37: `sharedPoolHandle` on a source in `api/src/slices/reins/source/source.prisma` with its migration; a "pools that still answer" function in `api/src/slices/reins/lightrag/data/lightragRouting.ts`; the handle written by `api/src/slices/reins/migration/domain/migration.service.ts` and used by the delete in `api/src/slices/reins/source/data/source.gateway.ts`
- [X] T175 [US12] PR 14: show an unconfirmed deletion as received in `admin/slices/reins/` (the row stays, with the server's sentence) and the forced delete to the Owner only; browser check at 390 px and 1440 px
- [X] T176 [US12] PR 14 gate (with the tasks of story 11): whole `api` suite once, `bun test slices/reins` and `npx nuxt typecheck` in admin, `bun run test:scripts`, version bump in `package.json`, pull request into `main` saying that a failed deletion is now said and that the extension is reinstalled

**Checkpoint**: `npx jest src/slices/reins` green

---

## Phase 15: Polish & Cross-Cutting Concerns

**Purpose**: what closes the feature after the fourteen pull requests

- [X] T177 Runtime repository, A8: re-read the calling files named in `specs/050-close-audit-findings/contracts/runtime-hub.md` on the runtime's current `main`, then send `Authorization: Bearer <RANCH_API_TOKEN>` beside the key on every call and in the socket handshake, with its `bun test` specs, as a pull request and a release of that repository
- [ ] T178 Hub key step B, its own pull request after the key-only warning is silent on the installations the team runs: the agent service guard `api/src/slices/bridle/guards/agentService.guard.ts` requires the token; the key alone establishes no agent and no person; specs flipped; release note names the minimum runtime version
- [X] T179 [P] Decision records in `docs/adr/`: what an upgrade may refuse to start on (research.md R1–R6) and the one rule for outside addresses (D24); add the matching rules to `CLAUDE.md` and to `.specify/memory/constitution.md` in the same pull request if either is made wrong by them
- [X] T180 [P] Operator documentation in `docs/operations/` and `docs/guides/deploy.md`: the start rules of `contracts/start-rules.md`, the start report, the five release note points, the internal host list
- [ ] T181 Read each merged pull request against a fork that sets `NODE_ENV=production`, takes every key of one secret as environment and keeps a 7-day token life (research.md, Where the two values come from), and write the catch-up order in the last pull request
- [ ] T182 Closing check (SC-001, SC-002): one reviewing pass re-reads the 41 finding paths on the finished code against the audit's records and fills in, in `specs/050-close-audit-findings/research.md`, the table of 46 items with the check that proves each
- [ ] T183 Run `specs/050-close-audit-findings/quickstart.md` end to end on the released images: start rules, upgrade rehearsal, hub key across both repositories
- [X] T184 Last: push `specs/050-close-audit-findings/` on the working branch as its own pull request, after every fix above is merged and released

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none. Repeated per pull request worktree.
- **Foundational (Phase 2)**: ships inside PR 1. Blocks PR 10 and PR 12 (the predicate) and the start-report lines of PR 5, 6, 10, 12, 13.
- **User stories (Phases 3–14)**: by pull request, as below.
- **Polish (Phase 15)**: after PR 13 (runtime, step B) and after all fourteen (the rest).

### Pull request order

```text
PR 1 ──▶ PR 4 (also after RANCH-44)
PR 1 ──▶ PR 10 (also after PR 5)
PR 1 ──▶ PR 12 (also after PR 6)
PR 2 ──▶ PR 7 (also after PR 6)
PR 8 ──▶ PR 9
PR 8 ──▶ PR 13 ──▶ runtime release ──▶ step B
PR 3, PR 5, PR 6, PR 11, PR 14: no dependency on another pull request
```

PR 1, 2 and 3 are the high findings and go first. PR 5 and PR 6 can be written beside PR 1; their start-report tasks wait for PR 1 to merge.

### User Story Dependencies

- **US1, US2, US3 (P1)**: independent of each other and of everything else.
- **US4**: A18 is independent; the rest follows US2 (same file) and A18.
- **US5**: independent; its pull request carries A16 of US10.
- **US6**: A39 follows the other three (same guard and controller).
- **US7**: A8 and A10 follow A11 (which door returns the control address).
- **US8**: follows the predicate of US1 and the settings table of US5; A17 is independent.
- **US9**: follows US1 and RANCH-44 (`api/src/main.ts`).
- **US10**: A16, A22, A25, K1, K2 are independent; K3 follows US1 and the template tasks.
- **US11, US12 (P3)**: independent; they share a pull request, not a file.

### Within Each User Story

- The failing check before the fix, seen failing.
- Helper before its call sites; service before route and tool; API before console; SDK regeneration before the console reads a changed shape.
- The gate task of a pull request is its last task.

### Parallel Opportunities

- Every test task marked [P] inside a pull request: different spec files.
- PR 2, 3, 5, 6, 8, 11 and 14 share no file and can be worked at the same time, one worktree each; PR 1 beside them.
- Inside PR 1: the three recipe tasks and the docs task. Inside PR 4 and PR 3: the two consoles.

---

## Parallel Example: User Story 1

```bash
# The failing checks of PR 1, together:
Task: "failing spec api/src/slices/setup/releasedBuild.spec.ts"
Task: "failing spec api/src/slices/setup/startChecks/signingSecret.spec.ts"
Task: "failing source-scan spec api/src/slices/user/auth/ranchJwtOptions.scan.spec.ts"
Task: "failing spec api/src/slices/user/auth/ranchJwtOptions.spec.ts"

# After the helpers exist, the recipes, together:
Task: "Makefile target k8s-secrets writes a generated JWT_SECRET"
Task: "validation block on jwt_secret in terraform/modules/apps/main.tf"
Task: "quick install: scripts/ensure-env.mjs, api/docker-compose.yml, api/.env.example"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 for the PR 1 worktree, then Phase 2 and Phase 3.
2. **Stop and validate**: build the image, start it without the secret, with a printed one and with a private one.
3. Merge and release PR 1. The installation is no longer forgeable with a value from the repository.

### Incremental Delivery

1. PR 1, PR 2, PR 3: the three high findings, each released on its own.
2. PR 5, 6, 8, 11, 14 in parallel; then PR 4, 7, 9, 10, 12, 13 as their parents merge.
3. Runtime release, then step B when the warning is silent.
4. Closing check, then this directory.

### Parallel Team Strategy

One implementing agent per pull request, each with: its rows of "Tasks by pull request", the research file of its findings, the contracts, and the rule that the first step is the failing check. One reviewing agent reads each pull request against the finding's own record before it is merged. Agent counts are stated to the requester before a wave starts.

---

## Tasks by pull request

Every pull request starts with T001 and T002 in its own worktree. The tasks of Phase 15 belong to no pull request of this table.

| Pull request | Findings named in its tasks | Tasks |
|---|---|---|
| PR 1 | A1, K4 | T004–T021 |
| PR 2 | A2 | T022–T027 |
| PR 3 | A3, A9 | T028–T041 |
| PR 4 | A7, A27, A28, A29, A31 | T121–T135 |
| PR 5 | A19, A20, A16, A21, A26, A40, A41 | T058–T072, T143 |
| PR 6 | A18, A17, A22, A25 | T042, T047–T048, T108, T118, T136–T137, T144–T147 |
| PR 7 | A13, A5, A4, A14 | T043–T046, T049–T057 |
| PR 8 | A6, A30, A33, A34, A23, A11 | T073–T075, T077–T079, T085–T087, T090–T094 |
| PR 9 | A39 | T076, T080–T084 |
| PR 10 | A15, A24, A35, K7, K6 | T101–T107, T109–T117, T119–T120 |
| PR 11 | K2, K1 | T138–T139, T148–T151 |
| PR 12 | K3 | T140–T142, T152–T163 |
| PR 13 | A8, A10 | T088–T089, T095–T100 |
| PR 14 | A12, A32, A38, A36, A37 | T164–T176 |

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps a task to its user story; `PR n` maps it to its pull request
- Verify each check fails before implementing
- Checkpoints run the affected tests only; the whole suite runs once per pull request, in its gate task
- Commit after each task or logical group, with the task id of the tracker in the message
- This file lists defects that are still open: it stays on the working branch, unpushed, until the last fix is released
