# Contract: API and tool changes

## Routes (new)

All in `api/src/slices/user/mcpConnection/`.

| Route | Role | Answers |
|---|---|---|
| `GET /me/mcp-connections` | User | `{ serverUrl, connections: [{ id, label, prefix, createdAt, lastUsedAt, expiresAt }] }`, the caller's own, expired ones included |
| `POST /me/mcp-connections` | User | body `{ label, days }` with `days` one of 30, 90, 365 (90 when left out, anything else is 400); `{ connection, key }`. `key` is in this answer and in no other |
| `DELETE /me/mcp-connections/:id` | User | 204; 404 for a row that is not the caller's, in the words used for a row that does not exist |
| `GET /mcp-connections` | Owner | every person's rows, each with `userId`; the console shows the name from its own users list |
| `DELETE /mcp-connections/:id` | Owner | 204 |

A key is accepted as `Authorization: Bearer <key>` on the tool server's
endpoints (`/mcp/mcp`, `/mcp/sse`, `/mcp/messages`) and is `401 TOKEN_INVALID`
on every other route.

## Tools (new)

| Tool | Audience | Effect | Mirrors |
|---|---|---|---|
| `list_my_mcp_connections` | `person` | read | `GET /me/mcp-connections`. Its description says a connection is created in the console |
| `revoke_my_mcp_connection` | `person` | write, destructive, `confirm` | `DELETE /me/mcp-connections/:id` |
| `list_mcp_connections` | `owner` | read | `GET /mcp-connections` |
| `revoke_mcp_connection` | `owner` | write, destructive, `confirm` | `DELETE /mcp-connections/:id` |

No result of any of them holds a key or its hash. A new topic,
`ToolTopics.McpConnections`, or the existing one for the person's own account:
decided when the tools are written, by which console section the page sits in.

## Tools (changed)

| Tool | Change |
|---|---|
| `query_knowledge` | listed for an agent only when it has a knowledge base that exists and knowledge is switched on |
| every tool, for an agent | not listed when its name is on `agent_defaults.hidden_tools` |

## What an agent is handed (changed)

`GET /agents/:id/mcps` and the pod's `MCP_SERVERS_B64`: `Ranch` and
`CleanSlice`, then the template's own servers. Never `Knowledge` or
`Documents`. Tool names an agent sees change from `Documents__<tool>` and
`Knowledge__<tool>` to `Ranch__<tool>`.

## Console texts that name a built-in (changed)

- `GET /mcp-servers/tools`: "the tools the built-in Ranch server offers".
- The Ranch row's description: every Ranch tool comes through it, and who is
  calling decides which.
- `SPREADSHEET_HINT`: `Ranch__query_attachment`.

## Checks (new)

| Spec | Fails on |
|---|---|
| `mcp/toolCoverage.spec.ts` | a route a person may call with no row in the table; a row whose route is gone; a named tool that is not registered |
| `user/mcpConnection/*.spec.ts` | a key accepted on a route other than the tool server's; a key of a disabled account, a removed row, an expired row or another person's id accepted; a role read from anywhere but the account; a row created with no end or with a term outside the three |
| `mcp/toolList.spec.ts` | `docs/mcp-tools.md` differs from what the registered tools say (name, topic, title, audience, effect). Run with `UPDATE_TOOL_LIST=1` it rewrites the file |
| `mcpServer/domain/agentMcpResolver.service.spec.ts` | an agent handed two servers with one address |

## Checks (existing, now also holding this feature)

| Spec | Holds |
|---|---|
| `user/auth/guards/agentRoutes.spec.ts` | FR-012: an agent's token opens the tool server and its own MCP list, nothing else |
| `mcp/toolAudience.spec.ts` | the four new tools are filed with their audience |
| `mcp/tool-secrets.spec.ts` | no key in a result of the new tools |
| `mcp/assistantBuiltFrom.spec.ts` | the built-ins every agent is handed are now Ranch and CleanSlice |
| `setup/writeOnly/writeOnly.census.spec.ts` | `key` of the create answer is filed as handed over once |
