# API contract: template audience (047)

## Template DTO (every template route and tool result)

Adds:

```json
{
  "audience": "private",
  "createdBy": { "id": "u1", "name": "Anna Kovacs", "email": "anna@example.test" },
  "createdByMe": false,
  "canManage": false
}
```

## `GET /templates` — Admin

Only the templates the caller can see (research R2). Order unchanged.

## `GET /templates/:id` and every route naming a template

Not visible → 404 with the route's existing message. Visible, route needs
manage, caller cannot → 403 `{ "code": "TEMPLATE_NOT_YOURS" }`. Inventory:
research R4.

## `POST /templates`, `POST /templates/install`, `POST /templates/install/from-git`

Body gains `audience?: 'private' | 'admins' | 'users'`, default `private`.
`createdById` is the caller, never from the body. An install whose manifest
id names an existing template is an upgrade: it needs manage; a manifest id
that names a template the caller cannot see answers 409 "A template with
this id already exists" (preview: `willCreate: false`, no other detail).

## `PUT /templates/:id/audience` — manage (new)

```json
{ "audience": "admins", "agents": "deny", "version": "2026-12-11T15:00:00.000Z" }
```

- 200: the template DTO.
- 400: unknown audience.
- 409 `TEMPLATE_AUDIENCE_HAS_USER_AGENTS`: lowering from `users` while Users
  own agents built from it, and `agents` absent. Body:
  `{ "agents": [{ "id", "name", "ownerId", "ownerName" }] }`. Nothing saved.
- 409 `TEMPLATE_CHANGED`: `version` (the template's `updatedAt`) not current.
- 403 `ASSISTANT_BUILT_FROM`: the Ranch assistant's template, caller not Owner.

`agents: "keep"` saves the audience only; `"deny"` also puts each agent in its
owner's denied agent list, in one transaction.

## `POST /agents` — Admin

`templateId` must be visible to the caller, else 404 "Template not found".
