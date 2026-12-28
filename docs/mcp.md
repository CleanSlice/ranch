# The Ranch tool server (MCP)

For anyone who wants to know what the server is, what it offers, and why an
agent sees the tools it sees. Writing a tool is another document:
[agent-tools.md](agent-tools.md). Why it is built this way:
[adr/one-tool-server.md](adr/one-tool-server.md).

## One server

The API is an MCP server. Every tool a slice registers is served from one
address, `<the API>/mcp/mcp` (Streamable HTTP; `/mcp/sse` is kept for older
clients). They are listed one by one in [mcp-tools.md](mcp-tools.md), which a
spec keeps equal to the code.

An installation has two built-in servers:

| Server | Hosted by | Handed to |
|---|---|---|
| **Ranch** (`mcp-ranch`) | this installation's API | every agent, once |
| **CleanSlice** (`mcp-cleanslice`) | an outside documentation server | every agent |

A template adds servers of its own on top. An operator switches a built-in
off for the whole installation on the MCP servers page; a template cannot
detach one.

Knowledge and Documents were servers of their own until RANCH-120. They were
the Ranch address under two more names, and an agent handed two of them was
offered every tool twice. Their tools are Ranch tools; their ids
(`mcp-knowledge`, `mcp-documents`) stay reserved, so nobody but the Owner can
register a server under one.

## What a caller is offered

Never everything. A list is put together for each call, and each of these can
only take tools away:

1. **Who the call is made for.** The Owner, an Admin, a User, an agent acting
   for itself, another agent's question, or nobody. An agent answering a
   visitor is offered the knowledge search and the attachment tool and no
   management tool, although it is connected to the same server as the
   assistant. [agent-tools.md](agent-tools.md), *Audiences*.
2. **Which agents that party reaches.** The access lists.
3. **The template's tool allowlist**, when the agent's template has one.
4. **What the assistant offers a person**, when a person talks through the
   Ranch assistant: the assistant access setting.
5. **The tool itself.** The knowledge tools are offered to an agent that has
   a knowledge base, and to no other.
6. **The installation's hidden tools.** `agent_defaults.hidden_tools`, a list
   only the Owner writes, takes tools away from every agent. It is empty
   unless a built-in server had been switched off before it became part of
   Ranch; the start report names it while it hides anything.

Which server a connection came through decides nothing.

## Names

A tool has one name, `query_knowledge`. The agent runtime puts the server's
name in front of it, so an agent sees `Ranch__query_knowledge`.

A pod that has not restarted since RANCH-120 keeps the servers it was started
with, and calls its tools under the old names (`Knowledge__query_knowledge`,
`Documents__query_attachment`) until it restarts; they are the same address,
so they keep working. Instructions that spell a tool with an old prefix do
not follow by themselves: before upgrading, search the installation's
template files and skills for `Knowledge__` and `Documents__`.

## Connecting your own client

Any signed-in person can connect an MCP client of their own, a coding agent
or a desktop assistant, and use Ranch from it (RANCH-121). On the "Connect a
client" page (admin console: next to API Keys; app console: from the
profile's Account tab) they create a connection, get a key, and paste it into
the client with the server's address. The page gives the ready command.

- **The key is shown once.** Only its SHA-256 is stored; nobody can read it
  again, the Owner included.
- **It opens the tool server and nothing else.** On every other route it is
  answered `401`, so it cannot make another key or act as a console session.
- **It acts as its account as the account is at each request.** A lowered
  role, a narrowed access list or a disabled account takes effect on the
  client's next call. The client is the console's equal: it is held to the
  person's role, not to what the assistant offers that person.
- **It ends by itself**, after 30, 90 or 365 days, chosen when it is created
  (90 unless chosen otherwise). There is no key without an end, and none is
  extended: a new connection is a new key.
- **It ends with the account's sessions.** A new password, a disabled
  account or a deleted one removes every connection of that account, in the
  same step that ends its sessions: whoever knew the old password may have
  made a key, and an account switched back on does not find its old keys
  working.
- **It issues no other way in.** A call that arrived with a key cannot mint
  an API key, create an account, or change a password or an email, whatever
  the role: a key that could would outlive its own end. Those are done in
  the console, signed in. Everything else the role allows is open to it.
- **Revoking is removing it.** The person removes their own on the page or
  with `revoke_my_mcp_connection`; the Owner sees and removes anybody's. The
  client is refused at its next request.

A client that connects with no key is answered `401` and nothing more: there
is no sign-in in the browser yet. Creating a connection has no tool on
purpose: a key said in a chat would stay in the conversation.

## What is covered, and what is not

"Everything the console can do has a tool" is held by a file
(RANCH-122): `api/src/slices/mcp/toolCoverage.table.ts` has a row for every
route a signed-in person may call, with the tools that do the same, the
reason the route stays in the console, or a gap with the task that will
close it. `toolCoverage.spec.ts` fails on a route that has no row. When the
table was first filled, of 259 routes 206 had a tool, 31 stay in the console
for a stated reason (a file picked from the person's machine, a key shown
once, bytes for a browser), and 22 were gaps, each with its task. Read the
table for the present state, not this paragraph.

## The assistant has no other way in

An agent's token opens the tool server and the agent's own list of servers,
and nothing else: not a console route, whatever roles the token carries. That
holds for the Ranch assistant too, so what the assistant can do to the
platform is what the tool list says. The list of routes an agent's token may
call is pinned by `api/src/slices/user/auth/guards/agentRoutes.spec.ts`.
