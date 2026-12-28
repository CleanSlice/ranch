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

## The assistant has no other way in

An agent's token opens the tool server and the agent's own list of servers,
and nothing else: not a console route, whatever roles the token carries. That
holds for the Ranch assistant too, so what the assistant can do to the
platform is what the tool list says. The list of routes an agent's token may
call is pinned by `api/src/slices/user/auth/guards/agentRoutes.spec.ts`.
