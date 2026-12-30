# Feature Specification: Agent connections

**Feature Branch**: `feat/RANCH-126-connections`

**Created**: 2026-12-28

**Status**: Draft

**Input**: User description: "давай импрувнем наши Channels в админке. Вот референс как удобно это сделано у других. И здесь разные опции коннекта. Можем так же провести интеграцию со всеми? Или слишком много данных придется получать? Суть в том чтобы создать это для пользователя в app и админке, в админке можно оставить все текущие поля, а вот для юзера минимум, чтобы у него не возникало сложностей. После создания своего агента отдельным степом или где-то доп функция connects в действиях агентов, только я думаю что Ranch нельзя будет привязывать. То же самое касается и Tools, думаю это отдельная таска, так как сейчас это работает через заполнение Secrets. Это стоит одной кнопкой Connections сделать которая будет открывать модалку с табами Channels/Tools." Reference: screenshots of another product's flow: a list of integrations, each with a plus; a dialog with a short guide, a link to the provider, one required field, Back and a Connect button.

Task: [RANCH-126](https://tasks.dreamvention.com/dreamvention/browse/RANCH-126/), admin and app.
Depends on: RANCH-128 (the agent runtime, for User Stories 5 to 7), specs/049 (the screen of a new agent that is ready), specs/037 (how a restart is followed), specs/054-orbit-layout (the configuration column of the user console and its Tool servers block), specs/035 (the state an agent reports about its tool servers).
Follow-ups: RANCH-127 (the Tools tab), RANCH-129 (Slack), RANCH-130 (Discord).

## Context

Connecting an agent to a messenger is an operator's form today. It sits in the
admin console, offers Telegram, and asks for a bot token, a bot name and admin
chat ids, with a hint that the token is from BotFather and nothing more. The
user console has no screen for it.

The request is one **Connections** button on an agent, in both consoles, that
opens a window with two tabs, Channels and Tools. Picking a messenger opens a
short guided dialog. Operators keep what they have; a User is asked for the
minimum. This spec covers the window and its Channels tab. The Tools tab is a
task of its own. One thing about tools is here: the user console already
draws a Tool servers block on an agent and leaves it empty, and this spec
fills it.

### Words

- **Operator**: the Owner or an Admin. **User**: an account with the role
  User.
- **Whoever manages the agent**: an operator who reaches it, or the User who
  created it and still reaches it. The rule restart and Personality follow.
- **Whoever reaches the agent**: an account Ranch lets open the agent and
  talk to it. Wider than whoever manages it: by default every account
  reaches every agent.
- **Bot administrator**: whom the agent obeys in a messenger, with every tool
  it has. Today that is a chat listed in admin chat ids, or an operator
  writing in a console. The User who created an agent is not one.
- **Connections**: the screen this spec adds. **Channels**: its first tab,
  the messengers. **A connection**: one messenger connected to one agent.
- **Who the agent answers**: the agent's rule for people Ranch did not sign
  in. **Everyone**: whoever writes is answered. **Only people let in**: a
  stranger gets a code and waits to be let in.
- **Let in**: allow a chat to talk to the agent through its bot. It is not
  sharing the agent, and it gives no power over it.
- **Confirm**: a person signed in to a console sends the code their own chat
  was given to the agent, in the agent's console chat. That lets the chat
  in.
- **Tool server**: a server an agent takes its tools from. The agent reports
  each one's state: connected, retrying or refused.

### What exists today

Read from `main` at `966c2d05` (v0.3.217) and from the agent runtime at
`15a1318`. The part about who a bot answers was also run: the runtime's own
tests, and probes of its real door code set up the way Ranch deploys an agent.

- **Admin console.** One form in the agent's Channels section
  (`admin/slices/agent/agentChannel/components/agentChannel/Provider.vue`).
  Telegram is the only type. A saved change reaches the agent on its next
  restart. The status badge is read once, when the section opens.
- **API.** Two routes, read and replace-all, for operators only
  (`api/src/slices/agent/agentChannel/agentChannel.controller.ts`). Through
  the assistant, an agent's creator can already save a bot token, and admin
  chat ids with it: the tool is wider than the route. Nothing checks a token
  with the provider; the API never talks to Telegram at all.
- **Status.** The runtime writes "connected" when a channel starts, and
  Telegram's start cannot fail on a bad token. So the badge says Connected for
  a token Telegram refuses, and it is never updated afterwards.
- **Runtime.** Telegram works. A Slack adapter is in the tree but is a draft
  (see the table). There is no Discord or Teams adapter, and no channel
  receives incoming calls: every channel dials out. A change written from
  outside is picked up only at start; a change the agent makes through its own
  chat tool applies at once, with the token checked first. An agent runs one
  bot per messenger: everything in the runtime finds a channel by its type.
- **Who an agent answers.** People signed in to a console are let in without
  a code: the agent's creator since RANCH-68, anyone Ranch lets reach the
  agent since RANCH-88. Those fixes cover the console only. In a messenger the
  runtime's door goes by the chat's number and nothing else, and what happens
  there is decided by a rule the agent keeps in its own files:
  - **only people let in**, the default: a stranger gets a code and is told to
    send it to the bot's owner (in a sentence that is not English on the
    first message Telegram sends), and only a bot administrator can accept
    it;
  - **everyone**: whoever writes is answered, and the tools reserved for a bot
    administrator stay closed.

  Only a bot administrator can change the rule, from the agent's chat. Ranch
  never sets it, and the setting of that name in an agent's configuration file
  does nothing on an agent Ranch runs. An agent a User creates starts on the
  default, and the User cannot change it. So a bot that a User connects
  answers nobody in the messenger, the User included, until an operator
  switches the agent or accepts the User's code. The rule is the agent's, not
  the bot's: an embed's visitors are put to it as well. A share link's
  visitors are never asked for a code (RANCH-148; an agent on a runtime
  older than 0.46.0 still asks): under "everyone" they are answered as
  everyone else is, under any other rule as guests with fewer tools.
- **Letting people in.** A code is six characters and never expires. The
  notice "access granted" is sent over the channel the administrator wrote
  on, so it is lost when the code is accepted from a console chat; accepted
  through the agent's own tool, no notice is sent at all. Nothing notes who
  accepted a code or which messenger the person wrote from. Nothing lists or
  removes a person once let in: the people are kept apart from the
  connection and survive its removal. Some of the bot's commands are
  answered before the door.
- **Several people, one agent.** An account reaches every agent unless its
  access lists say otherwise, so one agent is used by many people by default.
  An agent a User creates is theirs to manage, and operators manage it too.
  A connection is the agent's: one file, one token, one rule, one restart.
  People who talk to one agent have separate conversations and share its
  memory, its notes and its secrets. Operators read every conversation of an
  agent they reach, a messenger's included, and so can its creator, through
  the assistant. Any account that reaches an agent can make, read and revoke
  its share link.
- **The agent's store of who is let in** (`data/access.json`). No file route
  admits a User: the Files screen is an operator's. An agent's creator
  reaches the file only through the assistant's file tools, where it can be
  read and rewritten today, the rule and the people let in with it.
- **Tool servers.** An agent reports each tool server it was given and its
  state (specs/035). The read is an operator's. The same record already
  reaches an agent's creator through the assistant, with each server's last
  error, which can hold an address. The user console asks for it on an agent
  its viewer manages, is refused, and draws an empty block.
- **User console.** No channel screen. An agent's page is the Orbit layout
  (RANCH-137): a column with the agent's configuration, made of titled
  blocks (Personality, Tool servers, About), and a full-screen panel on a
  phone. An agent's menu is a context menu on its node in the full Orbit.
  Six managed routes are open to an agent's creator: restart, stop, start,
  delete, and reading and saving its Personality.

### What each messenger needs

| Messenger | What a person supplies | The runtime today | In this spec |
|---|---|---|---|
| Telegram | One bot token | Works | Yes |
| Slack | Two tokens, after creating an app; a prepared link can fill in the app's settings. The reference's single field (an app configuration token) still needs a sign-in on the platform's side afterwards | A draft: it does not reconnect, takes the bot's own messages as questions, answers privately instead of where it was asked, and has no tests | No: RANCH-129 |
| Discord | One bot token, one switch in the developer portal, and an invite link we can build | No adapter | No: RANCH-130 |
| Microsoft Teams | An app id, a secret and a tenant; a bot resource in Azure; an app package a tenant's administrator uploads; a public address for incoming messages | Nothing, and no incoming address to receive on | Parked: it needs a public receiver on the platform |

The answer to "is it too much data": no. Telegram and Discord are one field,
Slack is two. What limits the list is the runtime, where only Telegram is
ready.

### Decisions taken in this spec

Rows 1 to 14 were agreed on 2026-12-28. On 2026-12-29 the product owner
withdrew the default of row 5 and asked for what rows 15, 18 and 19 say.
The rest of rows 5 and 15, and rows 16 and 17, were this spec's own answers
to those remarks; the product owner agreed to all four the same day. Rows 1
and 12 were laid out again on the Orbit layout, which reached `main` in
between.

| # | Question | Decision | Why |
|---|---|---|---|
| 1 | A button and a modal, in both consoles | User console: a Connections block in the agent's configuration opens a modal window. Admin console: Connections is the agent's settings section where Channels was, and the messenger's dialog is the modal. The content is the same in both | The admin agent page is built of sections with an address and a count each; old links to Channels keep working |
| 2 | Tabs Channels and Tools | A tab bar with one tab, Channels, now. RANCH-127 adds Tools | The asked-for shape and word are there; a tab that leads nowhere is not |
| 3 | The bot name field | Read from Telegram at every check and shown; no longer typed | A typed name that differs from the bot breaks every link built from it |
| 4 | Admin chat ids | Stay, in the admin console only, entered as chips. A caller who is not an operator can neither set them nor read them from the agent's connections, through the assistant either. Values already stored stay | They make a chat a bot administrator; that power is an operator's to give. The assistant's tool hands it to an agent's creator today |
| 5 | Who the bot answers | The screen shows it. An operator chooses between **everyone who writes** and **only people let in**, and Ranch applies the choice with the restart. Connecting a bot changes nothing about it, in either console: a new agent answers only people let in. A User does not open a bot to everyone in this feature | Until now the rule was a command in the agent's chat that no console showed. As a default, "everyone" would open a User's agent to whoever finds the bot. What a stranger's conversation can reach inside an agent is the runtime's to settle first, so opening a bot stays with operators until it is. For now the point of a User's bot is to have one of their own, not to hand it out to everyone |
| 6 | What a bot that answers everyone costs | A message through a messenger is asked about before it is answered: it counts against the agent's limits, and under "everyone" against a daily allowance of the person who wrote | Limits refuse console traffic only. A bot that answers everyone would let any outsider spend the installation's model key |
| 7 | Which messengers | Telegram. The screen is a list, so the next one is a row and a dialog | Only Telegram works end to end today |
| 8 | Messengers that are not ready | Not listed | A row that cannot be used is a promise in a public product |
| 9 | What a User is asked | The bot token, nothing else | Everything else is read from Telegram or is an operator's |
| 10 | Who may connect | Whoever manages the agent | The rule restart and Personality already follow |
| 11 | The Ranch assistant | Not offered in the user console to anyone; in the admin console it stays the Owner's | Asked for. It is the installation's own assistant, not a person's agent |
| 12 | Where a User finds it | A Connections block in the agent's configuration, above Tool servers; the agent's context menu; and an offer on the screen of a new agent that is ready | An action on the agent and a step after creating it were asked for as alternatives, and the first is needed anyway to change a connection later. Since RANCH-137 the configuration is a column of titled blocks and the menu is behind a right click |
| 13 | Applying a change | By console. The user console applies a change itself, after saying the agent will be away for a moment. The admin console shows that a change waits for a restart, and the operator chooses when | A User should not have to know what a restart is; an operator may be mid-conversation with a customer |
| 14 | The word "connections" | An agent has Connections. A person's own list of tools that reach Ranch is called clients wherever a person reads it | Two lists called connections would sit in the same console. The profile already says clients; the page behind it still says "Your connections" and is reworded with this feature |
| 15 | How a person gets in under "only people let in" | They write to the bot and get a code. Signed in to Ranch, they send that code to the agent in its console chat, and their chat is let in. A bot administrator lets in anybody, as before. There is no field for a code on the screen. Anyone who reaches the agent can confirm, not only its creator, and one chat each: a second takes the place of the first | Asked for on 2026-12-29, for the person who connected the bot. It needs no route in Ranch: the runtime gave the code and gets it back from a person Ranch signed in. Letting everyone who reaches the agent confirm is what lets each person on a shared agent connect for themselves; one chat each keeps it to the person, not to whoever they bring |
| 16 | How long a chat stays let in | While the account that confirmed it reaches the agent, and until the bot is disconnected. After either, the chat gets a new code | Otherwise a person taken off an agent keeps it in Telegram |
| 17 | Several people on one agent | One bot per agent, connected by whoever manages it; agreed in place of the connection per person first wished for. Each person confirms their own chat. A person who reaches the agent and does not manage it is shown nothing of its connection. A bot of one's own per person on a shared agent is not built | The runtime finds a channel by its type everywhere, so a second bot is a large rewrite of it. It would still not be private: the agent's memory, notes and secrets are shared by everyone who talks to it, whoever manages the agent can read its conversations, and one person's chat has the same number with every bot. What is a person's own in Telegram is their chat with the bot. A person who wants a bot of their own has an agent of their own |
| 18 | The agent's store of who is let in, as a file | Operators keep it in Files as today. A caller who is not an operator cannot list, read, change or delete it through the assistant. An import never writes or removes it, an operator's import included. While the agent runs, saving or deleting it is refused for everyone: stop the agent, edit, start | Asked for on 2026-12-29: the Owner must not lose the file. No file route admits a User; the assistant's file tools are Ranch's only door to it for anyone else, and an agent's creator can rewrite the rule and who is let in through them today. An import that replaces everything removes the file today, and an agent's creator can import. A running agent writes its own copy over an edit, so an edit made then is lost without a word; blocking it was asked for on 2026-12-29 |
| 19 | Tool servers in the user console | The block the layout already has is filled for whoever manages the agent: each server's name and state. A server's last error stays with operators | Asked for on 2026-12-29. specs/054-orbit-layout left the block empty until this work. An error line can hold an internal address |

## Clarifications

### Session 2026-12-28

- Q: How are admin chat ids entered under Advanced? → A: As chips. When the
  operator types a comma, the id typed so far turns into a chip with a cross
  that removes it (FR-007).
- Q: Does a bot a User connects really answer nobody? We fixed agents asking
  for a code. → A: Checked again, by running the runtime's door. The fixes
  let in people signed in to a console; a messenger is still asked. An agent
  switched to "everyone" answers without a code. So the answer is a rule
  Ranch can set, not a missing feature of the runtime (decision 5).
- Q: The other decisions? → A: Agreed.
- Q: Who does a bot answer by default when a User connects it? → A: Everyone
  who writes. Withdrawn the next day, below.

### Session 2026-12-29

What the product owner said, and what this spec does with it.

- **Said**: a bot connected in the user console should not answer everyone
  by default; the person confirms who they are by sending the bot's code to
  their agent in the console chat. **Done** as said (decisions 5 and 15,
  FR-023, FR-026). **Proposed on top, and agreed the same day**: everyone who reaches
  the agent may confirm, one chat each (decision 15); a chat stays let in
  while its account reaches the agent (decision 16); and a User neither opens
  a bot to everyone nor lets in a person who has no Ranch account: an
  operator does (decision 5). In the product owner's words, for now the
  idea is to own one's bot, not to hand it out to everyone.
- **Said**: when several people use one agent, each should connect for
  themselves and not see where somebody else connected it, if that is
  possible. **Proposed, and agreed the same day**: not a bot per person. One bot per
  agent; each person confirms their own chat; a person who does not manage
  the agent is shown nothing of its connection (decision 17). Whoever
  manages the agent can read its conversations, so they can see who writes
  to its bot.
- **Said**: the Owner at least should not lose the agent's store of who is
  let in as a file. **Done**: operators keep it. One thing changes for them
  too: an import no longer writes or removes that file (decision 18).
  **Said next**: saving into an agent that is still running can be blocked.
  **Done** for this file: while the agent runs, saving or deleting it is
  refused (FR-038).
- **Said**: show the connection of tool servers in the user console's Tool
  servers block. **Done** in this plan, as a pull request of its own (User
  Story 8).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An operator connects an agent to Telegram by following the dialog (Priority: P1)

An operator opens an agent in the admin console and goes to **Connections**,
which is where Channels was. Under the Channels tab is a list of messengers.
Telegram has a plus. They press it and get a dialog that says in three short
steps where a bot token comes from, with a link that opens BotFather. They
paste the token and press **Connect Telegram**. The row now shows the bot by
its username and says it waits for a restart, with the restart one click away.
Admin chat ids are under **Advanced**, as before, now as chips.

**Why this priority**: It is the request, and it needs nothing outside this
repository.

**Independent Test**: On a local installation, connect a test bot to an agent
from the admin console without reading any documentation. After the restart
the row says "Connected as" with the bot's username and says who the bot
answers.

**Acceptance Scenarios**:

1. **Given** an agent with no connections, **When** an operator opens
   Connections, **Then** they see the Channels tab and Telegram with a plus,
   and no separate empty state or Add button.
2. **Given** the Telegram dialog, **When** the operator reads it, **Then** it
   names three steps to get a token, links to BotFather, has Back and Connect
   Telegram, and the only required field is the token.
3. **Given** a valid token, **When** the operator connects, **Then** the row
   shows the bot's username as Telegram reports it.
4. **Given** a connection saved while the agent runs, **When** the operator
   looks at its row, **Then** it says the connection waits for a restart and
   offers the restart.
5. **Given** a connected agent, **When** the operator opens the connection to
   edit it, **Then** the token field is empty, says a token is stored, and
   leaving it empty keeps the stored token.
6. **Given** a connected agent, **When** the operator disconnects it,
   **Then** they are asked to confirm, and after the restart the bot answers
   nobody.
7. **Given** a link to the old Channels section, **When** it is opened,
   **Then** it lands on Connections.
8. **Given** Advanced is open, **When** the operator types a chat id and a
   comma, **Then** the id becomes a chip with a cross, and the cross removes
   it. A pasted list becomes one chip per id.
9. **Given** an agent whose admin chat ids were saved before this feature,
   **When** the operator opens Advanced, **Then** each id is a chip, and
   saving without touching them stores the list as it was.

---

### User Story 2 - A token Telegram does not accept is refused before it is saved (Priority: P1)

Whoever connects a bot, from either console or through the assistant, gets an
answer about the token at once. A mistyped or revoked token is refused with a
sentence that says so. A token that cannot be checked because Telegram cannot
be reached is refused with a different sentence. Nothing is saved in either
case, and the agent keeps what it had.

**Why this priority**: Today a wrong token is saved, the agent is restarted,
and the status says Connected. Every guided step built on top of that would
lie.

**Independent Test**: Save a mistyped token, a revoked token and a valid one
through the route and through the assistant's tool. Only the valid one is
stored; the other two leave the stored connection untouched.

**Acceptance Scenarios**:

1. **Given** a token Telegram refuses, **When** it is submitted, **Then** the
   answer says Telegram does not accept it, and nothing changes for the agent.
2. **Given** Telegram cannot be reached, **When** a token is submitted,
   **Then** the answer says the token could not be checked and to try again,
   and nothing changes.
3. **Given** a stored token Telegram has since revoked, **When** Connections
   is opened, **Then** the row says Telegram refuses the token, not Connected.
4. **Given** a text that does not have the shape of a bot token, **When** it
   is typed, **Then** the dialog says so before anything is sent, and the
   server refuses it without calling Telegram.

---

### User Story 3 - What is an operator's stays with operators (Priority: P1)

A User asks the assistant to connect their agent to a bot and to make their
own Telegram account its administrator. The token is saved; the administrator
is not, and the assistant says that this part is an operator's. When the same
User asks which channels the agent has, the answer names the bot and no chat
ids. When they ask the assistant to open or change the file in which the
agent keeps who it has let in, they are refused. An operator still opens that
file in Files.

**Why this priority**: The assistant's tools give both to an agent's creator
today. It has to close before the routes open to creators, not after.

**Independent Test**: As a User whose assistant offers the channel and file
tools, on an agent they created: connect with admin chat ids in the request,
then read the channels; ask for the store of who is let in. The connection is
stored without the ids, the read shows none, and the file is refused. An
operator's admin chat ids, set before, are unchanged, and an operator reads
the file in the admin console as before and saves it with the agent
stopped.

**Acceptance Scenarios**:

1. **Given** an agent with no connection, **When** a User connects it and the
   request carries admin chat ids, **Then** the connection is saved with
   none.
2. **Given** an agent whose operator set admin chat ids, **When** a User
   replaces the token, disconnects, or disconnects and connects again,
   **Then** the admin chat ids are what the operator set.
3. **Given** the same agent, **When** a User reads its connections, by route
   or through the assistant, or asks the assistant for the agent's
   environment, **Then** the answer holds no admin chat ids.
4. **Given** a person who manages an agent only through an ability ticked for
   them in the assistant setting, **When** they ask for its connections,
   **Then** they are refused, the read included.
5. **Given** the agent's store of who is let in, **When** a caller who is not
   an operator asks the assistant to list, read, change, delete or import it,
   **Then** the file is not listed and each of the others is refused.
6. **Given** the same file and a stopped agent, **When** an operator opens
   the agent's Files, **Then** it is listed, opens and can be saved, as
   today.
7. **Given** the same file and an agent that is not stopped (starting,
   running, unreachable or failed), **When** an operator saves or deletes
   it, in Files or through the assistant, **Then** they are refused and told
   to stop the agent first.

---

### User Story 4 - An operator sees and chooses who the bot answers (Priority: P1)

A connected row says who the bot answers: **Everyone who writes**, or **Only
people let in**. The operator switches it and restarts. Under "Everyone" a
stranger who writes to the bot gets an answer. Under "Only people let in" the
stranger gets a code, and the row says how a person gets in. Until now this
was a command typed into the agent's chat, which nobody could see from a
console.

**Why this priority**: It is what decides whether a connected bot is of any
use, it needs nothing outside this repository, and the user console's half
stands on it.

**Independent Test**: On a local installation, connect a test bot, set
"Everyone", restart, and write to the bot from an account nobody let in: the
agent answers. Set "Only people let in", restart, write from a third account:
it gets a code.

**Acceptance Scenarios**:

1. **Given** a connected agent, **When** the operator opens Connections,
   **Then** the row says in plain words who the bot answers now.
2. **Given** "Only people let in", **When** the operator chooses "Everyone"
   and the agent restarts, **Then** a person nobody let in is answered, and
   gets none of the tools reserved for a bot administrator.
3. **Given** "Everyone", **When** the operator chooses "Only people let in"
   and the agent restarts, **Then** a person who was let in by a code before
   is still answered, and anyone else gets a code, including people the bot
   answered while it answered everyone.
4. **Given** an agent that is public or has a share link, **When** the
   operator chooses "Only people let in", **Then** the screen says first that
   its embed's visitors will be asked for a code too, and that its share
   link's visitors are still answered, as guests with fewer tools.
5. **Given** an agent whose rule was set from its chat to something else (a
   fixed list of people), **When** the operator opens Connections, **Then**
   the row says so and leaves it alone until the operator chooses one of the
   two.
6. **Given** an operator connecting a bot, **When** they do not touch the
   choice, **Then** the agent's rule is what it was before.
7. **Given** "Only people let in", **When** the operator reads the row,
   **Then** it says that a person gets in by a code sent to the agent in its
   chat.
8. **Given** a caller who is not an operator, **When** they try to change the
   rule, by route or through the assistant, **Then** they are refused.

---

### User Story 5 - A User connects their own agent to Telegram and confirms it is them (Priority: P2)

A User opens an agent they created. Its configuration has a **Connections**
block, and the block's button opens a window with the same tab and the same
list. The Telegram dialog has the same three steps and one field, and says
the agent will be away for a moment. They paste the token and press **Connect
Telegram**. The window shows the agent taking the change, then that it is
connected as their bot, and one more step: write to the bot, and send the
code it answers with to the agent, here in its chat. They open the bot, press
Start and get a code. They send the code to their agent in the console. The
bot tells them they can write now, and from then on it answers them. Anyone
else who finds the bot gets a code of their own and no answer. The User is
never asked to restart anything.

**Why this priority**: It is the second half of the request. It waits for
RANCH-128, which lets the runtime take a code from a person Ranch signed in.

**Independent Test**: As a User with one agent on a runtime that has
RANCH-128, connect a test bot from the user console, write to it, send its
code to the agent in the console chat, and write to the bot again. The agent
answers. A second Telegram account that writes to the bot gets a code and no
answer.

**Acceptance Scenarios**:

1. **Given** an agent the User created, **When** they open its
   configuration, **Then** it has a Connections block whose button opens the
   window, and the agent's context menu has Connections too.
2. **Given** an agent the User reaches and does not manage, **When** they
   open its configuration, **Then** there is no Connections block, and the
   routes answer as for any agent they cannot manage.
3. **Given** the Ranch assistant, **When** anyone opens its configuration in
   the user console, **Then** Connections is not there.
4. **Given** a valid token, **When** the User connects, **Then** the window
   shows progress while the agent takes the change and ends on the bot's
   username and the step that says how to confirm, with no restart button.
5. **Given** that connection, **When** the User writes to the bot in
   Telegram, **Then** the bot answers with a code and says to send it to the
   agent in Ranch.
6. **Given** that code, **When** the User sends it, alone, as a message to
   the agent in the console, **Then** the console chat says the chat was let
   in, the bot says so in Telegram, and the agent answers their next message
   there. The model was not asked about the code.
7. **Given** six characters that are no waiting chat's code, **When** they
   are sent the same way, **Then** nobody is let in and the message is an
   ordinary one to the agent.
8. **Given** a stopped agent, **When** the User connects, **Then** the window
   says the connection is saved and will work when the agent is started.
9. **Given** a connected agent, **When** the User disconnects it, **Then**
   they are asked to confirm, the change applies itself, the bot answers
   nobody, and everyone let in over it is forgotten (all but a chat let
   in on a runtime older than 0.48.0, whose record notes no messenger: it
   stays until an operator takes it out of `data/access.json`).
10. **Given** an agent whose runtime cannot take a code from a person Ranch
    signed in, **When** the User opens its configuration, **Then** connecting
    is not offered. If the agent already has a bot, the block is there to
    show it and to disconnect it.
11. **Given** an operator signed in to the user console, **When** they use
    Connections there, **Then** it behaves exactly as for a User: one field,
    admin chat ids untouched, the change applies itself.
12. **Given** a phone, 390 px wide, **When** the User goes through the
    dialog, **Then** every step fits without sideways scrolling and the
    Connect button stays reachable.
13. **Given** a connected agent, **When** the User looks at who the bot
    answers, **Then** they read the rule and how a person gets in, and have
    no way to change the rule.
14. **Given** a chat an operator listed in the agent's admin chat ids,
    **When** its person writes to the bot under "only people let in",
    **Then** the bot answers at once and gives no code: a bot administrator
    passes the door under every rule. The window's step says what to do
    when the bot answers instead of giving a code.

---

### User Story 6 - Other people on the agent confirm themselves, and get out (Priority: P3)

The agent is used by more than its creator. A colleague who reaches it in
Ranch writes to the bot, gets a code, and sends it to the agent in their own
console chat: their chat is let in. Nobody else is asked, and a person who
does not manage the agent is shown nothing about it. If the colleague later
confirms another chat, the first one is out. When they are taken off the
agent, the bot stops answering their chat. A person with no Ranch account,
and a group, are let in by a bot administrator, as before.

**Why this priority**: The creator is already in with User Story 5. This is
the same step taken by other people, and the way out.

**Independent Test**: On a runtime that has RANCH-128, take two Ranch
accounts that reach one agent. Each confirms their own chat from their own
console chat, and both are answered. The second account confirms another
chat: its first chat gets a code again. Take the second account off the
agent: its chat is told access has ended. Disconnect and connect again:
everyone gets a new code.

**Acceptance Scenarios**:

1. **Given** a person who reaches the agent and did not create it, **When**
   they send their chat's code to the agent in the console, **Then** their
   chat is let in.
2. **Given** an account that confirmed a chat, **When** it confirms another,
   **Then** the first chat's next message gets a code.
3. **Given** a visitor of the agent's share link or of its embed, **When**
   they send a code in that conversation, **Then** nobody is let in.
4. **Given** a code that was given to a group or to a visitor of an embed
   (a share link's visitor is given none since RANCH-148), **When** a
   signed-in person who is not a bot administrator sends it, **Then** nobody
   is let in.
5. **Given** a chat let in by an account, **When** that account no longer
   reaches the agent, **Then** the chat's next message is not answered and
   the bot says access has ended; the message after that gets a code.
6. **Given** a person let in, **When** they ask the agent for something only
   a bot administrator may have, **Then** they are refused as any ordinary
   person is.
7. **Given** people let in over a bot, **When** the bot is disconnected,
   **Then** none of them is let in any more, with this bot or the next. A
   chat let in before the runtime noted its messenger (older than 0.48.0)
   is the exception: an operator takes it out of `data/access.json`.
8. **Given** a group the bot was added to, **When** somebody mentions the bot
   there, **Then** the group gets a code and is told that a group is let in
   by the bot's administrator.
9. **Given** a sender who keeps sending codes that match nobody, **When**
   they pass the cap, **Then** codes are not looked up for them for a while.
10. **Given** a person who reaches the agent and does not manage it, **When**
    they look at the agent in a console or ask the assistant about it,
    **Then** they are shown nothing of its connection or of who confirmed a
    chat.

---

### User Story 7 - A new agent offers to be connected (Priority: P3)

A User creates an agent and watches it start. When it is ready, the screen
that offers **Open chat** also offers **Connect a messenger**. Pressing it
opens the Connections window on that agent. Ignoring it changes nothing: the
block stays in the agent's configuration.

**Why this priority**: It was asked for as one of two entry points. The block
already makes the feature reachable.

**Independent Test**: Create an agent as a User; when it is ready, press
Connect a messenger and land in the Connections window of that agent.

**Acceptance Scenarios**:

1. **Given** a new agent that has just become ready, **When** the User looks
   at the screen, **Then** Connect a messenger is offered next to Open chat,
   and Open chat stays the main action.
2. **Given** a launch that failed or stalled, **When** the User looks at the
   screen, **Then** Connect a messenger is not offered.
3. **Given** an agent on which connecting is not offered (User Story 5,
   scenario 10), **When** it becomes ready, **Then** Connect a messenger is
   not offered either.

---

### User Story 8 - An agent's tool servers show in the user console (Priority: P2)

A User opens an agent they created. In its configuration, the **Tool
servers** block lists each server the agent takes tools from with its state:
connected, retrying or refused, and says how many of them answer. Until now
the block said there was nothing to show, because the state was an operator's
read.

**Why this priority**: Asked for on 2026-12-29. The block is already on
screen and empty. It needs nothing outside this repository and nothing from
the rest of this feature.

**Independent Test**: As a User on a running agent they created that has two
tool servers, open its configuration: two rows, and "2 of 2". Make one server
stop answering: its row says retrying and the count says "1 of 2". An agent
the User reaches and did not create shows no block.

**Acceptance Scenarios**:

1. **Given** a running agent the User manages, **When** they open its
   configuration, **Then** each tool server the agent reports is a row with
   its name and its state, and the block's header counts those connected.
2. **Given** a server that does not answer, **When** the User looks at its
   row, **Then** it says retrying or refused, and shows no error text and no
   address.
3. **Given** an agent that is stopped, or one that has reported nothing yet,
   **When** the User opens its configuration, **Then** the block says there
   is nothing to show, and keeps no rows from before.
4. **Given** an agent the viewer reaches and does not manage, or the Ranch
   assistant for anyone but the Owner, **When** they open its configuration,
   **Then** the block is not drawn.
5. **Given** a User who asks the assistant for the status of an agent they
   created, **When** the answer lists its tool servers, **Then** it holds no
   error text. An operator's answer is unchanged.
6. **Given** an operator in the admin console, **When** they look at an
   agent's tools, **Then** nothing there has changed.

---

### Edge Cases

- **The bot is tied to another service by a webhook.** Telegram then gives
  the agent no messages. The dialog says the bot is in use elsewhere and what
  to do, and saves nothing. It does not untie the bot.
- **The agent is being restarted by someone else while a User connects.** The
  window waits for the agent it sees and reports what it ends up with.
- **Two operators edit the same connection.** The later save wins, as today.
- **A User loses reach of the agent while the window is open.** The next
  action answers as for an agent they cannot manage; the window closes with
  that message.
- **An agent that already answers everyone.** Connecting a bot to it changes
  nothing about who it answers; the dialog says the bot will answer everyone,
  in either console. A User cannot change that; an operator can.
- **"Everyone", then "Only people let in".** While it answers everyone the
  agent keeps no record of who wrote. So after the change everybody gets a
  code except the people let in by a code before. The screen says so when
  the choice is made.
- **A bot connected to an agent whose rule was set from its chat to something
  else.** Connecting changes nothing. The window names the rule, and people
  get in as that rule says.
- **A User wants their bot to answer people who have no Ranch account.** An
  operator lets those people in, or opens the bot to everyone. A User can do
  neither in this feature (decision 5).
- **A code sent to the wrong chat.** Sent to the Ranch assistant or to
  another agent, it is an ordinary message there. The bot's message says to
  send it to this agent.
- **A console message that only looks like a code.** Six such characters
  that are no waiting chat's code are an ordinary message, as they are today.
- **The same person in Telegram and in the console.** Two conversations.
  Confirming lets the chat in; it does not join them, and the bot does not
  act in Ranch as that person.
- **The person who confirmed is taken off the agent and later put back.**
  Their chat was given a new code when their access ended; they confirm
  again.
- **A stored connection made before this feature.** It is shown as it is and
  checked with Telegram like any other. Its typed bot name is replaced by the
  one Telegram reports at the first check. Admin chat ids stay, and so does
  the agent's rule.
- **A token is replaced by another bot's.** The row shows the new bot. The
  people let in stay: they are let in to the agent, by their own chat.
- **Too many checks.** An account that sends tokens in a loop is told to try
  again later, and no call goes out.
- **A file import that holds the store of who is let in.** The file is left
  out of the import, and an import that replaces everything leaves the stored
  one in place.
- **An operator edits the store of who is let in while the agent is not
  stopped.** The save is refused and says to stop the agent first: a running
  agent would write its own copy over the edit. A failed agent is stopped
  first too: its instance may still be alive.
- **The built-in tool servers.** Ranch's own servers are rows like any other,
  under the names an operator sees.

## Requirements *(mandatory)*

### Functional Requirements

**The screen**

- **FR-001**: An agent MUST have one Connections screen with the same content
  in both consoles: a tab bar, and under Channels a list of messengers. A
  messenger that is not connected has a plus. A connected one shows the bot's
  username, its state, who it answers and its actions.
- **FR-002**: The list MUST hold only messengers that can be connected.
  Adding a messenger MUST be adding its entry and its dialog content: no
  change to the screen, to the list or to another messenger's dialog. Rows
  carry no capability badges.
- **FR-003**: The tab bar MUST show Channels and nothing else until RANCH-127
  adds Tools.
- **FR-004**: In the admin console, Connections MUST be the agent's settings
  section where Channels was: its address unchanged, so old links keep
  working, and its count the number of connections; a messenger's dialog is
  a modal there. In the user console Connections MUST be a modal window, and
  a messenger's dialog is a step inside it, with Back.

**The dialog**

- **FR-005**: A messenger's dialog MUST say where each required value comes
  from in short numbered steps (three for Telegram), MUST link to the
  provider's own page for it, MUST mark the required fields, and MUST have
  Back and Connect.
- **FR-006**: In the user console the Telegram dialog MUST ask for the bot
  token and nothing else, whoever is signed in.
- **FR-007**: In the admin console the dialog MUST keep admin chat ids, under
  Advanced, closed by default, and MUST show the bot's username as Telegram
  reports it instead of asking for it. Admin chat ids are chips: a comma, a
  space or Enter turns what was typed into a chip with a cross that removes
  it, a pasted list becomes one chip per id, and both adding and removing
  work from the keyboard. Text that is not a chat id does not become a chip,
  and the field says why. An id still being typed when the operator connects
  counts as entered. What is stored is the same list as today.
- **FR-008**: A token MUST stay write-only everywhere it already is: never
  returned by a route, a tool, an export or a file listing; an empty token
  field on edit keeps the stored one.

**Checking**

- **FR-009**: A token MUST be checked with the provider before it is saved,
  on every path that saves one: both consoles and the assistant's tool. A
  refused token MUST NOT be saved and MUST NOT change what the agent has.
- **FR-010**: "The provider refuses this token" and "the provider could not
  be reached" MUST be two different answers. The server MUST check the
  token's shape before it calls anyone, MUST call only the provider's own
  address, and MUST show a provider's error without the token in it.
- **FR-011**: The bot's username MUST be read from the provider at every
  check and stored with the connection. It always follows the token.
- **FR-012**: A connection's state MUST come from a read of its own, made
  when the screen is opened: the provider is asked about the token, and Ranch
  compares when the connection was last saved with when the agent last
  started. The list of connections and the section's count MUST NOT call the
  provider. The state is one of: connected as a named bot; waiting for the
  agent to take the change, a disconnect included; the agent is stopped or
  failed; the provider refuses the token; could not be checked. It MUST NOT
  say connected for a token the provider refuses.
- **FR-013**: Checks of a token MUST be capped per account and per agent.
  Over the cap the answer is "try again later" and no call goes out. Codes
  that match nobody MUST be capped per sender: over the cap, codes are not
  looked up for that sender for a while.

**Who may**

- **FR-014**: Reading and changing an agent's connections MUST be open to
  whoever manages that agent. Everyone else MUST get the answer they get for
  an agent they cannot manage.
- **FR-015**: A caller who is not an operator MUST NOT be able to set or
  change admin chat ids, or to read them from an agent's connections or its
  environment, on a route or through the assistant. Admin chat ids in such a
  request are left out; where none are stored there are none. The same
  caller MUST NOT be able to list, read, change, delete or import the
  agent's store of who is let in through the assistant. An operator keeps
  that file as today. This holds from the first release of this feature,
  before FR-014 opens the routes.
- **FR-038**: Saving or deleting the agent's store of who is let in MUST be
  refused unless the agent is stopped, for operators too, with an answer
  that says to stop the agent first. A failed agent is stopped first too:
  its instance may still be alive.
- **FR-016**: The Ranch assistant's connections MUST stay with the Owner. The
  user console MUST NOT offer Connections on it to anyone.
- **FR-017**: The assistant's tools for connections MUST follow FR-009 to
  FR-016 exactly as the routes do, and every capability of the screen MUST
  have a tool: connecting, replacing a token and disconnecting have one
  today; reading the state gets one; choosing who the bot answers gets one
  for operators, which asks for confirmation. A person who manages an agent
  only through an ability ticked for them in the assistant setting MUST get
  none of these tools, the read included.

**Applying**

- **FR-018**: In the user console, connecting, replacing a token and
  disconnecting MUST apply themselves, whoever is signed in. Before the
  person confirms, the dialog MUST say the agent will be away for a moment.
  The window MUST show progress and MUST end on the state of FR-012. It MUST
  NOT ask anyone to restart.
- **FR-019**: In the admin console a saved change MUST show that it waits for
  a restart and MUST offer the restart; the operator chooses when.
- **FR-020**: A change saved for a stopped agent MUST be kept and MUST take
  effect when the agent starts; the screen MUST say so.
- **FR-021**: Disconnecting MUST ask for confirmation. It removes the token
  and the bot's username. Admin chat ids stay with the agent and are shown
  again when an operator next connects a bot; an operator clears them while
  editing a connection. The rule of who the agent answers stays too.

**Who the bot answers**

- **FR-022**: A connected row MUST say who the bot answers, to whoever
  manages the agent. An operator MUST be able to choose between everyone who
  writes and only people let in, and Ranch MUST apply the choice when the
  agent starts, without anything typed into the agent's chat. A caller who
  is not an operator MUST NOT be able to change the rule, on a route or
  through the assistant. A rule set from the agent's chat that is neither of
  the two is shown and left alone until one is chosen. Under "only people
  let in" the row MUST say how a person gets in.
- **FR-023**: Connecting a bot MUST NOT change who the agent answers, in
  either console, and the dialog MUST say who the bot will answer. Choosing
  "everyone" MUST ask for a confirmation that says what it opens.
- **FR-024**: The rule is the agent's, and reaches past the bot. An embed's
  visitors are put to it. A share link's visitors are never asked for a
  code (RANCH-148; an agent on a runtime older than 0.46.0 still asks):
  under "everyone" they are answered as everyone else is, under any other
  rule as guests with fewer tools. Where the agent is public or has a share
  link, a change of rule MUST say what it does to those visitors before it
  is confirmed, and MUST NOT say that a share link's visitors get a code.
- **FR-025**: Whoever the bot answers, the tools reserved for a bot
  administrator MUST stay closed to everyone who is not one.
- **FR-026**: Under "only people let in", a chat that is not let in MUST get
  a code and MUST be told what to do with it, in words of its own for a
  private chat and for a group. It MUST get nothing else: no command starts
  a conversation with the model for it. A person signed in to a console who
  reaches the agent MUST be able to let a private chat in as their own by
  sending its code, alone, as a message to the agent; the model is not asked
  about a code that matches. A message that matches no code MUST stay an
  ordinary message. An account MUST have at most one chat let in per agent
  and messenger: a second takes the place of the first. The person let in
  MUST be told so in the messenger they wrote from. A code given to a group
  or to a visitor of an embed MUST be accepted from a bot administrator
  only, and a code sent by a visitor of an embed or of a share link MUST let
  nobody in. (A share link's visitor is given no code since RANCH-148; an
  agent on a runtime older than 0.46.0 still gives one, and it is an
  administrator's to accept too.) A code MUST stop working a day after it
  was given.
- **FR-027**: A chat let in by an account MUST be answered only while that
  account is active and reaches the agent; after that it is a newcomer
  again. Disconnecting a bot MUST forget everyone let in over that
  messenger. (As released, the runtime forgets the chats whose record notes
  the messenger; a record made by a runtime older than 0.48.0 notes none and
  stays, and the admin console says so before a disconnect is confirmed.)
- **FR-028**: A message that arrives through a messenger from a chat that is
  not a bot administrator's MUST count against the agent's limits where it
  has any. Under "everyone" it MUST also count against a daily allowance of
  the person who wrote, the one a visitor without an account has. Over
  either, the person is told so and the model is not asked.
- **FR-029**: FR-026 to FR-028 need a runtime that can do them, and an
  agent's runtime MUST tell Ranch that it can. Where it does not, the user
  console MUST NOT offer to connect a messenger; an agent that already has a
  bot keeps Connections there, to show it and to disconnect it.
- **FR-030**: A person who reaches an agent and does not manage it MUST be
  shown nothing of its connection. Nothing in Connections or in the
  assistant's tools for it MUST name the chats that were let in or who
  confirmed them, to anyone.

**Entry points in the user console**

- **FR-031**: Connections MUST be offered to whoever manages an agent in the
  agent's configuration, as a block above Tool servers that names the
  connected messengers and has the button that opens the window, and in the
  agent's context menu. It MUST work in the configuration column and in the
  full-screen panel a phone gets.
- **FR-032**: The screen shown when a new agent is ready MUST offer Connect a
  messenger beside Open chat, where FR-029 allows.

**Tool servers in the user console**

- **FR-033**: For whoever manages an agent, the Tool servers block of its
  configuration MUST list each tool server the agent reports, with its name
  and its state, and MUST count those connected. It MUST NOT be drawn for
  anyone else.
- **FR-034**: What a caller who is not an operator reads of the state of an
  agent's tool servers MUST hold no error text, on the route and in the
  assistant's answer about the agent's status.
- **FR-035**: The block MUST show only what a running agent reports now. For
  a stopped agent, or one that has reported nothing, it says there is nothing
  to show.

**Both consoles**

- **FR-036**: What the two consoles share (the list of messengers, the shape
  check of a token) MUST be the same in both and MUST be kept the same by a
  test, not by care.
- **FR-037**: Every sentence of the user console MUST follow docs/i18n.md.
  Text the provider or the server sent is shown as received.

### Key Entities

- **Connection**: one messenger an agent is connected to. At most one per
  messenger per agent. It has the secret the provider issued, the bot's
  username as the provider reports it, and when it was last saved. For
  Telegram an agent also has admin chat ids, which only operators set and
  which outlive a connection.
- **Messenger entry**: what the screen needs to offer a messenger: its name
  and mark, the steps of its guide, the provider's link and its fields.
- **Connection state**: what FR-012 lists. The provider's half is asked each
  time; the agent's half is worked out from two recorded times.
- **Who the agent answers**: one rule per agent, for everyone Ranch did not
  sign in: a messenger, a share link, an embed. Kept in the agent's own
  files, where the runtime reads it. Ranch records the choice made on the
  screen and writes it there when the agent starts.
- **Waiting person**: someone who wrote to the bot and holds a code. Exists
  in the runtime today, as does the person once let in. Both belong to the
  agent, identified by their chat, which may be a group. A person let in is
  kept with the messenger they wrote from and, when they were confirmed from
  a console, with that account: one chat per account, agent and messenger.
- **Tool server state**: what an agent reports about each tool server: its
  name and whether it is connected, retrying or refused. Exists today
  (specs/035), held by the API while the agent is connected.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Connecting Telegram from the user console takes one typed value
  and one code sent to the agent, with no step outside the window, the
  agent's chat and the messenger. The first message the person writes to
  their bot after that is answered by the agent.
- **SC-002**: A teammate who has not seen the feature gets a first answer
  from an agent in Telegram, on a local installation, using only what the
  dialog and the bot say, without asking anyone a question.
- **SC-003**: No refused token is ever stored: of mistyped, revoked and
  wrong-shape tokens submitted through each path, none changes the agent.
- **SC-004**: The screen never says connected for a token the provider
  refuses. Today it does.
- **SC-005**: After anything a non-operator does to an agent's connections
  (connect, replace, disconnect, connect again, in a console or through the
  assistant) or to its files through the assistant, the agent's admin chat
  ids and its store of who is let in are what they were, and no answer about
  the agent's connections or its environment to a non-operator contains the
  ids.
- **SC-006**: Who a bot answers can be read on the screen by whoever manages
  the agent and changed there by an operator, with nothing typed into the
  agent's chat. Today it can be neither.
- **SC-007**: Under "only people let in", a person let in by mistake is out
  after one disconnect, and a person taken off the agent is out with nothing
  done by anyone. (A person let in on a runtime older than 0.48.0 is out
  when an operator removes them from `data/access.json`.)
- **SC-008**: The first messenger added after this feature changes no screen
  other than by its own row and dialog. Checked at that pull request's
  review.
- **SC-009**: No read route, tool result, workspace export, error report or
  log contains a token.
- **SC-010**: A bot connected in the user console answers nobody who was not
  let in: of messages and commands from chats nobody let in, none reaches
  the model, unless an operator opened the bot to everyone.
- **SC-011**: The Tool servers block shows the servers and states an operator
  is told for that agent, and never an address or an error line.

## Assumptions

- **Release order.** User Stories 1 to 4 and 8 need this repository only.
  User Stories 5 to 7 need RANCH-128 and are offered agent by agent, where
  the runtime says it can (FR-029): an installation runs agents on different
  runtime images at once.
- **How the rule reaches the agent.** Ranch already writes into the agent's
  files, before each start, that the agent's creator is let in (RANCH-68).
  The rule of who the agent answers is written into the same file, but only
  once the agent's previous instance is gone: a running instance writes its
  own copy of that file back when it has changed it, and would undo the
  change. The runtime applies what it finds there when it starts. So a
  restart that carries a change of rule can take up to about half a minute
  longer. This was checked by running the runtime's door on such a file; it
  was not run in a pod.
- **What RANCH-128 covers**: taking a code from a person Ranch signed in,
  for their own chat and one per account; noting who confirmed and from
  which messenger; telling the person where they wrote; a day's life for a
  code and a cap on wrong ones; asking Ranch before a messenger message is
  answered, where Ranch says it answers that question, which counts the
  message and ends a chat whose person no longer reaches the agent; no
  command answered for a chat that is not let in; forgetting people at a
  disconnect; telling Ranch what it can do; and the wording of what a
  newcomer is told.
- **Who can confirm a chat** is everyone who reaches the agent, not only
  whoever manages it: the runtime is told that Ranch signed a person in, not
  what they may do there. Reach is the control. So after an agent moves to a
  runtime with RANCH-128, "only people let in" means let in by a bot
  administrator, or confirmed by a person who reaches the agent as their own
  chat.
- **A confirmed chat does not become the person.** In a console the agent's
  tools act in Ranch as the person signed in. A chat that was let in stays
  an ordinary visitor to them, and the two conversations stay apart.
- **A User's bot for people without a Ranch account waits.** In this feature
  such people are let in by an operator, one by one or by opening the bot to
  everyone. Giving that to a User needs the runtime to settle first what a
  stranger's conversation can reach inside an agent; that work is filed
  apart.
- **Whoever manages an agent can read its conversations**, a messenger's
  included, as today, so they can see who writes to its bot. A person who
  only reaches the agent cannot.
- Whether "applies itself" is a restart or the running agent taking the
  change is the plan's choice. A restart is open to an agent's creator today,
  and the user console already follows one to its end.
- **A known race stays in the first release.** The runtime can write its own
  copy of the channel file back over a token replaced, or a bot disconnected,
  from outside before the restart. A first connection is not affected. The
  row offers the restart at once to keep the window short; RANCH-128 can
  close it for good.
- An agent has limits only where an operator set them or it is public. The
  daily allowance of one visitor is one setting of the installation, 30
  messages by default and off at 0, and applies to people without an
  account. A bot that answers everyone is therefore bounded per person, not
  in total, on an agent without limits. Whether such an agent needs a total
  is the Owner's decision and is not made here.
- The API has to reach Telegram itself, which is new: today only the agent
  does. Where it cannot, connecting is refused with "could not be checked",
  for operators too.
- Between the first release and RANCH-128, a User who connects through the
  assistant gets the agent's rule as it stands: on a new agent that is "only
  people let in", and only an operator can let people in. The tool's answer
  says so.
- A token typed to the assistant stays in that conversation, as today.
- The checks that keep write-only values out of answers, files, exports and
  error reports are extended for every new route, tool and field; a token in
  a provider's address is one more place they have to cover.
- **This spec closes Ranch's own doors to what is an operator's**: the
  connection tools, the environment read and the file tools. Admin chat ids
  also sit where the runtime puts them, in the agent's memory file, its log
  and its own list of channels, and an agent's creator can still read them
  there until RANCH-131. What an agent can be told to do by whoever manages
  it is the runtime's question and is filed apart.
- **An operator edits the store of who is let in with the agent stopped.**
  A running agent writes its own copy over an edit when anything at its door
  changes, so saving is refused unless the agent is stopped (FR-038), and a
  failed agent is stopped first; an edit made with the agent stopped is
  taken at the next start. For about half a minute
  after a stop, the instance that is shutting down can still write its last
  copy. Connections stays the supported way to change who an agent answers.
  The other files a running agent writes itself, its memory and its notes,
  have the same race and are not blocked here: operators edit an agent's
  files while it runs today, and which files an agent writes is the
  runtime's to say.
- **Opening a bot to everyone** puts the agent in front of people nobody
  chose. The admin console says so when the choice is made.
- **Tool servers.** The built-in servers are listed with the rest. With the
  state open to whoever manages the agent, the chat's line about tools that
  are not answering names the server for them too, as it does for operators.
  A server's id and address are not hidden by this spec: an agent's creator
  reads both elsewhere today.
- Gaps found in the runtime while checking this spec are filed apart and are
  not this feature's to close, except the ones RANCH-128 names.

## Replaces earlier decisions

- specs/049, FR-010: the screen of a new agent that is ready also offers
  Connect a messenger (FR-032).
- docs/agent-tools.md: an agent's creator is no longer "not affected" on the
  channel tool. Admin chat ids are an operator's (FR-015).
- The typed Bot name of the admin Channels form (FR-011).
- The rule of who an agent answers was set only from the agent's chat, by a
  bot administrator. An operator now also sets it on a screen (FR-022).
- A code was accepted only from a bot administrator. A person signed in to a
  console who reaches the agent now confirms their own chat as well
  (FR-026).
- Through the assistant's file tools an agent's creator could read and
  rewrite the agent's store of who is let in. Those tools now refuse it to a
  caller who is not an operator; operators keep the file (FR-015). An import
  no longer carries that file, for anyone, and it is saved only while the
  agent is stopped (FR-038).
- specs/035, its contracts and spec: the state of an agent's tool servers was
  an operator's read, "404 for a User", with the last error "for Admins
  only". The read opens to whoever manages the agent, without the error
  (FR-033, FR-034). docs/operations/agent-tools-state.md says a server's
  name never reaches a User's browser; it now reaches the browser of the
  User who manages the agent.
- specs/054-orbit-layout, FR-017: the Tool servers block gets its source.
- specs/053, contracts/connect-page.md, and the page as shipped: "Your
  connections" becomes "Your clients" (decision 14).

## Out of scope

- The Tools tab, and connecting, changing or signing in to a tool server from
  the user console: RANCH-127.
- Slack (RANCH-129) and Discord (RANCH-130). Each needs runtime work first
  and then one row here.
- Microsoft Teams. It needs a public receiver on the platform and an Azure
  registration no ordinary user can do.
- A bot of one's own per person on an agent several people use (decision 17).
- A User opening a bot to everyone, or letting in a person who has no Ranch
  account (decision 5).
- Letting somebody else's chat in on one's own word, and more than one chat
  per account.
- Making a chat that was let in act in Ranch as the person who confirmed it.
- Hiding an agent's connection or its conversations from whoever manages it.
- A one-tap link that lets the person who connected in without a code.
- A list of the people let in, and taking one of them out.
- Refusing a bot that already serves another agent. It needs a record of
  which bot each agent uses, which nothing keeps today.
- Creating the bot for the person, with no token pasted at all.
- Watching a connection's health while the screen is closed.
