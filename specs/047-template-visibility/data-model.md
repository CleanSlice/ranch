# Data model: template audience (047)

## Template (changed) — `api/src/slices/agent/template/template.prisma`

| Field | Type | Notes |
|---|---|---|
| createdById | String? | the account that created or installed it; a bare id, no relation; null for templates older than this feature and for the Ranch assistant's |
| audience | String @default("private") | `'private' \| 'admins' \| 'users'`; existing rows `'admins'` (research R1) |

`@@index([audience])`, `@@index([createdById])`.

Removing an account does not touch its templates: `createdById` keeps the
id, and the mark reads "created by a removed account" (spec edge case). A
private template of a removed Administrator is then seen by the Owner only.

## Derived per caller (never stored)

| Value | Rule |
|---|---|
| visible | Owner; or creator; or audience ≠ private |
| canManage | Owner; or creator |
| createdByMe | `createdById === caller.id` |
| createdBy | `{ id, name, email }` of the creator; `null` when none recorded; `{ id, name: null, email: null }` when the account is gone |

## Audience transitions

```text
private ⇄ admins ⇄ users        (any to any, by the creator or the Owner)
```

Any change that leaves `users` checks for agents built from the template by
User-role creators (research R6). Every other change is a plain update.

## Validation

- `audience` is one of three values; anything else 400.
- Changing the audience of the Ranch assistant's template: Owner only, the
  existing `ASSISTANT_BUILT_FROM` refusal (CLEAN-271).
