# Research: template audience (047)

## R1. Columns and the migration

**Decision**: `Template.createdById String?` (a bare id, no relation: the repo
convention for User, see `session.prisma`) and `Template.audience String`.
The migration adds `audience` with default `'admins'`, which fills every
existing row, then sets the column default to `'private'`. The Prisma schema
says `@default("private")`. Indexes on `audience` and `createdById`.

**Rationale**: FR-002 (existing rows Administrators, no creator) and FR-003
(new ones Private) in one migration with no data step. The Ranch assistant's
template, created by `RancherService` through `createWithId`, passes
`audience: 'admins'` explicitly: it was everybody's before and is the
Owner's to change anyway (CLEAN-271).

**Alternatives**: an enum type in Postgres. Rejected: the repo keeps such
values as strings checked in the domain (`UserAgentAccessEntry.list`,
`AssistantRoleAccess.level`).

## R2. The rule

**Decision**: one pure module, `templateVisibility.ts`:

- `canSee(caller, t)`: Owner → true; Admin → `t.createdById === caller.id` or
  `t.audience !== 'private'`; anyone else → false.
- `canManage(caller, t)`: Owner → true; Admin → `t.createdById === caller.id`.
- `viewWhere(caller)`: the same as a Prisma `where`, for the list.

A template with no creator is manageable by the Owner only. Today any
Administrator edits every template; after this, only templates they create.
That is FR-007 as written.

**Rationale**: one definition read by the guard, the list, every tool and the
specs; nothing re-derives it.

## R3. 404 or 403

**Decision**: not visible → 404 with the route's existing words ("Template
not found"). Visible but not manageable → 403 `TEMPLATE_NOT_YOURS`.

**Rationale**: FR-005 forbids revealing what the caller cannot see. A template
the caller can see is no secret, so the honest refusal is a 403 that says
whose it is. Same split as `AgentAccessGuard` (404) and `AgentManageGuard`.

## R4. Route inventory

| Route | Needs |
|---|---|
| `GET /templates` | filtered by `viewWhere` |
| `GET /templates/:id` | see |
| `PUT /templates/:id`, `PUT :id/skills`, `PUT :id/mcps`, `PUT :id/tools`, `DELETE :id` | manage |
| `PUT /templates/:id/audience` (new) | manage |
| `GET /templates/:id/files`, `GET …/content` | see |
| `PUT …/content`, `POST …/upload` | manage |
| `GET /templates/:id/download` (export) | see |
| `POST /templates/install/preview`, `…/from-git/preview` | a manifest id that names an invisible template reads "id taken", nothing more |
| `POST /templates/install`, `…/from-git` | new: creator = caller, audience from body; an upgrade of an existing one: manage |
| `POST /agents` (`templateId` in body) | see |
| `POST /agents/restart-by-template/:templateId` | manage (found in implementation) |
| `/paddock-scenarios` (a scenario scoped to a template) | list and read: see; create, generate, update, delete: manage (found in implementation: a template's scenarios are as hidden as the template) |

`@TemplateScoped({ source: 'id' | 'body.templateId', need: 'see' | 'manage' })`
with `TemplateScopeGuard`; `templateRoutes.spec.ts` walks the controllers'
metadata and fails on a route with `:id` under `/templates` that has no
scope, as `assistantBuildRoutes.spec.ts` does.

## R5. Assistant tools

Sixteen tools name or list templates: in `rancher.tool.ts` (`list_templates`,
`get_template`, `set_template_skills`, `update_template`,
`list_template_files`, `read_template_file`, `write_template_file`), in
`templateAdmin.tool.ts` (`create_template`, `delete_template`,
`set_template_mcps`, `set_template_tools`, `restart_template_agents`), in
`templateInstall.tool.ts` (`preview_template_install_from_git`,
`install_template_from_git`, `export_template`) and `create_agent`. Each calls
`TemplateVisibilityService` with the party the call is made for; read tools
need see, the rest manage, `create_agent` see. One new tool,
`set_template_audience`.

## R6. Lowering from Users

**Decision**: `PUT /templates/:id/audience` with `{ audience, agents?, version? }`.
When `audience` goes from `users` to anything lower and there are agents
with `templateId = id` whose creator holds the User role, and `agents` is
absent: 409 `TEMPLATE_AUDIENCE_HAS_USER_AGENTS` with
`[{ id, name, ownerId, ownerName }]`. With `agents: 'deny'`, each owner gets
the agent in their denied list through the existing
`AgentAccessService.adjust(editor, userId, { deny })` — the same call the
agent access editor makes, with its ceiling and its "a limited account does
not turn open unconfirmed" rule. Not one transaction with the audience: the
denials go first and the audience after, so a denial that fails leaves the
audience as it was (changed in implementation from a planned `denyInTx`).

Today no User owns an agent (RANCH-64 opens that), so the 409 never fires in
practice yet; it is built here because the rule belongs to the audience, and
RANCH-62 reuses `denyInTx`.

Agents outside the caller's view: the Owner sees all; an Administrator who
manages the template is its creator. The list shows all affected agents to
the Owner; to an Administrator, those in their view, as agent access never
shows what is out of view (spec 032, FR-008).

## R7. The creator mark in admin

**Decision**: reuse `admin/slices/agent/agent/utils/agentOwnership.ts`
(`agentCreator`, `ownerMark`, `ownAgents`, `effectiveOwnerFilter`) and the
`Mark.vue` badge as they are: their input shape is `{ createdByMe,
createdBy }`, which the template DTO now carries. The words "Your agent" are
agent-specific; the template page uses its own line ("Your template",
"by «name»") from `templateAudience.ts`.

**Alternatives**: move the util to `common`. Not now: both users are in the
`agent` slice.

## R8. Names stay globally unique

A name taken by an invisible template answers 409 "A template with this name
already exists", the existing message, with nothing about whose it is
(spec edge case).
