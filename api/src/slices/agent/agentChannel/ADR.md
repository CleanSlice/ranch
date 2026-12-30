# A provider's token is checked before it is saved, by a call to an address fixed in code (ADR)

**Date:** 2026-12-29
**Ticket:** RANCH-126
**Status:** accepted

## Problem

A messenger bot's token was saved as it was typed. Nothing asked the provider
whether the token was one it accepts, and the agent's runtime does not fail
its start on a bad one, so a mistyped token was stored and shown as
connected. The person found out when the bot stayed silent.

The route and the assistant's tool each called the storage themselves. A rule
added to one was missing from the other, which is how the tool came to accept
what the route did not.

## Decision

- **A new token is asked of its provider before anything is stored.** For
  Telegram: `getMe`, then `getWebhookInfo`, whose non-empty address means the
  bot is tied to another service. A refusal changes nothing in storage. An
  empty token keeps the stored one and calls nobody.
- **The provider's address is fixed in code** (`https://api.telegram.org`),
  called with plain `fetch`, redirects refused, cut off at 10 s. No setting,
  request or stored value names the host. The check does not go through
  `setup/outsideAddress`: that helper is for an address a person typed or a
  document named, and this one is neither.
- **One service does it, for every path that saves a token.**
  `ChannelCheckService` asks; `ChannelConnectService` is what the route and
  the tool both call. The caps on how often Ranch asks live in the check
  service for the same reason: a guard on the route would leave the tool
  uncapped.
- **A refusal is an answer, with a code and a status below 500.**
  `CHANNEL_TOKEN_SHAPE` and `CHANNEL_TOKEN_REFUSED` 400, `CHANNEL_BOT_IN_USE`
  409, `CHANNEL_CHECK_UNREACHABLE` 424, `RATE_LIMITED` 429. "Telegram could
  not be asked" is not a failure of the API: an installation with no way out
  to Telegram would otherwise report every attempt to error tracking.
- **The token stays out of everything but the call.** Telegram carries it in
  the address path, so the caught error of a failed call is never rethrown,
  logged or passed on as a cause; one word of reason is logged. The
  provider's own words are shown last, quoted, short and scrubbed.
- **What the provider says is what is kept.** The bot's name is the username
  from that answer, not a field somebody types.
- **A stand-in is for a developer's machine only.** `CHANNEL_CHECK_TELEGRAM_API`
  replaces the host in a run from source, and only with a loopback address;
  a released build ignores it. The start report names the variable in both
  cases, never its value. There is no switch that skips the check.

The same holds for the next messenger: its token is checked by a call to that
provider's address, written in code, before it is saved.

## Consequences

Connecting a bot needs a way out to the provider from the API. Where there is
none, a save answers `CHANNEL_CHECK_UNREACHABLE` and stores nothing; the
address cannot be pointed elsewhere to get around it. A token that the
provider revokes later is found by the state read
(`GET /agents/:id/channels/state`), which asks again and writes nothing.

Tokens stored before this are not checked again at a save that leaves the
token field empty, and are not rewritten.

## Not decided here

Applying a saved token to a running agent without a restart, and who an
agent's bot answers: each has its own task and, where it outlives its pull
request, its own record.

---

# Ranch writes the rule of who an agent answers into the agent's own store, and only once no instance of it is alive (ADR)

**Date:** 2026-12-29
**Ticket:** RANCH-126
**Status:** accepted

## Problem

Whether an agent answers everyone who writes to its bot, or only people let
in, was a command typed into the agent's chat by a bot administrator. No
console showed the rule and no operator could set it from one.

The rule lives in the runtime's own file, `data/access.json`, as
`strategyOverride`. The runtime reads it on every check. A running instance
also writes its copy of that file back to storage, about 30 s after anything
in it changed and again when it shuts down, without looking at what storage
holds. So a rule written into storage while the old instance lives is undone
by the first stranger who writes to the bot. The deploy step that lets an
agent's creator in writes there before the old pod is gone, and has this
weakness.

## Decision

- **The agent's store is the truth, and Ranch reads it.** `public` and `open`
  read as everyone, `approval` or no override as only people let in, and
  anything else as "other", with the runtime's name for it: a rule set from
  the agent's chat is shown and left alone until an operator chooses one of
  the two. There is no second copy of the rule in the database. What is read
  can be about 30 s behind a running agent.
- **A choice is a record, not a write.** It is kept in
  `data/channels/answer-rule.json`, in the folder the file surfaces already
  leave out, which the runtime never writes. Until a start applies it, the
  read answers it as `chosen` beside the rule in force. A record does not
  follow an agent into being the Ranch assistant: the promotion removes it
  before its restart, because the list the Owner accepts cannot show it, and
  puts the flag back when it cannot be removed.
- **A start applies it, in a fixed order.** With a record, the deploy stamps
  the start, removes the agent's pod the way a stop does, asks a fresh pod
  list until it shows none, 35 s at most (a pod's default 30 s to shut down,
  and a margin), writes the store once, with the creator and the rule, and
  removes the record. Then it submits. A rule is written once, and only with
  the old pod seen gone. A pod that outlives the wait may still undo a write,
  so nothing about the rule is written and the record is kept: the creator is
  let in the way a start with no record lets them in, the start goes on, and
  the choice still reads as `chosen` until the next start applies it. Written
  now and kept for that start as well, the rule would be written a second
  time, over one a bot administrator set from the agent's chat in between. A
  pod list that could not be read is no evidence that the pod is gone, and
  counts as a pod still there. The record is read again once the wait is
  over, so a choice made during the wait is the one written. The agent's row
  is read again before anything is written: an agent stopped or deleted
  during the wait gets no write and no start, and a stopped agent's record
  waits for its next start. The override is replaced whole; the people in
  the store and everything else in it stay. A store that cannot be read as
  JSON is left alone.
- **A start with no record is what it was.** No pod is removed by the API and
  nothing waits. Looking for the record is one read, and never stops a start.
- **The pure part is the agent slice's, the record is this slice's.** The
  deploy belongs to `agent/agent`, which this slice depends on and not the
  other way round. So the path of the record and the functions that read and
  write a store are in `agent/agent/domain/answerRule.ts`, beside
  `creatorAccess.ts`; `AnswerRuleService` here reads the rule and records a
  choice, for the route and for the assistant's tool alike.
- **Choosing is an operator's.** Under "everyone" the agent talks to people
  nobody chose, and the rule is the agent's, not the bot's: the visitors of
  its embed are put to it too. The visitors of its share link are never
  asked for a code (RANCH-148; an agent on a runtime older than 0.46.0 still
  asks): under "everyone" they are answered as everyone else is, under any
  other rule as guests with fewer tools. The route is an Owner's
  and an Admin's, the tool has the audience `admin` inside a `manage-agent`
  class and asks for a confirmation that names the share link and the embed
  where the agent has them. An agent's creator reads the rule and does not
  change it.

## Consequences

A restart or a start that carries a change of rule is answered up to 35 s
later, and the agent is away for that time; a restart of every agent of a
template runs five at a time, each with its own wait. Once the rule is
applied the record is gone, so a rule set later from the agent's chat stays
until an operator chooses again.

The Ranch assistant and an agent with no creator get the rule too, where the
creator's write returns early.

A store over the file editor's limit (1 MB) is one Ranch neither reads nor
writes, the limit the creator's write already has. For such an agent the
state read and `set_agent_channels`, which reads the rule before it saves,
answer with that limit's refusal, and a recorded choice goes on waiting.

## Not decided here

Applying a rule to a running agent without a restart. Sending the runtime's
own access command to the agent would do it, and was turned down: it leaves a
command in a conversation and reads a sentence as its result. What a
conversation that is not a bot administrator's can reach inside an agent is
the runtime's own question; until it is settled, opening a bot to everyone
stays with the people who answer for the installation.

---

# An agent's creator connects its bot, and a save reaches the running agent (ADR)

**Date:** 2026-12-30
**Ticket:** RANCH-126
**Status:** accepted

## Problem

Connecting a bot was an operator's, on the routes; an agent's creator, a
User, could do it only through the assistant. A running agent wrote its own
copy of the channel file back over a token replaced, or a bot disconnected,
from a console before its restart. And a bot connected again answered the
people the one before it had let in.

## Decision

- **The read, the save and the state read are open to the agent's creator.**
  Their role list gains User, and `@ManagesAgent` lets in, among Users, only
  the creator. What they get is what the tools already gave them: no admin
  chat ids, read or set; the services decide that from the caller, so a
  route and a tool cannot differ. The rule of who the agent answers stays an
  Owner's and an Admin's, on the route and in the tool.
- **The API holds no gate by what the agent's runtime can do.** Connecting is
  open to a creator on any runtime: a bot that answers only people let in
  opens nothing. `Agent.runtimeCapabilities` is for the consoles, which
  offer the window where the runtime named `messenger_access`, and for the
  sentence the tool says about who lets people in.
- **A disconnect writes `forgetBefore`.** It is the time of the disconnect,
  beside the tombstone, and every later save of the file keeps it; the next
  disconnect replaces it. The runtime drops the people let in over that
  messenger before it. Ranch writes it whatever the runtime is, and only the
  runtime reads it: no route or tool answers it.
- **After a save the running agent is told `channels_saved`.**
  `ChannelConnectService`, which the route and the tool both call, tells the
  hub once the file is in storage, because the runtime reads at once. The
  hub sends it only to the agent's current socket, when that socket proved
  itself with the agent's own token and its runtime named
  `messenger_access`. Any other runtime takes the save at its next restart,
  as before.

- **An agent has one bot per messenger, and what is a person's own is their
  chat with it.** Whoever manages the agent connects the bot; each person
  who reaches the agent confirms one chat as theirs by its code. A bot per
  person on a shared agent is not built: the runtime finds a channel by its
  type everywhere, and it would still not be private, since an agent's
  memory, notes and secrets are shared by everyone who talks to it. A person
  who wants a bot nobody else uses has an agent of their own.

The wire of `forgetBefore` and `channels_saved` is in
`specs/055-agent-connections/contracts/runtime.md`, sections 5 and 6.

## Consequences

A save answers the same whether or not a runtime was told: the consoles
still restart the agent after one, which also applies admin chat ids and a
waiting rule, because the state read cannot know that a running agent took
the change. `forgetBefore` is not reset by a connect, so the people
let in before the last disconnect stay forgotten however often the bot is
saved afterwards.

## Not decided here

Letting a chat in has no route and no tool: a person sends the code to the
agent in its console chat, and the runtime takes it. Whether that chat is
still answered is asked of the hub on every message
(`bridle`, `messenger_message`).
