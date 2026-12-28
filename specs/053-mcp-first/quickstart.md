# Quickstart: checking MCP-first Ranch

Local stack only: nobody creates test accounts or keys on production.
Contracts: [contracts/api-changes.md](contracts/api-changes.md). Data:
[data-model.md](data-model.md).

## Prerequisites

- A local Ranch with the API, both consoles, one ordinary agent that has a
  knowledge base, and the assistant.
- Three accounts: the Owner, an Admin limited to two agents, a User.
- An MCP client that takes an address and a header (a coding agent in a
  terminal is enough).

## Specs while working

```bash
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest \
  src/slices/user/mcpConnection \
  src/slices/mcpServer \
  src/slices/mcp/toolCoverage.spec.ts \
  src/slices/mcp/toolAudience.spec.ts \
  src/slices/mcp/tool-secrets.spec.ts \
  src/slices/mcp/assistantBuiltFrom.spec.ts \
  src/slices/user/auth/guards
cd admin && bun test slices/user
cd app && bun test slices/user && bun run i18n:sync && bun run locale:check && bun run route:check
```

The whole suite runs once, before the pull request.

## Story 1: connect a client

1. As the Admin, open the connect page, create a connection, copy the key.
   The key is shown once; reloading the page does not show it again.
2. Add the server to the client with the address and the key from the page.
   Ask it to list agents: two agents, and the answer says the list is
   narrowed.
3. Ask it to delete an agent: nothing is deleted until the confirmation.
4. As the User, do the same: no Owner or Admin tool is listed; calling
   `delete_user` by name is refused.
5. Call `GET /agents` with the key as the bearer: 401.
6. Revoke the Admin's connection in the console: the client's next call is
   refused.
7. Lower the User to a disabled account: the next call is refused without a
   reconnect.

## Story 3: one server, every tool once

Before the change, on production (read-only, 2026-12-28): the assistant was
handed Ranch and Documents, 167 tools each, so 334 definitions for 167 tools;
an ordinary agent with a knowledge base was handed Documents and Knowledge,
three tools each, so six for three. After: 167 and three.

Walked on a local stack on 2026-12-28, on a database seeded as an older build
leaves it (Documents switched off and attached to both templates): the start
removed both rows and their attachments, wrote `["query_attachment"]` into
`agent_defaults.hidden_tools` and named it in the start report; every agent
was handed Ranch and CleanSlice beside its template's own server; an agent
with a knowledge base was offered `Ranch__query_knowledge` and
`Ranch__list_knowledge_documents` once each, an agent without one neither;
`query_attachment` was offered to nobody. A real runtime was not started: the
lists were read with an MCP client holding an agent's token.

1. Restart the assistant and the ordinary agent.
2. `GET /agents/:id/mcps` for each: `Ranch` and `CleanSlice`, no `Knowledge`,
   no `Documents`.
3. In the assistant's Tools panel, and in the runtime's start log ("total N
   tools registered"), no tool name appears under two prefixes. N for the
   assistant is less than half of what it was before the change.
4. Ask the ordinary agent a question its knowledge base answers, and attach a
   spreadsheet: both tools are called, as `Ranch__query_knowledge` and
   `Ranch__query_attachment`.
5. Take the knowledge base off the agent and restart: `query_knowledge` is no
   longer listed.
6. Before restarting a third agent, ask it a knowledge question: it answers
   under the old name.

## Story 2: nothing is missing

1. `toolCoverage.spec.ts` passes.
2. Add a route with no row to a scratch branch: the spec fails and names it.
3. Count the rows filed as `gap`: each names a task.

## Story 4: the assistant has no way around the server

`user/auth/guards/agentRoutes.spec.ts` passes unchanged.

## Visual check

The connect page in both consoles, at 390 px and 1440 px, with no console
error and no failed request; the MCP servers page and a template's servers
block in the admin console after the migration.
