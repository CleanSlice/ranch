# API contract: profile access (048)

All routes need a signed-in account. Errors carry a `code` the consoles
switch on; the messages are for people. Who may edit whom is
`refuseAccessEdit` from agent access (research R6).

## Template access of one account

### `GET /users/:id/template-access` — Admin (Owner implied)

200:

```json
{
  "followsRole": false,
  "templates": [
    { "id": "t1", "name": "Support", "audience": "users", "source": "role" },
    { "id": "t3", "name": "Sales", "audience": "admins", "source": "added" }
  ],
  "removed": [
    { "id": "t2", "name": "Research", "audience": "users", "needed": true }
  ],
  "added": [
    { "id": "t3", "name": "Sales", "audience": "admins", "needed": true }
  ],
  "version": "2026-12-11T15:00:00.000Z"
}
```

- `templates`: what the account gets (FR-001), inside the caller's view.
- `needed: false`: the entry no longer changes anything (data-model).
- `followsRole`: no entry inside the caller's view.
- Templates and entries outside the caller's view are absent; nothing says
  how many.

403 `ACCESS_NOT_EDITABLE` (the target is not a User, is the caller, or is the
Owner). 404: no such user.

### `PUT /users/:id/template-access` — Admin

```json
{
  "added": ["t3"],
  "removed": ["t2"],
  "version": "2026-12-11T15:00:00.000Z",
  "agents": "keep"
}
```

The whole desired state inside the caller's view; entries outside it are
kept. `agents` is needed only when the 409 below asked for it.

- 200: the new view, as GET.
- 400 `ACCESS_LISTS_OVERLAP`: a template is in both arrays.
- 404 `Template not found`: an id is unknown or outside the caller's view.
- 409 `TEMPLATE_REMOVAL_HAS_AGENTS`: the change takes away templates the
  account owns agents built from, and `agents` is absent. Body:
  `{ "agents": [{ "id", "name", "templateId" }] }`, inside the caller's view.
  Nothing is saved.
- 409 `ACCESS_CHANGED`: `version` is not current.

With `agents: "deny"`, the agents listed by the 409 are put in the account's
denied agent list in the same transaction; `GET /users/:id/agent-access`
shows them denied on the next read.

## Agent quota of one account

### `GET /users/:id/agent-quota` — Admin

```json
{ "quota": 3, "source": "user", "roleQuota": 2, "owned": 4, "over": 1, "version": "…" }
```

`source`: `"role"` or `"user"`. `over`: owned minus quota when positive, else 0.

### `PUT /users/:id/agent-quota` — Admin

`{ "quota": 3, "version": "…" }` → 200 as GET. 400 when `quota` is not an
integer from 0 to 1000. Saving a quota below `owned` succeeds; the response's
`over` says by how much (FR-010).

### `DELETE /users/:id/agent-quota` — Admin

Back to the role's quota. 200 as GET. Idempotent.

## What the User role gets

### `GET /role-offer` — Owner

```json
{
  "quota": 2,
  "version": "…",
  "templatesForUsers": 4,
  "differing": [
    { "id": "u1", "name": "…", "email": "…", "quota": 5, "added": 1, "removed": 0 }
  ]
}
```

`differing`: every User with an own quota or any template entry; `quota` is
null when the account follows the role's.

### `PUT /role-offer/quota` — Owner

`{ "quota": 2, "version": "…" }` → 200 as GET. 409 `ACCESS_CHANGED` on a stale
version.

## Unchanged

`GET /agents/capacity` keeps `@Roles(Owner, Admin)`; only the app console stops
calling it.
