# Implementation Plan: A template's audience, and who made it

**Branch**: `feat/RANCH-61-template-visibility` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/047-template-visibility/spec.md`

## Summary

`Template` gains `createdById` and `audience` (`private` | `admins` | `users`).
Existing rows become `admins` with no creator; new ones default to `private`.
One pure rule in the template slice decides what a caller may **see** (Owner:
all; Administrator: own, `admins`, `users`) and **manage** (Owner, or the
creator). A route decorator and guard, copied from `@AgentScoped`, applies it
to every route that names a template; the list filters by it; the assistant's
template tools call the same rule. A new `PUT /templates/:id/audience`
changes the audience and, when lowering from `users` would leave Users with
agents built from the template, answers 409 once with those agents; the
resend says `keep` or `deny`, and `deny` writes the agent-access denied list
in the same transaction. The admin console shows the creator mark and the
All / Mine filter that agents already have, an audience badge on each row,
the audience choice on create and install, and the audience control on the
template's page.

## Technical Context

**Language/Version**: TypeScript 5 (api: NestJS 11; admin: Nuxt 4, Vue 3)

**Primary Dependencies**: Prisma, zod (tool input), Pinia and the hey-api SDK in admin

**Storage**: PostgreSQL; two new columns on `Template`, one migration

**Testing**: jest in `api` (`NODE_OPTIONS=--experimental-vm-modules npx jest <path>`), `bun test slices/agent` in admin, an e2e script under `specs/047-template-visibility/e2e/`

**Target Platform**: the Ranch API (one process) and the admin console

**Project Type**: web service plus a web console

**Performance Goals**: the list stays one query with a `where` on two indexed columns; no cache (a change applies to the next request)

**Constraints**: a template outside the caller's view must be indistinguishable from one that does not exist on every route and tool (FR-005); `Template.name` stays globally unique

**Scale/Scope**: tens of templates; 13 HTTP routes and 16 assistant tools name a template (research R4, R5)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How this plan meets it |
|---|---|
| I. The slice is the unit | The rule (`templateVisibility.ts`), the guard and the audience route live in `api/src/slices/agent/template/`. Other slices (rancher tools, templateInstall, templateFile, agent create) call the template slice's exported service, not its table. |
| II. Twin consoles | The template UI exists only in `admin/slices/agent/template`; `agent` is a twin slice, but its app copy has no template screens. `app/slices/template` (not a twin) lists `GET /templates`, which is Admin-only and now filtered: nothing to change. The PR says so. |
| III. Secrets stay behind `api/` | `createdBy` carries id, name and email of an account the viewer can already see in Users; nothing secret. |
| IV. One entity, one store | The admin template store keeps templates by id; the creator mark and the filter are computed from the record, as agents do (`agentOwnership.ts`). |
| V. The console is a window, the chat is the hands | Every template tool applies the same rule; one new tool `set_template_audience`, with `confirm` before denying agents (contracts/tools.md). |
| VI. English is the source | Admin only, English-only. No app strings. |
| VII. A rule stays a rule | Visibility is three comparisons; no judgment. |

Gate: **pass**.

## Project Structure

### Documentation (this feature)

```text
specs/047-template-visibility/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md
│   ├── tools.md
│   └── ui.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
api/src/slices/agent/template/
├── template.prisma                         # + createdById, audience, indexes
├── domain/templateVisibility.ts            # new: canSee, canManage, viewWhere (pure)
├── domain/templateAudience.service.ts      # new: change audience, affected User agents, deny
├── guards/templateScoped.decorator.ts      # new: @TemplateScoped({ source, need })
├── guards/templateScope.guard.ts           # new
├── guards/templateRoutes.spec.ts           # new: every route naming a template is scoped
├── template.controller.ts                  # list filtered; :id routes scoped; PUT :id/audience
├── templateAdmin.tool.ts                   # rule applied; + set_template_audience
└── dtos/template.dto.ts                    # + audience, createdBy, createdByMe, canManage

api/src/slices/agent/templateFile/templateFile.controller.ts     # scoped: read see, write manage
api/src/slices/agent/templateInstall/                            # creator, audience, upgrade needs manage
api/src/slices/agent/agent/{agent.controller.ts,agentAdmin.tool.ts}  # create: template must be visible
api/src/slices/rancher/rancher.tool.ts                           # 7 template tools apply the rule
api/src/slices/user/agentAccess/domain/agentAccess.service.ts    # + denyInTx()
api/prisma/migrations/<stamp>_template_audience/migration.sql

admin/slices/agent/template/
├── domain/template.types.ts, data/template.mapper.ts            # + audience, createdBy, createdByMe, canManage
├── stores/…                                                     # + setAudience()
├── utils/templateAudience.ts                                    # new: labels, order
├── components/template/list/{Provider,Card,Row}.vue             # mark, audience badge, All / Mine
├── components/template/create/Provider.vue                      # audience choice, Private first
├── components/template/item/{Provider,Overview}.vue             # creator line, audience control, read-only for others
└── components/template/AudienceWarning.vue                      # new: the 409 dialog
admin/slices/agent/templateInstall/components/templateInstall/Provider.vue  # audience choice
admin/slices/agent/agent/utils/agentOwnership.ts                 # reused as is (shape is generic)
```

**Structure Decision**: existing slices. The visibility rule is the template
slice's; everything else calls it.

## Phase 0 and Phase 1

- [research.md](./research.md)
- [data-model.md](./data-model.md)
- Contracts: [api](./contracts/api.md), [tools](./contracts/tools.md), [ui](./contracts/ui.md)
- [quickstart.md](./quickstart.md)

## Constitution Check (after design)

Unchanged, **pass**. For review: the route inventory spec
(`templateRoutes.spec.ts`) is what keeps a future route from forgetting the
guard, the way `assistantBuildRoutes.spec.ts` does for the assistant's
ingredients.

## Complexity Tracking

None.
