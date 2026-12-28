# Research: MCP-first Ranch

Read in `api/` of this repository and in `main` of the runtime repository on
2026-12-28. Nothing here was measured on a running installation.

## R1. Where a personal key is stored

**Decision**: a table of its own, `McpConnection`, in a new sub-slice
`api/src/slices/user/mcpConnection/`. One row per client: the person, a label,
the SHA-256 of the key, its last four characters, created, last used.

**Rationale**: the key is held to one person and acts as them. `ApiKey` is the
opposite on every rule it has: it is issued to an Owner or an Admin no agent is
hidden from, it is "not held to the agents of the account that issued it", its
`admin` scope opens every scope check, the start report names keys whose issuer
is below Admin, and its list is shown to every Owner and Admin. A scope `mcp`
on that table would need an exception in each of those five places.

**Alternatives considered**: a new scope on `ApiKey` (five exceptions in a
security rule, and a User's key would be flagged at every start); a long-lived
JWT (cannot be listed, and revoking one needs a table anyway).

The hash is the only form kept, as `ApiKey.keyHash` is, so there is no column
to add to `SECRET_COLUMNS`, and the lookup is by the hash, which the stored
secrets rule asks for.

## R2. Where the key is accepted

**Decision**: on the tool server's endpoints only. Those routes get one more
mark next to `@AnyBearer()` in `McpModule.forRoot` (`@AcceptsClientKey()`), and
`JwtAuthGuard`, which is the global guard and runs first on every route, reads
it: a bearer that starts with the key's prefix is looked up when the route
carries the mark, and is `TOKEN_INVALID` on every other route.

**Rationale**: FR-007 (the key opens the tool server only). The global guard
already decides for every route what a bearer is worth; a second guard on the
MCP routes would run after it has refused the key.

**Alternatives considered**: marking the MCP routes `@Public()` and guarding
them separately (moves them out of the deny-by-default set that
`publicRoutes.spec.ts` pins); accepting the key on every route (it would then
be an API key with a person's role, which nobody asked for).

## R3. Who a key's call is made for

**Decision**: the person, as the account is at that request. The guard reads
the account by id (`AgentAccessService.liveAccount`, the read `ApiKeyService`
uses for issuers) and puts `{ sub: <user id>, roles: [<role now>] }` on the
request, with no session id. From there nothing is new: `callerParty` reads a
bearer of that shape as a person, and the catalogue, reach, the Owner-only
rules and `confirm` apply as they do to a person's console token.

**Rationale**: FR-002 and FR-006 with no second path. A disabled or deleted
account has no live row, so its key is refused. One read by id per request is
the cost; the endpoint already does several per call.

**Not governed by the assistant access setting**, as a person's own console
token is not (spec, Assumptions). The connect page says so.

**No console session**: the one tool that reads it, `user.tool.ts` (ending a
person's sessions and keeping the current one), has nothing to keep.

## R4. Revoking

**Decision**: revoking deletes the row, as revoking an API key does. The next
request with that key finds no hash and is refused.

**Rationale**: every tool call is its own HTTP request through the guard, so
SC-005 holds without tracking sessions. A notification stream the client left
open carries nothing from the client and ends with its next reconnect.

**Alternatives considered**: a `revokedAt` column, to keep revoked rows in the
list. Nobody asked to see them, and a row that is kept is a hash that is kept.

## R5. Creating a key is not a tool

**Decision**: listing and revoking have tools; creating stays in the console.
`list_my_mcp_connections` says so in its description.

**Rationale**: a key handed over in a chat is written into the conversation,
which the Owner can read and an export carries. FR-007 says it is shown once.
`create_api_key` does hand its key over in the chat; that is an existing
exception for an operator's key, not a pattern to widen to every User.

## R6. One built-in server

**Decision**: `mcp-ranch` is handed to every agent, always, in place of
`mcp-documents`. `mcp-knowledge` and `mcp-documents` are removed by a
migration, which also takes both ids, and `mcp-ranch`, out of every template's
`mcpServerIds` (the server is always on, so attaching it says nothing). The
seeder stops creating the two rows.

**Rationale**: the three rows share one address and one catalogue; the runtime
opens one connection per name and prefixes each tool with it, so today every
agent is offered the same tools once per row it was handed.

**What changes for an agent**: the prefix. `Documents__query_attachment` and
`Knowledge__query_knowledge` become `Ranch__query_attachment` and
`Ranch__query_knowledge`. The assistant's names do not change.

**The runtime needs no change.** It takes whatever servers it is handed, and
its one name-sensitive rule, the per-turn call cap, already falls back to the
bare tool name "so a config written for one MCP server name keeps working when
the server is renamed".

**A pod that has not restarted** keeps the three servers it was started with.
All three are the same address, so its tools keep working under the old names
until it restarts; the console already marks such a pod as needing a restart.

**Rollback**: an older build's seeder creates the two rows again when they are
missing. Template lists would not get them back; the resolver of that build
injects Documents and Knowledge regardless of the template.

**Alternatives considered**: each name serves its own part (the server would
have to learn which row a connection came through, and a person's client would
connect three servers to reach everything); keep three rows and hand out one
per address (the surviving name for an ordinary agent would be Documents, with
the management tools listed under it).

## R7. The knowledge search is offered only where there is a base

**Decision**: the rule moves from "is the Knowledge server handed to this
agent" to the tool: `KnowledgeTool` answers `isListedForRequest` with the
condition the resolver has today (the agent or its template has a knowledge
base that exists, and knowledge is switched on for the installation).

**Rationale**: FR-015. The tool already resolves the calling agent's bases to
describe itself; the listing hook asks the same question.

## R8. A built-in that an operator had switched off

**Decision**: the migration turns a switched-off row into an entry in one
installation setting, `agent_defaults.hidden_tools`: the attachment tools for
Documents, the knowledge tools for Knowledge. A caller-tool policy takes the
names on that list out of every agent's catalogue. The start report names
the setting for as long as it hides anything.

**Rationale**: FR-015 ("keeps that choice"). The catalogue already has the
seam: a `CallerToolPolicy` can only take names away, for `tools/list` and
`tools/call` alike. The setting is empty on an installation that switched
nothing off, which is expected to be all of them.

**What it does not reproduce exactly**: with Documents off and no other row,
an agent used to lose the whole endpoint. That was a side effect of the rows
being one address, not something an operator could have meant.

## R9. Instructions that name a tool with its old prefix

**Decision**: no alias. The release notes name the rename, and
`SPREADSHEET_HINT`, the one text in this repository that names a prefixed tool,
is changed.

**Rationale**: only two places in both repositories name a prefixed tool, and
one of them is a comment. A model is shown the tool list on every turn and
calls what is listed. An alias would keep two names alive for every tool,
which is the duplication this feature removes.

**Searched on 2026-12-28**: this repository, the runtime and the fork kept on
this machine, for any `Ranch__`, `Knowledge__` or `Documents__` tool name
outside specs and tests. Two hits, both known: `SPREADSHEET_HINT` and a
comment in the runtime. No template, skill or guide in a repository describes
a tool by its prefixed name.

**What that search cannot see**: template files and skills that operators
wrote on an installation live in its storage, not in a repository. The
decision record says what to search for before an upgrade.

## R10. The coverage list

**Decision**: one table, `api/src/slices/mcp/toolCoverage.table.ts`, and one
spec beside it. The table has a row for every route a person's console token
may call: the tools that do the same, or `consoleOnly` with a reason, or `gap`
with the task that will close it. The spec builds the routes from the module
graph (`appRoutes()` of `routeTable.ts`, the fixture eight specs already use)
and the tool names the way `tool-metadata.spec.ts` discovers them, and fails on
a route with no row, a row whose route is gone, and a tool name that is not
registered.

**Rationale**: FR-009. A route is what a console calls, so it is the unit that
can be listed without judgment (Constitution VII). The table is the review
checklist's first question, answered by a file.

**Size**: 298 route handlers in 59 controllers. Filing them is most of the
work of this story; it is done by console section, and the first pass is
allowed to file a `gap`.

**Left out of the table by rule, not by hand**: `@Public()` routes, routes
only an agent's token or an API key may call, and the tool server's own
endpoints.

## R11. The assistant has no way around the server: already held

**Finding**: `api/src/slices/user/auth/guards/agentRoutes.spec.ts` pins the
routes an agent's token may call to an exact list: its own MCP list and the
tool server's endpoints. FR-012 is satisfied today. This feature adds no check;
`docs/mcp.md` points at that spec. The spec's first draft said nothing checks
it; that was wrong and is corrected.

## R12. Where the connect page lives

**Decision**: a sub-slice `user/mcpConnection` in both consoles, the same
files in each, with one page. `user` is a twin slice, and both consoles have
people who would connect a client. The admin console links it next to API
keys; the app console links it from the profile page. One Pinia store per
console holds the connections (`docs/state.md`); the app's strings are in the
slice's `en.json`.

**The address shown** is the API's public address with the endpoint's path,
answered by the API with the list, so a console never builds it.

**Client steps**: for two clients at first, a coding agent in a terminal and
an editor. The exact commands are checked against each client's current
documentation when the page is written, not copied from memory.

## R13. Not in this feature

- The browser sign-in (FR-003, second half): its own task.
- Fewer tools per turn for the Owner's assistant (spec, Assumptions).

## R14. A key ends by itself

**Decision**: every connection has an end, set once when it is created: 30, 90
or 365 days, 90 when the person does not choose. There is no key without an
end, for any role, and no way to extend one: a new connection is a new key.
An expired row is refused by the guard with the comparison `ApiKey` already
makes, and stays in the list, marked, until the person removes it.

**Why these terms**: the key of the Owner is the Owner's power outside the
console. 90 days is long enough that nobody pastes a key every month and short
enough that one left on a laptop nobody uses any more stops working within a
quarter. 30 is for a machine that is not the person's own; 365 is the ceiling,
for a client somebody uses every day. "Never" is what makes a forgotten key a
standing risk, so it is not offered.

**Alternatives considered**: no end (the first draft: every forgotten key
stays open until somebody remembers it); an end the Owner sets for everybody
(a setting and a page for a number three choices cover); ending a key that has
not been used for a while (a second clock, and a key used once a quarter by a
scheduled job would die between two runs).

**Not built**: a warning before a key ends. The list shows the date; a client
that stops answers 401, and the page says why.

## R16. What building the first delivery changed (RANCH-120)

Found while writing the code; each replaces what an earlier section says.

- **No database migration (R6, R8).** The seeder retires the two rows at the
  first start of the build, through the gateways. `Setting` is a sealed
  model, so a migration in SQL could not write the hidden list, and the
  seeder already owns the built-in rows. A start that stops half-way repeats
  the step. An older build seeds the rows again, so a rollback is whole.
- **The retired ids stay reserved (R6).** `assistantBuiltFrom.spec.ts` showed
  why: with the ids free, an Admin could install a template that registers a
  server as `mcp-documents`; nothing would be handed out under it now, but a
  build from before RANCH-120 hands that row to every agent with the agent's
  own token. Both ids stay among what only the Owner may write, and the
  resolver never hands out a row under them.
- **Ranch is switched on when it was off and a retired row was on (R8).**
  Those agents reached this catalogue through the other name; left off, they
  would be handed no Ranch tool at all after the upgrade.
- **A template's attachment of `mcp-ranch` is left alone (R6).** The resolver
  adds Ranch unless the template already brought it, so the Rancher template
  and the join rows needed no change.
- **The knowledge tools ask for a base, not for the switch (R7).** Listed for
  an agent with a knowledge base that exists. Whether knowledge is switched
  on for the installation is not asked: it was not asked for
  `Documents__query_knowledge` either, and it would have put a second
  dependency into two tools.
- **The hidden list lives with the servers** (`mcpServer/domain/hiddenTools.ts`),
  next to the seeder that writes it, and a read is trusted for a minute, so a
  tool call does not cost a settings read.

**Measured on production before the change** (read-only, 2026-12-28). The
assistant is handed Ranch and Documents: 167 tools, each twice. An ordinary
agent with a knowledge base is handed Documents and Knowledge: three tools,
each twice. An agent with no knowledge base is still offered the two
knowledge tools. All four built-in rows are on, so the hidden list stays
empty there. No tool name with a server prefix in 17 template files and 18
skills.

## R15. A decision record and a list of the tools

**Decision**: the decisions of this feature are written down in
`docs/adr/one-tool-server.md`. The list of what the server offers is a file,
`docs/mcp-tools.md`, produced from the registered tools (name, topic, title,
audience, effect), and a spec fails when the file and the server disagree.

**Rationale**: nobody had described the tools one by one, which is why a
rename could be planned without breaking a document. A list written by hand
would be wrong after the next tool; one that a spec compares with the server
cannot be. The same spec rewrites the file when asked to, so there is no
generator to keep beside it.
