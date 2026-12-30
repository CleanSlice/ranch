# Contract: Ranch and the agent runtime

Pull requests 1 to 3 and 5 work with the runtime as it was when they were
written (0.45.0). The second half of this page is what RANCH-128 provides,
as released in runtime 0.48.0; Ranch's side of it is built in pull request 4.
Until then a 0.48.0 runtime is told nothing by the hub, asks it nothing and
is sent no `channels_saved`.

## With the runtime as it is

What Ranch relies on, read in the runtime at `15a1318`:

- The runtime reads `data/channels/telegram.json` at start and treats a file
  with `removed` as no bot. It keeps fields it does not know when it
  rewrites the file for its registry of groups. So `savedAt` and the admin
  chat ids of a disconnected bot survive. A file it does not know in that
  folder does not trouble it.
- Admin chat ids reach the runtime as the pod's environment, set when the
  pod is submitted, split on commas without trimming. They take effect at a
  start.
- The runtime builds its door on the default rule before the agent's files
  arrive, reads `strategyOverride` from `data/access.json` once they do, and
  reads it again on every check. `public` and `open` answer everyone and
  keep no record of who wrote; `approval` asks for a code.
- A running instance writes back any of its files that changed: about 30 s
  after the change, when Ranch asks it to sync, and when it shuts down. It
  does not look at what storage holds. A file it did not change since its
  last write is not written again.
- An agent reports its tool servers over the hub as `tool_state`: each
  server's id, name, state (`connected`, `retrying`, `refused`), since when,
  how many attempts and the first line of its last error. Ranch keeps the
  last report per agent in memory (specs/035). Pull request 5 reads it.
- One bot per messenger: a channel is found by its type in the gateway, the
  session key, the access store, the status file and the environment.
- A console message from a person Ranch signed in carries a token Ranch
  mints for that message. A share link's, an embed's and another agent's
  message never do. That token is how the door knows such a person today.

What Ranch therefore does:

- It writes `strategyOverride` only when a rule was chosen, and only once no
  instance of the agent is alive (the order is in [api.md](api.md)).
- It replaces the override whole and keeps `users` and anything else in the
  store.
- It reads the rule from storage for display, knowing it can be about 30 s
  behind an agent whose administrator just changed it from chat.

Known and not closed by pull requests 1 to 3:

- A running agent can write its copy of the channel file over a token
  replaced, or a bot disconnected, from a console before the restart. A
  first connection is not affected.
- A code is accepted from a bot administrator only, so an agent's creator
  who is a User cannot get into their own bot.
- What a conversation that is not a bot administrator's can reach inside an
  agent is the runtime's own question and is not settled on this page. It
  is why opening a bot to everyone stays an operator's choice.

## What RANCH-128 provides

Every frame below is honoured only on a socket that proved itself with the
agent's own token and is that agent's current socket. A socket admitted on
the shared hub key alone has no capability stored and is not answered.

### 1. Each side says what it can do

In the handshake with the hub, beside what the agent already sends:

```text
agent → hub   auth.capabilities: string[]
hub → agent   welcome { capabilities: string[] }     once the socket is admitted, on every connection
```

The runtime names its capabilities only together with the agent's own token.
It forgets what the hub said at every new connection and waits for the next
`welcome`, so the hub sends one each time; while the connection is down it
keeps what it was last told, so that an outage is not free use.

| Name | Said by | It promises |
|---|---|---|
| `messenger_access` | the runtime | sections 2 to 7, all of them |
| `messenger_message` | the hub | it answers the question of section 2 |

Ranch keeps the names it knows on the agent and drops the rest. A runtime
that sends nothing promises none of it. A runtime that was not told
`messenger_message` does not ask the question of section 2 and answers
messenger messages as 0.45.0 does: a new runtime on an older Ranch must go
on answering.

### 2. A messenger message is asked about before it is answered

Where the hub said `messenger_message`: for a message from a messenger that
passed the door, from a chat that is not a bot administrator's, before the
model is asked:

```text
agent → hub   messenger_message { channel: "telegram", from: "<the person's number>", open: boolean, by?: "<account id>" }
hub → agent   ack { admitted: true }
           or ack { admitted: false, line, ended?: true, retryAfterMs?, window? }
```

- `from` is the person who wrote: in a group, the member, not the group.
- `open` is true when the chat passed only because the agent's rule answers
  everyone, and false under every other rule.
- `by` is the account noted on the chat's record (section 3), when a person
  Ranch signed in confirmed it.
- With `by`, the hub first asks whether that account is active and reaches
  the agent. If not: `admitted: false, ended: true` with the line "Your
  access to this agent has ended." The runtime then forgets that the chat
  was let in, so its next message gets a code like a newcomer's.
- With `open: true`, the hub counts the message against the daily allowance
  of that person, the one a visitor without an account has; the key is the
  messenger's name with the person's number.
- In every case the hub then asks the agent's limits and counts the message.
- On `admitted: false` the runtime sends `line` to the person and does not
  ask the model.
- With no answer in 5 s the runtime sends "This agent cannot answer right
  now. Try again in a minute." and does not ask the model. Five seconds
  covers the runtime's reconnect to the hub.
- Not asked for: a bot administrator's chat, a newcomer refused at the door,
  a command the runtime answers without the model, a word that stops the
  running work.
- The runtime reads `admitted`, `line` and `ended` of the answer and nothing
  else. Only `admitted: true` admits. `ended` forgets the chat only when the
  question carried `by`: nobody's reach decides about a chat a bot
  administrator let in.
- `channel` is the runtime's own name of the messenger. Every channel but
  the console's is asked about.
- A scheduled job addressed to a chat that is let in arrives as the same
  question and is answered the same way: it costs the same turn, so it
  counts against the same limits, and a chat whose account lost the agent
  gets no scheduled answer either. The hub cannot tell the two apart and
  does not need to.

### 3. A person Ranch signed in confirms their own chat

Today a code is accepted from a bot administrator only. Added:

- **Who.** The sender of a console message that passed the door as a person
  Ranch signed in: the message carries the token of such a person. A
  message's `user.id` alone is not proof, since an embed's token carries one
  too. The account noted is the `user.id` of the message that carries the
  token.
- **Where.** Only where the hub said `messenger_message`. The question of
  section 2 is what takes a confirmed chat out again once its account loses
  the agent; on a hub that is never asked the chat would stay for good, so
  there a code stays a bot administrator's and the newcomer is told so
  (section 7).
- **Which codes.** Only a code that was given to a private chat on a
  messenger. A code given to a group, or to a visitor of a share link or of
  an embed, stays a bot administrator's to accept. The runtime knows a
  private chat from a group on Telegram only; a chat on any other messenger
  is an administrator's to let in.
- **What.** The whole message, trimmed and upper-cased, is six characters of
  the alphabet codes are made of (`0-9`, `A-F`), and it equals such a code.
  It is looked at before commands. A message that equals no code is an
  ordinary message and goes on as any other: nothing a person writes is
  swallowed because it looks like a code.
- **A match** lets that chat in as the sender's own, and the model is not
  asked. The chat's record keeps the messenger it wrote from, noted when the
  code was given, the account behind the sender's token (`by`) and the time.
  The person is told in that messenger: "You have been let in. Write your
  message." The sender is answered in the console: "Done. That chat can
  write to this agent now."
- **One chat per account.** An account has one confirmed chat per agent and
  messenger. Confirming another takes the first one out: its next message
  gets a code.
- **A cap.** After five six-character messages from one sender in ten
  minutes that equalled no code, the runtime stops looking codes up for that
  sender until the ten minutes are over. A mistyped code is one or two
  tries; ten minutes is long enough to make guessing useless and short
  enough that a person who mistyped keeps going. The count is kept in the
  running agent's memory, per account, and starts again at a restart.
- **A day.** A code works for 24 hours from when it was given, long enough
  to get from a phone to a computer and not long enough to lie about. After
  that the chat's next message gets a new one. No two waiting chats hold the
  same code. The day holds for a bot administrator's acceptance too. A code
  an older runtime gave notes no time: it waits for an administrator as it
  did, until its chat writes again and is given a new one.
- A bot administrator's own chat is given no code and asked for none: a chat
  listed in admin chat ids passes the door under every rule, as it does in
  0.45.0. Nothing in this section changes that.
- A bot administrator's acceptance stays as it is: a code anywhere in their
  message, any waiting chat. It notes the messenger and the time, and no
  account, so nobody's reach decides about the people an administrator let
  in. The person is told in their own messenger, whether the code came as a
  message or through the agent's own tool.
- The chat that was confirmed stays a visitor at the door and to Ranch's
  tools. It does not become the person.

### 4. A chat that is not let in gets its code and nothing else

Under every rule that refuses a chat, the door comes before commands: a chat
that is not let in is answered with its code on any message, the start
command included, and no command reaches the model for it. Under a rule that
gives no code it is told only that the bot answers people it has let in. A
scheduled job addressed to a chat that is not let in does not run and is
given no code: nobody wrote.

### 5. A disconnect forgets the people let in over that messenger

The channel file carries `forgetBefore`, a time Ranch writes at a disconnect
and keeps through the next connect. At start, and when told that channels
were saved, the runtime drops the people whose record notes that messenger
and who were let in before that time. People with no note stay, and so does
a chat that still waits with a code.

`forgetBefore` is a time as Ranch writes its times, an ISO string; a number
is read as milliseconds. The runtime only reads it and keeps it through its
own rewrites of the file, the agent's own removal of the bot included. A
value that is no time, or a time still to come, is applied once: the store
notes it under `forgetBeforeApplied`, which Ranch keeps like anything else
there.

### 6. Channels saved

```text
hub → agent   channels_saved {}
```

The running agent reads its channel folder from storage again and takes
what it holds: a replaced token starts the new bot, a removed bot stops, a
bot connected for the first time starts, all with no restart, and section 5
is applied. It closes the race named above. Ranch sends it after a save from
a console to an agent whose runtime named the capability, once the file is
in storage: the runtime reads at once.

### 7. Words

| Where | Today | Becomes |
|---|---|---|
| A newcomer in a private chat | "Access denied. Send this code to the bot owner…"; on the start command, a sentence that is not English | "This bot answers only people it has let in. Your code: {code}. If you use this agent in Ranch, send the code to it in its chat there. If not, give it to the bot's administrator." |
| A newcomer that is a group | the same as a person | "This bot answers only chats it has let in. A group is let in by the bot's administrator. Code: {code}" |
| A newcomer whose code only an administrator takes: an embed's visitor, a chat on another messenger, and a private chat where the hub does not answer section 2 | the same as a person | "This bot answers only people it has let in. Your code: {code}. Give it to the bot's administrator." |
| A newcomer under a rule that gives no code | the words for a code, with none to show | "This bot answers only people it has let in." |
| The hub did not answer in 5 s | nothing | "This agent cannot answer right now. Try again in a minute." |
| The start command, for someone who is answered | a fixed sentence that is not English | "Hi. Write a message to begin; /help lists the commands." |
| Let in | sent on the channel the administrator wrote on; not sent at all through the agent's tool | section 3 |
| Access ended | nothing | the hub's `line` of section 2, sent as received |

## What Ranch builds for it

| Section | Ranch's half | Pull request |
|---|---|---|
| 1 | read `auth.capabilities` when an agent connects with its own token, keep the known name in `Agent.runtimeCapabilities`; emit `welcome { capabilities: ["messenger_message"] }` to that socket | 4 |
| 2 | answer `messenger_message`: the reach of `by`, the person's allowance under an open rule, the agent's limits, the count | 4 |
| 3 | nothing: the code travels as an ordinary console message, and the console shows the runtime's answer as it shows any | none |
| 4 | nothing | none |
| 5 | write `forgetBefore` at a disconnect | 4 |
| 6 | send `channels_saved` after a save | 4 |

## What changes for an agent when its runtime gets RANCH-128

For the runtime's release notes; none of it is behind a switch.

- Under a rule that asks for a code, a person signed in to a console who
  reaches the agent can confirm one private chat as their own, where the hub
  answers the question of section 2. Until then only a bot administrator
  let anyone in.
- A chat that is not let in gets its code and no command is answered for it.
  The door's sentences are new and in English; a code works for a day; a log
  line holds no code.
- A scheduled job addressed to a chat that is not let in is given no code.
- Where the hub answers the question of section 2: a bot that answers
  everyone gives each person the installation's daily allowance of a
  visitor, 30 messages by default, and its messages count against the
  agent's limits. An operator who runs such a bot checks that allowance
  before the upgrade. A hub that does not answer for 5 s means the message
  is not answered.
- A person is told they were let in on their own messenger.

## Not this contract's

- What a conversation or a turn that is not a bot administrator's can reach
  inside an agent. It is the runtime's own work and is filed apart; until it
  is settled, only an operator opens a bot to everyone.
- Letting somebody else's chat in on one's own word, and more than one chat
  per account.
- More than one bot of a messenger per agent. The runtime finds a channel by
  its type everywhere; a bot per person would also share the agent's memory,
  notes and secrets with every other, and one person's chat has the same
  number with each bot.
- Filed apart: RANCH-131 (admin chat ids in the memory file, in the log and
  in the runtime's own list of channels) and RANCH-138 (other gaps at the
  runtime's door).
