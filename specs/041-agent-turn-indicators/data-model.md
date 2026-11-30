# Data Model: Agent Turn Indicators and a Draft That Stays

One column is added to the database. Everything else is derived state, live state the hub already holds, or what the browser keeps.

## Stored

### `ChatSession.lastSeenAt` (new column)

| | |
|---|---|
| Type | timestamp, nullable |
| Owner | api `chat` slice |
| Meaning | the last time the person had this conversation on screen |
| Written by | `POST /me/chats/seen`, for the caller's own current conversation with the named agent |
| Migration | existing rows get the migration time; a row created later starts as null |
| Reading null | never seen: a reply in it counts as unseen |

Rules:
- only moves forward; a request with an older time changes nothing;
- written for the caller's own row only (`channel = 'bridle'`, `externalUserId` = the caller's chat identity), never for another person's;
- no row yet (no message has been indexed): the request succeeds and writes nothing.

### Indexes

- `FileChangeProposal (clientId, status)`: the snapshot asks for one person's pending requests across agents.
- `AgentDelegation (status, startedAt)`: the snapshot asks for open exchanges for people who see the lines.

Each is added only if the query plan on a real database asks for it; pending and waiting rows are few.

## Derived on the server (never stored)

### AgentActivity

What the feed says about one agent for one person.

| Field | Type | Notes |
|-------|------|-------|
| `agentId` | string | |
| `kind` | string | one of the kinds below; a newer server may send others |
| `since` | ISO time | when this state began: turn start for the working kinds, `lastMessageAt` for `new_reply` and `unfinished`, the request's creation for the decision kinds |
| `peer` | `{ agentId: string or null, name: string or null }` or null | only with `asking`; nulls when the viewer may not see the peer |

Kinds, most urgent first:

| Kind | Needs the person | Source |
|------|------------------|--------|
| `unfinished` | yes | last word was the person's, unseen, no open turn |
| `needs_you` | yes | pending request, viewer manages the agent |
| `waiting_decision` | no | pending request, viewer does not manage the agent |
| `new_reply` | yes | last word was the agent's, later than `lastSeenAt` |
| `asking` | no | open exchange asked in this conversation |
| `writing` | no | hub: a stream is open |
| `analysing` | no | hub: a step list is open |
| `waiting` | no | hub: message handed over, nothing back yet |

An agent with none of these is absent from the snapshot. A frame with `kind: null` removes it.

### Exchange

| Field | Type | Notes |
|-------|------|-------|
| `id` | string | the delegation's id |
| `from` | string | asking agent |
| `to` | string or null | asked agent; null when external or not visible to this viewer |
| `status` | `open`, `answered`, `refused`, `failed` | from the row's `waiting`, `answered`, `rejected`, `failed` |
| `own` | boolean | asked in the viewer's own conversation |

Sent to the conversation's person, and to Owner and Admin who reach both ends. Carries no task, reason or answer.

### Turn phase in the hub (existing fields, new reading)

`waiting` when `awaitingSince` is set and nothing else; `analysing` when the conversation has an active turn id; `writing` when `openStreams` is not empty; `null` otherwise. A change is emitted only when the value differs from the last one emitted for that conversation.

## In the browser

### Activity store (app, `agent` slice)

One record per agent id, written by the snapshot and by frames; one record per exchange id. Nothing else holds a copy.

| State | Shape |
|-------|-------|
| `byAgent` | `Record<agentId, AgentActivity>` |
| `exchanges` | `Record<id, Exchange>` |
| `connection` | `connecting`, `live`, `lost` |
| `lostSince` | time or null; after 10 s the turn kinds are dropped |

`resetForAccount()` empties it and closes the socket; the store is added to the `accountScope` plugin.

### Conversation record (bridle store, app): three new facts

| Field | Meaning | Set | Cleared |
|-------|---------|-----|---------|
| `turnStartedAt` | when the person's message was sent, or the feed's `since` when the agent is reopened mid-turn | `transmit`; on acquire from the activity record | turn end, reset |
| `lastFrameAt` | arrival of the last frame of this turn; not reactive, read on the shared tick | every turn frame | turn end, reset |
| `tookTurn` | the agent has reported anything for this turn | `typing`, first step, first stream frame | turn end, reset |

Also: the watchdog clears `streaming` on the messages of a turn it gives up on.

### Turn phase (pure, bridle slice)

`turnPhase(input) -> { phase, stepLabel, stepsDone, startedAt, endedAt }`, with `phase` one of `idle`, `sending`, `sending_slow`, `waiting`, `step`, `writing`, `done`, `quiet`, `needs_you`, `waiting_decision`, `unfinished`, `no_connection`, `agent_offline`. Input is plain data read from the store, so it is unit-tested without a browser.

`quiet` when a turn is open and `now - lastFrameAt` is 30 s or more. `done` carries the receipt (steps and duration) until the next send or until the agent is left.

### Indicator (pure, agent slice)

`indicatorFor(input) -> { kind, labelKey, labelParams, tone, form, needsPerson, since, peer }`. The single rule of R5: lifecycle, then the live conversation's phase mapped to a kind, then the feed, then work for another agent. Every surface renders this and computes nothing itself.

### Kinds table (app, `agent` slice)

`activityKinds.ts`: for each kind its urgency, i18n key, whether it needs the person, its tone and its form class. `generic` is the entry used for an unknown kind. Adding a kind is adding a row.

### Draft

| | app | admin |
|---|-----|-------|
| Held in | bridle store, `composing: Record<conversationKey, string>` | the conversation record, `draft: string` |
| Storage key | `bridle:draft:<userId>:<key>` | `bridle:draft:<userId>:<agentId>:<channel>` |
| Written | 300 ms after the last change, and on unmount | same |
| Cap | 20,000 characters | same |
| Cleared | send, New chat, reset from elsewhere, conversation gone | same |

No signed-in id means no key: nothing is read or written, as for every other key in `storageKeys.ts`. A share-link conversation uses its `share:` key.

### Motion preference

`ui:motion` in `localStorage`: `on` or `off`. Absent means: follow the system setting. Mirrored to `html[data-motion]`. Not account-scoped; it names no agent and holds no content.

## State transitions

Feed kind for one agent, as the person experiences it:

```text
(nothing) --send--> waiting --step--> analysing <--> writing
analysing/writing --asks a peer--> asking --answer--> analysing
any working kind --proposal--> needs_you | waiting_decision --answered--> (back to the turn)
any working kind --turn ends, chat on screen--> (nothing)
any working kind --turn ends, chat not on screen--> new_reply --chat opened--> (nothing)
any working kind --75 s of silence--> unfinished --chat opened or retry--> (nothing) | waiting
```

Exchange: `open -> answered | refused | failed`, then removed after it has been shown.
