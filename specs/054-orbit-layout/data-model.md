# Data model: The Orbit layout for the user console

No new server data and no new store. The layout reads what the console already holds; the only new state is the person's layout choice, kept on the device.

## Read from existing stores

| What the layout shows | Where it comes from today | Used by |
| --- | --- | --- |
| Agents, their status, status line, pin, last activity, owner | `useAgentStore` via the shared `useAgentFleet()` poll | agents column, small Orbit, full Orbit |
| Links between agents | `useAgentFleet().links` | full Orbit |
| Resources (CPU, memory), access, origins, template, creator, created at | the agent record in `useAgentStore` (as on today's sheet) | configuration column, node menu |
| Personality files (SOUL.md, USER.md, HEARTBEAT.md) | `agentStore.loadIdentity(id)` / `identityFor(id)` | configuration column (read-only tabs), identity editor |
| Conversations of the open agent, grouped | `ChatHistoryList` over `useChatStore`, `groupClosed()` | conversations column |
| The open conversation and its New chat state | `useBridleStore` conversation descriptor | conversations column, chat header |

Entities stay where they live (constitution IV): components render by id and never keep a second copy of an agent or a conversation.

## New: layout preference (device only)

`localStorage["console:layout"]`, JSON:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `agents` | boolean | `false` | agents column collapsed to avatars |
| `threads` | boolean | `false` | conversations column hidden behind the chat-header button |
| `config` | boolean | `false` | configuration column hidden |

Rules: an unreadable or foreign value reads as all `false`; unknown fields are ignored; on a phone the flags are not applied (lists are panels there) but are kept for the next wide visit.

## New: tool-server row (placeholder)

`{ name: string; state: 'connected' | 'retrying' | 'refused' }` — the shape the "Tool servers" block draws. Today its source returns `[]` (research R7); the real rows will come from `agentStore.fetchToolState` once the per-agent tool state is readable by the person.

## Derived values (pure functions, unit-tested)

- **Orbit summary line**: from the agents' statuses → "N of M running, K errors" (`running`, `total`, `failed` counts).
- **Legend**: count per status, in the order the map already uses.
- **Layout flags**: parse / serialise `console:layout` with the defaults above.
