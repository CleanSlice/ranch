# Research: profile access (048)

Each decision names what exists in the code today and why it was followed or
not.

## R1. How the per-user template lists are stored

**Decision**: one row per account and template, the list (`added` or
`removed`) as a column, primary key `(userId, templateId)`, plus one header
row per account holding the optimistic version.

**Rationale**: this is `UserAgentAccessEntry` and `UserAgentAccess`
(`api/src/slices/user/agentAccess/agentAccess.prisma`). The primary key makes
"never in both lists, at most once in a list" (FR-002) true by construction;
moving a template is an update of `list`. The version check and the "replace
the part inside the caller's view" write (`AgentAccessService.replace`) carry
over unchanged.

**Alternatives considered**: two arrays on one row (collisions possible,
needs a check); a generic grant table for every resource kind (the CLEAN-276
draft). Rejected for now: one kind does not justify the abstraction, and the
agent-access table should not be migrated inside this feature.

## R2. The semantics differ from agent access, on purpose

**Decision**: template lists are **relative to the role**: added means "also
this", removed means "not this". Agent access lists are absolute: an allowed
entry limits the account to its allowed list.

**Rationale**: the spec's "follows the User role, with exceptions" (prototype
and FR-001). An empty template record is "exactly what the role gives", not
"nothing" and not "everything", so there is no `limited` flag and no "the
only allowed agent was deleted" state to guard.

## R3. Where the role's defaults live

**Decision**: templates for the role are the templates with the Users
audience (specs/047); nothing else is stored. The role's quota is a row in
`RoleAgentQuota (role @id)`, no row meaning 0.

**Rationale**: mirrors `AssistantRoleAccess` (one row per configured role, no
row means the default). A second "templates of the role" switch would be a
second source of truth beside the audience.

**Alternatives considered**: a key in the `Setting` table shown through
`SettingForm` on Settings → Agents. Rejected: the card also lists the
accounts that differ from the role, which `SettingForm` cannot do, and the
assistant's role card already set the pattern of a dedicated card.

## R4. Why the default quota is 0

**Decision**: with no `RoleAgentQuota` row, a User may own 0 agents.

**Rationale**: spec assumption. Creating agents is new for Users; an upgrade
must not open it. The number is stated where it is defined, in the gateway,
with this reason.

## R5. Taking a template away from a User who owns agents built from it

**Decision**: `PUT /users/:id/template-access` answers `409
TEMPLATE_REMOVAL_HAS_AGENTS` with the agents (inside the editor's view)
whenever the change newly takes away a template the account owns agents
built from and the body has no `agents` decision. The body then carries
`agents: 'keep' | 'deny'`. With `deny`, those agents go into the account's
denied list through `AgentAccessService.adjust(editor, userId, { deny })`,
the call RANCH-61 (specs/047) already uses for the same decision on a
template's audience; the denial goes first and the exceptions after, so a
denial that fails leaves the exceptions as they were (updated after 047
shipped: no new `denyInTx` is needed).

**Rationale**: the "asks once" pattern of agent access
(`ACCESS_OPEN_NEEDS_CONFIRM`) and of the assistant's role card (the loss
summary in `RoleCard.vue`). One round trip, nothing saved on the refusal, the
decision saved atomically with the change.

"Owns agents built from it" means `Agent.createdById = user` and
`Agent.templateId = template`. Agents an Administrator created and shared are
not the User's and never appear in the warning.

**Agents outside the editor's view** are neither named nor counted, and are
not denied: agent access never tells an Administrator what they cannot see
(spec 032, FR-008). The Owner sees all of them.

## R6. Who may edit what

**Decision**: the rule of agent access, `refuseAccessEdit`: the Owner edits any
User; an Administrator edits Users only; nobody edits the Owner or
themselves. Exceptions and quota apply to the User role only (spec
assumption), so the routes refuse a non-User target with
`ACCESS_NOT_EDITABLE`, as agent access does.

The ceiling: an Administrator may add only templates they can see under
specs/047 (own, Administrators, Users). Taking away needs no ceiling
(restricting never opens anything), but entries about templates outside the
editor's view are kept as they are and not shown (FR-004), exactly as
`replace` does for agents.

## R7. Counting owned agents

**Decision**: `count(Agent where createdById = user)`, through a new
`IAgentGateway.countOwnedBy`. Denied agents count until deleted (spec edge
case). The quota is not enforced anywhere in this feature: nothing a User does
today creates an agent. The later user-agents spec checks it at creation.

## R8. Removing cluster capacity from the app

**Decision**: delete the capacity request and every display in the app
console: `useAgentFleet` stops calling `fetchCapacity`, the agent store loses
`capacity`, `Rail.vue` and `workspace/Provider.vue` lose the free-slots line,
`profile/Fleet.vue` loses the number and the slot scale, and
`profile/utils/slotScale.ts` with its test goes if nothing else uses it.
The `GET /agents/capacity` route stays: the admin console uses it.

**Rationale**: today only Owner and Admin accounts get capacity in the app
(`useAgentFleet.ts:29`, `@Roles(Owner, Admin)` on the route), so Users see no
change; the point is that nobody reads a cluster number as their own.

**Alternatives considered**: hide it from Users only. It already is.

## R9. Assistant tools

**Decision**: five tools in the two new slices (contracts/tools.md), topic
`UsersKeys`, as the agent-access tools use. The call is judged for the person
it is made for, never the agent's token (docs/agent-tools.md).
`set_user_templates` with a taken-away template that has owned agents
answers with the agents and asks for `agents: 'keep' | 'deny'`; `deny` also
needs `confirm: true`.

## R10. Route paths

**Decision**: the role's routes are `/role-offer` and `/role-offer/quota`,
outside `/users`.

**Rationale**: `GET /users/:id` already exists; `/users/role-offer` would be
read as a user id unless route order were relied on.
