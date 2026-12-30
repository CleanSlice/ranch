# Contract: the screen

The same content in both consoles: a tab bar with one tab, Channels; under
it one row per messenger; a messenger's dialog. Copy below is the admin
console's English. The user console holds the same sentences as keys, with
brand and code names passed in as placeholders. "Pull request N" is the row
of that number in the plan's Delivery table. The last section is the Tool
servers block of the user console, which is not part of Connections.

## A row

| The messenger is | The row shows | Actions |
|---|---|---|
| not connected | its mark and name, "One bot token" | a plus, which opens the dialog |
| connected | its mark and name, the bot's handle, the state, who the bot answers | Edit, Disconnect; in the admin console, Change beside who it answers |

State, from `GET …/channels/state`. Until the read answers, the row says
"Checking"; it never shows a state the server did not send. The state is
read when the screen opens, after each save, and once when the agent's
status becomes running or failed. It is not polled.

| State | Words | With |
|---|---|---|
| `connected` | Connected | a green dot |
| `waiting` | Waiting for a restart | admin: Restart, unless the page's restart banner is already up. User console: the progress of the restart it started |
| `stopped` | The agent is stopped | "It will work once the agent is started" |
| `refused` | Telegram refuses this token | Edit |
| `unchecked` | Could not check | Check again |

Who the bot answers:

| `answers.rule` | Words | Under it |
|---|---|---|
| `everyone` | Everyone who writes | nothing |
| `let_in` | Only people let in | how a person gets in, below |
| `other` | "Set from the agent's chat: {name}. Left as it is until you choose." | nothing |

How a person gets in, under `let_in`:

- Admin console: "A person who writes gets a code. Send that code to the
  agent in its chat to let them in." From pull request 4, where the agent's
  runtime named `messenger_access`: "People who use this agent in Ranch can
  confirm their own chat the same way."
- User console: "A person who writes gets a code. If they use this agent in
  Ranch, they send it to the agent in its chat themselves. Anyone else, and
  a group, is let in by an administrator." On an agent that has a bot and
  whose runtime did not name `messenger_access` (User Story 5.10): "A
  person who writes gets a code, and an administrator lets them in."

With `answers.chosen` set, the row adds "Changes at the next restart".

No row, in either console, lists the chats that were let in.

## The Telegram dialog

- Title "Connect Telegram"; on edit the bot's handle under it, "as Telegram
  reports it".
- The guide, three steps: open BotFather and send `/newbot`; pick a name and
  a username; copy the token BotFather sends back and paste it here. A link,
  "Open BotFather in Telegram", to `https://t.me/BotFather`, in a new tab.
- **Bot token**, required. A password field. On edit it is empty and says a
  token is stored; left empty, the stored one is kept. Text that is not
  shaped like a token shows "This does not look like a bot token" and
  Connect is off.
- Under the field: "We check it with Telegram before saving."
- Above the buttons, who the bot will answer, as the agent stands: "This
  agent answers only people let in.", "This agent answers everyone who
  writes." or "This agent's rule was set from its chat: {name}." Connecting
  does not change it.
- Back and **Connect Telegram** (Save on edit).
- A refusal is one line above the buttons, and the dialog stays open.

Admin console only:

- Under **Advanced**, closed: **Admin chat IDs**, as chips. A comma, a space
  or Enter turns what was typed into a chip. A pasted list becomes one chip
  per id. The cross, or Backspace in the empty field, removes one. Text that
  is not a number does not become a chip, and a line under the field quotes
  it. An id still typed when Connect is pressed counts; text that is not an
  id stops the save. Stored ids appear as chips; untouched, the list is not
  sent; emptied, it is sent empty.
- Under the chips: "These chats run the agent from Telegram with every tool
  it has. Do not put a group here."

User console only, in the dialog before Connect:

- "Your agent will be away for a moment while it connects."

## Changing who the bot answers

An operator's, in the admin console; the user console shows the rule and
offers no change. A confirmation, always.

- To "Everyone who writes": "Anyone who finds the bot can talk to the agent.
  Nobody gets the tools reserved for the agent's administrators; everything
  else the agent can do is theirs to ask for. Open a bot only on an agent
  you would put in front of strangers." With `alsoDecides.embed`: "Its
  embed starts answering everyone too." With `alsoDecides.shareLink`:
  "Visitors of its share link, answered as guests with fewer tools until
  now, are answered as everyone else is."
- To "Only people let in": "A new person gets a code. People the bot
  answered until now get one too, except those let in by a code before."
  With `alsoDecides.embed`: "Visitors of the agent's embed will be asked
  for a code as well." With `alsoDecides.shareLink`: "Visitors of the
  agent's share link are still answered, as guests with fewer tools: the
  link is what lets them in."

## Disconnecting

A confirmation: "The bot stops answering." In the admin console: "Admin chat
IDs are kept for the next connection." In the user console: "Your agent will
be away for a moment." Where the agent's runtime named `messenger_access`
(known from pull request 4): "People let in over this bot will need a new
code." The admin console adds who stays, since only an operator can take
such a chat out: "A chat let in before the agent's runtime noted where it
wrote from stays let in: take it out in data/access.json." (A record made
by a runtime older than 0.48.0 notes no messenger, and the runtime forgets
only the chats whose record does: [runtime.md](runtime.md), section 5.)

## Admin console (pull request 3)

- The section: value `channels` (unchanged), title **Connections**,
  description "Messengers this agent is connected to." Its count is the
  number of connections in the store, so it follows a connect and a
  disconnect.
- The page of a person's own tools says clients where it said connections,
  in the admin console and in the user console in the same pull request
  (decision 14): the heading "Your clients", the sentences for loading the
  list and for failing to, and the Owner's "Everybody's clients".
- Components, in `admin/slices/agent/agentChannel/components/agentChannel/`:

| File | Used as | Props | Emits |
|---|---|---|---|
| `Provider.vue` | `AgentChannelProvider` | `agentId` | `restart` |
| `Row.vue` | `AgentChannelRow` | `messenger`, `channel`, `view`, `answers`, `busy`, `restartOffered`, `messengerAccess` (from pull request 4) | `connect`, `edit`, `disconnect`, `answers`, `restart`, `recheck` |
| `Dialog.vue` | `AgentChannelDialog` | `open`, `agentId`, `type` | `update:open`, `saved` |

- The store `agentChannel`: `channelsByAgent`, `stateByAgent`;
  `fetchForAgent` (as today, for the count), `fetchState`, `save`,
  `disconnect`, `setAnswers`.
- Hooks a script may rely on: `data-secret-field="botToken"` on the token
  field and `data-secret-state` beside it and on a connected row (both exist
  today and stay); `data-connection-state` on a row; `data-submit-error` on
  the refusal line.

Before that, pull request 1 changes the form that exists so that it stays
truthful: a refused save shows the server's sentence and nothing is drawn as
saved; typed text that is not shaped like a token is said to be so, and
nothing is sent; the bot's name is shown as read and no longer asked for;
the Admin chat IDs field is sent only when it was changed, an emptied one as
empty, and when a bot is added again it shows the ids kept from the one
removed; the status badge and the sentence about it are removed.

## User console (pull request 4)

The user console's agent page is the Orbit layout: the agent's configuration
is a column of titled blocks (`app/slices/agent/components/agent/workspace/Sheet.vue`),
which a phone opens as a full-screen panel.

- Slice `app/slices/agentChannel`. Components `AgentChannelBlock`
  (`agentId`; emits `open`), `AgentChannelWindow` (`agent`; emits `close`),
  `AgentChannelList`, `AgentChannelRow`, `AgentChannelDialog`,
  `AgentChannelMark`.
- **The block**, in the configuration between Personality and Tool servers,
  built like the Personality block: a title, Connections, and one button on
  its right, "Connect" with no connection and "Manage" with one. Under it
  one line per connected messenger: its name and the bot's handle. It reads
  the list from the store and calls nobody; the state is the window's.
- **The window** is one dialog with four views: the list, under the tab
  bar with its one tab; a messenger's step, with Back; applying; what to do
  next. At 390 px the header and the buttons stay in place and the body
  scrolls. It emits `close` with whether the person asked for the agent's
  chat. On an edit the step says a token is stored and Save stays off until
  a new one is typed: a token is all this console changes.
- A row that reads `waiting` offers Restart where connecting is offered and
  the agent is not starting already: a restart that could not be asked for,
  or a bot saved through the assistant, would otherwise leave no way
  forward in the window. A failed agent is treated as a stopped one and is
  not restarted by the window.
- A disconnect is asked about inside the row, not in a second dialog.
- On a phone the configuration is itself a full-screen panel. Opening the
  window closes that panel, so one dialog is open at a time and Open chat
  lands on the chat.
- **Applying**, after Connect, in this order: save the connection; restart
  the agent and show the launch steps without their Restart button; read the
  state. A refused token stops at the first step. A stopped agent is not
  restarted. An agent that is already starting is not restarted again: the
  window follows that start, reads the state, and restarts only if it says
  waiting.
- **What to do next**, after a first connect that ended `connected`, by the
  agent's rule:
  - `let_in`: "One more step: confirm it is you." Then three lines: "Open
    {bot} in Telegram and press Start.", with a link to `https://t.me/` and
    the bot's username; "It answers with a code."; "Send that code to
    {agent}, here in its chat, exactly as the bot wrote it." Under them, in
    the muted style: "If {bot} answers your message instead, you are let in
    already: nothing more to do." That is the chat of a bot administrator,
    which gets no code; the console cannot tell it apart, since admin chat
    ids are not shown to whoever is not an operator. And **Open chat**,
    which closes the window on that agent's chat.
  - `everyone`: "An administrator opened this agent to everyone: whoever
    writes to {bot} is answered."
  - `other`: the row's sentence.
  The row's line on how a person gets in stays after the window is closed.
- The code itself needs nothing from the console: it is an ordinary message
  in the agent's chat, and what the runtime answers is shown as any message
  is, as received.
- When the server answers that the agent cannot be managed any more, the
  window shows only that message, as received, and a Close button.
- **Entry points**: the block; `connections` in the agent's context menu,
  after Personality (`utils/agentMenu.ts`, `workspace/NodeMenu.vue`);
  "Connect a messenger" beside Open chat on the screen of a new agent that
  is ready (`launch/FirstLaunch.vue`). All three appear only for whoever
  manages the agent, never on the Ranch assistant, and only where the
  agent's `runtimeCapabilities` has `messenger_access`. An agent that has a
  bot and whose runtime does not name it keeps the block, and its row offers
  Disconnect only (User Story 5.10). No button is added to the row of icons
  under the agent's name: a titled block can be found, a sixth icon cannot.
- Refusals: `CHANNEL_TOKEN_SHAPE`, `CHANNEL_TOKEN_REFUSED`,
  `CHANNEL_BOT_IN_USE`, `CHANNEL_CHECK_UNREACHABLE` and `RATE_LIMITED` each
  have a key. Anything else is shown as the server sent it.

## The Tool servers block of the user console (pull request 5)

`app/slices/agent/components/agent/workspace/ToolServers.vue` exists and
draws rows from `utils/toolServers.ts`, which answers none today.

- Props: `agentId`, `canManage`, `running`. The sheet draws the block only
  for whoever manages the agent; today it draws it for every viewer.
- Rows come from the agent store's tool state for that agent, mapped to
  `{ name, state }` by `toolServersFor`, which stays free of imports. The
  header counts those connected: "{connected} of {total}".
- A row is a dot, the server's name as received, and one word: connected,
  retrying or refused. No error text and no address.
- With the agent not running, or nothing reported, the block says "No tool
  servers to show yet." The store drops what it held when the API answers
  that there is no report, so no row outlives its agent's run.
- It is read when the block is mounted and when the agent's id, its running
  status or its tool-state word changes, while the agent runs. When it does
  not, the block has the store drop what it held and asks nothing: the API
  holds the report of a run until its runtime is gone, and would answer with
  it. No new poller: the word already arrives with the agent's record. One
  exception: the first report of an
  agent whose servers all answer changes nothing the block watches, so while
  the agent runs and the store holds no report, the block reads again after
  5 s, three times at most. An agent reports within seconds of connecting.
- The built-in servers are rows like the rest.
- Every sentence it needs is already in `app/slices/agent/i18n/locales/en.json`.
- The admin console has no such block and gets none.
