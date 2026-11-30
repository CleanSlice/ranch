# API Contract: activity feed, seen mark, agent tool

All three are for a signed-in person and speak only of that person's own conversations. Types are generated into the console SDKs from the OpenAPI spec; nothing here is hand-written in a console. Field meanings are in [data-model.md](../data-model.md).

## `GET /me/activity`

Guards: signed in, role User or above.

Response `200`:

```json
{
  "agents": [
    { "agentId": "a1", "kind": "writing", "since": "2026-11-30T10:02:11.000Z", "peer": null },
    { "agentId": "a2", "kind": "asking", "since": "2026-11-30T10:01:40.000Z",
      "peer": { "agentId": "a7", "name": "Skyhunter" } },
    { "agentId": "a3", "kind": "new_reply", "since": "2026-11-30T09:58:02.000Z", "peer": null }
  ],
  "exchanges": [
    { "id": "d1", "from": "a2", "to": "a7", "status": "open", "own": true }
  ],
  "at": "2026-11-30T10:02:15.000Z"
}
```

Rules:
- `agents` lists only agents the caller reaches and only those with something to report. An idle fleet answers with two empty arrays.
- A state is computed from the caller's own conversation (`channel = 'bridle'`, the caller's chat identity). No parameter widens that.
- `exchanges` holds the open ones the caller may see: asked in their own conversation, or, for Owner and Admin, between two agents they reach. `to` is null where the asked agent is external or not visible to the caller.
- As built (RANCH-3): an entry of `agents` carries no `peer`. The console takes the asked agent from the matching entry of `exchanges` and its name from the agent list it already holds, so the server sends no agent name here.
- No text of a message, a step, a task or an answer appears anywhere in the response.
- The cost is three indexed reads and one pass over the hub's open turns for this person, whatever the size of the fleet.

## Socket `/ws/me`

Handshake: the same token and checks as `/ws/client`. A socket is dropped when the session ends or the account's access changes, as there.

Server to client:

| Event | Payload | Sent when |
|-------|---------|-----------|
| `activity` | `{ agentId, kind, since, peer }`, `kind: null` to clear | the state of that agent for this person changes |
| `exchange` | `{ id, from, to, status, own }`, `status` one of `open`, `answered`, `refused`, `failed`, `closed` | an exchange this person may see opens or closes; `closed` when its turn ended before an outcome was known |
| `resync` | none | the server cannot vouch for what it sent (after its own restart); the client fetches the snapshot |

Client to server: nothing. The client fetches `GET /me/activity` on connect and on every reconnect.

Rules:
- one frame per change, never per stream frame;
- at most one `activity` frame per agent per person in 500 ms, the latest state winning; `needs_you` and `unfinished` are sent at once;
- the agents a socket reaches are resolved at the handshake and reused for every frame;
- an agent the person stops reaching is cleared with `kind: null` before the socket is dropped;
- frames for another person's conversation are never sent, whatever the role; an Owner or Admin receives another conversation's exchange as the fact only.

## `POST /me/chats/seen`

Guards: signed in, role User or above, and the caller reaches the agent.

Body: `{ "agentId": "a3" }`

Response `204`. Sets `lastSeenAt` to now on the caller's own current conversation with that agent, and pushes the resulting `activity` frame to the caller's other tabs and devices. No conversation yet: `204`, nothing written. An agent the caller does not reach: `404`, like every agent-naming route.

## Existing routes the app starts to use

`POST /agents/{agentId}/files/proposals/{proposalId}/apply` and `.../skip`: unchanged, still guarded by the right to manage the agent. The app calls them from the alert block for a person the feed told `needs_you`. A person who lost that right in the meantime gets the route's own refusal, shown in the block.

## Agent tool `list_agents` (changed)

Each listed agent gains `activity`: the kind and `since` of the calling party's own conversation with it, or null. Audience, reach filter and metadata are unchanged. The tool's spec gains cases for: nothing to report, a working agent, an unseen reply, and a party that reaches the agent but has never talked to it.

## Tests that prove the contract

- a person never receives a frame or a snapshot entry for a conversation that is not theirs, including when they are Owner (spec for the service and for the socket handler);
- a non-manager gets `waiting_decision`, a manager `needs_you`, for the same pending request;
- an exchange with an asked agent the caller does not reach arrives with `to: null`; an Admin who reaches both ends but owns neither conversation gets it with `own: false` and no other field;
- `lastSeenAt` only moves forward and only on the caller's row;
- a turn that goes silent yields `unfinished` once, without an end event;
- a channel with an open turn outlives its expiry and is deleted after the turn closes.
