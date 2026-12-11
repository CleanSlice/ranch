---
description: "Tasks for 048: a user's profile says which templates they get, and how many agents"
---

# Tasks: A user's profile says which templates they get, and how many agents

**Input**: `specs/048-profile-access/` — plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md. Builds on specs/047 (shipped in v0.3.156).

**Tests**: the spec asks for none by name; the project requires them where
they appear: a spec beside every assistant tool (docs/agent-tools.md), the
route tables that pin roles and guards (`routeRoles.spec.ts`,
`templateRoutes.spec.ts`), and the set rule every surface depends on.

**Running tests**: checkpoints name the affected tests, never the whole
suite: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`,
`cd admin && bun test slices/user`, `cd app && bun test slices/agent slices/profile`.
The whole suites run once, in T045. Never `bun run test` while a dev API runs.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US5 from spec.md

---

## Phase 1: Setup

- [X] T001 In worktree `ranch-61` on `feat/RANCH-62-profile-access` (rebased on main after #309): fetch `origin/main`, rebase if it moved, `cd api && bunx prisma generate && bun run generate`, `cd admin && npx nuxt prepare`, `cd app && npx nuxt prepare`

---

## Phase 2: Foundational (blocks every story)

- [X] T002 Create `api/src/slices/user/templateAccess/templateAccess.prisma` with `UserTemplateAccess` (userId @id, updatedById, createdAt, updatedAt) and `UserTemplateEntry` (userId, templateId → Template onDelete Cascade, list `'added'|'removed'`, createdAt; `@@id([userId, templateId])`, `@@index([templateId])`), each field commented as data-model.md says; add the back-relation `userEntries UserTemplateEntry[]` to `api/src/slices/agent/template/template.prisma`
- [X] T003 Create `api/src/slices/user/agentQuota/agentQuota.prisma` with `RoleAgentQuota` (role @id, quota Int, updatedById, timestamps) and `UserAgentQuota` (userId @id, quota Int, updatedById, timestamps)
- [X] T004 Write `api/prisma/migrations/<stamp>_profile_access/migration.sql` for the four tables (no data step: no row means "follows the role" and quota 0); `bun run generate`; check with `prisma migrate diff --exit-code` against a local database
- [X] T005 [P] Pure rule `api/src/slices/user/templateAccess/domain/templateOffer.ts`: `offeredIds(usersAudienceIds, entries)` = users ∪ added − removed; `entryNeeded(entry, audience)`; `isFollowingRole(entries)`; with `templateOffer.spec.ts` (FR-001, FR-002, data-model "no longer needed")
- [X] T006 [P] Pure rule `api/src/slices/user/agentQuota/domain/quotaRule.ts`: `quotaInForce(userRow, roleRow)` (user's, else role's, else `DEFAULT_USER_AGENT_QUOTA = 0` with its reason), `overBy(owned, quota)`; with `quotaRule.spec.ts`
- [X] T007 Add `countOwnedBy(userId): Promise<number>` to `IAgentGateway` in `api/src/slices/agent/agent/domain/agent.gateway.ts` and its Prisma implementation in `api/src/slices/agent/agent/data/agent.gateway.ts`; add it to every hand-built agent gateway fake the build then names (e.g. `api/src/slices/agent/assistantBuild/domain/__fixtures__/ranchWorld.ts`)
- [X] T008 Checkpoint: `cd api && bun run build`; `npx jest src/slices/user/templateAccess src/slices/user/agentQuota`

---

## Phase 3: User Story 1 — A User's templates follow the role, with exceptions (P1) 🎯 MVP

**Goal**: per-user added / taken-away templates on top of the Users audience.

**Independent test**: quickstart checks 1, 2, 3, 6.

- [X] T009 [US1] Domain in `api/src/slices/user/templateAccess/domain/`: `templateAccess.types.ts` (entries, view rows with `source`/`needed`, error codes `ACCESS_NOT_EDITABLE`, `ACCESS_LISTS_OVERLAP`, `ACCESS_CHANGED`, `TEMPLATE_REMOVAL_HAS_AGENTS`), `templateAccess.gateway.ts` (port: load, save in one transaction, removeUser, listDiffering), `index.ts`
- [X] T010 [US1] Data in `api/src/slices/user/templateAccess/data/templateAccess.gateway.ts` + `templateAccess.mapper.ts`: load the header and entries, replace the entries inside the editor's view and keep the others (as `api/src/slices/user/agentAccess/data/agentAccess.gateway.ts` does), version = header `updatedAt`
- [X] T011 [US1] `TemplateAccessService` in `api/src/slices/user/templateAccess/domain/templateAccess.service.ts`: `view(editor, userId)` and `replace(editor, userId, { added, removed, version, agents })`; who may edit whom through `refuseAccessEdit` (import from `#/user/agentAccess/domain/agentAccess.service`); the editor's view is `TemplateVisibilityService.listFor(editor)` from specs/047; a User target only (FR-003, FR-004); `offered(userId)` for later use by RANCH-64; `removeUser(userId)`
- [X] T012 [US1] DTOs `api/src/slices/user/templateAccess/dtos/{templateAccess.dto.ts,setTemplateAccess.dto.ts,index.ts}` per contracts/api.md
- [X] T013 [US1] `api/src/slices/user/templateAccess/templateAccess.controller.ts`: `GET` and `PUT /users/:id/template-access`, `@Roles(UserRoleTypes.Admin)`, errors mapped as `agentAccessErrorToHttp` does; module `templateAccess.module.ts` (imports TemplateModule, provides the service, exports it), registered in `api/src/app.module.ts`
- [X] T014 [US1] Remove an account's template entries where its agent and assistant access are removed (the same call site as `AgentAccessService.removeUser`)
- [X] T015 [P] [US1] Spec `api/src/slices/user/templateAccess/domain/templateAccess.service.spec.ts`: role templates, add, take away, never in both lists, entries outside the editor's view kept and not shown, Admin may not add a template they cannot see, non-User target refused
- [X] T016 [US1] Add the two routes to the role table in `api/src/slices/user/auth/guards/routeRoles.spec.ts` (or wherever the build says the new routes must be filed)
- [X] T017 [P] [US1] Admin slice `admin/slices/user/templateAccess/` mirroring `admin/slices/user/assistantAccess/`: `domain/` (types, gateway port, service), `data/` (gateway over the regenerated SDK, strict mapper), `stores/templateAccess.ts` (keyed by user id, upsert, docs/state.md), `plugins/di.ts`, `nuxt.config.ts`, `index.d.ts`; regenerate the SDK (`cd api && bun run generate:swagger`, `cd admin && bun run build:api`) and keep only this feature's drift
- [X] T018 [US1] `admin/slices/user/templateAccess/components/templateAccess/Card.vue` (title, "Follows the User role" / "N exceptions", "N templates") and `Editor.vue` (role templates with source, taken-away list, add picker of the editor's visible templates, take away / clear row actions, "no longer needed" entries) per contracts/ui.md
- [X] T019 [US1] Access section in `admin/slices/user/user/components/user/item/Provider.vue`: under Account, "Access — What «first name» can reach", cards Agent access (today's `AgentAccessEditor`), Templates, Agents (US3); Templates and Agents only for a User account
- [X] T020 [US1] Checkpoint: `npx jest src/slices/user/templateAccess src/slices/user/auth/guards`; `cd admin && bun test slices/user && npx nuxt typecheck`

---

## Phase 4: User Story 2 — Taking a template away warns about the User's agents (P1)

**Independent test**: quickstart checks 4, 5.

- [X] T021 [US2] In `templateAccess.service.ts`: when `replace` newly takes away templates the account owns agents built from (`IAgentGateway.findByTemplateId` + `createdById`, inside the editor's agent reach) and `agents` is absent → `TEMPLATE_REMOVAL_HAS_AGENTS` with those agents, nothing saved; `deny` → `AgentAccessService.adjust(editor, userId, { allow: [], deny, clear: [] })` first, then the entries; `keep` → entries only
- [X] T022 [P] [US2] Cases in `templateAccess.service.spec.ts`: no owned agents → no warning; owned → 409 with names; keep; deny calls `adjust` and saves; agents outside the editor's reach not named
- [X] T023 [US2] `admin/slices/user/templateAccess/components/templateAccess/AgentsWarning.vue`: the dialog of contracts/ui.md, "Deny this agent" / "Deny these agents" confirmed once more; reuse the structure of `admin/slices/agent/template/components/template/AudienceWarning.vue`
- [X] T024 [US2] Checkpoint: `npx jest src/slices/user/templateAccess src/slices/user/agentAccess`

---

## Phase 5: User Story 3 — A User may own a set number of agents (P1)

**Independent test**: quickstart checks 7, 8, 9, 10.

- [X] T025 [US3] Domain, data, DTOs in `api/src/slices/user/agentQuota/{domain,data,dtos}/`: `AgentQuotaService` with `quotaOf(userId)` (quota, source, roleQuota, owned via `countOwnedBy`, over), `setForUser`, `resetForUser`, `setRoleQuota` (Owner), `roleOffer()` (role quota, count of templates with the Users audience, every User with an own quota or any template entry), `removeUser`
- [X] T026 [US3] `api/src/slices/user/agentQuota/agentQuota.controller.ts`: `GET/PUT/DELETE /users/:id/agent-quota` (Admin, `refuseAccessEdit`, User targets only), `GET /role-offer` and `PUT /role-offer/quota` (`@Roles(UserRoleTypes.Owner)`); module registered in `api/src/app.module.ts`; routes filed in `routeRoles.spec.ts`
- [X] T027 [P] [US3] Specs `api/src/slices/user/agentQuota/domain/agentQuota.service.spec.ts` and `agentQuota.controller.spec.ts`: role default 0, own number, reset, lowering below owned saves and reports `over`, Owner-only role routes, stale version 409
- [X] T028 [P] [US3] Admin slice `admin/slices/user/agentQuota/` (domain, data, `stores/agentQuota.ts` holding per-user quotas and the role offer, plugin, nuxt config)
- [X] T029 [US3] `admin/slices/user/agentQuota/components/agentQuota/Card.vue`: "N of M", "From the User role" / "Set for «first name»", number field, Save, "Use the role's number", the over-quota line of contracts/ui.md
- [X] T030 [US3] `admin/slices/user/agentQuota/components/agentQuota/RoleCard.vue` (What Users get: the role's number, "Users cannot create agents" at 0, templates offered to Users with a link to the templates list, people who differ) and `<AgentQuotaRoleCard v-if="isOwner" />` in `admin/slices/setting/pages/settings/agents.vue`
- [X] T031 [US3] Checkpoint: `npx jest src/slices/user/agentQuota src/slices/user/auth/guards`; `cd admin && bun test slices/user slices/setting && npx nuxt typecheck`

---

## Phase 6: User Story 4 — The same through the Ranch assistant (P2)

**Independent test**: quickstart check 11.

- [X] T032 [P] [US4] `api/src/slices/user/templateAccess/templateAccess.tool.ts`: `get_user_templates`, `set_user_templates` (add / remove / clear merged onto the current state with its version; `agents` keep or deny; deny needs `confirm`), topic `ToolTopics.UsersKeys`, judged for `callerParty(httpRequest)`; spec `templateAccess.tool.spec.ts`
- [X] T033 [P] [US4] `api/src/slices/user/agentQuota/agentQuota.tool.ts`: `get_user_agent_quota`, `set_user_agent_quota` (quota or reset), `set_role_agent_quota` (Owner); spec `agentQuota.tool.spec.ts`
- [X] T034 [US4] File the new write tools where the build requires it (e.g. the walks in `api/src/slices/mcp/*.spec.ts`), and run `npx jest src/slices/mcp src/slices/user`

---

## Phase 7: User Story 5 — The app console stops showing cluster slots (P2)

**Independent test**: quickstart checks 12, 13.

- [X] T035 [P] [US5] `app/slices/agent/composables/useAgentFleet.ts`: no capacity request or timer; `app/slices/agent/stores/agent.ts`: drop `capacity`, `fetchCapacity` and their reset; keep the links request as it is
- [X] T036 [P] [US5] Remove the free-slots line from `app/slices/agent/components/agent/workspace/Rail.vue` and `app/slices/agent/components/agent/workspace/Provider.vue`
- [X] T037 [P] [US5] Remove the free number and slot scale from `app/slices/profile/components/profile/Fleet.vue` and its `capacity` prop in `app/slices/profile/pages/profile.vue`; delete `app/slices/profile/utils/slotScale.ts` and its test if nothing else imports them
- [X] T038 [US5] Remove `list.slots_free` and `profile.slots_free` from the slices' `i18n/locales/en.json`, run `bun run i18n:sync`, then `bun run locale:check`; drop any type (`IClusterCapacityData`) the app no longer uses
- [X] T039 [US5] Checkpoint: `cd app && bun test slices/agent slices/profile && npx nuxt typecheck` (revert SDK files the app typecheck regenerates)

---

## Phase 8: Polish

- [X] T040 [P] e2e `specs/048-profile-access/e2e/profile-access.mjs` and seed `e2e/seed.cjs` running quickstart checks 1–11 against a local stack
- [X] T041 Update docs where the rules live: `docs/agent-tools.md` lists the five tools if it enumerates tools; `CLAUDE.md` and `.specify/memory/constitution.md` only if a rule there became wrong
- [X] T042 Visual check with Playwright at 390 px and 1440 px: the profile's Access section (User account as Admin and as Owner), the Templates editor with the warning, the Agents card, Settings → Agents as Owner and as Admin, the app console's rail, workspace and profile as Owner, Admin and User; console and network clean; screenshots in the scratchpad; one line on RANCH-62
- [X] T043 Lint and format only the changed API files (`npx eslint <files>`, `npx prettier --write <files>`), never `bun run lint`
- [X] T044 Release bump in the root `package.json`
- [ ] T045 Whole suites once: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest`, `cd admin && bun test`, `cd app && bun test`, `bun run test:scripts`; then the PR, stating the twin-console check (plan.md, Principle II: `user` twin needs nothing in app; `agent` twin loses capacity in app on purpose)

---

## Dependencies

- Phase 2 blocks everything.
- US1 → US2 (the warning is part of `replace`).
- US3 is independent of US1/US2 at the API; its admin card shares the Access section (T019).
- US4 needs the services of US1–US3.
- US5 is independent of everything else: it can be done and checked first.

## Parallel examples

- After T004: T005, T006, T007 together.
- US1: T015 and T017 while T018 waits on T017.
- US3: T027 and T028 together.
- US4: T032 and T033 together.
- US5: T035, T036, T037 together.

## Implementation strategy

MVP is Phase 2 + US1: Users get templates by role with per-user exceptions,
edited on the profile. US2 makes taking a template away safe, US3 the quota,
US4 the assistant, US5 the app's slots. Ship as one PR: RANCH-64 needs all of
US1–US3, and US5 is small. US5 may go first as its own commit if the PR waits.
