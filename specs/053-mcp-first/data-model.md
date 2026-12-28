# Data Model: MCP-first Ranch

## McpConnection (new)

A person's standing permission for one outside client to call the tool server
as them.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `userId` | string | the person; indexed. Rows go with the account when it is deleted |
| `label` | string | what the person calls the client, 1 to 60 characters |
| `keyHash` | string, unique | SHA-256 of the key; the only form of the key that is kept, and what a lookup goes by |
| `prefix` | string | the key's last four characters, to tell two rows apart |
| `lastUsedAt` | datetime, null | written without waiting when a request is accepted |
| `expiresAt` | datetime | set once at creation: now plus 30, 90 or 365 days. Never null, never changed |
| `createdAt` | datetime | |

Rules:

- The key is made by the API, returned once by the call that creates the row,
  and never again by any route, tool, log or error.
- A person reads and removes their own rows. The Owner reads and removes
  anybody's.
- Removing the row is revoking. There is no revoked state.
- A row past `expiresAt` is refused like a row that is gone. It is kept, so the
  list can say why a client stopped; the person removes it. Nothing cleans
  expired rows up: a row is a label, two dates and a hash that opens nothing.
- The role, the access lists and whether the account is enabled are not
  stored: they are read from the account at each request.

## Built-in servers (changed)

| Row | Before | After |
|---|---|---|
| `mcp-ranch` | attached by a template (the assistant's) | handed to every agent, always |
| `mcp-documents` | handed to every agent | removed |
| `mcp-knowledge` | handed to an agent with a knowledge base | removed |
| `mcp-cleanslice` | handed to every agent | unchanged |

Done by the seeder at the first start of the build, not by a migration
(research R16), for each of `mcp-documents` and `mcp-knowledge` that exists
as a built-in:

1. If it was off, add its tools to the setting below.
2. If it was on and `mcp-ranch` was off, switch `mcp-ranch` on.
3. Delete the row; a template's attachment of it goes with it.

Then the Ranch row's description is rewritten once. Both ids stay reserved:
only the Owner may register a server under one.

## Setting `agent_defaults.hidden_tools` (new)

A list of tool names no agent is offered on this installation. Empty or absent
hides nothing. Written by the migration only when a built-in had been switched
off; afterwards the Owner's alone to change (filed in `ownerOnlySettings.ts`:
it replaces rows only the Owner could switch). The start report names it
while it hides anything. It takes
names away from every agent, the assistant included, whoever the agent is
answering. A person's own client is not an agent and is held to the role.

## Coverage table (new, in code)

`api/src/slices/mcp/toolCoverage.table.ts`. Not stored in the database.

| Field | Notes |
|---|---|
| `route` | `METHOD /path`, as the route table prints it; one row per route |
| `tools` | names of the registered tools that do the same, or |
| `consoleOnly` | the reason it stays in the console, or |
| `gap` | the task that will add the tool |

Exactly one of the last three is set.
