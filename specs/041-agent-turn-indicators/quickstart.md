# Quickstart: checking the feature end to end

What to run and what to see. Contracts are in [contracts/api.md](./contracts/api.md) and [contracts/ui.md](./contracts/ui.md); the model is in [data-model.md](./data-model.md).

## Prerequisites

- A local database with the migration applied (`lastSeenAt` on `ChatSession`), the API on its port, the app console on 3000, the admin console on its port.
- Two accounts: one that manages agents (Owner or Admin) and one plain User who reaches at least two agents.
- Three running agents, two of them joined by an internal link, and one of the two with a skill that makes it ask the other.
- A scripted runtime for the cases a real model does not produce on demand: a turn with five steps and a pause of 40 s between two of them, a turn that never ends, a turn that proposes a file change.

## Commands

Run only what the step touched; the whole suites once, before the PR.

```bash
# api: the specs of the slices touched
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/activity src/slices/bridle src/slices/chat src/slices/rancher

# app: pure rules and stores
cd app && bun test slices/bridle slices/agent slices/common
cd app && npx nuxt typecheck

# admin: the draft twin
cd admin && bun test slices/bridle
cd admin && npx nuxt typecheck

# repo: twins, copy, locales
bun run test:scripts && bun run i18n:check && bun run locale:check
```

Never `bun run test` in `api` while a dev API is running.

## Scenarios

### 1. The open agent (Story 1)

Open an agent, send a message that makes it use tools.
Expect, in order, in the header's status line: Sending, Waiting for a reply with a running time, each step's text as the agent sent it, Writing, then Done with the number of steps and the total time. The ring is dashed, then gains one mark per finished step. The agent's row says the same phase. The receipt stays until the next send.

### 2. Quiet, then not finished (Stories 2 and 7)

Run the scripted turn with the 40 s pause.
Expect "Quiet" with the length of the silence from the 30th second, the ring dimmer, and the phase back at full strength when the next step arrives.
Run the turn that never ends.
Expect, at 75 s, a red steady state in the header and the row, and the alert block above the composer with Retry. Retry sends the message again.

### 3. A request for a decision (Story 2)

As the managing account, run the turn that proposes a change, then scroll the feed to the top.
Expect the block above the composer with the question, Confirm and Decline; the composer outlined in copper; the header and the row saying it waits for your decision. Confirm: the block goes, the card in the feed says confirmed.
As the plain User in a conversation where the agent proposes a change: the block shows the question without buttons, and nothing is coloured as your move.

### 4. The draft (Story 3)

Type into agent A's box, open agent B, type something else, go back to A, then to B.
Expect each box to hold its own text. Reload the page: still there. Drag a file over the box and away: still there. Send: empty, and empty on the next return. New chat: empty.
Sign out, sign in as the other account: no draft. Sign back in as the first: the draft is there.
Repeat the agent switch and the reload in the admin console.

### 5. The whole list (Story 4)

Send a long task to agent A and open agent B.
Expect A's row to say it is working within 5 s, with a slowly breathing edge bar, and "New reply" with a time when it finishes. Open A: the mark goes. Reload before opening it: the mark is still there. Open the console in a second browser as the same account: the same marks.
Stop the API for 15 s: turn states disappear from the rows and the lifecycle words remain; they come back after it returns.
As a second account that reaches agent A: nothing on A's row while the first account's turn runs.

### 6. The map (Story 5)

Give tasks to three agents and switch to the orbit view.
Expect a dotted breathing ring on those analysing, a solid ring on those writing, a steady dot on one that has answered, a copper ring on one that waits for you. An idle map does not move. Search for a name that dims the waiting agent: its mark stays visible. Select a marked node: its chat opens and the header says the same.

### 7. Agents talking (Story 6)

Ask the agent that hands questions to its peer.
Expect its header, row and node to say it is asking the peer by name, the line between the two nodes lit and thicker toward the asked one, the asked node marked as answering, and the line at rest when the answer returns.
As the plain User who does not reach the peer: "asking another agent", no name, no line.
As an Admin who reaches both and owns neither conversation: the line lights, and no row or header shows anything of that conversation.

### 8. Motion and access (Story 7)

Turn on "Pause motion" and repeat scenarios 1 and 6: nothing breathes or flips, every state is still told apart by its form and word, timers show the start time. Set the system to reduced motion in a fresh profile: the switch starts on. Run a forced-colours pass over the list and the map. With a screen reader, run one turn: start and end are announced once, steps are not.

### 9. The tab (Story 8)

Send a task, switch to another tab.
Expect the console's tab title to change when the agent answers and to return to normal when the tab is opened. With the tab in front, the title does not change.

### 10. Scale (SC-015)

Seed 200 agents and script 30 open turns for one account.
Expect the list and the map to scroll and the composer to accept typing with no dropped frames beyond the idle baseline, and at most 8 breathing elements on the map. Record the numbers in the PR.

### 11. The agent tool

Ask the Ranch agent what your agents are doing while one of them works and another has an unseen reply.
Expect the answer to name both states, and to say nothing of other people's conversations.
