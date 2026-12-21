# Implementation Plan: Close the confirmed findings of the security audit

**Branch**: `fix/RANCH-79-close-audit-findings` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/050-close-audit-findings/spec.md`. Research: [research.md](./research.md) and the six files under `research/`.

## Summary

Forty-six items (41 findings, five rules) are closed in fourteen pull requests grouped by story, each carrying its fixes and the checks that fail before them. Most fixes are small and local; seven shared pieces carry the rest: one predicate for "released build", one options helper for every token module, schema parsing in the tool dispatcher, one rule for bytes sent to a browser, one check for outside addresses, an Owner-only settings table with reasons, and a sealed-column layer for stored secrets.

Three things shape the order. An upgrade must never stop on a setting the operator has not heard of, so only the signing secret refuses a start (research R2–R6). The shared hub key is retired in three steps with the runtime release between them (R7). And the spec, this plan and the task list stay on the working branch until the last pull request, because they list defects that are still open.

## Technical Context

**Language/Version**: TypeScript 5. `api`: NestJS 11, run by Bun in the image and by jest under Node in tests. Consoles: Nuxt 4, Vue 3. Extension: plain JavaScript. Pool proxy: a Node script in `k8s/browser-pool-image`. Runtime: its own repository.

**Primary Dependencies**: Prisma, `@nestjs/jwt`, zod (tool schemas), the tool protocol SDK 1.10.0. New: one argon2id implementation with a permissive licence (research D28). Nothing else is added; AES-256-GCM comes from the platform's own crypto.

**Storage**: PostgreSQL. Three schema changes: a sealed-state marker and a peer token hash (K3), a share visitor table (A39), a nullable shared-pool handle on a source (A37). One data pass at start (sealing, manifest rewrite). See [data-model.md](./data-model.md).

**Testing**: jest in `api` (`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>`), `bun test slices/<slice>` in each console, `bun test` for the extension module once it exists. Census specs in the repository's existing style pin each "every X does Y" rule. Only touched specs while working; the whole suite once per pull request.

**Target Platform**: the Ranch API (one process, one replica, replaced on restart), both consoles, the extension, the pool image, the runtime.

**Project Type**: web service, two web consoles, a browser extension, deployment recipes.

**Performance Goals**: sign-in stays under one second with the new password hash (SC-006). A tool call gains one read of the calling agent's row. An outside call gains one name resolution.

**Constraints**: the API is one process (CLEAN-140), which is what lets an in-process set of ended sessions and a single start pass be enough; a refused start is an outage, so nothing but the signing secret refuses; the repository is public, so no real names and no pushing of this directory before the last fix; the push token cannot change `.github/workflows/`.

**Scale/Scope**: 46 items, about 60 source files in `api`, 6 slices in the consoles, 195 tools under one new check, three deployment recipes, one runtime change.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How this plan meets it |
|---|---|
| I. The slice is the unit | Each fix stays in the slice that owns the rule. The shared pieces go where cross-cutting code already lives: `setup` (released-build predicate, outside-address check, start checks, sealed columns under `setup/prisma`), `user/auth` (token options), `setting` (Owner-only table), `mcp` (dispatcher). Nothing reaches into another slice's internals; the three slices that catch the peer slice's error type today switch to the shared one. |
| II. Twin consoles | Touched twins: `user` (A31, in both), `bridle` (A9 and the viewable-type list, in both), `share` (A39: only the app has a visitor page; the admin copy is checked and the pull request says why it needs nothing), `agent` (A5's acceptance dialog is admin-only: promotion is not offered in the app). `reins` (A3) and `setting` are admin-only slices. Each pull request states which console was checked. |
| III. Secrets stay behind `api/` | Two environment values, both read only by `api`: `JWT_SECRET` (exists) and `RANCH_SECRETS_KEY` (new). Neither reaches `runtimeConfig.public`. Recipes generate or require them; none is printed. A11 removes a credential from what the API returns to people. |
| IV. One entity, one store | No new client entity. A30 and A11 remove fields from responses; the SDKs are regenerated and the stores keep their shape. The sign-out event (A31) goes through the auth store. |
| V. The console is a window, the chat is the hands | Every rule is enforced in the service that both the route and the tool call (FR-054). New console capabilities and their tools: promotion acceptance → `set_agent_admin` with the same fingerprint and `confirm`; the internal host list → the existing settings tools, Owner-only; forced knowledge deletion → the existing delete tools gain the Owner-only flag with `confirm`. No tool returns a secret; `tool-secrets.spec.ts` pins A11. |
| VI. English is the source | New app strings (A39's returning-visitor message, refusals shown in the app) go into `en.json` and through `i18n:sync`. Admin stays English. Server refusals are shown as received. |
| VII. A rule stays a rule | Every decision here is a comparison, a lookup or a parse. No model judgment is added. |
| No real names | The spec, plan, research and tests use placeholders; fixtures invent hosts under `example.com`. |
| Reasons for numbers | 7 days (D4), 30 days (D20), the argon2id parameters (D28), the template id length (D12) each carry their reason in research and in the code. |

Gate: **pass**. Re-checked after design: **pass**. No waiver.

## Project Structure

### Documentation (this feature)

```text
specs/050-close-audit-findings/
├── spec.md
├── plan.md
├── research.md             # decisions; research/*.md hold the per-finding detail
├── research/               # six files, one per group of findings
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── start-rules.md      # what a start requires, per kind of build
│   ├── api-changes.md      # routes and tools whose answer or refusal changes
│   └── runtime-hub.md      # what the runtime presents, step by step (A8)
├── checklists/requirements.md
└── tasks.md                # /speckit-tasks
```

### Source Code (repository root)

```text
api/src/slices/
├── setup/
│   ├── releasedBuild.ts                 # one predicate (R1)
│   ├── startChecks/                     # signing secret refusal, sealed-state check, start report
│   ├── outsideAddress/                  # the one address check and its fetch (D24)
│   ├── browserContent/                  # one rule for bytes sent to a browser (D7)
│   └── prisma/secretColumns/            # envelope, column table, client extension, start pass (D27)
├── user/
│   ├── auth/                            # ranchJwtOptions (D1), passwordHash (D28), embed life (D4)
│   ├── session/                         # revokeAllForUser, ended-session set (D3)
│   ├── apiKey/                          # issuer rule (D13)
│   ├── agentAccess/, assistantAccess/   # A40, A41, A26 helper
├── mcp/services/handlers/               # dispatcher parse (D2); tool-arguments.spec.ts walks every tool
├── mcp/tooling.ts                       # standing from the row (D8)
├── setting/domain/ownerOnlySettings.ts  # table with reasons (D14); internal host list key
├── agent/
│   ├── agent/                           # promotion acceptance (D9)
│   ├── assistantBuild/                  # ingredients by agent id; A4 call sites
│   ├── file/                            # transcript rule (D16), secret-store copy rule (D29), proposal channel (A33)
│   ├── template/, templateInstall/      # id shape (D12), masked read (D29), archive confinement (D26)
│   ├── peer/, secret/, shareLink/       # A24, A23, A39
├── bridle/                              # A6, A30, A9, agent service guard (R7)
├── browser/                             # A11
├── integration/                         # A34, cookie filter (D30)
├── mcpServer/                           # save-time check, probe, sign-in endpoints (A35, K7)
├── reins/                               # A3, A14, A15, A36–A38
├── stats/                               # A26 readers
└── setup/init/                          # A27, A28 (with main.ts)

admin/slices/  user (A31), bridle (A9), reins (A3 preview), agent (A5 dialog), setting (internal hosts, Owner-only keys)
app/slices/    user (A31), bridle (A9), share (A39)
extension/     lib/ranch.js (new, pure) + popup.js (A12, A32)
k8s/, terraform/, Makefile, api/docker-compose.yml, api/.env.example   # recipes: signing secret, key, Recreate, no skip-verify
k8s/browser-pool-image/                  # A10 interim
(runtime repository)                     # sends its own token (R7)
```

**Structure Decision**: fixes live in their slices; the seven shared pieces live in `setup`, `user/auth`, `setting` and `mcp` as drawn above. No new slice.

## Delivery

Fourteen pull requests, each from its own branch cut from current `main`, each with a version bump (no bump, no release). The working branch holds only this directory and is pushed last.

| # | Pull request | Findings | Depends on | Operator notices |
|---|---|---|---|---|
| 1 | Signing secret and algorithm | A1, K4 | — | A start refusal where the secret was never set; agents restarted after a rotation |
| 2 | Tool arguments | A2 | — | Nothing |
| 3 | Bytes sent to a browser | A3, A9 | — | HTML and SVG sources download instead of rendering |
| 4 | Sessions and first setup | A7, A27, A28, A29, A31 | RANCH-44 merged, or a rebase | A password change signs other browsers out |
| 5 | Ceiling and Owner-only settings | A19, A20, A21, A26, A40, A41, A16 | — | A limited Admin no longer issues keys; nine settings become the Owner's |
| 6 | Template rules | A18, A22, A25, A17 | — | Nothing, unless a template id is not one segment |
| 7 | The assistant | A13, A5, A4, A14 | 6 | Promotion asks the Owner to confirm |
| 8 | Conversations and small credentials | A6, A30, A33, A34, A23, A11 | — | Rotate the pool token; SDKs regenerated |
| 9 | Share visitor proof | A39 | 8 | Nothing for a returning visitor within 30 days |
| 10 | Outside addresses | A15, A24, A35, K7, K6 | 1 (the predicate) | A start report of stored addresses that no longer pass; the peer switch is gone |
| 11 | Passwords and fingerprints | K2, K1 | — | Nothing |
| 12 | Stored secrets | K3 | 1, 6 | Nothing until the key is set |
| 13 | Hub key step A, pool interim | A8 (step A), A10 | 8 | A warning naming agents on the key alone; one browser session at a time |
| 14 | Knowledge deletion, extension | A36, A37, A38, A12, A32 | — | A failed deletion is now said; extension reinstall |
| — | Runtime repository | A8 (runtime) | 13 | A runtime release |
| — | Hub key step B | A8 (step B) | the warning is silent | Runtimes older than the release above stop |
| last | This directory | — | all of the above | — |

Pull requests 1–3 are the high findings and go first. 2, 3, 5, 6, 8, 11 and 14 share no file and can be worked in parallel, each in its own worktree. `mcp/tooling.ts`, `main.ts` and `ownerOnlySettings.ts` are each touched by more than one pull request: 2 before 7, 1 before 4, 5 before 10.

Each implementing agent gets one pull request, its research file, the contracts and the rule that the first step is the failing check. A reviewing agent reads each pull request against the finding's own record before it is merged.

## Complexity Tracking

No constitution violation to justify.
