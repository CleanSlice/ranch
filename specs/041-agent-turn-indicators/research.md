# Research: Agent Turn Indicators and a Draft That Stays

Phase 0 of the plan. Each decision names what the code does today (with the file it was read in), what was chosen, and what was rejected. Paths are relative to the repository root.

## What the code does today

| Fact | Where |
|------|-------|
| The server keeps the state of a turn in memory, per conversation `(agentId, clientId)`: `awaitingSince`, `openStreams`, `lastAgentEventAt`, plus `activeTurns` for an open step list. `isTurnOpen` reads them with a 75 s silence limit. Nothing of it is persisted. | `api/src/slices/bridle/data/bridle.gateway.ts` (`IClientChannel`, `isTurnOpen`, `TURN_SILENCE_MS`) |
| That state is updated even when no browser is connected, as long as the channel exists. A channel is deleted 10 minutes after its last socket closes, and agent events for a missing channel are dropped. | same file (`handleAgentEvent`, channel expiry) |
| Turn, step, proposal and delegation events reach only the sockets of that one conversation. The only push that is not per conversation is the public lifecycle stream `GET /agents/status/stream`, which may carry no personal fact (CLEAN-232). | `api/src/slices/agent/agent/agent.controller.ts` |
| The conversation index row `ChatSession` holds `lastRole` and `lastMessageAt`, written by the runtime's `session_activity` event whether or not a browser is connected. There is no read or seen mark anywhere. | `api/src/slices/chat/chat.prisma`, `chat/data/chat.gateway.ts` |
| A conversation belongs to a `clientId`: the account id, or the literal `admin` for the Owner. `GET /me/chats` filters by it. | `api/src/slices/bridle/domain/chatIdentity.ts`, `chat/myChat.controller.ts` |
| A request for a decision is a `FileChangeProposal` row with `status = 'pending'`, carrying `chatAgentId`, `clientId` and `turnId`. It is answered over HTTP (`apply` / `skip`), guarded by `@ManagesAgent`. Other "confirm" parameters of tools are not stored: the agent asks in plain text. | `api/src/slices/agent/file/` |
| An exchange between agents is an `AgentDelegation` row: asking agent, asked agent (null for an external peer), `clientId` and `turnId` of the conversation it was asked in, `status` waiting, answered, failed or rejected, `durationMs`. It is written before the call and finished after it, and published to the asking conversation as a thinking step. | `api/src/slices/agent/peer/domain/delegation.service.ts` |
| The lines of the orbit map come from `GET /agent-links`: Owner and Admin only, internal links only, both ends reachable by the caller. | `api/src/slices/agent/peer/peerLink.controller.ts` |
| The API runs as one process on purpose (CLEAN-140). | `k8s/platform/api/deployment.yaml` |
| In the app, the bridle store has `pending`, open thinking blocks, a `streaming` flag on messages, a 75 s watchdog, delivery states, `errorFor`, `connectionFor`, `agentOnlineFor`. It has no time of the turn's start, no time of the last frame and no flag for "the agent took the turn". The watchdog does not clear `streaming`. | `app/slices/bridle/stores/bridle.ts` |
| Leaving an agent closes its socket after 3 s and clears `pending`. | same file (`release`) |
| The app console cannot answer a proposal: the card is read-only. The admin console can. The generated SDK in the app already has both calls. | `app/slices/bridle/components/bridle/chat/Message.vue`, `ProposalCard.vue`; `admin/.../ProposalCard.vue` |
| The text being typed lives in a local ref of the composer (`draft` in app, `input` in admin). The store's `drafts` map in the app only hands a returned message back once. The composer is remounted when the agent changes (`:key="id"`), when a file is dragged over it (the drop zone replaces it), and on New chat. Chat and History switch by `v-show` and already keep it. | `app/.../chat/Input.vue`, `admin/.../bridle/Input.vue`, `app/.../workspace/Provider.vue` |
| The agent list polls every 30 s. `RailItem.vue` has its own status table in which `running` pulses; `utils/agentStatus.ts`, used by the sheet and the map, has no pulse on `running`. | `app/slices/agent/` |
| The fleet has two views, the list and the orbit map. The drum was removed earlier. | `app/.../workspace/Provider.vue` |
| The map already draws link lines and animates the lit one with `animateMotion`; reduced motion is read once at mount. The console has no motion preference and never sets a document title. | `app/.../workspace/Orbit.vue`, `app/nuxt.config.ts` |

## R1. Where the state of every agent comes from

**Decision**: the server derives a person's state for an agent from four facts that already exist or are added once, and never stores the state itself:

| State | Derived from |
|-------|--------------|
| working: waiting, analysing, writing | the hub's in-memory turn state for `(agentId, clientId)` |
| asking another agent | an `AgentDelegation` row in `waiting` with that `clientId` |
| waiting for a decision | a `FileChangeProposal` row in `pending` with that `chatAgentId` and `clientId` |
| unseen reply | `ChatSession.lastRole = 'assistant'` and `lastMessageAt` later than the new `lastSeenAt` |
| not finished | `ChatSession.lastRole = 'user'`, `lastMessageAt` later than `lastSeenAt`, and no open turn |

**Rationale**: `docs/statistics.md` asks that a fact is kept once, by the slice that owns it. Three of the five states are rows that already exist; the turn is live state the hub already owns. A table of "activity" would be a second truth that has to be kept equal to these.

**Alternatives rejected**: an `AgentActivity` table written on every change (a copy of four sources, and stale after a crash); having the browser hold a socket per recent agent (shows only agents opened in this tab, costs a connection each, and still knows nothing after a reload).

## R2. The seen mark

**Decision**: one new column, `ChatSession.lastSeenAt`. The console sets it through `POST /me/chats/seen` when the chat is on screen: on opening it, when a turn ends while it is visible, and when the tab becomes visible with the chat open. The migration fills existing rows with the migration time, so nothing lights up on release day.

**Rationale**: nothing in the system keeps "the person has looked at this", so it is a new fact and gets a place on the row that owns the conversation. A conversation belongs to one `clientId`, so one column is enough. Only the browser knows whether the chat is visible; a socket being open does not mean that (it lingers 3 s, and a background tab keeps it).

**Alternatives rejected**: inferring "seen" on the server from a connected socket (wrong for background tabs, which is exactly the case the mark exists for); keeping it in `localStorage` (does not follow the person across devices, FR-017).

**Known limit**: Owners share the literal `admin` identity, so two Owners share one conversation and one mark. That is CLEAN-273 and is not made worse here.

## R3. How the state reaches the console

**Decision**: a person-scoped feed. `GET /me/activity` returns a sparse snapshot (only agents with something to report, plus the open exchanges the caller may see). A Socket.IO namespace `/ws/me`, authenticated at the handshake like `/ws/client`, pushes changes. The console reads the snapshot on connect and on every reconnect, then applies frames.

**Rationale**: it has to be authenticated and personal, which rules out the public stream. It has to work when no chat is mounted. A push on change costs in proportion to what is happening, not to the size of the fleet (FR-062); the hub already knows the moment a turn changes phase.

**Alternatives rejected**:
- polling `GET /me/activity` every few seconds: a steady load from every open console whether anything happens or not, and the 5 s target of FR-015 becomes the polling interval;
- Server-Sent Events: `EventSource` cannot send the token, which is why the existing stream is public;
- sending the frames down the conversation socket: there is none when no chat is mounted, and it is torn down 3 s after every switch.

**Failure rule**: when the feed has been disconnected for more than 10 s the console drops every turn state it holds and shows lifecycle only, until the next snapshot (FR-022). 10 s is twice the 5 s target, so one missed reconnect attempt does not blank the list.

## R4. What the hub has to give out

**Decision**: the hub emits a coarse change per conversation, only when the phase changes: `waiting` (message handed to the agent), `analysing` (a step list is open), `writing` (a stream is open), `null` (turn ended). Stream frames change no phase and emit nothing. A channel with an open turn is not deleted when its 10 minutes run out; expiry is postponed until the turn is closed.

**Rationale**: the phase is a pure function of the three fields the hub already has. Without the postponed expiry, a turn longer than ten minutes after the person left would lose its "working" state while the agent is still working. The postponement is bounded by the existing 75 s silence rule, so a channel cannot be kept alive for ever.

**Silence**: the activity service runs a 5 s check only while it knows of open turns. When `isTurnOpen` turns false without an end event, it recomputes that conversation and pushes the result, which by R1 is "not finished" if the last word was the person's.

**Conversations of peers** (`clientId` starting with `peer:`) belong to nobody's list and are ignored by the feed; the exchange (R6) is what shows them.

## R5. One rule for what a surface shows

**Decision**: one selector, `indicatorFor(agentId)`, used by the header, the row, the node, the tab title and the announcer. Its order:

1. lifecycle other than running;
2. if this agent's conversation is live in the browser (the bridle store holds a channel for it): the fine phase computed locally from the conversation;
3. otherwise the state from the feed;
4. otherwise, work for another agent (an open exchange in which it is the asked side);
5. otherwise nothing.

The kinds, their order of urgency, their i18n keys and whether they need the person are one table, `activityKinds.ts`. A kind the table does not know is shown as general work.

**Rationale**: `docs/state.md` rule 6, one fact and one derivation. The open conversation knows more than the server reports (the step text, the delivery state, the connection), so it wins where it exists; everywhere else the feed is the only source. Two surfaces cannot disagree because neither computes anything itself.

**The fine phase** is a pure function `turnPhase(input)` in the bridle slice. To make it honest the store gains three plain facts: when the turn started, when the last frame arrived, and whether the agent has taken the turn. The watchdog also clears `streaming`, which it does not today, so a turn cut off in mid-text stops saying "writing". When an agent is reopened during a turn, the start time is taken from the feed's `since`, so the clock does not restart (FR-004).

## R6. Exchanges between agents

**Decision**: read `AgentDelegation` in place. The feed carries an exchange as `{ id, from, to, status }`:

- to the person whose conversation it belongs to (`clientId`), with the asked agent named only if that person reaches it and the peer's visibility allows it; otherwise `to` is null and the asking agent just says "asking another agent";
- to Owner and Admin subscribers who reach both ends, as the fact only. This is the audience that already sees the lines.

Nothing of the task, the reason or the answer travels in the feed (FR-057). "Answering another agent" is not sent: the console derives it from an open exchange whose `to` is that agent.

**Rationale**: the row already has every field needed, including whose conversation it was asked in. The masking rules for a peer the caller may not see exist in `PeerService` and are reused, not rewritten.

**Stale rows**: an exchange left in `waiting` by a crash must not light a line for ever. The snapshot takes only waiting rows younger than the longest a hand-over can last (the answer timeout plus the slack `delegation.service.ts` already adds); the constant is read from there, not copied. In the browser a line is dropped when its exchange closes, when the asking turn ends, or when a snapshot no longer lists it.

**Shortest visible time**: a line stays lit for at least 1.2 s. The research note's figure for noticing motion at the edge of vision is about one second.

**Alternative rejected**: a new event from the runtime for peer traffic. The server already records every hand-over; a second report of the same fact would have to be kept equal to the first.

## R7. Who may decide, and the alert block

**Decision**: the app console gets the two existing calls, `apply` and `skip`, behind the permission the API already enforces. The feed says `needs_you` only to a person who manages the agent. Anyone else in that conversation gets `waiting_decision`: the request is shown without buttons, and nothing is coloured as their move.

The alert block is a component above the queue and the composer. It reads the same conversation record as the feed: pending proposals, a failed last message, an unfinished turn. Its buttons call the store actions the in-feed card and the failed-message line call, so the two cannot disagree (FR-025).

**Retry of an unfinished turn** sends the last message of the person again through `transmit`, with the attachments it already carries. Retry of an undelivered message is the existing `resend`.

**Limit, stated in the spec**: a question the agent asks in plain text is not a request the system can see. The prototype's "Move Ivanov's booking to tomorrow?" is such a question unless the agent proposes a change the server holds. Making free-text questions into requests needs the runtime to report them.

## R8. The draft

**Decision**: the text of the composer is held per conversation in the bridle store of each console and written to `localStorage` under a key that carries the account: `bridle:draft:<userId>:<conversation key>`, built in `bridle/utils/storageKeys.ts`. The rules that do not depend on the console (when to write, the length cap, what clears it) are one pure twin file, `bridle/utils/composerDraft.ts`.

- written 300 ms after the last keystroke and on unmount, so a reload loses at most a third of a second of typing;
- at most 20,000 characters are kept, far above any message and well inside the storage quota;
- cleared on send, on New chat (in admin too, where the box is not cleared today), and when the conversation is reset from elsewhere;
- text the console hands back (`drafts` in the app) merges into it as today.

**Rationale**: `docs/state.md` rule 8 already says how the browser keeps content: under the account, through that module. This also fixes the drop-zone swap, which unmounts the composer today.

**Change to the spec**: the first draft of the spec said signing out removes all drafts. The repository's rule is that content stays under its owner and is never shown to another account. The spec was corrected to say that.

**Two tabs**: a tab does not follow the other's `storage` events for drafts. Each keeps what was typed in it; the last write is what a reload shows. Following them would overwrite text under the cursor.

**Alternatives rejected**: `sessionStorage` (does not survive closing the tab, and the queue and the stored conversation already live in `localStorage`); a server-side draft (a write on every pause in typing for something only this browser needs).

## R9. Form and motion

**Decision**:
- **Header ring**: marks stand still, one per finished step, starting at twelve o'clock; the active step's mark breathes by opacity. Nothing circles. The prototype's satellite is dropped: the research note puts travelling motion in the most distracting class, and FR-011 and FR-036 follow it.
- **Row**: one element at the row's edge, animated by opacity only. `RailItem.vue` stops keeping its own status table and reads `agentStatusMeta`, which removes the permanent pulse.
- **Node**: one ring element per node, opacity only. Lines use the existing lit-line drawing.
- **Motion budget on the map**: at most 8 breathing elements at once, the number of slow objects a person can follow (Alvarez and Franconeri, cited in the research note). Order: needs the person, the open agent, most recently started. The rest are steady.
- **Clock**: one shared one-second tick for every timer on the page, started only while something counts.
- **Flicker**: a phase is shown for at least 400 ms; `needs_you` and `unfinished` skip the wait. 400 ms is a project choice in the range the note gives.
- **Pause**: `html[data-motion="off"]`, kept in `localStorage` as `ui:motion` (a view preference, not account-scoped), on by default when the system asks for reduced motion and followed live, not read once. Under it timers show the start time.
- **Announcements**: one polite status region, present from the first render, for start, end, failure and "needs you".
- **Tab title**: set from the feed on those three events when the tab is hidden, reset on return. Never on a timer.

## R10. The agent tool

**Decision**: `list_agents` gains, per agent, the state of the calling party's own conversation with it, from the same service the feed uses. No new tool.

**Rationale**: Principle V asks that what a console can show, the Ranch agent can tell. "What are my agents doing" is a read the console now has. The existing tool is the natural answer to that question, is already gated to the party the call is made for, and already filters by reach. Answering a proposal already has a tool (`confirm` on the file tool).

## R11. What it costs to know every agent at once

**Decision**: the feed is built so that its cost follows what is happening, not how many agents exist. Nothing is asked of an idle agent, and no agent is polled or watched.

| Cost | What it is | Bound |
|------|------------|-------|
| Connections | one personal socket per open console tab. `/ws/me` is a namespace on the host the chat socket already uses, and `socket.io-client` carries namespaces of one host over one WebSocket, so while a chat is open the feed adds no connection | one per tab at most; never one per agent |
| Server memory | nothing new per agent. The turn state is the hub's existing record of a conversation; the feed adds the last phase it sent for each open turn | grows with open turns |
| Frames | one when a phase changes: about four to eight in a whole turn, each around 100 bytes. Stream frames, which are the bulk of a turn's traffic, are never forwarded | 30 active agents make a few frames a second at the busiest |
| Database reads | the snapshot's three indexed reads on connect and reconnect; one read of the conversation row when a turn ends, to tell "new reply" from nothing | none on a timer |
| Database writes | `lastSeenAt` when a chat is opened and when a turn ends in view | one small update per turn at most |
| Timers | the 5 s silence check, which runs only while a turn is open and walks open turns only | stops when the fleet is idle |
| Browser | a frame patches one record, so one row or one node is redrawn; motion is opacity on one element each, eight at most on the map | does not grow with the fleet |

Two safeguards are part of the design, because without them the bounds above have holes:

- **Coalescing**: an agent that alternates quickly between steps and text would send a frame on every flip. The server sends at most one `activity` frame per agent per person in 500 ms, the latest state winning; kinds that need the person are sent at once. 500 ms is below what a person can tell apart on a row and well inside the 5 s target.
- **Reach is resolved once per socket**: deciding which Owner and Admin sockets get an exchange must not ask the database for each of them on each hand-over. The set of agents a socket reaches is read at the handshake and kept; a change of access already drops the socket, so it cannot go stale.

**What would have been expensive, and is not done**: sending step text or arriving text for agents whose chat is closed (every frame of every turn to every tab), a socket per agent in the browser, polling the snapshot, and an activity table written on every change.

**The real ceiling** is the one the product already has: the hub lives in one process (CLEAN-140). The feed adds no state that would need sharing between processes beyond what the hub would need on the day it is split; if that day comes, the feed moves with the hub.

**To measure, not assume**: frames per second and API CPU with 30 scripted turns for one account and for 50 accounts at once, recorded in the PR of the fleet step.

## Open after research

None that blocks the plan. Two things are to be measured during implementation and recorded in the PR: how often a runtime sends `thinking` steps in a real long turn (it decides how lively "analysing" looks), and the cost of the map with 200 nodes and 30 active (SC-015).
