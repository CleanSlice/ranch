# Contract: accounts and the Admin ceiling (Story 1)

FR-001 … FR-005a. `S/` = `api/src/slices/`. Existing refusal shapes are reused:
a route answers `403 { statusCode, message, error: "Forbidden" }` (Nest
`ForbiddenException` with a sentence, as `user.controller.ts:139` today); a tool
answers `err(sentence)` (`S/mcp/tooling.ts`), as `update_user` does today
(`user.tool.ts:233`). No new error code on the wire.

## Terms

- **Limited Admin**: role Admin and stored access not `all` (an allowed list,
  possibly empty, or any denied entry). The Owner, a trusted party and an Admin
  with no lists are not limited.
- **Copy of the ceiling**: the creator's `UserAgentAccess` row and entries,
  copied as stored (data-model.md I-1).

## `POST /users` and `create_user`

Request unchanged (`CreateUserDto` / tool schema `user.tool.ts:144-149`).

| Creator | Result |
|---|---|
| Owner, trusted party, Admin with no lists | as today: no lists; `agentAccess.kind: "all"` |
| Limited Admin | account created with a copy of the creator's lists in the same transaction; `agentAccess.kind` is the copy's (`only`, `all_except` or `none`) |
| Limited Admin whose assistant is off | as above, plus an assistant exception switching it off |

Route response: `UserDto` as today; `agentAccess` carries the outcome. No
other field is added (no SDK change).

Tool answer for a limited Admin (as today plus a `note` and the outcome):

```json
{
  "ok": true,
  "user": { "id": "…", "name": "…", "email": "…", "role": "User", "status": "invited" },
  "agentAccess": { "kind": "only", "needsReview": false },
  "note": "The password is not repeated here; the person hands it over. This account reaches only the agents you can see. Only the Owner can give it more."
}
```

For a limited Admin with nothing allowed (`kind: "none"`) the second sentence
is: "This account reaches no agent yet, as you reach none. Only the Owner can
give it more." The note names no agent and no count. For everybody else the
answer is today's (`user.tool.ts:165-169`), without `agentAccess`.

## `PUT /users/:id` and `update_user`

Order of checks, both callers:

1. target exists (404 / tool not-found, unchanged);
2. `refuseUserEdit` (unchanged, `S/user/user/domain/userEdit.ts:41-58`);
3. **new**: when `password` or `email` is in the change and
   `AgentAccessService.reachesBeyond(editor, target.id)` is true → refuse;
4. Owner status rule (unchanged).

New sentence, added to `USER_EDIT_REFUSALS` (`userEdit.ts:14-24`):

```text
reachesBeyond:
  "This account reaches agents outside your view, so you cannot change its
   password or sign-in email. Ask the Owner."
```

Route: `403` with that message. Tool: `err(<same sentence>)`. Nothing is
changed when refused (the check runs before `users.update`). Name and status
changes are not gated by this rule. An Admin editing their own account, the
Owner and an Admin with no lists are never refused by it.

"Reaches" counts the assistant switch: a target who has the assistant while
the limited Admin does not reaches beyond.

## Widening (FR-005)

No new contract: `PUT /users/:id/agent-access` and `set_user_agent_access`
already refuse with `ACCESS_EXCEEDS_CEILING` / "This would open agents you do
not have. Ask the Owner." (`S/user/agentAccess/domain/agentAccess.types.ts:345`)
and Admins cannot edit an Admin's lists (`otherAdmin`). New specs pin both for
an account created by the limited Admin.

## Admin console: new-account form

Page `/users/create` → `UserCreateProvider`
(`admin/slices/user/user/components/user/create/Provider.vue`) →
`UserItemForm` (`admin/slices/user/user/components/user/item/Form.vue`).

- The provider loads the viewer's own row (`useUserStore().fetchById(auth.user.id)`,
  the same store entity, docs/state.md) and passes
  `:ceiling-warning="viewer.role === 'Admin' && viewer.agentAccess && viewer.agentAccess.kind !== 'all'"`.
  While the row is loading the block is not shown and the button stays as it
  is: the server applies the rule whatever the form shows.
- `UserItemForm` renders, when `mode === 'create' && ceilingWarning`, a block
  **between the `</Card>` and the button row** (`Form.vue:168-170`), i.e.
  directly above "Create user", full width at 390 px:

```html
<div class="flex items-start gap-2 rounded-md border border-amber-500/40
            bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
     role="status" data-user-ceiling-warning>
  <IconAlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
  <p>…copy…</p>
</div>
```

  This is the existing warning pattern of the admin console
  (`admin/slices/agent/agent/components/agent/overview/AccessCard.vue:224-235`,
  `LimitCard.vue:285-289`); the UI kit (`admin/slices/setup/theme/components/ui/`)
  has no Alert component, and `AccessNote` is the quiet one-line lock note,
  not a warning.

Copy (English; admin is English-only):

```text
This account will reach only the agents you can see. Only the Owner can give it more.
```

Not shown: to the Owner, to an Admin with no lists, in edit mode.

Edit page: no new UI. A refused password/email change surfaces the 403
sentence through the global error toast (`admin/slices/setup/error/utils/error-handle.ts:22`).
