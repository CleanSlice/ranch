# Data model: profile access (048)

All user ids are bare ids with no relation, the repo convention for User
(`session.prisma`); removing an account deletes its rows explicitly, through
each service's `removeUser`, as agent and assistant access do.

## From specs/047 (prerequisite, not created here)

- `Template.createdById String?`
- `Template.audience String` — `'private' | 'admins' | 'users'`, existing rows `'admins'`

## UserTemplateAccess (new) — `api/src/slices/user/templateAccess/templateAccess.prisma`

One row per account whose template exceptions were ever edited. No row: no
exceptions, the account gets exactly the role's templates.

| Field | Type | Notes |
|---|---|---|
| userId | String @id | |
| updatedById | String? | who made the last change |
| createdAt | DateTime | |
| updatedAt | DateTime @updatedAt | also the `version` of the optimistic check |

## UserTemplateEntry (new)

| Field | Type | Notes |
|---|---|---|
| userId | String | |
| templateId | String | relation to Template, `onDelete: Cascade` (a deleted template leaves every list) |
| list | String | `'added' \| 'removed'` |
| createdAt | DateTime | |

`@@id([userId, templateId])` — never in both lists, at most once (FR-002).
`@@index([templateId])` — the lookup when a template's audience changes
(specs/047) and when counting who is affected.

**Derived, never stored**: a User's templates =
`{ audience = 'users' } ∪ added − removed` (FR-001). An entry that no longer
changes anything (added while the template's audience is Users; removed
while it is not) is shown as **no longer needed** and may be cleared
(spec Story 1, scenario 5).

## RoleAgentQuota (new) — `api/src/slices/user/agentQuota/agentQuota.prisma`

| Field | Type | Notes |
|---|---|---|
| role | String @id | `'User'` only in this feature |
| quota | Int | ≥ 0 |
| updatedById | String? | |
| createdAt, updatedAt | DateTime | `updatedAt` is the version |

No row: quota 0. The reason (an upgrade must not open agent creation to
Users) is written next to the constant in the gateway.

## UserAgentQuota (new)

Exists only while the account has its own number; deleting the row returns
it to the role's (Story 3, scenario 2).

| Field | Type | Notes |
|---|---|---|
| userId | String @id | |
| quota | Int | ≥ 0 |
| updatedById | String? | |
| createdAt, updatedAt | DateTime | |

**Derived**: quota in force = the account's row, else the role's row, else 0.
Owned = `count(Agent where createdById = userId)`. Over quota = owned − quota
when positive (shown, never enforced here).

## Validation

- `list` is one of the two values; any other is `400`.
- `quota` is an integer from 0 to 1000. The upper bound only catches typing
  mistakes; it is far above any installation's cluster.
- A body naming a template id twice, or in both arrays, is
  `400 ACCESS_LISTS_OVERLAP` (the agent-access code, reused).

## State of a User's template exception

```text
(no entry) --add--> added --take away--> removed --clear--> (no entry)
                      \______________clear_______________/
```

Moving between `added` and `removed` is one update of `list`.
