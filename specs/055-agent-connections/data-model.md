# Data model: Agent connections

Nothing here is a new table in pull requests 1 to 3 and 5. A connection lives
where it does today, in the agent's own files; the runtime reads the same
files. "Pull request N" is the row of that number in the plan's Delivery
table.

## Stored

### `data/channels/telegram.json` (exists; Ranch and the runtime both write it)

| Field | Who writes | Notes |
|---|---|---|
| `botToken` | Ranch, or the agent's own chat tool | Write-only: never in an answer, a file listing or an export |
| `botName` | Ranch, from Telegram's answer at a save | The bot's username, without the at sign. No longer typed (R7) |
| `adminIds` | Ranch, operators only | Chat numbers with one comma between them. Kept through a disconnect (R6) |
| `savedAt` | Ranch | **New.** When the token or the admin chat ids last changed, or the bot was disconnected. ISO time (R9) |
| `removed` | Ranch | `true` for a disconnected bot. The file is kept so that a restart does not bring the bot back from the pod's old settings |
| `forgetBefore` | Ranch, pull request 4 | **New.** The time of the last disconnect, kept through the next connect. The runtime drops people of this messenger let in before it (R15) |
| `groups` | the runtime | Its registry of groups. Ranch keeps it on a save and drops it on a disconnect |

Rules:

- "What is stored" is the agent's effective channel: this file, or, for an
  agent configured long ago, the old single file `data/channels.json`, which
  is read and never written.
- A save reads what is stored, changes what the request names and writes
  this file. A field the request leaves out stays.
- A token is saved only after the check accepted it (R1).
- A disconnect writes `removed`, `savedAt` and the `adminIds` it found, and
  drops the token, the name and the groups.
- A request from a caller who is not an operator never changes `adminIds`.
- No read writes this file.

### `data/channels/answer-rule.json` (new in pull request 2; Ranch only)

`{ "rule": "everyone" | "let_in", "chosenAt": "<ISO time>" }`

Exists from the moment a rule is chosen until the start that applies it
(R8). It sits in the folder that file listings, reads and exports already
leave out.

### `data/access.json` (exists; the runtime's store, Ranch writes two things into it)

| Part | Who writes | Notes |
|---|---|---|
| `users[<account id>]` | Ranch, at deploy | The agent's creator, active. As today (RANCH-68) |
| `strategyOverride.name` | Ranch at deploy when a rule was chosen; a bot administrator from the agent's chat | `public` for everyone, `approval` for only people let in. Ranch replaces the override whole |
| everything else | the runtime | People waiting and let in, by chat number, and a record per admin chat id. Ranch keeps it as it finds it. With RANCH-128 a person let in is kept with the messenger they wrote from and, when they were confirmed from a console, with that account, one chat per account; a bot administrator's acceptance notes no account (R15) |

Rules:

- From pull request 1 a caller who is not an operator cannot list, read,
  change or delete this file through the assistant's file tools, and no
  import writes or removes it, for anyone. Operators keep it in Files (R6).
  Ranch's own deploy step and rule service go through the raw gateway.
- From pull request 1 the file is saved or deleted through Ranch only while
  the agent is stopped: a running agent would write its own copy over the
  edit, and a failed one may still have a pod alive, so it is stopped first
  (R6).
- Ranch writes the override only when a choice is recorded, and only once no
  instance of the agent is alive.
- A store that cannot be read as JSON is left alone, as today.
- No store yet: Ranch creates `{ "users": {}, "strategyOverride": { … } }`.

### `Agent.runtimeCapabilities` (new column, pull request 4)

`String[]`, default empty. The names the agent's runtime gave when it last
connected to the hub with its own token, out of a closed list of one:
`messenger_access`. Overwritten at every such connect, kept while the agent
is stopped. Owned by the `agent` slice; migration
`agent_runtime_capabilities`. It is in what the agent's readers see, since
it holds no secret.

## Held in memory

### An agent's tool state (exists, specs/035; read by pull request 5)

`{ phase, since, servers: [ { id, name, state, since, attempts, lastError } ] }`,
the last report of a connected agent, kept by the API per agent and gone
when the agent's socket goes or the API restarts. `state` is `connected`,
`retrying` or `refused`. A caller who is not an operator reads it with
`lastError` null. The app keeps what it read in its agent store, by
agent id, and drops it when the API answers that there is no report.

## Worked out, not stored

### Connection state

One of `connected`, `waiting`, `stopped`, `refused`, `unchecked`. The table
is in research R9. Inputs: Telegram's answer about the stored token,
`savedAt`, `Agent.lastDeployStartedAt`, the agent's status.

### Who the agent answers

`{ rule, runtimeName, chosen, alsoDecides }`

| Field | Meaning |
|---|---|
| `rule` | `everyone`, `let_in` or `other`: what the agent's store says now |
| `runtimeName` | The name as the runtime has it, shown when `rule` is `other` |
| `chosen` | `everyone` or `let_in` when a choice waits for the next start, else absent |
| `alsoDecides` | `{ shareLink, embed }`: whether the agent has an active share link, and whether it is public. An embed's visitors are put to the rule. A share link's are never asked for a code (RANCH-148): under `everyone` they are answered as everyone else is, under any other rule as guests with fewer tools |

## Validation

| Value | Rule | Where |
|---|---|---|
| Bot token | six to sixteen digits, a colon, then 30 to 128 letters, digits, hyphens or underscores (R1) | `channelTokenShape.ts`, the same text in api, admin and app |
| Admin chat ids | digits, a minus, commas and spaces; stored with one comma between ids | the API; the admin console turns them into chips through `chatIds.ts` |
| Rule | `everyone` or `let_in` | the API |

A code that lets a chat in is the runtime's to give and to check: six
characters of `0-9` and `A-F`. Ranch never sees one as a value.

## What a person reads of it, through Ranch

| | Operator | The agent's creator, a User | Anyone else |
|---|---|---|---|
| That a bot is connected, its username, its state | yes | by the assistant's tools today; by route from pull request 4 | no: the agent is not found |
| The token | never | never | never |
| Admin chat ids | yes | not from the connections or the environment, from pull request 1; in the agent's memory file and its log until RANCH-131 | never |
| Who the agent answers | yes, and changes it, from pull request 2 | reads it: through the assistant from pull request 2, on the screen from 4. Never changes it | no |
| The store of who is let in, as a file | yes, in Files and through the assistant | never, from pull request 1 | never |
| Which chats were let in, and who confirmed them | in that file | not from Connections; an agent's creator can read the agent's conversations through the assistant, as today | never |
| An agent's tool servers, by name and state | yes | from pull request 5 | no |
| A tool server's last error | yes | through the assistant today; not from the route or the assistant's status answer, from pull request 5; what the runtime wrote of it in the agent's log, through the assistant, as today | no |

Admin chat ids also sit where the runtime puts them: the agent's memory
file, its log, its own list of channels. Closing those is RANCH-131.
