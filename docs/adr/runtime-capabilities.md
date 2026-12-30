# An agent's runtime says what it can do, and the hub says what it answers (ADR)

**Date:** 2026-12-30
**Ticket:** RANCH-126 (spec `specs/055-agent-connections`), RANCH-128 in the
runtime
**Status:** accepted. The runtime's half is in runtime 0.48.0; Ranch's half
comes with the user console's Connections (RANCH-126)

## Problem

Ranch and the agent runtime are released apart, and an installation runs
agents on different runtime images at once: an agent takes the newest image
at its next start, so on any day some agents are weeks behind others. A
feature that needs both sides cannot ask "which version is this": Ranch would
need a table of what each version can do, and a release date says nothing
about one agent.

The first feature to need both is a person confirming their own messenger
chat. The user console must not offer to connect a bot on a runtime that
cannot take a code from a person Ranch signed in. And the runtime must not
ask the hub about a messenger message on a Ranch that does not know the
question: it would wait five seconds and then tell every person that the
agent cannot answer, on every installation that upgraded its agents first.

## Decision

- **Each side names what it can do when the agent connects to the hub.** The
  runtime sends `auth.capabilities`, a list of names, in its handshake. The
  hub answers with the event `welcome { capabilities }` on every connection.
  A name is a promise of behaviour, written down where the contract is
  (`specs/055-agent-connections/contracts/runtime.md` for the first two).
- **Only the agent's own token counts.** The names are taken from, and said
  to, a socket that proved itself with the agent's own token. A socket let
  in on the shared hub key alone has nothing stored and is told nothing.
- **Ranch keeps the names it knows on the agent**, in
  `Agent.runtimeCapabilities`, overwritten at every such connect and kept
  while the agent is stopped. A name Ranch does not know is dropped. The
  list of known names is closed and lives in one file,
  `api/src/slices/agent/agent/domain/runtimeCapabilities.ts`.
- **A console offers what needs the runtime only where the agent has the
  name.** Both consoles read the list from the agent; it holds no secret.
- **A side that was told nothing behaves as before.** A runtime that was not
  told a name by the hub does not use what the name promises, and a Ranch
  that reads no name on an agent offers nothing new on it. So the two
  releases can come in either order.
- **The API holds no gate by capability unless the name is what keeps
  something closed.** Connecting a bot is open to an agent's creator on any
  runtime: a bot that answers only people let in opens nothing. What the
  name decides is what a console offers.

The first names: `messenger_access`, said by the runtime (it takes a code
from a person Ranch signed in, and asks before it answers a messenger
message), and `messenger_message`, said by the hub (it answers that
question).

## Consequences

- A new feature that needs both sides adds one name to the closed list, says
  what the name promises, and is offered per agent from its first release.
  No version table, no order of releases to keep.
- An agent that has not connected since its runtime was upgraded reads as it
  did before. Its first connect corrects it; nothing has to be migrated.
- A stopped agent keeps its names, so a console does not lose a block when
  an agent is stopped.
- The list is what the runtime claims. Nothing that must stay closed may
  rest on it alone: a name widens what a console offers, never what a route
  allows.

## Not decided here

- A version number in the handshake. Nothing reads one.
- Capabilities of a console client, which uses a field of the same name in
  its own handshake for what it can draw.
- Telling a running agent that Ranch changed. The hub says its names at each
  connection, and an upgrade of Ranch reconnects every agent.
