# Contract: assistant abilities stay within the granting Admin's ceiling (Story 4)

FR-014 … FR-018. `S/` = `api/src/slices/`. Owner decision C10: evaluated at
use time against the granting Admin's current ceiling.

## The rule

`AgentPermissionService.canManage` (`S/agent/agent/domain/agentPermission.service.ts:111-136`),
fourth line, becomes:

```text
OR (agent is not the Ranch assistant
    AND the called tool was ticked for the caller in the custom pick in force
    AND reaches(caller, agent)
    AND (grantedBy is null
         OR (grantedBy is a live account
             AND (grantedBy is the Owner
                  OR (grantedBy is an Admin AND reaches(grantedBy, agent))))))
```

- `grantedBy` = `AssistantAccountAccess.grantedById` of the caller's account
  row; null when the pick in force is the role's (Owner-only) or was made by a
  trusted party.
- "live" = exists and not disabled, role read now. A granter demoted to User
  opens nothing (FR-015).
- The first three lines (Owner, an Admin who reaches it, its creator) are
  unchanged, and `callerOfBearer` still never sets the grant: routes and
  `AgentManageGuard` are untouched. The rule exists only on tool calls
  through the assistant.

| Grant made by | Works on |
|---|---|
| the Owner (account or role pick), a trusted party | every agent the User reaches, never the assistant (unchanged) |
| an Admin with no lists | every agent the User reaches (that Admin reaches every agent) |
| a limited Admin | agents both the User and that Admin reach **today** |
| an account since deleted, disabled or demoted | none |

## Refusal (FR-017)

When the agent exists, the caller reaches it, the tool was ticked, and only
the granter clause fails, the tool answers:

```json
{
  "error": "Setting a secret through the assistant does not cover agent «charlie». Ask the Owner.",
  "reason": "not_covered"
}
```

- The ability is named by the tool's `title` as the catalogue shows it
  (implemented: "Show live status and metrics through the assistant does
  not cover agent «charlie». Ask the Owner."; the first draft spoke of a
  lower-cased first word as
  above), the agent by the name the caller already sees in `list_agents`.
- It never names or hints at the granter, their role or what they reach.
- Produced like the owner-only refusal: noted on the request by
  `AgentPermissionService`, answered by `agentNotFound` (`S/mcp/tooling.ts:552-561`)
  through a new `grantNotCoveringRefusal`, asked after `ownerOnlyRefusal`.
  Every `manage-agent` tool that already answers a null `manageable` with
  `agentNotFound` gets it without its own code. `assistantGrantReach.spec.ts`
  walks them.
- Every other failure keeps its answer: an agent out of the User's reach or
  unknown → not found; the assistant → owner-only.

## Granter recording

`setAccount` (`S/user/assistantAccess/domain/assistantAccess.service.ts:507-543`)
on REST `PUT users/:id/assistant-access` and tool `set_user_assistant_access`:

- the saved level is `custom` and the editor states the pick (`on` given),
  or the editor is an Admin, or the stored level was not `custom` →
  `grantedById = editor.userId` (null for trusted);
- the saved level is not `custom` → `grantedById = null`;
- otherwise (the Owner or a trusted party turns the switch or re-chooses
  custom without `on`) → carried over; a pick carried from the role row is
  the Owner's (null).

*Implementation note (RANCH-8):* the first draft carried the granter over
when the same pick was saved again. quickstart.md Story 4 step 3 expects the
Owner re-saving the same pick to make it the Owner's, and the console's
custom sheet always sends `on`; stating the pick is what makes it the
editor's. A switch toggle by the Owner never moves it. A toggle by an Admin
does: otherwise a limited Admin could switch on the Owner's pick for a User
and hand out the Owner's reach (found by the commit security review). Every
Admin save makes the pick the Admin's, so it is bounded by what the Admin
reaches.

The grant-time ceiling on names (`editorCeiling`, :972-979) stays as is.
No route or DTO changes; the overview's `updatedBy` keeps meaning last writer.

## Admin console note (FR-018)

Where: `AccountRow.vue` (`admin/slices/user/assistantAccess/components/assistantAccess/AccountRow.vue`),
under the caption (:162-179); and `Advanced.vue` (custom pick sheet), under
the `SheetDescription` (:213-216). Component: `<AccessNote data-grant-ceiling-note>`
(`admin/slices/common/components/access/Note.vue`). Shown only when the viewer
is an Admin whose own `agentAccess.kind !== 'all'` (user store, as in
contracts/accounts.md).

Copy:

```text
Abilities you tick here work only on agents you can see.
```

Not shown to the Owner or to an Admin with no lists. The app console has no
editor (only `Badge.vue`); nothing changes there.
