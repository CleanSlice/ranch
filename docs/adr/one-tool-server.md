# Ranch has one tool server of its own, and who is calling decides the tools (ADR)

**Date:** 2026-12-28
**Ticket:** RANCH-119 (spec `specs/053-mcp-first`)
**Status:** accepted. The one server is on `main` since v0.3.210 (RANCH-120)
and the personal key since v0.3.211 (RANCH-121); the coverage table
(RANCH-122) is not built yet

## Problem

The API is an MCP server: every tool a slice registers is served from one
address. It was listed three times, as Ranch, Knowledge and Documents, so
that a template could attach one without the others. The names never decided
anything: all three answered with the same catalogue, narrowed by who was
calling. The runtime opens one connection per server name and puts the name
in front of every tool, so an agent handed two or three of the rows was
offered every tool two or three times, in every prompt. The assistant, which
has the most tools, paid the most.

The same server was the only way to manage Ranch from a chat, and no way at
all from a person's own MCP client: it accepted a console session, which
expires, and nothing said where it was.

## Decision

- **One built-in server of Ranch's own, named Ranch.** Every agent is handed
  it once. Knowledge and Documents are not servers; their tools are Ranch
  tools. CleanSlice stays: it is another server, hosted elsewhere.
- **A new tool is registered on that server. There is no second one to choose.**
  What separates a visitor's agent from the assistant is never which server
  they are connected to. It is the party a call is made for, the agents that
  party reaches, the template's allowlist and the installation's hidden tools
  (`docs/agent-tools.md`, *Audiences*).
- **The two retired ids stay reserved.** No agent is handed a row under
  `mcp-knowledge` or `mcp-documents`, and only the Owner may register one: a
  build from before this decision hands such a row to every agent with the
  agent's own token, so after a rollback it would be everybody's.
- **The rows are retired by the start of the build, not by a migration.**
  Settings are sealed, so the list that keeps a switched-off built-in off is
  written through the API's own gateway; an older build seeds the rows again.
- **Whether a tool is offered is the tool's to say.** The knowledge search is
  listed for an agent that has a knowledge base. The rule used to be whether
  the Knowledge row was handed to the agent.
- **A tool keeps its own name; the server's name in front of it is the
  runtime's.** An agent sees `Ranch__query_knowledge` where it saw
  `Knowledge__query_knowledge` or `Documents__query_knowledge`. No alias is
  kept: two names for one tool is what this decision removes.
- **A person connects their own client with a personal key.** Made in the
  console, shown once, kept as a hash. It opens the tool server and nothing
  else, acts as the account is at each request, and ends by itself after 30,
  90 or 365 days. The client is the console's equal: held to the person's
  role, not to what the assistant offers them.
- **"Everything the console can do has a tool" is a table, not a habit.**
  Every route a person may call is filed with its tool, with the reason it
  stays in the console, or as a gap with its task, and a spec fails on a
  route nobody filed.
- **The list of tools is produced from the server.** `docs/mcp-tools.md` is
  compared with the registered tools by a spec, which also rewrites it.

## Consequences

- An agent's prompt carries each Ranch tool once. Nothing is lost: a pod that
  has not restarted keeps the three servers it was started with, and all
  three are the one address.
- Before upgrading, an installation searches its template files and skills
  for `Knowledge__` and `Documents__` and writes `Ranch__` instead. The
  repositories name no tool that way outside one hint text, which changes
  with this decision; what operators wrote on an installation was not
  searched.
- A built-in an operator had switched off is carried into the setting
  `agent_defaults.hidden_tools`, which only the Owner writes and the start
  report names for as long as it hides anything.
- The protocol sets no limit on how many tools a server offers. What costs is
  what one caller is listed, so the number to watch is the Owner's
  assistant's, close to all of them. Narrowing that is a decision about the
  assistant, not about the server.
- The Owner's key is the Owner's power outside the console for as long as its
  term runs. It is revoked on the connect page, by the person or by the Owner.

## Not decided here

- The sign-in in a browser that MCP clients offer: which page a person signs
  in on, and what a client is told when it connects with no key. Its own
  task. It will add no second kind of connection: a client signed in that way
  appears in the same list and is revoked the same way.
- Resources and prompts. The server offers tools only.
- The runtime's own tools (files, shell, memory): they are not Ranch's and
  are not served by it.
