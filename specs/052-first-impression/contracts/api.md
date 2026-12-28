# API contract: First impression (052)

Shapes: [data-model.md](../data-model.md). Reasons: [research.md](../research.md).

## Catalogue

New leaf slice `api/src/slices/agent/templateCatalogue`.

### `GET /catalogue/templates` — public

200 while registration is open:

```json
{
  "usersMayCreateAgents": true,
  "templates": [
    {
      "id": "docs-helper",
      "name": "Docs Helper",
      "description": "Answers questions from your documents.",
      "useCase": "documents",
      "longDescription": "…",
      "needs": ["A knowledge base with your documents, connected by an administrator."],
      "exampleQuestions": ["How do I install it?"],
      "skills": 0,
      "mcpServers": 0,
      "knowledgeBases": 1,
      "cpu": "500m",
      "memory": "1Gi",
      "pictureUrl": "/templates/docs-helper/picture?v=0f3c…",
      "official": true
    }
  ]
}
```

403 while registration is closed, read before anything about templates, so the answer is the same with none or fifty of them:

```json
{ "code": "SIGN_IN_REQUIRED", "message": "Sign in to see the templates of this installation." }
```

`pictureUrl`, here and everywhere else, is a path on the API or null; each console puts its own API address before it when it maps the answer. `Cache-Control: no-store`. No parameters; an unknown query parameter changes nothing.

### `GET /me/catalogue/templates` — any signed-in person

The same body, in any state of registration. `pictureUrl` carries a token.

There is no route for one template.

## Picture

### `GET /templates/:id/picture?v=<hash>[&token=<jwt>]` — public

| Answer | When |
|---|---|
| 200, the bytes, inline | `v` is the present picture and either the template is open to guests or the token names this template and this `v` |
| 304 | as 200, and `If-None-Match` matches; storage is not read |
| 404 `Picture not found` | everything else: unknown id, never offered, taken back, closed registration without a token, replaced, removed, no picture, missing or repeated parameters, wrong or expired token, storage not set up, object missing, storage error |

Every 404 has the same body and headers and names no id. A storage error is logged as a warning, because this answer hides it. Headers of 200 and 304: the guard headers of `sendStoredContent`, `Cache-Control: private, no-cache`, `ETag: "<hash>"`.

### `PUT /templates/:id/picture` — whoever may change the template

Multipart, one file in `file`. First upload and replacement are one call. 200 with the template.

| Status | Code | When |
|---|---|---|
| 400 | `PICTURE_REQUIRED` | no file |
| 400 | `PICTURE_KIND` | not a PNG, JPEG or WebP by its content |
| 400 | `PICTURE_DAMAGED` | the file cannot be read to its end |
| 400 | `PICTURE_ANIMATED` | an animated WebP |
| 400 | `PICTURE_DIMENSIONS` | a side is 0 or above 4096 px; the sentence names the size |
| 400 | — | storage is not set up (the present sentence) |
| 403 / 404 | as today | not theirs to change / outside their view |
| 413 | — | above 1,048,576 bytes; a file of exactly that size is accepted |

### `DELETE /templates/:id/picture` — whoever may change the template

200 with the template, also when there was no picture.

## Existing routes that change

| Route | Change |
|---|---|
| `DELETE /templates/:id` and the `delete_template` tool | the picture's object is deleted too |
| `POST /templates`, `PUT /templates/:id` | accept `useCase` (nullable), `longDescription`, `needs`; an empty `description` is saved |
| `GET /templates`, `GET /templates/:id` and the answers of writes | gain `useCase`, `longDescription`, `needs`, `official`, `assistantOwn` (pull request 5) and `pictureUrl` with a token (pull request 6). The card of the offer has `pictureUrl` from 5 on, null until 6 |
| `GET /me/agent-offer` | templates have the card shape; the Ranch assistant's own template is in nobody's offer |
| `POST /me/agents` | the assistant's own template answers `Template not found` |
| `GET /agents/public` | `templateId` is an empty string |
| template export and import | four optional keys in `metadata`, see the data model |

## Assistant tools

| Tool | Change |
|---|---|
| `create_template`, `update_template` | `useCase`, `longDescription`, `needs` beside `exampleQuestions`. The descriptions say who reads these texts and how to clear them |
| `create_template`, `set_template_audience`, `install_template_from_git` | a `confirm` step every time the audience becomes `users` and was not, in any state of registration: the sentence says whether guests will see the template now. Without `confirm: true` nothing is written |
| `upsert_setting` | a `confirm` step only when `auth.registration_enabled` goes from closed to open; it names the official templates that become visible to everyone |
| `remove_template_picture` (new) | topic Templates, audience `admin`, effect `write`, `destructive: true`, `confirm` a required boolean, the description ends with `CONFIRM_SENTENCE`; checks in the order of `delete_template` |
| `list_templates`, `get_template` | return the new texts, `official`, `assistantOwn` and `picture` (the stored name or null). Never `pictureUrl`. They say that uploading a picture is done in the console |

Recipe 4 of the Ranch skill (copying a template) lists the four texts; section 4 says in one sentence what `users` means.

## Who may what

| | Guest | User | Administrator | Owner |
|---|---|---|---|---|
| Catalogue, registration open | yes | yes | yes | yes |
| Catalogue, registration closed | 403 | yes | yes | yes |
| Change texts and picture | no | no | their own templates | every template |
| Change the assistant's own template | no | no | no | yes |
| Open registration | no | no | no: 403 `REGISTRATION_OWNER_ONLY`, as today | yes |

## Tests that hold the contract

- **Guests** (SC-008): three audiences × open and closed × ordinary and the assistant's own: exactly one of twelve cells is visible. The same table for a signed-in person, where registration changes nothing.
- **Exact keys** of a card, and marker strings in creator, image, model, configuration, skill and tool server names that must not appear in the answer.
- **One refusal**: 403 is equal with 0 and N templates; the picture's 404 is deep-equal for every reason in the table above.
- **Pictures**: made in the test, with a sentinel string in every kind of hidden data; it must be gone, the picture unchanged, and cleaning twice must give the same bytes. An agent made from a template with a picture receives no object of `template-pictures/`.
- **Confirm**: `create_template`, `set_template_audience`, `install_template_from_git` and `upsert_setting` called without `confirm` where they must ask write nothing, and called where they need not ask go through at once.
- **Deletion**: with storage reached through a cloud role, deleting a template by the route and by the tool deletes its picture.
- **Pinned lists** that must be extended: public routes, User routes, template routes (its pattern today matches only `/templates…` and would pass without knowing the new routes), assistant build routes, purpose tokens, places that register a token signer, stored content, tool secrets, update tools whose value a null clears.
