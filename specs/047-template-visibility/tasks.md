---
description: "Tasks for 047: a template's audience, and who made it"
---

# Tasks: A template's audience, and who made it

**Input**: `specs/047-template-visibility/` — plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: the spec asks for none by name, but the project requires them where
they appear here: a spec beside every assistant tool (docs/agent-tools.md), a
route inventory so no route skips the guard (research R4), and the rule
itself, which every surface depends on.

**Running tests**: a checkpoint names the affected tests, never the whole
suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`,
`cd admin && bun test slices/agent`. The whole suite runs once, in T040. Never
`bun run test` while a dev API is running.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US5 from spec.md

---

## Phase 1: Setup

- [ ] T001 Rebase nothing yet; confirm the branch is `feat/RANCH-61-template-visibility` on current `origin/main` (fetch first), run `cd api && bunx prisma generate` and `bun run generate` so the API builds (fresh worktree)

---

## Phase 2: Foundational (blocks every story)

- [ ] T002 Add `createdById String?` and `audience String @default("private")` with `@@index([audience])`, `@@index([createdById])` to `api/src/slices/agent/template/template.prisma`, each with a comment giving its reason (data-model.md)
- [ ] T003 Write `api/prisma/migrations/<stamp>_template_audience/migration.sql`: add `audience TEXT NOT NULL DEFAULT 'admins'`, then `ALTER COLUMN audience SET DEFAULT 'private'`, add `createdById TEXT`, both indexes (research R1); run `bunx prisma generate`
- [ ] T004 Extend `ITemplateData`, `ICreateTemplateData` with `audience`, `createdById` in `api/src/slices/agent/template/domain/template.types.ts`; map them in `api/src/slices/agent/template/data/template.mapper.ts` and `template.gateway.ts`; add `findVisible(where)` and `setAudience(id, audience, tx?)` to `ITemplateGateway` in `domain/template.gateway.ts` and its Prisma implementation
- [ ] T005 [P] Create the pure rule `api/src/slices/agent/template/domain/templateVisibility.ts`: `TemplateAudienceTypes`, `canSee`, `canManage`, `viewWhere` (research R2), exported from `domain/index.ts`
- [ ] T006 [P] Spec the rule in `api/src/slices/agent/template/domain/templateVisibility.spec.ts`: Owner sees and manages all; Admin sees own, admins, users and not others' private; manages only own; no creator → Owner only
- [ ] T007 Create `TemplateVisibilityService` in `api/src/slices/agent/template/domain/templateVisibility.service.ts`: `listFor(caller)`, `requireSee(caller, id)` (404 with the caller's words), `requireManage(caller, id)` (404 or 403 `TEMPLATE_NOT_YOURS`); provide and export it from `template.module.ts`
- [ ] T008 Create `@TemplateScoped({ source: 'id' | 'body.templateId', need: 'see' | 'manage', notFound? })` in `api/src/slices/agent/template/guards/templateScoped.decorator.ts` and `TemplateScopeGuard` in `guards/templateScope.guard.ts`, copied in shape from `api/src/slices/user/agentAccess/guards/` (agentScoped.decorator.ts, agentAccess.guard.ts); register the guard where `AgentAccessGuard` is registered
- [ ] T009 Add `audience`, `createdBy` (`{ id, name, email } | null`), `createdByMe`, `canManage` to `api/src/slices/agent/template/dtos/template.dto.ts`, and a `toCallerView(caller, templates)` that fills them (creator names in one user lookup) in `templateVisibility.service.ts`
- [ ] T010 Checkpoint: `npx jest src/slices/agent/template` green; `cd api && bun run build` typechecks

---

## Phase 3: User Story 1 — An Administrator sees only what concerns them (P1) 🎯 MVP

**Goal**: another Administrator's private template exists nowhere for them.

**Independent test**: quickstart checks 2, 4, 8, 10.

- [ ] T011 [US1] `GET /templates` returns `listFor(caller)` through `toCallerView` in `api/src/slices/agent/template/template.controller.ts`; `GET /templates/:id` carries `@TemplateScoped({ source: 'id', need: 'see' })`
- [ ] T012 [P] [US1] Scope `GET` routes (`need: 'see'`) in `api/src/slices/agent/templateFile/templateFile.controller.ts` and `GET :id/download` in `api/src/slices/agent/templateInstall/templateExport.controller.ts`
- [ ] T013 [P] [US1] `POST /agents`: `@TemplateScoped({ source: 'body.templateId', need: 'see', notFound: 'Template not found' })` in `api/src/slices/agent/agent/agent.controller.ts`
- [ ] T014 [P] [US1] Read tools apply the rule for the party the call is made for: `list_templates`, `get_template`, `list_template_files`, `read_template_file` in `api/src/slices/rancher/rancher.tool.ts`; `export_template` in `api/src/slices/agent/templateInstall/templateInstall.tool.ts`; `create_agent` in `api/src/slices/agent/agent/agentAdmin.tool.ts`; invisible → the tool's existing "not found"
- [ ] T015 [P] [US1] Install previews: a manifest id naming a template the caller cannot see reads `willCreate: false` with no other detail in `api/src/slices/agent/templateInstall/domain/templateInstall.service.ts`
- [ ] T016 [US1] Create `api/src/slices/agent/template/guards/templateRoutes.spec.ts`: walk every controller's route metadata, fail on any route with a template `:id` under `/templates` (and `POST /agents`) that has no `@TemplateScoped`, as `assistantBuildRoutes.spec.ts` does
- [ ] T017 [P] [US1] Extend tool specs for the read tools: `api/src/slices/rancher/rancher.tool.spec.ts` (or the spec beside it), `templateInstall.tool.spec.ts`, `agentAdmin.tool.spec.ts` — Admin B gets "not found" for A's private template
- [ ] T018 [US1] Checkpoint: `npx jest src/slices/agent/template src/slices/agent/templateFile src/slices/agent/templateInstall src/slices/rancher src/slices/agent/agent`

---

## Phase 4: User Story 2 — The creator chooses the audience (P1)

**Goal**: Private / Administrators / Users chosen on create and install, changed on the page; only creator or Owner changes anything.

**Independent test**: quickstart checks 2, 3, 9.

- [ ] T019 [US2] `createdById` from the caller (never the body) and optional `audience` (default private) on `POST /templates` in `template.controller.ts` + `dtos/createTemplate.dto.ts`; on both installs in `api/src/slices/agent/templateInstall/templateInstall.controller.ts`, `dtos/installFromGit.dto.ts`, `domain/templateInstall.service.ts`; an upgrade of an existing template requires `requireManage`
- [ ] T020 [US2] Pass `audience: 'admins'` explicitly where `RancherService` creates the assistant's template (`createWithId`) in `api/src/slices/rancher/domain/rancher.service.ts`
- [ ] T021 [US2] `need: 'manage'` on `PUT :id`, `PUT :id/skills`, `PUT :id/mcps`, `PUT :id/tools`, `DELETE :id` in `template.controller.ts` and on `PUT content`, `POST upload` in `templateFile.controller.ts`; keep `@ChangesAssistantIngredient` where it is
- [ ] T022 [US2] Add `PUT /templates/:id/audience` (`need: 'manage'`, `@ChangesAssistantIngredient('template','id')`, version check against `updatedAt`, 409 `TEMPLATE_CHANGED`) with `dtos/setTemplateAudience.dto.ts`; the plain change only (no User agents yet — US3 adds the check)
- [ ] T023 [P] [US2] Write tools apply `requireManage` and say whose it is: `set_template_skills`, `update_template`, `write_template_file` in `rancher.tool.ts`; `delete_template`, `set_template_mcps`, `set_template_tools`, `restart_template_agents` in `templateAdmin.tool.ts`; `create_template` and `install_template_from_git` take optional `audience`
- [ ] T024 [P] [US2] Admin data: `audience`, `createdBy`, `createdByMe`, `canManage` in `admin/slices/agent/template/domain/template.types.ts` and `data/template.mapper.ts` (strict decoding, as `agent.mapper.ts`); `setAudience()` in `domain/template.service.ts`, `data/template.gateway.ts`, `stores/template.ts` (patch with rollback, docs/state.md); regenerate the SDK (`cd admin && bun run build:api`) and revert unrelated generated drift
- [ ] T025 [P] [US2] Create `admin/slices/agent/template/utils/templateAudience.ts` (labels, one-line meanings, order) with `templateAudience.test.ts`
- [ ] T026 [US2] "Who sees it" segmented choice, Private first, in `admin/slices/agent/template/components/template/create/Provider.vue` and `admin/slices/agent/templateInstall/components/templateInstall/Provider.vue`
- [ ] T027 [US2] Template page: creator line and audience badge; the "Who sees it" control for `canManage`; edit controls hidden or disabled with "Only «name» or the Owner can change this template." otherwise, in `components/template/item/Provider.vue`, `Overview.vue`, `Form.vue`, `skills/Provider.vue`, `mcps/Provider.vue`, `tools/Provider.vue`
- [ ] T028 [US2] Tool specs for the write tools in `templateAdmin.tool.spec.ts` and the rancher tool spec: B refused on A's Administrators template with A's name; Owner allowed
- [ ] T029 [US2] Checkpoint: api jest for the template, templateFile, templateInstall, rancher slices; `cd admin && bun test slices/agent && npx nuxt typecheck`

---

## Phase 5: User Story 3 — Taking a template away from Users warns about their agents (P1)

**Goal**: lowering from Users names the Users' agents; keep or deny.

**Independent test**: quickstart check 7.

- [ ] T030 [US3] Add `denyInTx(tx, userId, agentIds)` to `api/src/slices/user/agentAccess/domain/agentAccess.service.ts` (moves or inserts `denied` entries, bumps the account's version, fires `onChanged`) with cases in its spec
- [ ] T031 [US3] Create `api/src/slices/agent/template/domain/templateAudience.service.ts`: `userAgentsBuiltFrom(templateId, caller)` (agents whose creator holds the User role, inside the caller's view) and `change(caller, id, audience, { agents, version })` that answers `TEMPLATE_AUDIENCE_HAS_USER_AGENTS` with the list, or saves with `keep`, or saves and calls `denyInTx` with `deny`, in one transaction; spec beside it
- [ ] T032 [US3] Route `PUT /templates/:id/audience` through `templateAudience.service.ts`; document the 409 in Swagger in `template.controller.ts`
- [ ] T033 [P] [US3] New tool `set_template_audience` in `api/src/slices/agent/template/templateAdmin.tool.ts` (topic `ToolTopics.Templates`, effect `write`, `agents` + `confirm`), spec in `templateAdmin.tool.spec.ts` (contracts/tools.md)
- [ ] T034 [US3] `admin/slices/agent/template/components/template/AudienceWarning.vue` (contracts/ui.md) wired to the store's `setAudience` on the 409, with Deny confirmed once more
- [ ] T035 [US3] Checkpoint: `npx jest src/slices/agent/template src/slices/user/agentAccess`

---

## Phase 6: User Story 4 — The list reads like the agents list (P2)

**Independent test**: quickstart check 6.

- [ ] T036 [US4] Creator mark (`admin/slices/agent/agent/components/agent/owner/Mark.vue` with `ownerMark` from `admin/slices/agent/agent/utils/agentOwnership.ts`) and audience badge on `components/template/list/Card.vue`, `Row.vue`, `Tile.vue`; All / Mine (`owner/Filter.vue`, `ownAgents`, `effectiveOwnerFilter`) above the list in `components/template/list/Provider.vue`, view state only

---

## Phase 7: User Story 5 — The Owner sees everything, own ones unmarked (P2)

**Independent test**: quickstart check 5.

- [ ] T037 [US5] Verify with the Owner fixture in `templateVisibility.spec.ts` and the list e2e that private templates of others appear marked and the Owner's own carry no mark (`agentCreator` returns null for the Owner's own); fix anything that differs in `list/Provider.vue`

---

## Phase 8: Polish

- [ ] T038 [P] e2e script `specs/047-template-visibility/e2e/audience.mjs` running quickstart checks 1–10 against a scratch stack
- [ ] T039 Visual check with Playwright at 390 px and 1440 px: list (Admin, Owner), create, a template page as creator and as another Administrator, the warning; console and network clean; screenshots in the scratchpad; one line on RANCH-61
- [ ] T040 Whole suites once: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd admin && bun test`, `bun run test:scripts`; then the PR, stating the twin-console check (plan.md, Principle II) and that Administrators now change only templates they created

---

## Dependencies

- Phase 2 blocks everything. US1 and US2 can proceed in parallel after it (different routes), but US2's T021 and US1's T011 touch the same controller: do them in sequence.
- US3 needs US2's audience route (T022).
- US4 and US5 need US2's admin data (T024).
- RANCH-62 needs T030 (`denyInTx`) and the `audience` column.

## Parallel examples

- After T004: T005, T006 together.
- US1: T012, T013, T014, T015 together, then T016.
- US2: T023, T024, T025 together.

## Implementation strategy

MVP is Phase 2 + US1: Administrators stop seeing each other's private
templates, and nothing else changes (every existing template is
Administrators). Then US2 (the choice), US3 (the warning), US4–US5 (the
look). Ship as one PR: the audience without the choice would leave every
new template private with no way to share it.
