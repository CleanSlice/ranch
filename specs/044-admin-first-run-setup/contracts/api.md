# API contract: Rancher setup

Part of [plan.md](../plan.md). Types are generated from the OpenAPI spec; this file says what they must mean. All routes are under the existing `rancher` controller: JWT, roles guard.

## GET /rancher/status (changed: three fields added)

Roles: Owner, Admin. Unchanged in every existing field and in what it shows of the admin agent to each caller.

Added to the response:

```jsonc
{
  "local": true,              // the API runs from source; false on a built image
  "rancherLlm": {             // or null when no active chat model exists
    "id": "…",
    "provider": "claude",
    "model": "…",
    "label": null
  },
  "templateSeeded": false     // the Rancher template exists and has files
}
```

- `rancherLlm` is the admin agent's own model when the agent exists and has one; otherwise the model `POST /rancher/agent` would pick now.
- No key, no key state and no usage figure appears in `rancherLlm`.
- The `get_rancher_status` tool answers the same view, so it carries the same three fields. Its description is updated to name them. Its spec asserts no secret is in the result, as today.

## POST /rancher/agent (new)

Roles: Owner. Anybody else: `403`, with the sentence the create route already uses for the admin agent.

No body.

**Answers**

| Status | When | Body |
|--------|------|------|
| `200` | the Ranch admin agent already existed | the agent, as `POST /agents` presents one to this caller |
| `201` | it was created by this call | the same |
| `409` | a model or storage is missing | `{ "code": "setup_incomplete", "missing": ["model", "storage"], "message": "…" }` |
| `503` | the template could not be filled with its files | `{ "code": "template_seed_failed", "message": "<the storage error as received>" }` |

**Behaviour**

1. If an admin agent exists, return it. Nothing is created, nothing is redeployed.
2. Check the same two facts the status reports (`hasLlm`, `hasS3`); refuse with `setup_incomplete` naming what is missing.
3. Ensure the template: create it if absent; if it exists with no files, seed it again. If it has no files afterwards, refuse with `template_seed_failed`. Nothing is created after a failed seed.
4. Pick the model: the earliest connected active chat credential.
5. Create the agent named `Rancher` on the template with that model as the Ranch admin agent, through the same service call `POST /agents` uses with `isAdmin: true`. The creator is the Owner who called.
6. Overlapping calls share one run and get the same agent. The guard is in-process, which is correct while the API is a single process; the comment at the guard says so.

**What it must not do**: replace an existing admin agent; accept a model, a name or a template from the caller; write any setting.

## POST /rancher/template (changed behaviour, same shape)

Roles: Owner. Still idempotent, still answers the template.

- A template that exists **with no files** is seeded again instead of being returned untouched.
- Overlapping calls share one run.
- It stays best-effort about the seed result, as today: callers that need to know read `templateSeeded` from the status. Only `POST /rancher/agent` turns an empty template into a refusal.

## Unchanged, and relied on

- `POST /llms`: the model step creates a credential through it.
- `PUT /settings/:group/:name`: the storage step and the storage page save through it, one field per call, which is what keeps the "who changed it" record the approved-settings rule reads.
- `POST /agents`: the first-agent form. A failure answers a message the form shows as received.

## Specs

- `rancherSetup.spec.ts` (new): existing admin is returned and nothing is created; missing model, missing storage, both; empty template is reseeded; seed failure refuses and creates no agent; two overlapping calls create one agent; the model picked is the earliest active chat one and skips an embedding-only credential; a non-Owner is refused.
- `rancher.controller.spec.ts`: the three fields for Owner and for Admin; `local` follows the baked version and ignores `NODE_ENV`.
- `rancherTemplate.spec.ts`: reseeding an empty template; a seeded one is left alone.
- `rancher.tool.spec.ts`: the tool's result carries the fields and no secret.

## As built (2026-12-04)

- `POST /rancher/agent` answers the agent as the status gives it to the Owner (the whole row without the bare creator id), not through the agent controller's presenter, which is private to that controller. The console re-reads the agent by id before putting it into its store.
- `rancherLlm` in the status is null for a caller who may not manage an existing Rancher (see data-model.md, "As built").
- The route is entered in the two reviewed lists that pin every route: `routeRoles.spec.ts` (closed to an Admin) and `assistantBuildRoutes.spec.ts` (exempt: Owner only by role).
- The service-level cases planned for `rancherTemplate.spec.ts` are in `rancherSetup.spec.ts`: the former is about the template's text, not about seeding it.
