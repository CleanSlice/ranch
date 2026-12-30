# Research: Agent connections

Read from `main` at `2b07036c` (v0.3.214) and the agent runtime at `15a1318`
(0.45.0); R6, R12 to R15 and R17 to R19 were read again on 2026-12-29 from
`main` at `966c2d05` (v0.3.217), after the Orbit layout landed and the
product owner's remarks changed four decisions. Each decision names what it
rests on. What was run and what was only read is at the end. "Pull request
N" is the row of that number in the plan's Delivery table.

## R1. One service checks a token, for the route and for the tool

**Decision**: `ChannelCheckService` in `api/src/slices/agent/agentChannel/domain`.
In this order: the token's shape, the cap (R4), Telegram's `getMe`, and, when
a connection is being made or its token replaced, `getWebhookInfo`. A
non-empty webhook address means the bot is tied to another service.

`ChannelConnectService` is what the controller and the tool both call. Its
caller tells it whether this is an operator; the service drops what a
non-operator may not set (R6), runs the check, takes the username from the
answer (R7), brings the admin chat ids to one form and saves. One thing
stays in the tool file: the refusal of a person who manages the agent only
through an assistant grant is an `operatorOnly(` call written in each tool
method, because the spec that pins that list reads the file's text.

The shape of a token is six to sixteen digits, a colon, then 30 to 128
letters, digits,
hyphens or underscores. Telegram issues 35 after the colon today and
documents no length; 30 leaves room for a shorter one and still refuses a
half-pasted token, and 128 leaves room for a longer one and keeps a pasted
megabyte out of an address.

**Rationale**: FR-009 asks for every path. Today the route and the tool each
call the gateway, so a rule added to one is missing from the other, which is
how the tool came to be wider than the route.

**Alternatives considered**: a guard on the route (the tool would skip it);
the check inside the gateway (the gateway is storage, and a spec of it would
need the network).

## R2. A refusal carries a code

**Decision**:

| Code | Status | When |
|---|---|---|
| `CHANNEL_TOKEN_SHAPE` | 400 | the text is not shaped like a bot token; nobody is called |
| `CHANNEL_TOKEN_REFUSED` | 400 | Telegram does not accept the token |
| `CHANNEL_BOT_IN_USE` | 409 | the bot has a webhook set elsewhere |
| `CHANNEL_CHECK_UNREACHABLE` | 424 | Telegram did not answer in time, or not as Telegram |
| `RATE_LIMITED` | 429, with `Retry-After` | over a cap; nobody is called |

A tool answers the same code in its result. The message beside the code is a
plain sentence; the admin console shows it as received, the user console maps
the code to a key.

**Rationale**: FR-010 wants two answers a console can tell apart without
reading prose. "Could not be reached" is an answer the spec expects, not a
failure of the API, so it has a status below 500: the shared error rules
report every 5xx, in the API and again in the console that received it, and
an installation with no way out to Telegram would report every attempt.
`RATE_LIMITED` is the code the share limits and the hub already use.

**Alternatives considered**: 502 (reported twice per attempt); one 400 with
different sentences (a translated console would have to match text).

## R3. The address is fixed in code

**Decision**: the service calls `https://api.telegram.org` with plain `fetch`
and a 10 s cut-off, as the GitHub token check calls its host
(`setting/domain/githubTokenCheck.service.ts:61-67`), and adds
`redirect: 'error'`. Ten seconds is long for an answer that normally takes
well under one and short enough that a person waiting on Connect is told
something. The check does not go through `setup/outsideAddress`: that is for
an address a person typed, and its scan leaves callers of a host fixed in
code out on purpose.

One variable, `CHANNEL_CHECK_TELEGRAM_API`, replaces the host. It is
honoured only in a run from source (`isReleasedBuild` is false,
`setup/releasedBuild.ts:20`) and only when its host is a loopback one
(`localhost`, `127.0.0.0/8`, `::1`). Two kinds in the start report, by name
and never by value, as the cluster certificate switch has
(`setup/startChecks/startReport.service.ts:16-21`): the stand-in is in
force; the variable is set and not honoured. One line in
`docs/guides/deploy.md` beside that switch.

A stand-in is committed with the feature,
`specs/055-agent-connections/e2e/telegramStandIn.mjs`: a few dozen lines that
answer `getMe` and `getWebhookInfo`, accept any token of the right shape and
know two fixed ones, one refused and one with a webhook. One request to its
own address makes it refuse every token from then on, which is how a stored
token that Telegram has since revoked is shown.

**Rationale**: the visual check needs a connected row and a refused token.
Two e2e scripts (`specs/032-agent-user-access/e2e/secrets.mjs`,
`leak-sweep.fixtures.mjs`) plant made-up tokens through the route; pull
request 1 changes them to stop with one sentence when the API they run against was
not started with the stand-in, since a script cannot point a running API at
one, and to mint tokens of the real
shape (theirs are 27 and 21 characters after the colon). A run from source
is not only a developer's stand: a person may run Ranch that way for real.
Loopback-only means the variable cannot send a pasted token off the machine.

**Alternatives considered**: a real test bot for every check (a secret to
hand around, and Telegram in the loop of every local run); a flag that skips
the check (a switch that turns the feature off); the variable with any
address (one line of configuration would forward every token).

## R4. Caps

**Decision**: fixed windows in memory, in the check service, so the tool is
capped too. Every call that went out to Telegram counts, whatever came back;
a refusal for shape or for a cap does not. The key of an account is the
person the call is made for; when the assistant acts for itself, it is the
calling agent's id. The API is one process.

| What | Per account | Per agent | The installation | Why |
|---|---|---|---|---|
| Checking a token to save it | 5 a minute, 20 an hour | 5 a minute | 60 a minute | A mistyped paste is two or three tries. The hour stops Ranch being used to test other people's tokens. Per agent covers two operators and the assistant at once. The installation's line is twelve people connecting in the same minute, and keeps one address from hammering Telegram |
| Reading the state | 30 a minute | 6 a minute | 120 a minute | An operator walking through agents; a screen reopened every ten seconds |

A code that lets a chat in never reaches the API; its cap is the runtime's
(R15).

**Rationale**: FR-013. Each call makes Ranch act outward from the
installation's address, which every agent's bot shares.

**Alternatives considered**: a route guard like the share limits (the tool
would be uncapped); no cap on the state read (it calls Telegram on every
open).

## R5. A token stays out of logs and error reports

**Decision**:

- Telegram carries the token in the address path. The caught error of a
  failed call is never rethrown, logged or passed on as a cause; one word of
  reason is logged. The check service's spec covers an error whose text or
  fields hold the called address.
- Telegram's own description goes through `scrubSecrets` before it is shown,
  as the GitHub check does (`:94`).
- The tool server logs every request it receives, with only the acting token
  taken out (`mcp/transport/streamable-http.controller.factory.ts`, in three places). A
  call of `set_agent_channels` carries the bot token in its arguments, so
  the token is in that log today. Pull request 1 makes the line log the
  method and the tool's name, and nothing of the arguments.
- As a net, `sentry.rules.ts` masks the shape of a bot token in an address
  path and in a text: six to sixteen digits, a colon, 30 or more token
  characters (a bot's number has eight to ten digits today; six leaves room
  below and still passes over a clock time or a port; sixteen above keeps
  the pattern linear on a long run of digits), with no word boundary
  on the left, since in the address the
  token follows the word `bot`. Its spec gets three fixtures: the token in
  the path masked, a bare token masked, an image digest left alone. The file
  exists three times, so all three change in one commit, with
  `docs/operations/error-tracking.md`.

**Rationale**: SC-009.

## R6. Admin chat ids

**Decision**:

- In a request: left out keeps what is stored, a string sets it, an empty
  string clears it. Today's merge clears a stored value whenever the field
  is absent (`data/agentChannel.gateway.ts:57`).
- "What is stored" is the agent's effective channel, which for an agent
  configured long ago still comes from the old single file. A save by a
  non-operator carries the admin chat ids and the name over from there.
- For a caller who is not an operator the connect service drops the field,
  and what they read has none (`domain/agentChannelAsRead.ts` takes the
  viewer). In a tool, "operator" is the standing of the party the call is
  made for, never of the assistant's own token.
- A disconnect is stored as `{ removed, adminIds, savedAt }`, not
  `{ removed }` alone. The runtime tests `removed` only.
- The server accepts digits, a minus, commas and spaces, and stores the ids
  separated by one comma: the runtime splits on commas and does not trim.
- `TELEGRAM_BOT_ADMIN_IDS` is withheld from a non-operator where a
  non-operator can read the env view, which is one place: the assistant's
  `get_agent_env`. The route asks for an operator already, and operators
  keep the name there.
- `data/access.json` stays an operator's file. No file, import or proposal
  route admits a User: those controllers carry no role list, so they ask for
  an Admin. Ranch's only door to the file for anyone else is the
  assistant's file tools, where an agent's creator can read the file, rewrite the rule of R8 and
  mark anyone let in. So the rule goes into `file.tool.ts`, beside the one
  that keeps transcripts from a grant-only caller (RANCH-79), and asks
  `callerIsOperator`: not listed, and read, write, create, the confirmation
  of a proposal and delete refused. An import leaves the file out for every
  caller, both ways: today a replace removes it when the archive lacks it
  and a merge overwrites it, and an agent's creator can import. The file
  does not join `SECRET_STORE_PATHS`: that would also refuse it to operators
  on every route, to template writes and to installs, and would call it a
  stored secret in the refusal. The deploy step and the rule service read
  and write it through the raw gateway, as the deploy step does now.
- A person who manages an agent only through an ability ticked in the
  assistant setting is refused by every connection tool, the read included.

**An operator's edit of that file** is refused unless the agent's status is
stopped, with a sentence that says to stop the agent first. A failed agent
is stopped first too: its pod can still be alive, a container that keeps
restarting. A running agent takes an edit only at its next start, and
writes its own copy over it about 30 s after anything at its door changes,
one stranger's message included, so an edit made then was lost without a
word.
With the agent stopped, the edit is in storage when the next instance pulls
its files. The check is the agent's status, which the save route already
loads. For about half a minute after a stop the instance that is going can
still write its last copy; pull request 2 waits that out for Ranch's own
write, a hand edit does not. Connections is the supported way;
`docs/agent-tools.md` says so beside the file tools.

**What stays open after this, in the runtime**: it writes the admin chat ids
into the agent's memory file and its log at every start, and its own tool
that lists channels shows them to whoever the agent answers. Those are
RANCH-131. Until then an agent's creator can still read the ids there, with
the assistant's file and log tools too. So SC-005 is about what pull
request 1 touches: the connection tools, the environment read and the file
tools' hold on the store.

**Rationale**: FR-015, FR-017, FR-021, SC-005. This part of pull request 1
is a fix as well as a feature.

**Alternatives considered**: a parameter on the gateway saying who calls (the
gateway would learn about roles); the store closed to everyone, operators
included (the first plan: the Owner loses a file they can open today, for a
door that only the assistant's tools leave open); the store open to the
Owner alone (an Admin passes every file route's guard, so each of those
routes and the four services behind them would have to learn who is asking,
and an Admin still reads and sets admin chat ids in Connections); refusing
every save into a running agent (operators edit an agent's prompt and skills
while it runs and restart after; only the files the agent writes itself are
at risk, and Ranch has no list of those beyond transcripts).

## R7. The bot's name is Telegram's

**Decision**: `botName` leaves the request and the tool's schema; the
validation pipe strips a field it does not know and does not refuse it
(`main.ts:142-146`), so the old form keeps working. The value is the
username `getMe` returns when a token is saved; a save that sends no token
asks nobody and keeps the stored name. It stays in the stored file, in what is
read and in `TELEGRAM_BOT_NAME` at deploy. The state read answers the name
Telegram gives at that moment and writes nothing: a read that wrote the file
could put an old token back over one saved while it was asking.

**Rationale**: FR-011. The stored name follows the token: a username
changed at BotFather without a new token shows correctly on the screen at
once and reaches the stored file at the next save of a token.

**Alternatives considered**: renaming the field (the runtime reads it under
this name); storing the changed name from the state read (above).

## R8. Who the agent answers

**Decision**:

- **Reading.** The truth is `strategyOverride` in the agent's
  `data/access.json`. `public` and `open` read as everyone; `approval` or
  none as only people let in; anything else as "other", with its name.
  Storage can be about 30 s behind a running agent, the delay after which
  the runtime writes a changed file back.
- **Choosing.** The choice is recorded in `data/channels/answer-rule.json`.
  That folder is already kept out of file lists, reads and exports, and the
  runtime never writes that file.
- **Applying.** At the agent's next start, and only once no instance of it
  is alive. With a choice recorded, the deploy step stamps the start,
  removes the pod the way a stop does, waits until it is gone, then writes
  the store once, with the creator and the rule, and removes the record. The
  wait is a poll of the pod list after a resync, capped at 35 s: a pod's
  default 30 s to shut down, and a margin. If the pod is still there,
  nothing about the rule is written and the record is kept: the creator is
  let in as at a start with no choice, the start goes on, and the next start
  applies the choice. Written anyway and kept as well, the rule would be
  written twice, the second time over one a bot administrator set from the
  agent's chat in between. The agent's row is read again after the wait: an
  agent stopped or deleted during it gets no write and no start. The rule is
  written for the Ranch assistant and for an agent with
  no creator too, where today's step returns early. Looking for the record
  is one more read at every start; like the creator's write, it never stops
  a start. With no choice recorded, a start does what it does today.
- **Who waits.** A restart and a start are answered when the deploy returns,
  so the person who asked waits up to 35 s longer when a rule is waiting; a
  restart of every agent of a template runs five at a time.
- **After applying** the record is gone, so a rule set later from the
  agent's chat stays.

**Rationale**: FR-022. The runtime builds its door before the agent's files
arrive, then reads the override from the file once they do, and on every
check after. A running instance writes its own copy of that file back when
it has changed it, about 30 s later or at shutdown, without looking at
storage. So a write made while the old instance lives is undone by the first
stranger who writes to the bot. That is where the creator is written today
(`agentDeploy.service.ts:284`, before `markDeployStarted` at `:303`); its
comment says the pod is gone, and it is not.

**Alternatives considered**: writing where the creator is written (above); a
column on the agent (a migration for a value that lives minutes); sending
the access command to the running agent as an administrator (it works on
0.45.0 and needs no restart, but leaves a command in a conversation and
reads a sentence as its result); asking the agent to sync first (seconds of
the same window remain).

## R9. A connection's state

**Decision**: one read, `GET /agents/:id/channels/state`. It asks Telegram
about the stored token and compares `savedAt`, written into the channel file
when the token or the admin chat ids change and on a disconnect, with
`Agent.lastDeployStartedAt`, which is stamped before the deploy reads the
channels.

| State | When, first match wins |
|---|---|
| `refused` | Telegram refuses the stored token |
| `stopped` | the agent is stopped or failed |
| `waiting` | the agent is deploying, or `savedAt` is after its last start; a disconnect not yet taken is `waiting` too |
| `unchecked` | Telegram could not be asked, or the cap was reached |
| `connected` | otherwise |

The runtime's `connected`, `statusReason` and `statusUpdatedAt` leave the
list: they cannot be false (Telegram's start does not fail on a bad token).
Their only readers are the admin form, which pull request 1 changes, and the
tool's description.

**Rationale**: FR-012, SC-004. The runtime keeps keys it does not know when
it rewrites the file, and if it writes its own copy back, the token and
`savedAt` go back together, so the state stays true to what is stored.

**Alternatives considered**: the object's modification time with the mark of
who wrote it (the saved time would live where a unit test cannot see it); a
column (it would say waiting over a file that went back); the runtime's own
status file.

## R10. The admin section

**Decision**:

- The section keeps its value `channels`, its place and its count; its title
  becomes Connections (`workspace/sections.ts:102`). The count is the length
  of the list in the store once that is loaded, so it follows a connect and
  a disconnect; today it is read once and goes stale.
- Three components: `Provider.vue` rewritten (the tab bar from the theme's
  tabs, the list, the dialogs), `Row.vue` and `Dialog.vue` new. The dialog is
  built from reka-ui's dialog primitives, as `user/apiKey/CreateDialog.vue`
  is. Advanced is a native `details`, closed.
- Chips are reka-ui's `TagsInput`; the lockfile resolves 2.10.3. What is
  typed goes through one pure function, `chatIds.ts`. If the browser check
  shows a refused chip flashing, the fallback is a hand-made input of about
  forty lines over the same function.
- The store holds two records per agent, the list and the state. The screen
  renders from them; `useAsyncData` carries loading only. The state is read
  when the section opens, after each save, and once when the agent's status
  becomes running or failed; it is not polled, which the cap of R4 would
  turn into "could not check".
- A refused write is thrown with the server's code and sentence, and the
  dialog stays open.
- A save, a disconnect and a change of rule call `markPendingRestart`, which
  raises the page's restart banner. The row has a Restart button of its own
  only while the banner is not up.
- Who the bot answers is a select on the row; a choice opens the shared
  confirm dialog, which also replaces `window.confirm` on Disconnect. What
  else the rule decides comes from the state read's `alsoDecides`, the same
  answer the tool uses.
- Copy is English literals, as every neighbour in the slice.

**Rationale**: FR-001 to FR-007, FR-019, FR-024; `docs/state.md`.

**Alternatives considered**: a new section value with an alias (every tab
list and script moves for nothing); a folder per messenger (the dialog is
the same for the next one); reading the share link from the admin's share
store (a second source for a fact the API must know anyway).

## R11. What both consoles hold

**Decision**: two files with no imports, the same text wherever they are.

- `channelTokenShape.ts`: the pattern of R1 and one function. In `api` and
  `admin` from pull request 1, in `app` from 4.
- `messengers.ts`: the list of messengers with, for each, its name, the
  provider's address and command, how many steps its guide has and which
  field it takes. In `admin` from pull request 3, in `app` from 4.

`scripts/agent-channel-twin.test.ts` compares the copies by text, as
`scripts/origin-twin.test.ts` compares a file under `api/src` with its
console copies. Sentences and the messenger's mark are per console: admin
has an icon library with brand marks, app draws a path. The gateway is per
console too: admin's follows `docs/state.md` with the helpers admin has,
app's follows app's.

**Rationale**: FR-036.

**Alternatives considered**: reading the pattern from the generated SDK (a
typing check would wait for a regeneration); one file with marks and
sentences (app has other icons, and keys in place of sentences).

## R12. The user console

**Decision**:

- A top-level slice `app/slices/agentChannel` with the alias `#agentChannel`.
  `app/registerSlices.ts` stops at the first `nuxt.config.ts`, and
  `app/slices/agent` has one, so a slice under it would not register.
- One dialog with four views: the list, a messenger's step, applying, what
  to do next. Back is a change of view. The body scrolls between a fixed
  header and footer, so Connect stays in reach at 390 px.
- Applying, by a pure function `applyPlan`: save the connection; restart and
  follow the restart with the launch steps the console already has, drawn
  without their Restart button; read the state. A connect never sets the
  rule, and the user console never changes it (R17). A stopped agent is not restarted. An agent
  that is already starting is not restarted again: the window follows the
  start it sees, reads the state, and restarts only if that says waiting.
- What to do next is words only: where the agent answers only people let in,
  open the bot, take its code, send it to the agent in its chat. The console
  builds nothing for the code: it is a message like any other, and what the
  runtime answers is shown as received (R15).
- Shown where `canConnectAgent` says so: whoever manages the agent, not the
  Ranch assistant, and a runtime that named `messenger_access` (R13). An
  agent that has a bot and whose runtime no longer names it keeps the block,
  with Disconnect only.
- The entry is a block in the agent's configuration,
  `AgentChannelBlock`, between Personality and Tool servers in
  `workspace/Sheet.vue`, built like the Personality block: a title and one
  button. Since RANCH-137 the configuration is a column of titled blocks,
  348 px wide, or a full-screen panel on a phone; the toolbar with its 700
  and 860 px steps, which the first plan meant to widen, is gone. The row of
  icons under the agent's name is lifecycle, pin, share and delete, and gets
  nothing. On a phone, opening the window closes the configuration panel, so
  one dialog is open at a time. The block names the connected messengers from the list, which
  calls nobody (FR-012).
- The second entry is `connections` in `utils/agentMenu.ts`, after
  `identity`, inside the branch that already hides both from a non-manager
  and from the Ranch assistant. That menu is a context menu on a node of the
  full Orbit now, so it is a shortcut and not the way in. The third is a
  button beside Open chat in `launch/FirstLaunch.vue`.
- The Telegram mark is a path drawn by the slice's `Mark.vue`, from Simple
  Icons (CC0), named in `NOTICE`.
- No product event: the spec asks for none.

**Rationale**: FR-006, FR-018, FR-023, FR-031, FR-032.

**Alternatives considered**: growing the `agent` slice (the twin files would
import another alias and stop being the same text); a modal on a modal (two
focus traps at 390 px); one server call that also restarts (the admin
console must not restart); a button in the row of icons (one more unnamed
icon among up to five, where a titled block says what it is and can show
the bot's name).

## R13. What each side can do

**Decision**: the runtime names its abilities when it connects to the hub,
in the handshake's `capabilities`, the field a console client already uses.
Ranch keeps the names it knows on the agent, in `Agent.runtimeCapabilities`,
overwritten at every connect and kept while the agent is stopped. Both
consoles read it from the agent. The names are taken only from a socket that
proved itself with the agent's own token; a socket admitted on the shared
hub key alone has none stored.

There is one name, `messenger_access`. It promises what the user console's
half needs: a code taken from a person Ranch signed in, and a messenger
message asked about before it is answered
([contracts/runtime.md](contracts/runtime.md)). The user console offers to
connect where the agent has the name.

The hub names one thing back, `messenger_message`: that it answers the
runtime's question. A runtime that was not told so does not ask, and answers
messengers as it does today.

The API holds no gate by capability. The one thing such a gate would guard,
a caller who is not an operator opening a bot to everyone, is not offered at
all (R17). Connecting is open to an agent's creator on any runtime, as it is
through the assistant today: a bot that answers only people let in opens
nothing.

**Rationale**: FR-029. An installation runs agents on different runtime
images at once, so a release date cannot say what one agent can do. And the
two releases are not one: a runtime that asked a hub that does not know the
question would wait five seconds and then tell every person the agent cannot
answer, on every installation that upgraded its agents first.

**Alternatives considered**: keeping it in memory (a stopped agent would lose
its Connections block); a version number (Ranch would need a table of what
each version can do); two names, one for counting and one for codes (the
first plan: the user console needs both before it offers anything, so the
second name would never be read alone); releasing Ranch's half strictly
first (a rule of order that an installation other than the team's cannot be
held to).

## R14. Asking before a messenger message is answered

**Decision**: where the hub said it answers, the runtime asks it before it
answers a messenger message from a chat that is not a bot administrator's,
and says three things with it: who wrote (in a group the member, not the
group), whether the chat passed only because the agent answers everyone,
and which account confirmed the chat, when one did. The hub then does, in
this order:

1. With an account named: is it active, and does it reach the agent? If
   not, the message is refused with "Your access to this agent has ended.",
   and the runtime forgets that the chat was let in: its next message gets a
   code like a newcomer's.
2. For a chat answered only because the agent answers everyone: the daily
   allowance of one visitor, for the person who wrote. Its key is the
   messenger's name and the person's number, so it cannot meet a network
   address in the same keyspace.
3. The agent's limits, and the count, as for any message of a visitor.

A refusal comes back with the sentence to show. No answer within 5 s, which
covers the runtime's 3 s reconnect to the hub, means the message is not
answered.

**Rationale**: FR-027, FR-028. A report after the answer cannot refuse: the
runtime already reports every message of every channel after the fact, and
Ranch keeps those per chat and hour, which counts and stops nothing. An
agent has limits only where an operator set them or it is public. The daily
allowance of one visitor is one setting of the installation, 30 messages by
default (`agent/limit/domain/visitorLimit.ts:34`), off at 0, kept in memory
and asked only about people without an account; a person signed in to a
console has no allowance of their own, and neither has their confirmed chat,
which is the same person. The allowance is per person because a group is
one chat: thirty a day for a whole group would stop it by noon. Step 1 is
what makes "let in" follow reach: without it, a person taken off an agent
keeps it in Telegram until the bot is disconnected. Forgetting the chat at
that moment, and not keeping it for a return, leaves no chat that is let in
at the door and refused by the hub for good, which is what a deleted
account would otherwise cause. Messenger messages enter the same load
figures as other visitors' (`docs/statistics.md`); nothing new is counted.

**Alternatives considered**: reporting after (cannot stop anything); letting
the message through when the hub does not answer (an outage would be free
use); the visitor's allowance for every messenger chat (a person would be
stopped at thirty messages a day on their own bot); telling the runtime when
an account loses reach (a second path for what one question per message
already answers); keeping a chat whose account lost reach, to answer it
again on a return (above).

## R15. A code is a message to the agent

**Decision**: a person confirms their own chat by sending the code it was
given to the agent, in the agent's console chat. Nothing is built in Ranch
for it: no route, no tool, no frame, no field on the screen. The runtime
gave the code and takes it back, from a sender it can tell Ranch signed in.

- **Who can.** Anyone who reaches the agent. The runtime is told that a
  sender is a person Ranch signed in (the message carries the token Ranch
  mints per message), not whether they manage the agent, and a visitor of a
  share link or an embed never carries one.
- **One chat each.** An account has one confirmed chat per agent and
  messenger; a second takes the place of the first. It is the person's own
  chat, not a way to bring others in.
- **Which codes.** A code given to a private chat on a messenger. A code
  given to a group or to a visitor of an embed stays a bot administrator's:
  nothing asks about such a conversation afterwards, so the account's reach
  would never be checked. A share link's visitor is given no code at all
  since RANCH-148 (runtime 0.46.0); the code an older runtime gives one is
  an administrator's as well.
- **What is taken as a code.** A whole message of six characters of a code's
  own alphabet that equals a waiting chat's code, before commands and
  without the model. Anything else is an ordinary message and goes on: a
  person who answers their agent with a six-digit number is not told that
  nobody is waiting with it. A bot administrator's message is searched for a
  code anywhere in it, as today.
- **What the chat becomes.** What an accepted code makes it today: a visitor
  the door lets through, with no administrator's tools. Not the person: the
  runtime keys a person's own tool logins by the sender's account, so a chat
  that carried the account would act with them.
- **What is noted.** The messenger the person wrote from, which is where the
  notice goes and whom a disconnect forgets; and the account that confirmed,
  which R14 asks about. A bot administrator's acceptance notes no account:
  the people an operator let in must not depend on that operator's account.
  Because an operator may disconnect and connect again without a restart in
  between, Ranch notes the disconnect in the channel file as
  `forgetBefore`, a time that survives the next connect, and the runtime
  drops people of that messenger let in before it.
- **Bounds.** A code works for a day: long enough to get from a phone to a
  computer, not long enough to lie about. After five six-character messages
  from one sender in ten minutes that equalled no code, codes are not looked
  up for that sender until the ten minutes are over: a mistyped code is one
  or two tries, a code has some sixteen million values, and ten minutes is
  short enough that a person who mistyped keeps going.
- **The door first.** A chat that is not let in gets its code on any
  message, and no command is answered for it.
- **A group** is told in its own words that the bot's administrator lets a
  group in, so nobody sends a group's code where it cannot work.

**Rationale**: FR-026, FR-027, SC-010; asked for on 2026-12-29. Today only a
bot administrator can accept a code, so a User cannot get into their own
bot; people are kept by chat number only, with no note of where they came
from or who let them in; the notice goes out on the channel the
administrator used, and not at all when the agent's own tool accepts.

**Alternatives considered**: "everyone" as the default for a bot a User
connects (the answer of 2026-12-28: no step at all, but the bot is open to
whoever finds it); a field for the code in the window, with a route, a tool
and a request to the agent over the hub (the first plan: four more things to
build and keep for one line of text a chat already carries); only the
agent's creator may confirm (the hub would have to say who manages on every
message, and nobody else on a shared agent could connect for themselves,
which was asked for); letting somebody else's chat in on one's own word
(any account that reaches an agent could bring in any number of outsiders,
whom the agent's manager could neither see nor stop, with no allowance of
their own); answering a wrong code from the runtime instead of passing it on
(every six-digit answer to an agent's question would be swallowed); a link
that carries a one-time word into Telegram, with no code at all (one tap
instead of a copy, and a new secret for Ranch to mint, store and expire; out
of scope); a bot of one's own per person on a shared agent (R19).

## R16. No live apply

**Decision**: a restart applies the token, the admin chat ids and the rule
together, and RANCH-128 does not have to add a second way. One small event
is part of it: Ranch says "channels saved", and the running agent reads its
channel folder again. It closes the race in which a running agent writes its
copy of the channel file over a token replaced, or a bot disconnected, from
a console.

**As built (runtime 0.48.0)**: reading the folder again also takes what it
holds, so a runtime with RANCH-128 starts, replaces or stops its bot at once
and forgets the people a disconnect names, with no restart. The consoles
still restart after a save, for three reasons: the state read compares the
save with the agent's last start and cannot know that a running agent took
the change; admin chat ids reach an agent only at a start; and an older
runtime takes nothing live. Skipping the restart where the runtime took the
change needs the runtime to say that it did, which is not part of this
feature.

## R17. Opening a bot to everyone stays an operator's

**Decision**: the rule of who an agent answers is read by whoever manages
the agent and changed by an operator: on the route, in the tool and on the
screen. The user console shows the rule and offers no change. A User who
wants their bot to answer people without a Ranch account asks an operator,
who lets those people in or opens the bot.

**Rationale**: decision 5. Under "everyone" the agent talks to people nobody
chose, and a conversation that is not a bot administrator's is given every
tool that is not marked for administrators. What such a conversation can
reach inside an agent is the runtime's to settle; that work is filed apart
from this feature and is not described here. Until it is done, the choice
belongs to the people who answer for the installation. The default this
feature gives a User's bot needs none of it: the only chats let in are those
of people who already talk to the agent in a console.

**Alternatives considered**: the choice open to whoever manages the agent
behind a capability the runtime names (the first two plans: the promise
behind the name was a list of tools, and a list is the wrong shape for
"nothing this conversation can reach"); "everyone" as a User's default
(R15).

## R18. Tool servers in the user console

**Decision**: open the read that exists and fill the block that exists.

- `GET /agents/:id/tool-state` gains the role User. With `@ManagesAgent`
  that is the agent's creator and nobody else among Users, as restart is.
- For a caller who is not an operator the answer keeps its shape, with
  `lastError` null on every server; the field is nullable in the answer's
  type already, so nothing is regenerated. The reducer sits beside
  `detailOf` in `agent/agent/domain/toolState.ts`, and `get_agent_status`
  goes through it too: today that tool hands an agent's creator the whole
  record. A server's id is left: an agent's creator reads it in the list of
  the agent's tool servers today.
- In `app`, `toolServersFor` takes the tool state the agent store already
  keeps and answers `{ name, state }` rows. `ToolServers.vue` renders them
  for whoever manages the agent, while it runs. The store drops an agent's
  state when the API answers that there is no report; today it keeps the
  last one, which would leave "connected" rows on a stopped agent.
- It is read when the block mounts and when the agent's id, running status
  or tool-state word changes. The composable that polls while tools are
  connecting or limited stays as it is; it never asks while everything
  answers, which is when the block still needs its rows. The first report of
  an agent whose servers all answer changes nothing the block watches, so
  while the agent runs and the store holds no report the block reads again
  after 5 s, three times at most: an agent reports within seconds of
  connecting, and fifteen seconds is past any start that will report at all.
- The built-in servers are listed with the rest. Hiding them would let the
  block say every server answers while the chat says tools are limited.

**Rationale**: FR-033 to FR-035, SC-011; asked for on 2026-12-29. The three
states are the same words in the runtime, the API and the block, so nothing
is translated. The last error is the first line of a raw error, cleaned of
tokens twice and still able to hold a host or an address. A name is the
operator's own word for the server and is what the block is for. specs/054-orbit-layout (FR-017) built the block and left
its source to this work; specs/035 made the read an operator's. The user
console already asks for the state on an agent its viewer manages and is
refused; with the read open, the chat's line about tools names the missing
server for them, as it does for operators. The admin console has no list of
tool servers to match and gets none.

**Alternatives considered**: a new route for the reduced shape (a second
read of one fact); name and state only in the answer (a schema change and
two regenerated SDKs for two fields that can be null); leaving the
assistant's answer as it is (the tool would stay wider than the route, the
same gap pull request 1 closes for channels); a button to connect or sign
in to a server from the block (RANCH-127).

## R19. One bot per agent

**Decision**: an agent has one bot per messenger, connected by whoever
manages the agent. A person's own thing is their chat with that bot, which
they confirm themselves (R15). A bot per person on an agent several people
use is not built.

**Rationale**: decision 17. An account reaches every agent unless its
access lists say otherwise, so "one agent, many people" is the default, and
among Users only an agent's creator manages it. In the runtime a channel is
found by its type everywhere: the gateway, the channel service and module,
two files, the environment with six readers, the session key, the access
store, the voice setting, scheduled messages, recovery, and Ranch's index of
conversations. A second bot is a rewrite of all of them. It would still not
be private: an agent's memory, its daily notes and its secrets are shared by
everyone who talks to it, whoever manages an agent can read its
conversations, and one person's private chat has the same number with every
bot, so
two bots would share that person's session and their record at the door. A
person who wants a bot nobody else uses has an agent of their own, which
Ranch lets a User create.

**Alternatives considered**: a connection per person stored like a person's
own tool login, `mcpOauth:<server>:<account>` (it gives the storage key and
the write rule, and nothing for the incoming half: a tool login is picked by
who is writing in a signed-in turn, and a bot receives from people Ranch did
not sign in).

## What was run, and what was not

- **Run**: the runtime's door spec (`gate.spec.ts`, 23 pass) and three
  probes of its real door code, set up as Ranch deploys an agent: who is
  asked for a code, what `public` in the store does, that a setting in the
  configuration file does nothing once the door is built.
- **Read, not run**: the order of a pod's start and shutdown in a cluster,
  and the 30 s a pod takes to go, which is why pull request 2 is checked on
  a real pod before it is merged; Telegram's exact answers to a wrong token
  and its webhook field; `TagsInput` in the browser; that the tool server's
  debug line is written in a released build; the precision of the two times
  R9 compares.
- **Known and left**: with no choice of rule recorded, the creator is still
  written while the old instance lives, as today. A first start is not
  affected.
- **Reviewed on 2026-12-29**: the result was read by two reviewers against
  both repositories. What they found in this plan is in it. What they found
  in the runtime beyond this feature is filed with the team's tasks and is
  not written here.
- **Read on 2026-12-29, not run**: everything R15, R18 and R19 rest on, by
  four readers of the two repositories: where the runtime accepts a code and
  from whom, that a console message carries the token of a signed-in person
  and a share link's does not, that a channel is found by its type, which
  routes admit a User, what the tool state holds, and that the user console
  asks for it today and is refused. No test, no pod, no browser. The
  runtime's access code has no test of its own at all: the first one comes
  with RANCH-128.
