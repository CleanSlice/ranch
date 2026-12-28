---

description: "Task list for MCP-first Ranch"
---

# Tasks: MCP-first Ranch

**Input**: Design documents from `/specs/053-mcp-first/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/api-changes.md, contracts/connect-page.md, quickstart.md

**Tests**: included where the contract names a check (`contracts/api-changes.md`, *Checks*) and where the repository's rules ask for one (a tool ships with its spec, `docs/agent-tools.md`).

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path or slice>`, `cd admin && bun test slices/<slice>`, `cd app && bun test slices/<slice>`. The whole suite appears once per pull request, as its last task; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Organization**: by user story. The phases follow the plan's delivery order, not the stories' numbers: Story 3 goes first although Story 1 is P1, because it is the smallest, its migration ships alone, and the connect page and the documentation of Story 1 name the one server it leaves. The stories do not depend on each other in code.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1 connect a client, US2 coverage list, US3 one server, US4 the assistant has no way around the server
- Paths are from the repository root

## Phase 1: Setup

- [x] T001 Prepare the worktree: `bun install` at the root, `cd api && bun run generate` (Prisma client, before any jest run), `cd admin && npx nuxt prepare`, `cd app && npx nuxt prepare` (before any `bun test`)
- [x] T002 File one tracker task per delivery under RANCH-119 (one server; a person's own client; the coverage list) and one for the browser sign-in of FR-003, and put their ids into the *Delivery order* section of `specs/053-mcp-first/plan.md`

---

## Phase 2: Foundational

No task blocks all three deliveries: each story changes its own files and ships in its own pull request. Start with Phase 3.

---

## Phase 3: User Story 3 - One Ranch server, every tool once (Priority: P2) 🎯 first delivery

**Goal**: every agent is handed `Ranch` once; `Knowledge` and `Documents` are no longer servers; nothing an agent could do is lost.

**Independent Test**: `specs/053-mcp-first/quickstart.md`, *Story 3*: after a restart no tool is offered under two prefixes, and an ordinary agent still searches its knowledge base and reads an attachment.

**As built** (research R16): T009 became a step of the seeder, not a SQL migration, because settings are sealed; T015 was not needed, the resolver adds Ranch unless the template already brought it; T010 asks for a knowledge base and not for the installation's switch; the hidden-tools policy of T005 and T011 lives in `api/src/slices/mcpServer/domain/hiddenTools.ts`; T006 was measured on production, read-only. Open: T017 needs a database for `generate:swagger`, T023 and T024 need a local stack.

### Tests for User Story 3

- [x] T003 [P] [US3] In `api/src/slices/mcpServer/domain/agentMcpResolver.service.spec.ts`, add the cases of the new rule and watch them fail: every agent gets `mcp-ranch` and `mcp-cleanslice`; none gets `mcp-knowledge` or `mcp-documents`, also when its template still lists them; no two servers of one answer share a `url`; a disabled `mcp-ranch` row is not handed out
- [x] T004 [P] [US3] In `api/src/slices/reins/knowledge/knowledge.tool.spec.ts` and `knowledgeDocuments.tool.spec.ts`, add: an agent with no existing knowledge base is not listed the tool; an agent with one is; with knowledge switched off for the installation nobody is; a person's own token is listed as today
- [x] T005 [P] [US3] Create `api/src/slices/setting/domain/hiddenTools.policy.spec.ts`: an empty or absent `agent_defaults.hidden_tools` answers null (hides nothing); a list hides exactly those names from an agent's token, the assistant's included; a person's own token is answered null

### Implementation for User Story 3

- [x] T006 [US3] Before any change, on a local stack (ask before starting Docker), record for the assistant and for one ordinary agent with a knowledge base what `GET /agents/:id/mcps` answers and the runtime's "total N tools registered" line; write both into *Story 3* of `specs/053-mcp-first/quickstart.md` as the "before" figures
- [x] T007 [US3] In `api/src/slices/mcpServer/domain/agentMcpResolver.service.ts`: always add `RANCH_MCP_ID` and `CLEANSLICE_MCP_ID`, drop the Documents and Knowledge injection and `shouldInjectKnowledge`, and leave the two retired ids out of what a template brings (T003 passes)
- [x] T008 [US3] In `api/src/slices/mcpServer/domain/mcpServer.seeder.ts`: stop seeding Knowledge and Documents, set `INJECTED_MCP_IDS` to CleanSlice and Ranch, keep the two retired id constants exported for the resolver, and rewrite the Ranch row's description per `contracts/api-changes.md`; update `mcpServer.seeder.spec.ts`
- [x] T009 [US3] Add the Prisma migration `api/prisma/migrations/<timestamp>_one_tool_server/migration.sql`, in one transaction, in the order of `data-model.md`: for a `mcp-documents` row with `enabled = false` put `query_attachment` into the setting `agent_defaults.hidden_tools`, for a disabled `mcp-knowledge` row `query_knowledge` and `list_knowledge_documents`; remove `mcp-ranch`, `mcp-documents` and `mcp-knowledge` from every template's `mcpServerIds`; delete the two rows. Read `mcpServer.prisma`, the template's and the setting's `.prisma` files for the real table and column names
- [x] T010 [US3] In `api/src/slices/reins/knowledge/knowledge.tool.ts` and `knowledgeDocuments.tool.ts`, add `isListedForRequest` with the condition the resolver had: the calling agent, or its template, has a knowledge base that exists, and knowledge is switched on (T004 passes)
- [x] T011 [US3] Create `api/src/slices/setting/domain/hiddenTools.policy.ts`, a `CallerToolPolicy` over `agent_defaults.hidden_tools` read through `ISettingGateway`, and register it on the application's `ToolCatalogService` at start the way `api/src/slices/user/assistantAccess/assistantAccess.wiring.ts` does (T005 passes)
- [x] T012 [US3] File the setting: an entry in `api/src/slices/setting/domain/settingCatalog.ts` (not a secret) and a row in `ownerOnlySettings.ts` with its reason (it replaces rows only the Owner could switch); update `settingCatalog.spec.ts` and `ownerOnlySettings.spec.ts`
- [x] T013 [P] [US3] In `api/src/slices/mcpServer/domain/mcpServerStartCheck.service.ts`, name in the start report, by key and count and never by value of anything secret, that `agent_defaults.hidden_tools` hides tools from every agent, while the list is not empty; update its spec
- [x] T014 [P] [US3] Set the built-in id lists to Ranch and CleanSlice in `api/src/slices/agent/toolCatalog/domain/toolCatalog.service.ts` and its spec, and in the fixture `api/src/slices/agent/assistantBuild/domain/__fixtures__/ranchWorld.ts`; bring `api/src/slices/mcp/assistantBuiltFrom.spec.ts` to the new set
- [x] T015 [P] [US3] In `api/src/slices/rancher/domain/rancher.service.ts`, stop attaching `RANCH_MCP_ID` to the Rancher template (it is always on); update `api/src/slices/rancher/rancherTemplate.spec.ts`
- [x] T016 [P] [US3] Change the texts that name a retired server: `SPREADSHEET_HINT` in `api/src/slices/bridle/domain/attachment.constants.ts`, the summary of `GET /mcp-servers/tools` in `api/src/slices/mcpServer/mcpServer.controller.ts`, the example in `api/src/slices/agent/agent/dtos/agentToolState.dto.ts`
- [x] T017 [US3] Regenerate the API description and both SDKs (`cd api && bun run generate:swagger`, `cd admin && bun run build:api`, `cd app && bun run build:api`) and keep only the generated differences that come from T016
- [x] T018 [US3] In `admin/slices/mcpServer/domain/mcpServer.types.ts` set `ALWAYS_ON_MCP_IDS` to `mcp-cleanslice` and `mcp-ranch` and remove `KNOWLEDGE_MCP_ID`; in `admin/slices/agent/template/components/template/mcps/Provider.vue` remove the branch for it. `app` has neither constant (searched); say so in the pull request
- [x] T019 [US3] Create `api/src/slices/mcp/toolList.spec.ts`: render every registered tool (name, topic, title, audience, effect), discovered the way `tool-metadata.spec.ts` does it, compare with `docs/mcp-tools.md`, and rewrite the file when run with `UPDATE_TOOL_LIST=1`; run it once that way to create `docs/mcp-tools.md`
- [x] T020 [P] [US3] Create `docs/mcp.md`: the one server and its address, what decides the tools a caller is listed (pointing at `docs/agent-tools.md`, *Audiences*), CleanSlice as the other built-in, and a pointer to `docs/mcp-tools.md`
- [x] T021 [P] [US3] Update `docs/agent-tools.md` where it names the injected built-ins (*What the assistant is built from*, the ingredients table) and add to `CLAUDE.md`, under *Engineering rules*, the rule this decision leaves: Ranch has one tool server; a tool is registered on it and says itself when it is offered; pointing at `docs/adr/one-tool-server.md`
- [x] T022 [US3] Run the affected specs: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/mcpServer src/slices/reins/knowledge src/slices/setting src/slices/rancher src/slices/agent/toolCatalog src/slices/mcp/assistantBuiltFrom.spec.ts src/slices/mcp/toolList.spec.ts src/slices/mcp/toolAudience.spec.ts`; `cd admin && bun test slices/mcpServer slices/agent`; `cd api && bun run build` for types
- [x] T023 [US3] On the local stack, apply the migration and walk *Story 3* of `specs/053-mcp-first/quickstart.md`; write the "after" figures next to those of T006
- [x] T024 [US3] Playwright, admin console at 390 px and 1440 px, on `main` and on the branch: the MCP servers page and a template's servers block; no console error, no failed request; keep the Before and After screenshots outside the repository
- [x] T025 [US3] Set the status line of `docs/adr/one-tool-server.md` for this pull request, bump the version (`bun run release patch`), run the whole suite of `api` and `admin` once, and open the pull request: the rename `Knowledge__` / `Documents__` to `Ranch__` and what an installation searches before upgrading go into its third paragraph

**Checkpoint**: one server, each tool once; releasable alone.

---

## Phase 4: User Story 1 - Connect my own client to Ranch (Priority: P1)

**Goal**: a signed-in person creates a personal key in the console, pastes it into their MCP client, and the client can do what that person can do in the console.

**Independent Test**: `specs/053-mcp-first/quickstart.md`, *Story 1*.

### Tests for User Story 1

- [x] T026 [P] [US1] Create `api/src/slices/user/mcpConnection/domain/mcpConnection.service.spec.ts`: a key is returned once and only its hash is stored; `days` outside 30, 90, 365 is refused and a row never has a null end; `verify` answers the person for a live row and null for a removed row, a row past its end and a key with another prefix; a person lists and removes only their own; the Owner lists and removes anybody's
- [x] T027 [P] [US1] In `api/src/slices/user/auth/guards/jwtAuth.guard.spec.ts`, add: a client key on a route that carries the mark is accepted as that person with the role the account has now and no session id; the same key on any other route is `TOKEN_INVALID`; a key of a disabled or deleted account is refused; the key is never in a log line. Add a spec over `appRoutes()` (`__fixtures__/routeTable.ts`) that pins the routes carrying the mark to the tool server's five
- [x] T028 [P] [US1] Create `api/src/slices/user/mcpConnection/mcpConnection.tool.spec.ts` in the style of `api/src/slices/user/apiKey/apiKey.tool.spec.ts`: listed or not per audience; the assistant answering a User cannot list or revoke somebody else's; both revoke tools refuse without `confirm` and touch nothing; no key and no hash in any result

### Implementation for User Story 1 — API

- [x] T029 [US1] Create `api/src/slices/user/mcpConnection/mcpConnection.prisma` with the fields of `data-model.md` (`expiresAt` not null, `keyHash` unique, an index on `userId`) and its migration under `api/prisma/migrations/`; rows go with the account, the way the `user` slice already removes a deleted account's sessions
- [x] T030 [US1] Create the domain and data of the sub-slice, modelled on `api/src/slices/user/apiKey/`: `domain/mcpConnection.types.ts`, `domain/mcpConnection.gateway.ts`, `domain/mcpConnection.service.ts` (create with a term, list own, list all, remove own, remove any, `verify`), `data/mcpConnection.gateway.ts`, `data/mcpConnection.mapper.ts`. The key has a prefix of its own, not `rk_`, and is 32 random bytes; the terms carry the reason of research R14 where they are defined (T026 passes)
- [x] T031 [US1] Create `api/src/slices/user/auth/guards/acceptsClientKey.decorator.ts`; in `jwtAuth.guard.ts`, for a bearer with the client key prefix: on a route with the mark ask `McpConnectionService.verify`, read the account with `AgentAccessService.liveAccount`, and set `req.user` to that person with the present role; anywhere else refuse with `TOKEN_INVALID`. In `api/src/app.module.ts` add the mark to `decorators` of `McpModule.forRoot` (T027 passes)
- [x] T032 [US1] Create `api/src/slices/user/mcpConnection/mcpConnection.controller.ts` and `dtos/` with the five routes of `contracts/api-changes.md`; `serverUrl` is the API's public address with the endpoint's path; the answer to create is the only place `key` appears. Add `mcpConnection.module.ts` and import it in `api/src/app.module.ts`
- [x] T033 [US1] Create `api/src/slices/user/mcpConnection/mcpConnection.tool.ts` with the four tools of `contracts/api-changes.md` (`topic`, `title`, `template`, `effect`, `confirm` on the two revokes); add its topic to `api/src/slices/mcp/decorators/topics.ts` if a new one is needed; the description of `list_my_mcp_connections` says a connection is created in the console (T028 passes)
- [x] T034 [US1] File the new tools and the secret: the tool file's row in `api/src/slices/mcp/toolAudience.spec.ts`, the sentinel walk in `api/src/slices/mcp/tool-secrets.spec.ts`, `key` of the create answer in `api/src/slices/setup/writeOnly/writeOnly.census.spec.ts`, and `UPDATE_TOOL_LIST=1` on `toolList.spec.ts` if Phase 3 is merged
- [x] T035 [US1] Regenerate the API description and both SDKs (`cd api && bun run generate:swagger`, `cd admin && bun run build:api`, `cd app && bun run build:api`); keep only the differences this story causes
- [x] T036 [US1] Run `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/user/mcpConnection src/slices/user/auth/guards src/slices/mcp/toolAudience.spec.ts src/slices/mcp/tool-secrets.spec.ts src/slices/setup/writeOnly` and `cd api && bun run build`

### Implementation for User Story 1 — consoles

- [x] T037 [US1] Create `admin/slices/user/mcpConnection/`, modelled on `admin/slices/user/apiKey/`: `nuxt.config.ts`, `index.d.ts`, `domain/` (types, gateway, service), `data/` (gateway over the SDK, checking `res.error`; mapper), `plugins/di.ts`, `stores/mcpConnection.ts` (rows by id; create upserts the row and returns the key to the caller without storing it; remove goes through `patch()` with a rollback, `docs/state.md`)
- [x] T038 [US1] Create the components in `admin/slices/user/mcpConnection/components/mcpConnection/` per `contracts/connect-page.md`: `Provider.vue` (address, own list, the Owner's list of everybody), `List.vue`, `CreateDialog.vue` (label, term with 90 selected, client), `CreatedKeyDisplay.vue` (the key once, the command with address and key in it, closes by its own button); the client commands live in `utils/clientSteps.ts` and are checked against each client's current documentation before they are written; dates through `#common/utils/format`
- [x] T039 [US1] Add the page `admin/slices/user/mcpConnection/pages/mcp-connections.vue`, the sidebar item in `plugins/menu.ts` next to "API Keys", and a link "Connect your own client" on the Ranch row in `admin/slices/mcpServer/components/mcpServer/list/`
- [x] T040 [US1] Create `app/slices/user/mcpConnection/` with the same files as T037 and T038, and `i18n/en.json` as the source of every string (no at sign and no tag-like text in a message; the commands stay script constants); components use the injected `$t` and `useFormat()`; then `cd app && bun run i18n:sync`
- [x] T041 [US1] Add the page `app/slices/user/mcpConnection/pages/profile/connect.vue` and the card `app/slices/profile/components/profile/Clients.vue` on the Account tab of `app/slices/profile/pages/profile.vue`, linking with `NuxtLinkLocale`; add the route to the auth middleware's protected prefixes if `/profile` does not already cover it
- [x] T042 [P] [US1] Add store tests in both consoles (`admin/slices/user/mcpConnection/stores/mcpConnection.test.ts`, `app/slices/user/mcpConnection/stores/mcpConnection.test.ts`): the key is never in the store; a failed remove puts the row back; an expired row is kept and marked
- [x] T043 [US1] Run `cd admin && bun test slices/user && npx nuxt typecheck` and `cd app && bun test slices/user slices/profile && npx nuxt typecheck && bun run locale:check && bun run route:check`
- [x] T044 [P] [US1] Add to `docs/mcp.md` the section on connecting a client (the key, its term, what it opens, that the client is held to the role), and to `docs/agent-tools.md` the new tool file's row in *The audience of every tool class*
- [x] T045 [US1] On the local stack walk *Story 1* of `specs/053-mcp-first/quickstart.md` with a real MCP client, as an Admin limited to two agents and as a User
- [x] T046 [US1] Playwright, both consoles at 390 px and 1440 px: the connect page empty, with a list, with the create dialog and the shown key (a throwaway local key), with an expired row; no console error, no failed request; Before is the page that links to it on `main`
- [x] T047 [US1] Correct the task's title and labels to `[ADMIN][APP]`, bump the version (`bun run release patch`), run the whole suite of `api`, `admin` and `app` once, and open the pull request with the Before and After pair and the *Twin consoles* line

**Checkpoint**: a person's own client works; releasable alone.

---

## Phase 5: User Story 2 - Know that nothing is missing (Priority: P2)

**Goal**: one table with a row per console route, and a spec that fails on a route nobody filed.

**Independent Test**: `specs/053-mcp-first/quickstart.md`, *Story 2*.

- [x] T048 [US2] Create `api/src/slices/mcp/toolCoverage.table.ts` (the row type of `data-model.md`, an empty table) and `api/src/slices/mcp/toolCoverage.spec.ts`: routes from `appRoutes()` of `api/src/slices/user/auth/guards/__fixtures__/routeTable.ts`, leaving out by rule `@Public()` routes, routes only an agent's token or an API key may call and the tool server's own endpoints; tool names as `tool-metadata.spec.ts` discovers them. It fails on a route with no row, a row whose route is gone, a row with none or more than one of `tools` / `consoleOnly` / `gap`, and a named tool that is not registered. Its first run prints the unfiled routes: that print is the work list of T049 to T054
- [x] T049 [US2] File in `api/src/slices/mcp/toolCoverage.table.ts` the routes of the agent slices (`api/src/slices/agent/**`, `rancher`, `log`, `workflow`)
- [x] T050 [US2] File the routes of templates, skills, MCP servers, models and settings (`agent/template*`, `skill`, `mcpServer`, `llm`, `setting`, `upgrade`, `setup`)
- [x] T051 [US2] File the routes of knowledge and documents (`reins/**`, `bridle`)
- [x] T052 [US2] File the routes of conversations and figures (`chat`, `stats`, `usage`, `growth`, `paddock/**`)
- [x] T053 [US2] File the routes of people and access (`user/**`, including the `me/` routes and `user/mcpConnection` if Phase 4 is merged)
- [x] T054 [US2] File what is left (`browser`, `integration`, `share`, every remaining controller) until the spec passes with no unfiled route
- [x] T055 [US2] For every row filed as `gap`: add the tool in its slice when the route's service is all it needs (with its spec, `docs/agent-tools.md`), otherwise file a tracker task and put its id into the row; no `gap` is left without an id
- [x] T056 [P] [US2] Make the table the first question of the review checklist in `docs/agent-tools.md`, name it in the *Agent tools* rule of `CLAUDE.md`, and add a line on it to `docs/mcp.md`
- [x] T057 [US2] Run `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/mcp/toolCoverage.spec.ts src/slices/mcp/toolList.spec.ts src/slices/mcp/toolAudience.spec.ts`, plus the specs of every slice that got a tool in T055; then prove the check: add a route with no row on a scratch branch and see the spec name it
- [ ] T058 [US2] Bump the version, run the whole suite of `api` once, and open the pull request; it says how many routes are filed, how many stay in the console and how many are gaps, with their tasks. No UI change

**Checkpoint**: the claim "everything through MCP" is a file a spec holds.

---

## Phase 6: User Story 4 - The assistant has no way around the server (Priority: P3)

**Goal**: say where people read about the server that the assistant works through it alone, and what holds that.

**Independent Test**: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/user/auth/guards/agentRoutes.spec.ts` passes unchanged.

- [x] T059 [US4] Add to `docs/mcp.md` a short section: an agent's token opens the tool server and its own server list and nothing else, the assistant's included, and `api/src/slices/user/auth/guards/agentRoutes.spec.ts` pins that list. Ships with whichever pull request is open; no code

---

## Phase 7: Polish

- [ ] T060 Set the status line of `docs/adr/one-tool-server.md` to the release each part reached, once all three are on `main`
- [ ] T061 Compare the "before" and "after" figures of T006 and T023 with SC-006 and write the result on the task
- [ ] T062 After each release, check that the tag exists and close the delivery's task with what shipped it

---

## Dependencies & Execution Order

- **Setup (Phase 1)**: first.
- **Stories**: independent in code. Recommended order: US3, US1, US2; US4 is one paragraph and rides with any of them.
- `docs/mcp.md` is created in US3 (T020). If US1 or US4 ships first, its documentation task creates the file instead.
- `docs/mcp-tools.md` and its spec come from US3 (T019). A story that adds tools before it exists skips the `UPDATE_TOOL_LIST` step.
- **Within US3**: T003 to T005 before T007, T010, T011. T009 after T008. T017 after T016. T022 after all code tasks. T023 after T022.
- **Within US1**: T029 before T030; T030 before T031 to T033; T035 after T032 and T033; T037 after T035; T040 after T037 and T038 (it copies them); T043 after T041.
- **Within US2**: T048 first; T049 to T054 edit one file, so one at a time; T055 after T054.

### Parallel opportunities

- US3: T003, T004, T005 together; then T013, T014, T015, T016, T020, T021 together once T007 and T008 are in.
- US1: T026, T027, T028 together; T042 and T044 alongside the console work.
- US3, US1 and US2 can be three people's work at once: they share no file but `docs/mcp.md` and `api/src/app.module.ts` (one line each).

## Parallel Example: User Story 3

```bash
# The three failing specs first, together:
Task: "resolver cases in api/src/slices/mcpServer/domain/agentMcpResolver.service.spec.ts"
Task: "listing cases in api/src/slices/reins/knowledge/knowledge.tool.spec.ts"
Task: "api/src/slices/setting/domain/hiddenTools.policy.spec.ts"
```

## Implementation Strategy

1. Phase 1, then US3 alone: migrate, check on a local stack, release. Every agent's prompt is shorter the day it restarts.
2. US1: the API half first (T029 to T036) can be checked with a client and a key made by a direct call; then the consoles.
3. US2: the spec and the table; the table can land in more than one pull request, section by section, with the unfiled sections named as gaps until the last one.
4. Stop after any of them: each is useful alone.

## Notes

- No real name in a fixture: `Docs Helper`, `Bakery`, `example.com`.
- Never `bun run test` in `api` while a dev API is running; run jest directly.
- `admin` and `app` have no Prettier: patch files surgically.
- A local stack is for every check with accounts and keys; nothing is created on production.
