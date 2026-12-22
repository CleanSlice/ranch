# Data model: a User creates an agent (049)

No schema change. What is read and written:

- **Agent** (existing): created with `templateId`, `name`, `createdById` = caller, `isPublic: false`, `allowedOrigins: []`, everything else from the template exactly as the operators' create does.
- **Owned agents**: `count(Agent where createdById = user)` (RANCH-62 `countOwnedBy`), compared with the quota in force (`AgentQuotaService.quotaOf`).
- **Offered templates**: `TemplateAccessService.offered(userId)` (RANCH-62) for a User; `TemplateVisibilityService.listFor(caller)` (RANCH-61) for an operator.

## The offer (derived)

| Field | Meaning |
|---|---|
| canCreate | quota left (or operator) and at least one template |
| reason | `quota_zero` (role quota 0 and no own number above), `quota_reached`, `no_templates`, or null |
| quota | `{ quota, owned }` for a User; null for an operator |
| templates | offered templates: id, name, description, cpu, memory, counts of skills / tool servers / knowledge bases |

## Errors of `POST /me/agents`

`QUOTA_REACHED` 409 · `NO_ROOM` 409 · `NAME_TAKEN` 409 · `Template not found` 404 · validation 400.
