# Implementation Plan: Close the access-control holes found by the security audit

**Branch**: `fix/RANCH-8-audit-access-holes` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/042-audit-access-holes/spec.md`

**Ticket**: [RANCH-8](https://tasks.dreamvention.com/dreamvention/browse/RANCH-8/) `[ADMIN][APP]` — the admin console changes (warning block, editor note); the app console is checked and keeps working with real sign-ins only.

## Summary

The audit of `59c1df86` confirmed three holes and two owner-decided leads.
Each fix puts an existing promise back on a door that bypassed it. No new
capability.

1. **Accounts (P1, audit §1).** A limited Admin's new account gets a copy of
   the creator's access lists in the transaction that creates it, under the
   creator's lock. Changing the password or sign-in email of an account that
   reaches beyond the Admin is refused. Widening was already refused by the
   lists' ceiling check, and now gets pinning specs. The admin console's
   new-account form shows an amber warning above "Create user" for a limited
   Admin. `create_user` says the same.
2. **Chat credentials (P1, audit §3).** `clientIdFromJwtPayload` becomes an
   allowlist. It accepts a console session, an embed token, or the agent's own
   token, and nothing else. That one function feeds every chat surface: the
   HTTP routes, `BridleChatAuthGuard`, `/ws/client` and `/ws/me`. Purpose
   tokens get a `typ`, which their own endpoints tolerate, so old tokens keep
   working there. Chat paths also re-read whether the account is live, and
   disabling an account closes its sockets.
3. **Secret stores (P2, audit §2).** A `WorkspaceFiles` facade in the file
   slice is the only thing the caller-facing surfaces hold. It refuses or
   skips `data/secrets/`, `data/channels/`, `data/channels.json` and
   `browser-state/`, matching the path after normalisation, for every caller.
   Export skips these paths and leaves a note in the archive. Import never
   removes them. The write-only census refuses a controller or tool that holds
   the raw `IFileGateway` unless it is filed.
4. **Grants (P2, C10).** `AssistantAccountAccess.grantedById` records who made
   the custom pick in force. At call time, `canManage` line 4 also requires
   that the granter is live and is the Owner, or is an Admin who reaches the
   agent today. The refusal names the ability and the agent, never the
   granter. The admin editor shows a note to a limited Admin.
5. **Tool-server sign-in (P2, C11).** `start_mcp_oauth` refuses every
   non-Owner on the Ranch assistant, and refuses a `subject` that is not the
   caller's own on any agent. The runtime path accepts only the Owner's chat
   identity on the assistant. The state records who started it, and the
   callback re-checks before the code exchange. The migration drops pending
   states.

## Technical Context

**Language/Version**: TypeScript 5.x. API on NestJS 11 + Prisma 6 (`api/`), consoles on Nuxt 4 / Vue 3.5 / Pinia (`admin/`, `app/`).

**Primary Dependencies**: none new. `@nestjs/jwt` (existing), `@tabler/icons-vue` (`IconAlertTriangle`, already used by the admin console), AWS S3 SDK through the existing `S3FileGateway`.

**Storage**: PostgreSQL through Prisma. One migration: two columns, one backfill, one delete of pending OAuth states ([data-model.md](./data-model.md)). S3 workspace objects are not changed.

**Testing**: api jest per affected path (`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path> --maxWorkers=2`), the whole suite once before the PR. Consoles: `bun test slices/user`, `npx nuxt typecheck` in `admin`. Root: `bun run test:scripts`, `bun run locale:check`. Browser: playwright-core scripts in `specs/042-audit-access-holes/e2e/` on the 032 libs, at 390 and 1440 px, plus `specs/032-agent-user-access/e2e/all.mjs` for regressions ([quickstart.md](./quickstart.md)).

**Target Platform**: Linux containers (API), browsers (consoles); browser-pool auth proxy (`k8s/browser-pool-image/auth-proxy.mjs`) unchanged.

**Project Type**: web service + two web consoles.

**Performance Goals**: no regression. Two new reads per request at most, both indexed: `liveAccount` on chat requests and handshakes, and the granter's reach on grant-only tool calls. The access-list reads already happen on every call, uncached by design (`agentAccess.service.ts:97-101`).

**Constraints**: a refusal never names or counts a hidden agent, and never names a granter. Purpose tokens issued before the release keep working for their own job until they expire. No deployment or secret change: one `JWT_SECRET` stays.

**Scale/Scope**: 5 slices in api (`user/user`, `user/agentAccess`, `user/assistantAccess`, `bridle`, `agent/file`, plus small edits in `browser`, `integration`, `mcpServer/oauth`, `mcp`, `agent/agent`, `setup/writeOnly`), 2 admin slices (`user/user`, `user/assistantAccess`), 0 app code.

## Constitution Check

*Gate before Phase 0, re-checked after Phase 1.*

| Principle | Before research | After design |
|---|---|---|
| I. The slice is the unit | Pass. Every change sits in the slice that owns it. | Pass. Cross-slice needs go through public surfaces. Account creation reaches the lists through `AgentAccessService.seedCreated`, which is called from the `user/user` gateway inside its transaction, the same pattern as `allowCreated` from `agent/agent`. The assistant switch is reached through `IAssistantAvailability`. The secret-store rule lives in `agent/file/domain`. `grantedBy` travels on `ICallerParty`. |
| II. Twin consoles | Needs a check: `user`, `bridle`, `agent` are twin slices. | Pass. research R8: the app has no account form, no assistant editor and no file browser. Its chat sends only console or share credentials (`app/slices/bridle/data/bridle.gateway.ts:96-112`). The SDK is regenerated in both consoles. The PR states this. |
| III. Secrets behind `api/` | Pass. No new credential or env var. | Pass. Story 3 *strengthens* it. No secret value is printed in specs, e2e or tickets (e2e markers are random canaries). |
| IV. One entity, one store | Needs a check: the form needs "is the viewer limited". | Pass. The viewer's own `UserDto` (already carrying `agentAccess`) is read through `useUserStore().fetchById`, rendered by id. No second copy and no new store. |
| V. Console window, chat hands | Needs a check: does any change add a console capability? | Pass. Nothing new is added. Each console behaviour change has its tool twin: `create_user` note (FR-005a), `update_user` refusal, file tools, `start_mcp_oauth`. Every touched tool keeps `topic/title/template/effect`, its audience and its specs. The reviewer checklist in `docs/agent-tools.md` §Review checklist is covered: the person argument (`subject`) is checked against the party; the "not found / owner-only" answers are reused; no result carries a secret (Story 3). |
| VI. English source, generated translations | Pass. Admin is English-only. | Pass. No `app` copy. If any app string were added it would go through `en.json` + `i18n:sync`; none is planned. |
| VII. A rule stays a rule | Pass. Every decision is a lookup or a set comparison; no model judgment. | Pass. |
| Generated code | Regenerate SDKs after api changes. | Pass. No DTO shape changes, so the expected diff is empty. Regenerate anyway (`cd api && bun run generate:swagger`, `cd admin && bun run build:api`, `cd app && bun run build:api`). |
| Quality gate 4 (magic numbers) | — | Values with reasons: the 10-minute OAuth state TTL is existing (`mcpOauth.service.ts:29`); dropping pending states rests on it. `--maxWorkers=2` follows CLAUDE.md, where api jest workers are about 3 GB each. |

No principle is bent. Complexity Tracking is empty.

**Docs to update in the same PR** (CLAUDE.md: rules and docs agree):

- `docs/agent-tools.md`:
  - "What the assistant offers a person: the grant" (:931-968): the granter clause.
  - "Secrets" (:1183-1224): workspace files and the census section.
  - Review checklist: `subject` must be the caller's own.
- `docs/guides/auth.md:80-101`: the accepted chat credential kinds and the purpose `typ`s.
- `specs/034-rancher-access/spec.md:73-95` and `specs/032-agent-user-access/contracts/acting-party.md:213-232`: the CLEAN-254 amendment ("works on every agent the person reaches, whoever ticked it") gets a RANCH-8 amendment. With an Admin's pick, it works only within that Admin's current reach.
- `.specify/memory/constitution.md`: no change needed.

## Project Structure

### Documentation (this feature)

```text
specs/042-audit-access-holes/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   ├── accounts.md
│   ├── chat-credentials.md
│   ├── workspace-files.md
│   ├── assistant-grants.md
│   └── tool-server-signin.md
├── e2e/                 # added by the tasks: accounts, chat-credentials, files, grants, signin, all
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks), not created here
```

### Source Code (real files to touch, per story)

```text
api/
├── prisma/migrations/2026120xxxxxxx_audit_access_holes/migration.sql   # US4, US5
└── src/slices/
    ├── user/user/                                   # US1
    │   ├── user.controller.ts          create → seeded tx; update → reachesBeyond
    │   ├── user.tool.ts                create_user note + seed; update_user refusal; disable → accountDisabled
    │   ├── domain/user.gateway.ts      create(data, { within })
    │   ├── domain/userEdit.ts          USER_EDIT_REFUSALS.reachesBeyond
    │   ├── data/user.gateway.ts        $transaction around create
    │   ├── user.controller.spec.ts, user.tool.spec.ts
    ├── user/agentAccess/                            # US1, US2, US4
    │   ├── domain/agentAccess.service.ts   seedCreated, reachesBeyond, accountDisabled, granterReaches
    │   ├── domain/agentAccess.gateway.ts   copyCeiling(tx, from, to)
    │   ├── domain/agentAccess.types.ts     IAssistantAvailability.withholdFor
    │   ├── data/agentAccess.gateway.ts     copyCeiling (locks creator then new)
    │   ├── domain/__fixtures__/agentAccess.ts
    │   └── domain/agentAccess.ceiling.spec.ts, agentAccess.service.spec.ts   # copy, beyond, FR-005 pins
    ├── user/assistantAccess/                        # US1 (withholdFor), US4
    │   ├── assistantAccess.prisma          grantedById
    │   ├── assistantAccess.wiring.ts       withholdFor
    │   ├── domain/assistantAccess.service.ts   setAccount sets grantedById; grantFor → grantedBy
    │   ├── domain/assistantAccess.types.ts     IAssistantGrant.grantedBy
    │   ├── domain/assistantToolPolicy.service.ts
    │   ├── data/assistantAccess.gateway.ts, data/assistantAccess.mapper.ts
    │   └── *.spec.ts
    ├── user/auth/                                   # US2
    │   ├── domain/auth.types.ts            typ union + isPurposeToken
    │   ├── guards/jwtAuth.guard.ts         refuse purpose typ
    │   └── guards/jwtAuth.guard.spec.ts, domain/auth.service.spec.ts
    ├── bridle/                                      # US2
    │   ├── domain/chatIdentity.ts          allowlist
    │   ├── domain/consoleReach.service.ts  liveAccount first
    │   ├── domain/chatIdentity.spec.ts, consoleReach.service.spec.ts
    │   ├── bridle.controller.spec.ts, bridle.acting.spec.ts
    │   ├── guards/bridleChatAuth.guard.spec.ts
    │   └── handlers/bridleClientWs.handler.spec.ts, activity/activityWs.handler.spec.ts
    ├── browser/                                     # US2
    │   ├── data/browserless.client.ts (+ .spec.ts:158 exact payload)   typ 'vnc'
    │   └── browser.extension.controller.ts (+ spec)                    typ 'ext-browser'
    ├── integration/integration.extension.controller.ts (+ spec)        # US2 typ 'ext-integration'
    ├── agent/file/                                  # US2 (open-link typ), US3
    │   ├── domain/secretStorePaths.ts (+ .spec.ts)  new
    │   ├── domain/workspaceFiles.ts (+ .spec.ts)    new facade
    │   ├── domain/openLink.service.ts (+ spec)      typ 'open-link'; mint refuses secret paths
    │   ├── domain/fileProposal.service.ts, workspaceArchive.service.ts, syncGuard.service.ts
    │   ├── file.controller.ts, fileImport.controller.ts, file.tool.ts, file.module.ts
    │   └── file.controller.spec.ts (new), file.tool.spec.ts, fileImport.controller.spec.ts,
    │       file.controller.raw.spec.ts, domain/workspaceArchive.service.spec.ts
    ├── setup/writeOnly/writeOnly.census.spec.ts     # US3 new section
    ├── mcp/                                         # US3, US4, US5
    │   ├── tooling.ts                      manageCaller grantedBy, grantNotCoveringRefusal in agentNotFound
    │   ├── interfaces/assistant-grant.interface.ts
    │   ├── services/handlers/mcp-tools.handler.ts   noteAssistantGrant carries grantedBy
    │   └── tool-secrets.spec.ts, assistantGrantReach.spec.ts, assistantGrantCaller.spec.ts,
    │       narrowedLists.spec.ts, toolReach.spec.ts
    ├── agent/agent/domain/agentPermission.service.ts (+ spec)   # US4 line 4 + IAgentReach.granterReaches
    ├── agent/peer/domain/peer.service.spec.ts                  # US4 regression only
    └── mcpServer/                                   # US5
        ├── mcpServer.prisma               McpOauthState.startedById, startedVia
        └── oauth/mcpOauth.tool.ts, mcpOauth.controller.ts, domain/mcpOauth.service.ts,
            mcpOauth.module.ts (+ AgentAccess import), *.spec.ts

admin/slices/
├── user/user/
│   ├── components/user/create/Provider.vue   viewer row → ceilingWarning
│   ├── components/user/item/Form.vue         amber block above the buttons
│   └── stores/user.ts                         viewerLimited getter (reads the viewer's row)
└── user/assistantAccess/components/assistantAccess/
    ├── AccountRow.vue                          AccessNote
    └── Advanced.vue                            AccessNote

admin/slices/setup/api/, app/slices/setup/api/   # regenerated SDK (expected empty diff)
docs/agent-tools.md, docs/guides/auth.md, specs/034-rancher-access/spec.md,
specs/032-agent-user-access/contracts/acting-party.md
k8s/browser-pool-image/auth-proxy.mjs            # read, not changed
```

**Structure Decision**: the existing slice layout, `api/src/slices/<slice>` and `admin/slices/<slice>`. The two new files are `agent/file/domain/secretStorePaths.ts` and `agent/file/domain/workspaceFiles.ts`, plus the e2e folder.

**Task-list rule (CLAUDE.md "Running tests")**: every checkpoint in `tasks.md` names the jest paths it affects, as in the table in [quickstart.md](./quickstart.md) §2, with `--maxWorkers=2`. It never sends a checkpoint to the full api suite. The full suite runs once, before the PR.

**Suggested order**: US2 (smallest change, P1) → US1 → US3 → US5 → US4. US4 and US5 share the migration, so it lands with whichever comes first and the other adds to it before the PR.

## Open questions for the owner

1. **`browser-state/` as a secret store.** It holds people's browser cookies. It is written through the workspace file gateway and served by the file routes today. The plan adds it to the deny set under the spec's "if more are found during planning" assumption. As a result, Admins can no longer download or export those files. Confirm.
2. **Two grants (spec edge case).** "A User holds the same ability from two grants, a limited Admin's and the Owner's: the Owner's applies." That cannot happen in the current model. A person has one setting in force: their account row, or the role row when there is none (`assistantAccess.service.ts:287-294`). A limited Admin's account pick replaces the Owner's role pick for that person. The plan keeps the model and evaluates the one pick in force. If the owner wants the role pick to still widen, it is a separate model change.
3. **Runtime start on the assistant.** The plan refuses an agent-wide sign-in on the Ranch assistant through the runtime path. The runtime cannot say who asked for it, so only the Owner's own subject (`admin`) is accepted. If the runtime starts agent-wide sign-ins for the Owner on the assistant, the Owner uses the tool instead. The runtime source is not in this repo; confirm nothing relies on it.

## Complexity Tracking

Empty: no principle is waived.
