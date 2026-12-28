# Feature Specification: MCP-first Ranch

**Feature Branch**: `feat/RANCH-119-mcp-first`

**Created**: 2026-12-28

**Status**: Draft

**Task**: [RANCH-119](https://tasks.dreamvention.com/dreamvention/browse/RANCH-119/)

**Input**: User description: "Put the emphasis in Ranch on MCP: everything can be configured and done through MCP, and everything the Ranch assistant does uses that same MCP. We already have the tools for the assistant; check how they relate to MCP when the server is taken on its own, and whether the tools are there. The main servers are CleanSlice, Documents, Knowledge and Ranch; Ranch should hold every tool available to an agent (to be checked)."

## What exists today *(checked in the code on 2026-12-28, not on a running installation)*

This section is the answer to "to be checked". The requirements below start from it.

- **There is one tool server, and it is the API itself.** Every tool any slice
  registers is served from one address: about 200 tools in 43 tool files. The
  assistant's management tools, the knowledge search and the attachment tools
  are all in that one catalogue.
- **Ranch, Knowledge and Documents are three names for that one address.** They
  are three rows so that a template can attach one without the others, but all
  three point at the same server and answer with the same catalogue. So "Ranch"
  taken on its own does hold every tool, and so do "Knowledge" and "Documents":
  the name a connection came through decides nothing.
- **What a caller sees is decided by who the caller is, not by the server
  name.** The catalogue is filtered per call by the party behind it (the Owner,
  an Admin, a User, an agent acting for itself, a guest), by the agents that
  party reaches, by a template's tool allowlist and by the assistant access
  setting. An ordinary agent answering a visitor is listed the knowledge and
  attachment tools and no management tool, although it is connected to the
  same server as the assistant.
- **CleanSlice is a different thing**: an outside server with architecture
  documentation, handed to every agent. It has no Ranch tool.
- **The assistant already works through this server only.** An agent's token is
  refused on the console's own routes, so everything the assistant does to the
  platform goes through these tools. That half of the proposal is true today,
  and a check already holds it: the list of routes an agent's token may call
  is pinned, and it is the tool server and the agent's own server list.
- **"A tool for everything the console can do" is a rule, not a fact.** It has
  been the rule since CLEAN-109 and the API refuses to start a tool without its
  metadata, but whether a console capability has a tool at all is checked by
  the reviewer. There are 59 controllers and 43 tool files; nobody has the list
  of what is missing.
- **A person can connect their own client only by accident.** The server
  accepts a signed-in person's console session and then treats the call as
  that person. A console session expires, an API key is not accepted there, no
  page says what the address is, and nothing is documented. The standard
  browser sign-in that MCP clients offer is not supported.
- **Tools only.** The server offers no resources and no prompts.

- **The three names cost something: an agent is handed the same tools two or
  three times** (read in the runtime's `main` on 2026-12-28). The runtime opens
  one connection per server name and names each tool `<Server>__<tool>`; it
  does not notice that two names are one address. The assistant's template
  attaches Ranch, and every agent is also handed Documents, and Knowledge when
  it has a knowledge base. So the assistant is offered `Ranch__list_agents`,
  `Documents__list_agents` and `Knowledge__list_agents`: every tool it may
  use, two or three times, on every turn, with a connection and a catalogue
  request for each name. An ordinary agent is offered `Documents__query_knowledge`
  next to `Knowledge__query_knowledge`. The model picks one of the copies at
  random; nothing fails, and the cost is paid in every prompt.
- **The protocol sets no limit on how many tools one server offers.** The
  limit is the model's attention and the size of the prompt, and that is
  decided by what one caller is listed, not by what the server holds: a
  visitor's agent is listed a handful, a User more, only the Owner's assistant
  close to all 200.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Connect my own client to Ranch (Priority: P1)

An operator works in an MCP client of their own (a coding agent, a desktop
assistant). They open the console, find "Connect a client", follow the steps
for their client, and from then on ask it in their own words: "list my agents",
"restart the support agent", "add this knowledge source". The client can do
what that person can do in the console, and nothing more.

**Why this priority**: This is the whole proposal seen from outside. Today the
tools exist but only the assistant's chat reaches them; without a supported way
in, "everything through MCP" is true for one client.

**Independent Test**: With a fresh client and an account that is not the
Owner's, follow the console's instructions, list agents, restart one the
account manages, and try one action the role does not allow.

**Acceptance Scenarios**:

1. **Given** a signed-in Admin, **When** they open the connect page, **Then** they see this installation's server address and steps for at least two common clients.
2. **Given** a client connected as an Admin limited to two agents, **When** it lists agents, **Then** it gets those two and is told the list is narrowed, as the assistant would say.
3. **Given** a client connected as a User, **When** it lists tools, **Then** no Owner or Admin tool is in the list, and calling one by name is refused.
4. **Given** a connected client, **When** the person revokes that connection in the console, **Then** the client's next call is refused.
5. **Given** a connected client, **When** the person's role is lowered or the account is disabled, **Then** the next call reflects it without a reconnect.
6. **Given** a destructive tool, **When** the client calls it without confirmation, **Then** nothing changes and the answer says what would happen and asks for confirmation.
7. **Given** a connection whose term has run out, **When** the client calls, **Then** it is refused, and the page shows that connection as expired until the person removes it.

---

### User Story 2 - Know that nothing is missing (Priority: P2)

The team wants to say "everything in Ranch can be done through MCP" and have it
be checkable. There is one list of what the consoles can do, each line with the
tool that does it or the reason there is none (a file picked from the person's
machine stays in the console). A change that adds a console capability without
a tool or a reason does not pass.

**Why this priority**: The claim is the product message. Today it rests on
review, and the size of the gap is unknown. This story also produces the list
of tools to add, which is most of the remaining work.

**Independent Test**: Read the list and pick ten console actions at random:
each is on it. Add a route with no tool in a scratch branch: the check fails
and names it.

**Acceptance Scenarios**:

1. **Given** the consoles as they are, **When** the coverage list is produced, **Then** every capability is on it with a tool or a stated reason, and the ones with neither are listed as gaps.
2. **Given** a change that adds a console capability, **When** it has no tool and no stated reason, **Then** the check fails before merge and names the capability.
3. **Given** a gap on the list, **When** the tool is added, **Then** the line is filed and the check agrees.

---

### User Story 3 - One Ranch server, every tool once (Priority: P2)

There is one built-in server of Ranch's own, called Ranch. Every agent is
handed it once and is offered through it what that agent, and the person it is
answering, may use: a visitor's agent the knowledge search and the attachment
tools, the assistant everything. Knowledge and Documents are no longer servers
of their own. An operator opening the MCP servers page sees Ranch and
CleanSlice, and the same name is what a person types into their own client.

**Why this priority**: The three names make every agent carry the same tools
two or three times in each prompt, and the assistant most of all. It is also
what "connect to Ranch" has to mean before the connect page of Story 1 can say
it in one line.

**Independent Test**: Restart the assistant and an ordinary agent with a
knowledge base, list what each is offered, and count: no tool appears twice,
and nothing either could do before is gone.

**Acceptance Scenarios**:

1. **Given** the assistant after a restart, **When** its tools for the Owner are listed, **Then** each tool appears exactly once.
2. **Given** an ordinary agent with a knowledge base and no template servers, **When** its tools are listed for a visitor, **Then** it has the knowledge search and the attachment tools, once each, and no management tool.
3. **Given** an agent without a knowledge base, **When** its tools are listed, **Then** the knowledge search is not offered.
4. **Given** a template that attached Knowledge or Documents before the change, **When** its agents restart, **Then** they keep the tools they had and the template needs no edit by hand.
5. **Given** an agent that was not restarted since the change, **When** it calls a tool under its old name, **Then** the call works as before.
6. **Given** the MCP servers page, **When** an operator opens it, **Then** Ranch is the one built-in server hosted by this installation, and its description says that who is calling decides the tools.

---

### User Story 4 - The assistant has no way around the server (Priority: P3)

The Owner is told that the assistant does its work through the same server any
client uses, so what the assistant can do is what the tool list says. That
statement is kept by a check, not by memory.

**Why this priority**: True today and already checked (found while planning:
the routes an agent's token may call are pinned by a spec). What is left is to
say so where people read about the server.

**Independent Test**: The check lists every way the assistant's token can
change the platform and finds only tool calls.

**Acceptance Scenarios**:

1. **Given** the platform as it is, **When** the check runs, **Then** it finds no management route that accepts an agent's token.
2. **Given** a change that opens such a route, **When** the check runs, **Then** it fails and names the route.

---

### Edge Cases

- The API restarts while a client is connected: the client reconnects and carries on; nothing it had been granted is lost and nothing is widened.
- A tool is added by a release: a connected client sees it after it lists tools again, with no new credential.
- A local installation with no public address: the connect page shows the local address and says it works from this machine only.
- A credential leaks: revoking it is enough, and it opened nothing but the tool server.
- An Admin connects a client and tries to change what the assistant is built from: refused in the same words as in the chat. The existing Owner-only rules hold for every client.
- A person is given less through the assistant than their role has (the assistant access setting). Their own client is held to the role, as the console is. The connect page says so, so the Owner is not surprised.
- A client sends arguments a tool does not declare: dropped, as today.
- Two clients of one person: each has its own credential and is revoked on its own.
- A connection runs out while the client is in use: the next call is refused, and the person creates a new connection; the old key is never brought back.
- An operator had switched Documents off to keep attachments away from every agent: after the change the attachment tools stay off for that installation until the operator decides otherwise, and the page says where that is now set.
- An agent's instructions or a skill name a tool by its old server name (`Knowledge__query_knowledge`): the agent still finds the tool after a restart, or the release notes name what to change. Instructions written for installations outside this repository cannot be read from here.
- A release that renames a tool an agent is in the middle of using: a turn that started before the restart finishes with the names it started with.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Ranch MUST offer one tool server through which a caller who is allowed can do everything the consoles can do, apart from the capabilities the coverage list files as console-only with a reason.
- **FR-002**: What a caller may list and call MUST be decided by who the caller is (role, the agents they reach, the Owner-only rules), in the same way for the assistant, for another agent and for a person's own client. A person's own client MUST never be allowed an action the console refuses that person.
- **FR-003**: A signed-in person MUST be able to connect their own MCP client with a personal key they create in the console and paste into the client. The standard browser sign-in that MCP clients offer comes after it, as a task of its own, and MUST NOT need a second kind of connection: a client signed in that way appears in the same list and is revoked the same way.
- **FR-004**: The console MUST have a place that shows this installation's server address and the steps to connect at least two common clients, with nothing for the person to work out themselves.
- **FR-005**: A person MUST be able to see their own connections (label, created, last used, when it ends) and revoke each one. The Owner MUST be able to see and revoke anybody's.
- **FR-006**: A connection MUST act as its person as they are at the time of each call: a lowered role, a narrowed access list or a disabled account takes effect on the next call.
- **FR-007**: A connection's credential MUST open the tool server only, MUST be shown once and never again, and MUST NOT appear in any list, log or error.
- **FR-008**: A destructive tool MUST ask for confirmation from any client, exactly as it does through the assistant.
- **FR-009**: There MUST be one coverage list of console capabilities, each with its tool or the reason it has none, and an automatic check that fails on a capability that is on neither side.
- **FR-010**: Every gap the first coverage list finds MUST be either closed with a tool or filed on the list with its reason. A gap that needs a design of its own becomes its own task and is named on the list.
- **FR-011**: Ranch MUST have one built-in server of its own, named Ranch. Every agent MUST be handed it exactly once, and no tool MUST be offered to an agent twice. Knowledge and Documents stop being servers; CleanSlice stays as it is.
- **FR-015**: Nothing an agent could do before MUST be lost by FR-011: a template that attached Knowledge or Documents keeps its tools without an edit by hand, the knowledge search is offered only to an agent that has a knowledge base, an installation that had switched a built-in off keeps that choice, and an agent that has not restarted keeps working.
- **FR-012**: An automatic check MUST hold that the assistant changes the platform through the tool server only. The check exists; this feature keeps it and names it in the documentation.
- **FR-013**: The agent tools MUST cover the new console capability as well: listing and revoking connections through a tool, for the same people as in the console.
- **FR-014**: The documentation MUST say what each built-in server offers, how a person connects a client, and what decides the tools a caller sees. The decisions of this feature MUST be written down as a decision record, and the repository MUST hold a list of every tool the server offers that is produced from the server itself, so that it cannot fall behind.
- **FR-016**: A connection MUST end by itself. The person picks its term when creating it: 30, 90 or 365 days, 90 unless they choose otherwise; there is no connection without an end, for any role. An expired connection is refused like a revoked one, cannot be extended, and stays in the list marked as expired until the person removes it.

### Key Entities

- **Client connection**: a person's standing permission for one outside client to call the tool server as them. Belongs to one person; has a label, when it was created, when it was last used, and when it ends. Holds a credential that is never shown again.
- **Coverage entry**: one console capability with the tool or tools that do the same, or the reason it stays in the console.
- **Built-in server**: a tool server every installation has. After this feature there are two: Ranch, hosted by the installation, and CleanSlice, hosted outside it.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A person with an account connects a common client by following the console's steps and gets their first answer (their list of agents) in under 5 minutes, without asking anybody.
- **SC-002**: 100% of console capabilities are on the coverage list, each with a tool or a stated reason; none is unfiled.
- **SC-003**: A console capability added without a tool or a reason is caught before merge every time.
- **SC-004**: For the same person, zero actions succeed through their own client that the console refuses them.
- **SC-005**: A revoked connection is refused on its next call, and within 1 minute at most.
- **SC-006**: After a restart every agent is offered each Ranch tool exactly once: zero duplicates, for the assistant and for an ordinary agent alike, and zero tools lost compared with before.
- **SC-007**: 100% of the assistant's changes to the platform go through the tool server; the check finds no other path.

## Assumptions

- Any signed-in person may connect a client, not only the Owner and Admins: the catalogue is already decided per person, and a User gets what a User has.
- A person's own client is held to their role, not to the assistant access setting. That setting says what the assistant offers a person; it has never limited the console, and the client is the console's equal.
- The connect page appears in both consoles, since each has people who would use it.
- Tools only. Resources and prompts are not part of this feature; nobody asked for them.
- The agent runtime's own tools (files, shell, memory, messaging inside the pod) are not served by Ranch and are out of scope.
- FR-011 touches the runtime repository in one place that names a tool with its server (`Documents__query_knowledge`), and this repository in one (`Documents__query_attachment`). The runtime needs no other change: it already takes whatever servers it is handed.
- How many tools the Owner's assistant is offered on one turn after the duplicates are gone (close to 200) is not reduced further by this feature. If that proves too many, it is a task of its own, about what the assistant is listed, not about the server.
- The browser sign-in of FR-003 is filed as its own task when this feature is planned.
- Third-party MCP servers that an operator registers are unchanged.
- The installation runs the API as one process, as today; connected clients reconnect after a restart.
- The size of the gap in FR-010 is unknown until the first coverage list exists. If it is large, closing it is split into tasks by console section.
