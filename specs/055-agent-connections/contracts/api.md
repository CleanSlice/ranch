# Contract: the API

All routes are on `agents/:id`, behind the sign-in guard, the role guard and
`@ManagesAgent('id')`: a caller who may not manage the agent gets the same
404 as for an agent that does not exist. The Ranch assistant stays the
Owner's on every one of them.

"Operators" is the Owner and Admins. "Pull request N" is the row of that
number in the plan's Delivery table. An agent's creator is the User who
created it and still reaches it.

| Route | From | Operators | The agent's creator |
|---|---|---|---|
| `GET /agents/:id/channels` | exists, changed in 1 | yes | from 4 |
| `PUT /agents/:id/channels` | exists, changed in 1 | yes | from 4 |
| `GET /agents/:id/channels/state` | 1 | yes | from 4 |
| `PUT /agents/:id/channels/answers` | 2 | yes | never |
| `GET /agents/:id/tool-state` | exists, changed in 5 | yes, as today | from 5, without error text |

Letting a chat in has no route: a code is a message to the agent
([runtime.md](runtime.md), section 3).

## Routes

### `GET /agents/:id/channels` (`getAgentChannels`)

The connected messengers. Calls nobody and writes nothing.

```text
[ { type: "telegram", config: { botTokenSet: true, botName?: string, adminIds?: string } } ]
```

`adminIds` is present for operators only. `connected`, `statusReason` and
`statusUpdatedAt` are gone: the state has a read of its own.

### `PUT /agents/:id/channels` (`setAgentChannels`)

```text
{ channels: [ { type: "telegram", config: { botToken?: string, adminIds?: string } } ] }
```

- The list is the whole set: a messenger left out is disconnected. `[]`
  disconnects all.
- `botToken` empty or absent keeps the stored one; with none stored it is
  refused, as today.
- `adminIds` absent keeps, a string sets, `""` clears. It is stored with one
  comma between ids. From a caller who is not an operator the field is
  dropped.
- `botName` is no longer part of the request. Sent by an old client, it is
  dropped, not refused.
- A new token is checked first. A refusal changes nothing.
- Answers the list, as the read does.
- From pull request 4: a disconnect also writes `forgetBefore`, and after a
  save an agent whose runtime named `messenger_access` is told
  `channels_saved`.

### `GET /agents/:id/channels/state` (`getAgentChannelState`)

Asks Telegram about each stored token, once. Writes nothing.

```text
{
  channels: [ { type: "telegram", state: "connected" | "waiting" | "stopped" | "refused" | "unchecked", botName?: string } ],
  adminIds?: string,
  answers: {                                   // from pull request 2
    rule: "everyone" | "let_in" | "other",
    runtimeName?: string,
    chosen?: "everyone" | "let_in",
    alsoDecides: { shareLink: boolean, embed: boolean }
  }
}
```

- `botName` is the username Telegram gives now.
- A disconnected bot whose removal the agent has not taken yet is in
  `channels` as `waiting`, without a name.
- `adminIds` is for operators only, and is present with no bot connected
  too: the ids an operator will see again at the next connect.
- Over the cap, a channel reads `unchecked`; the route itself does not
  answer 429.
- "Telegram refuses" is its answer 401 or 404. Any other answer, or none,
  reads `unchecked` here and `CHANNEL_CHECK_UNREACHABLE` on a save.
- A stored token that is not shaped like one reads `refused` and is put into
  no address.
- A save counts once against the caps, though it asks Telegram twice.
- Nothing here names a chat that was let in or who confirmed it.

### `PUT /agents/:id/channels/answers` (`setAgentAnswerRule`)

```text
{ rule: "everyone" | "let_in" }   →   the `answers` object above
```

Records the choice; the agent takes it at its next start. Operators only,
in every pull request: an agent's creator reads the rule in the state read
and does not change it. A choice that still waits when the agent is made
the Ranch assistant is removed by the promotion before its restart, and a
record that cannot be removed fails the promotion.

### `GET /agents/:id/tool-state` (`getAgentToolState`, pull request 5)

The route and its answer exist (specs/035). Two changes:

- The role list gains User, so with `@ManagesAgent` it opens to the agent's
  creator and to nobody else among Users.
- For a caller who is not an operator the answer is the same shape with
  `lastError: null` on every server. The field is nullable already, so the
  schema and the consoles' generated SDKs do not change. A server's id
  stays: an agent's creator reads it in the list of the agent's tool servers
  today.

```text
{ phase, since, servers: [ { id: string | null, name, state: "connected" | "retrying" | "refused", since, attempts, lastError: string | null } ] } | null
```

`null` when no runtime is connected or it has reported nothing.

## Refusals of a save

| Code | Status |
|---|---|
| `CHANNEL_TOKEN_SHAPE` | 400 |
| `CHANNEL_TOKEN_REFUSED` | 400 |
| `CHANNEL_BOT_IN_USE` | 409 |
| `CHANNEL_CHECK_UNREACHABLE` | 424 |
| `RATE_LIMITED` | 429, with `Retry-After` |

Body: `{ code, message }`; a 429 also carries `retryAfterSec`, as the other
limits do. The message never contains the token. None of
these is reported to error tracking: each is an answer the feature expects.

## Tools

Topic `AgentWorkspace`. Each calls the service its route calls. Whether the
caller is an operator is asked of the party the call is made for, never of
the assistant's own token; the state read's `adminIds` follow that too.

| Tool | Effect | From | Notes |
|---|---|---|---|
| `get_agent_channels` | read | changed in 1 | No admin chat ids for a non-operator |
| `set_agent_channels` | write | changed in 1 | The token is checked; `botName` leaves the schema; a non-operator's admin chat ids are left out and the answer says so in `leftOut`; the answer keeps its note that a restart is needed (from pull request 4, where the agent's runtime named `messenger_access`, the note says that a running agent took the token or the removal already, and that a restart is for admin chat ids and for the state read). To a non-operator it says in one sentence who lets people in: an operator. From pull request 2 it also answers `answers.rule`; from 4, where the agent's runtime named `messenger_access`, the sentence says that a person who uses the agent in Ranch confirms their own chat by sending its code to the agent |
| `check_agent_channels` | read | 1 | The state read. "Check the agent's connections" |
| `set_agent_answer_rule` | write, `confirm` | 2 | Operators only. "Let «name»'s bot answer everyone / only people let in". Its sentence names the embed and the share link when the agent has them: an embed's visitors are put to the rule; a share link's are never asked for a code (RANCH-148), and are answered as guests with fewer tools under any rule but "everyone" |
| `get_agent_env` | read | changed in 1 | `TELEGRAM_BOT_ADMIN_IDS` is withheld from a non-operator; operators read it as today |
| the eight file tools | as today | changed in 1 | `data/access.json`, see below |
| `get_agent_status` | read | changed in 5 | For a non-operator its tool servers hold no error text, through the reducer the route uses |

Who may call them:

- `get_agent_channels`, `set_agent_channels` and `check_agent_channels` are
  `manage-agent` tools that refuse a person who manages the agent only
  through an assistant grant: each has its `operatorOnly(` call in the tool
  file and is in `CREATOR_OR_OPERATOR_TOOLS`. An agent's creator may call
  them.
- `set_agent_answer_rule` has the audience `admin` and is not in that list.

No tool result holds a token.

### The store of who is let in, through the file tools (pull request 1)

`data/access.json` stays out of `SECRET_STORE_PATHS`: every file, import and
proposal route asks for an operator already, so the Files screen keeps the
file as it is. The rule lives in `file.tool.ts`, beside the one that keeps
transcripts from a grant-only caller, and asks `callerIsOperator`:

| Tool | A caller who is not an operator | An operator |
|---|---|---|
| `list_agent_files` | the file is not listed | as today |
| `read_agent_file` | refused | as today |
| `write_agent_file`, `create_agent_file` | refused before a proposal is made, and again when one is confirmed | as today |
| `delete_agent_file` | refused, for the file and for a folder that holds it | as today |
| `import_agent_files`, and the import routes | the file is left out, both ways: never written, never removed by a replace | the same |

Two things change for operators. An import no longer overwrites or removes
the store; they edit it as one file. And saving or deleting that file is
refused unless the agent's status is `stopped`: while it is `pending`,
`deploying`, `running`, `unreachable` (a pod that is alive and has not
reached the hub) or `failed` (its pod may still be alive, so a failed agent
is stopped first),
with `AGENT_RUNNING` (409) and the sentence "Stop the agent first: while it
runs, it writes its own copy over this file." That holds on the Files
routes (save, delete, and the delete of a selection or of a folder that
holds it), when a proposal that touches the file is applied, and in the
file tools. A folder or a selection is refused only when it holds the file
today. A proposal refused this way stays pending and is applied once the
agent is stopped; the file tools refuse to propose the change at all until
then. The admin Files screen shows the sentence as it shows any
refused save. It is not reported to error tracking.

## What each pull request must extend

**Pull request 1**

- `api/src/slices/mcp/toolCoverage.table.ts`: a row for the state route.
- `api/src/slices/agent/agent/guards/agentManage.guard.spec.ts`: the state
  route in the list of managed routes.
- `api/src/slices/mcp/toolAudience.spec.ts`, `toolReach.spec.ts`,
  `assistantGrantReach.spec.ts`, `creatorOrOperatorTools.spec.ts`:
  `check_agent_channels`, and `get_agent_channels` now refusing a
  grant-only caller. The specs that build `AgentChannelTool` by hand take
  its new arguments.
- `api/src/slices/mcp/tool-secrets.spec.ts`, `tool-secrets.files.spec.ts`:
  the new answers hold no token; fixture tokens have the real shape.
- `api/src/slices/agent/file/file.tool.spec.ts`: one block beside the
  transcripts matrix, for a grant-only caller, the creator and an operator
  against `data/access.json`; a table for the new path predicate; the
  archive service's spec for an import that holds the file and one that
  replaces without it; `file.controller.spec.ts` and the proposal service's
  spec for a save and a delete of the store while the agent runs, and with
  it stopped.
- `api/src/slices/agent/agent/agentAdmin.tool.spec.ts`: `get_agent_env`
  withholds the one name from a non-operator. The name stays in the shown
  set, so the write-only census does not move.
- `docs/mcp-tools.md` through `UPDATE_TOOL_LIST=1`; `docs/agent-tools.md`:
  the creator is no longer "not affected" on the channel tool; the
  assistant's own table of tools.
- `sentry.rules.ts` in `api`, `admin` and `app`, byte for byte, with its
  spec and `docs/operations/error-tracking.md`.
- `setup/startChecks/startReport.spec.ts`: the two kinds of the stand-in
  variable; `docs/guides/deploy.md`.
- The e2e scripts: `specs/032-agent-user-access/e2e/secrets.mjs` and
  `leak-sweep.fixtures.mjs` mint tokens of the real shape and stop with a
  sentence when the API was not started with the stand-in;
  `specs/034-rancher-access/e2e/badge.mjs` holds a copy of
  `CREATOR_OR_OPERATOR_TOOLS`; `specs/032-agent-user-access/e2e/http.mjs`
  lists the per-agent routes it probes; the assistant's own tables of tools
  are in `rancher/.agent/SOUL.md` and `rancher/.agent/skills/ranch/SKILL.md`.
- Both consoles' generated SDKs (`bun run build:api` in each;
  `api/swagger-spec.json` itself is not committed).

**Pull request 2**: the rows and entries above for the rule's route and
tool; `agentDeploy.service.spec.ts` (the order: stamp, pod gone, write,
submit; a pod still there writes no rule and keeps the record; an agent
stopped or deleted during the wait gets no write and no start; no record,
no wait); `assistantBuildRoutes.spec.ts` (a promotion removes a waiting
record); `answerRule.spec.ts`; both SDKs.

**Pull request 3**: the page of a person's own tools, in `admin` and its
twin in `app` in the same pull request (decision 14): the heading "Your
connections", the sentences for loading it and for failing to, and the
Owner's "Everybody's connections" say clients.

**Pull request 4**: `api/src/slices/user/auth/guards/userRoutes.spec.ts` and
the guard spec's list of routes open to an agent's creator, for the three
channel routes that open (the read, the save, the state); a spec that the
rule's route stays an operator's; `agent.controller.readers.spec.ts` for
`runtimeCapabilities`; the hub's specs for `auth.capabilities`, for the
name it says back, and for `messenger_message` (the reach of `by` and
`ended`, the person's allowance under an open rule, the agent's limits,
the count, a socket on the shared key); the visitor allowance's spec for a
key that is not an address; both SDKs.

**Pull request 5**: `OPEN_TO_ITS_CREATOR` in `agentManage.guard.spec.ts` and
`EXPECTED_USER_ROUTES` in `userRoutes.spec.ts` gain the tool-state route;
the test in `agent.controller.spec.ts` that pins its roles to operators; a
spec of the reducer beside `detailOf`, which empties the error text; `agentAdmin.tool.spec.ts` for
`get_agent_status`; `docs/operations/agent-tools-state.md` and
`docs/agent-tools.md`. No SDK change. `toolCoverage.table.ts` does not
move: the route keeps its tool.

## Deploy (pull request 2)

With a rule recorded, a start does, in this order: stamp the start; remove
the agent's pod; wait until the pod list, resynced, shows none, 35 s at
most; read the agent's row again; write `data/access.json` once, with the
creator and the rule; remove the record; submit. A rule is written once,
and only when the pod was seen gone. If the pod is still there after the
wait, nothing about the rule is written and the record is kept: the creator
is let in as a start with no rule lets them in, the start goes on, and the
choice reads as `chosen` until the next start applies it. A pod list that
could not be read counts as a pod still there. The rule written is the
record as it reads once the wait is over, so a choice made during the wait
is the one applied. An agent stopped during the wait stays stopped, and one
deleted during it is not started: for either nothing is written and nothing
is submitted, and a stopped agent's record waits for its next start. The
rule is written for the Ranch assistant and for an agent with no creator as
well. Looking for the record never stops a start. With no rule recorded, a
start is what it is today.

## The hub (pull request 4)

Three things on the agent's socket, each honoured only for a socket that
proved itself with the agent's own token: `auth.capabilities` kept on the
agent, with the hub's own `messenger_message` said back; the question
`messenger_message` answered; `channels_saved` sent. Their shapes and rules
are in [runtime.md](runtime.md), sections 1, 2 and 6. The answer needs the
reach of an account by its id and the limiter, which the hub's gateway
holds: one method there, called by the agent socket's handler.
