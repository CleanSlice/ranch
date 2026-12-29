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
      "official": true
    }
  ]
}
```

403 while registration is closed, read before anything about templates, so the answer is the same with none or fifty of them:

```json
{ "code": "SIGN_IN_REQUIRED", "message": "Sign in to see the templates of this installation." }
```

`Cache-Control: no-store`. No parameters; an unknown query parameter changes nothing.

### `GET /me/catalogue/templates` — any signed-in person

The same body, in any state of registration.

There is no route for one template.

## Existing routes that change

| Route | Change |
|---|---|
| `POST /templates`, `PUT /templates/:id` | accept `useCase` (nullable; seven values in pull request 5, ten from 6 on), `longDescription`, `needs`; an empty `description` is saved |
| `GET /templates`, `GET /templates/:id` and the answers of writes | gain `useCase`, `longDescription`, `needs`, `official`, `assistantOwn` |
| `GET /me/agent-offer` | templates have the card shape, 13 fields: `pictureUrl`, which pull request 5 sent and which was always null, is gone from 6 on. The Ranch assistant's own template is in nobody's offer |
| `POST /me/agents` | the assistant's own template answers `Template not found` |
| `GET /agents/public` | `templateId` is an empty string |
| template export and import | four optional keys in `metadata`, see the data model |

## Assistant tools

| Tool | Change |
|---|---|
| `create_template`, `update_template` | `useCase`, `longDescription`, `needs` beside `exampleQuestions`; the use case is one of the same ten the form shows. The descriptions say who reads these texts and how to clear them |
| `create_template`, `set_template_audience`, `install_template_from_git` | a `confirm` step every time the audience becomes `users` and was not, in any state of registration: the sentence says whether guests will see the template now. Without `confirm: true` nothing is written |
| `upsert_setting` | a `confirm` step only when `auth.registration_enabled` goes from closed to open; it names the official templates that become visible to everyone |
| `list_templates`, `get_template` | return the new texts, `official` and `assistantOwn` |

Recipe 4 of the Ranch skill (copying a template) lists the four texts; section 4 says in one sentence what `users` means.

## Who may what

| | Guest | User | Administrator | Owner |
|---|---|---|---|---|
| Catalogue, registration open | yes | yes | yes | yes |
| Catalogue, registration closed | 403 | yes | yes | yes |
| Change texts and use case | no | no | their own templates | every template |
| Change the assistant's own template | no | no | no | yes |
| Open registration | no | no | no: 403 `REGISTRATION_OWNER_ONLY`, as today | yes |

## Tests that hold the contract

- **Guests** (SC-008): three audiences × open and closed × ordinary and the assistant's own: exactly one of twelve cells is visible. The same table for a signed-in person, where registration changes nothing.
- **Exact keys** of a card, and marker strings in creator, image, model, configuration, skill and tool server names that must not appear in the answer.
- **One refusal**: 403 is equal with 0 and N templates.
- **Confirm**: `create_template`, `set_template_audience`, `install_template_from_git` and `upsert_setting` called without `confirm` where they must ask write nothing, and called where they need not ask go through at once.
- **Pinned lists** that must be extended: public routes, User routes, template routes (its pattern today matches only `/templates…` and would pass without knowing the new routes), update tools whose value a null clears.
