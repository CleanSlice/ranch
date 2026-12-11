# API contract: a User creates an agent (049)

## `GET /me/agent-offer` — any signed-in person

```json
{
  "canCreate": true,
  "reason": null,
  "quota": { "quota": 2, "owned": 1 },
  "templates": [
    { "id": "t1", "name": "Data analyst", "description": "…", "cpu": "2000m", "memory": "2Gi", "skills": 3, "mcpServers": 1, "knowledgeBases": 0 }
  ]
}
```

## `POST /me/agents` — any signed-in person

Body `{ "templateId": "t1", "name": "My analyst" }` → 201 the agent as `GET /agents/:id` returns it to its creator.

| Status | Code | When |
|---|---|---|
| 404 | — "Template not found" | not offered to the caller / not visible |
| 409 | `QUOTA_REACHED` | owned ≥ quota (checked under the per-account lock) |
| 409 | `NAME_TAKEN` | one of the caller's own agents has this name |
| 409 | `NO_ROOM` | the cluster has no free slot; no number |
| 400 | — | name empty after trimming or longer than 64 |
