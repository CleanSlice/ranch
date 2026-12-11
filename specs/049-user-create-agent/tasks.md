---
description: "Tasks for 049: a User creates an agent of their own"
---

# Tasks: A User creates an agent of their own

**Input**: `specs/049-user-create-agent/` — plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md. Builds on RANCH-61 (v0.3.156) and RANCH-62 (v0.3.157).

**Tests**: the spec asks for none by name; the project requires them where they appear: the creation rule (quota under concurrency, offered templates, names), the route role table, and the pure preview placement.

**Running tests**: checkpoints name the affected tests: `cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`, `cd app && bun test slices/agent`. Whole suites once, in T036. Never `bun run test` while a dev API runs.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US5 from spec.md

---

## Phase 1: Setup

- [ ] T001 In worktree `ranch-61` on `feat/RANCH-64-user-create-agent` (rebased on main after 0.3.157): fetch `origin/main`, rebase if it moved; `cd api && bunx prisma generate && bun run generate`; `cd app && npx nuxt prepare`

---

## Phase 2: Foundational (blocks every story)

- [X] T002 Create `api/src/slices/agent/agent/domain/userAgent.service.ts` with `offer(caller)` per research R5 (User: `TemplateAccessService.offered` + `AgentQuotaService.quotaOf`; operator: `TemplateVisibilityService.listFor`, quota null; `reason` `quota_zero` / `quota_reached` / `no_templates`), each template with name, description, cpu, memory and counts of skills, tool servers, knowledge bases; provide it from `agent.module.ts` (import `TemplateAccessModule`, `AgentQuotaModule`, watching for module cycles: `forwardRef` where `AgentModule` is already imported by them)
- [X] T003 Add `api/src/slices/agent/agent/dtos/userAgent.dto.ts` (`AgentOfferDto`, `CreateMyAgentDto` with `templateId`, `name` trimmed, 1–64 characters) and export it from `dtos/index.ts`
- [X] T004 Create `api/src/slices/agent/agent/me.controller.ts` with `GET /me/agent-offer` (`@Roles(UserRoleTypes.User)`, which admits every signed-in person) and register it in `agent.module.ts`; file the route in `api/src/slices/user/auth/guards/routeRoles.spec.ts` if the table asks
- [X] T005 Regenerate the app SDK: `cd api && bun run build && bun run generate:swagger`, `cd app && bun run build:api`; keep only this feature's drift
- [X] T006 Checkpoint: `npx jest src/slices/agent/agent src/slices/user/auth/guards`

---

## Phase 3: User Story 1 — A User creates an agent from an offered template (P1) 🎯 MVP

**Independent test**: quickstart checks 1, 2, 3, 7, 8.

- [X] T007 [US1] `userAgent.service.ts` `create(caller, { templateId, name })`: per-account in-process lock (promise chain keyed by user id, with the reason: one API process, `replicas: 1`, CLEAN-140; an advisory lock if that changes); inside it: template offered (User) or visible (operator) else 404 "Template not found"; own-name clash, case-insensitive → `NAME_TAKEN`; User: `countOwnedBy` ≥ quota → `QUOTA_REACHED`; `AgentStatusService.getCapacity()` with `freeAgentSlots === 0` → `NO_ROOM` (null capacity does not refuse); then `AgentDeployService.createAgent` with the template's model, resources, config and knowledge, `isPublic: false`, `allowedOrigins: []`, `createdById` = caller
- [X] T008 [US1] `POST /me/agents` in `me.controller.ts` mapping the codes of contracts/api.md (409 with `code`, 404, 400); answer the agent as `GET /agents/:id` returns it to its creator
- [X] T009 [P] [US1] Spec `api/src/slices/agent/agent/domain/userAgent.service.spec.ts`: offered template creates with everything from the template and private; not-offered → 404; name clash → `NAME_TAKEN`; two concurrent creates at quota−1 → one created, one `QUOTA_REACHED`; `NO_ROOM` at 0 free slots; operator not counted
- [ ] T010 [P] [US1] App data: `app/slices/agent/domain/agent.types.ts` (`IAgentOffer`, `IAgentOfferTemplate`, error class `CreateMineRefused` with `code`), `data/agent.mapper.ts` (strict `toOffer`), `data/agent.gateway.ts` + `domain/agent.service.ts` (`getOffer`, `createMine`), `stores/agentOffer.ts` (the offer; `refresh`), created agent upserted into `stores/agent.ts`
- [ ] T011 [P] [US1] Pure `app/slices/agent/utils/previewPlacement.ts` (+ `previewPlacement.test.ts`): run `orbitLayout` over the person's agents plus the new one (status `pending`, the template's resources) and return its ring index, angle and the rings
- [ ] T012 [US1] `app/slices/agent/components/agent/create/TemplateCard.vue` (radio-like button, `aria-pressed`, name, description, `cpu · memory`, counts) and `Summary.vue` (template, resources, access Private)
- [ ] T013 [US1] `app/slices/agent/components/agent/create/OrbitPreview.vue`: the hub `LandingBrandLogo variant="mark"` in the centre, the person's agents, the new node from `previewPlacement` (dashed, breathing, initials, label), rings drifting (US4 shares the style)
- [ ] T014 [US1] `app/slices/agent/components/agent/create/Provider.vue` and `app/slices/agent/pages/agents/create.vue` (replacing the placeholder and its role redirect): header with "N of M agents" for a User, 01 Template, 02 Name (label, neutral placeholder), 03 Access (Private), aside with preview, summary, submit "Put on the orbit" or a disabled button naming what is missing, Cancel; submit errors per contracts/ui.md; on success `navigateTo` the agent's page
- [ ] T015 [US1] `app/slices/agent/components/agent/launch/FirstLaunch.vue` and its use in `app/slices/agent/pages/agents/[id].vue` (or the chat provider that hosts the launch overlay): while `firstDeployedAt` is null and `useAgentLaunch` is running or failed, the prototype's launch screen (orbit with the node lighting up, "Step N of 5", the five steps, summary, Open chat when ready, Back to agents, the 037 way forward on failure); the chat afterwards; restarts keep today's overlay
- [ ] T016 [US1] English strings in `app/slices/agent/i18n/locales/en.json` under a `create` group (and `launch` additions), copy decided in script as keys; drop the old `create_stub` keys; `bun run i18n:sync`
- [ ] T017 [US1] Checkpoint: `npx jest src/slices/agent/agent`; `cd app && bun test slices/agent && npx nuxt typecheck`; `bun run i18n:check && bun run locale:check`

---

## Phase 4: User Story 2 — The form is closed at the limit (P1)

**Independent test**: quickstart check 5 and a double submit (check 4).

- [ ] T018 [US2] `app/slices/agent/components/agent/create/Closed.vue`: `quota_reached` ("You have N of N agents. An administrator can raise the limit."), `quota_zero`, `no_templates`, each with Back to agents; `Provider.vue` shows it instead of the form from the offer, and turns into it on `QUOTA_REACHED` at submit
- [ ] T019 [US2] New agent in `app/slices/agent/components/agent/workspace/Rail.vue`, `workspace/Provider.vue` and `pages/agents/index.vue`: shown for every person with an offer that allows creating, disabled with the reason at the limit, absent at quota 0; operators as today (`canCreate` becomes the offer's answer)
- [ ] T020 [US2] Checkpoint: `cd app && bun test slices/agent && npx nuxt typecheck`

---

## Phase 5: User Story 3 — No template, or no room on the cluster (P2)

**Independent test**: quickstart check 6 and a forced `NO_ROOM`.

- [ ] T021 [US3] In `Provider.vue`: `NO_ROOM` keeps the choice and the name and shows "No room on the cluster right now. Try again in a while." above the button; 404 on submit refreshes the offer and says the template is no longer offered
- [X] T022 [US3] Cases for `NO_ROOM` and a template taken away between offer and submit in `userAgent.service.spec.ts`

---

## Phase 6: User Story 4 — The orbit moves gently, our logo in the centre (P3)

**Independent test**: quickstart check 10.

- [ ] T023 [US4] Ring drift in `app/slices/agent/components/agent/workspace/Orbit.vue` (and the same rule in `OrbitPreview.vue`): each ring scales 0.985–1.015 over 14–22 s, staggered (`transform-box: fill-box; transform-origin: center`), nodes still; nothing under `prefers-reduced-motion` (research R8, the amplitude's reason in a comment)

---

## Phase 7: User Story 5 — Administrators keep creating as before (P3)

**Independent test**: quickstart check 9.

- [ ] T024 [US5] Operators on `/agents/create`: templates they can see, no "N of M" line, not counted; check `me.controller` answers an Admin and the Owner the same way and that `POST /agents` (admin console) is unchanged (API half done: operator branch shared by Admin and Owner, covered in userAgent.service.spec.ts; `POST /agents` untouched)

---

## Phase 8: Polish

- [ ] T025 [P] e2e `specs/049-user-create-agent/e2e/user-create.mjs` running quickstart checks 1, 4–9 against a local stack (seed from 047, quota and offer from 048)
- [ ] T026 Visual check with Playwright at 390 px and 1440 px: `/agents/create` as User (form, preview, every closed state, `NAME_TAKEN`, `NO_ROOM`), the first launch screen, the agents list with New agent enabled / disabled / absent, as Admin; reduced motion; console and network clean; screenshots in the scratchpad; one line on RANCH-64
- [ ] T027 Lint and format only the changed API files; app files patched by hand (no Prettier on app)
- [ ] T028 Release bump in the root `package.json`
- [ ] T029 Whole suites once: api jest, `cd admin && bun test`, `cd app && bun test`, `bun run test:scripts`; then the PR, with the twin-console note (plan.md, Principle II) and that `create_agent` stays operator-only

---

## Dependencies

- Phase 2 blocks everything. US1 needs T002–T005.
- US2 and US3 build on US1's page and service.
- US4 is independent (map CSS) and can go any time; the preview shares its style.
- US5 is a check over US1.

## Parallel examples

- US1: T009, T010, T011 together; then T012, T013; then T014.
- US4 alongside any of US1–US3.

## Implementation strategy

MVP is Phase 2 + US1 + US2: a User creates within the quota and never fills a form in vain. Then US3, US4, US5. Ship as one PR.
