# Quickstart: checking Agent connections

How to see that each pull request does what the spec says. Shapes and names
are in [contracts/api.md](contracts/api.md) and
[contracts/ui.md](contracts/ui.md). "Pull request N" is the row of that
number in the plan's Delivery table. Files marked *(new)* are created by the
pull request they stand under.

## Before you start

- A local installation run from source, with file storage, and three
  accounts: the Owner; an Admin; a User whose assistant is raised to the
  level that offers the channel tools.
- Two agents: `Docs Helper`, running, made by the Owner; `Bakery`, running,
  made by the User.
- The stand-in for Telegram, `specs/055-agent-connections/e2e/telegramStandIn.mjs`
  *(new in pull request 1)*: `node specs/055-agent-connections/e2e/telegramStandIn.mjs`
  prints its address, a loopback one. Start the API with
  `CHANNEL_CHECK_TELEGRAM_API` set to it; the API's start report names the
  stand-in as in force. The stand-in accepts any token of the right shape as
  `docs_helper_bot` and knows two fixed ones, printed at its start: one it
  refuses, one whose bot has a webhook. `POST /__refuse-all` on its own
  address makes it refuse every token from then on, `POST /__accept` undoes
  that, and `GET /__calls` says how many calls it has seen.
- For the scenarios marked **real bot**: a test bot of your own, its token in
  the environment and never in a file, and the API started **without** the
  variable, so that Telegram itself is asked.

## Pull request 1: a token is checked; admin chat ids

Specs, while working:

```text
cd api
NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel src/slices/agent/file
NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/mcp/toolCoverage.spec.ts src/slices/mcp/toolAudience.spec.ts src/slices/mcp/toolReach.spec.ts src/slices/mcp/assistantGrantReach.spec.ts src/slices/mcp/creatorOrOperatorTools.spec.ts src/slices/mcp/tool-secrets.spec.ts src/slices/mcp/tool-secrets.files.spec.ts src/slices/mcp/toolList.spec.ts
NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/setup/sentry src/slices/setup/writeOnly src/slices/setup/startChecks src/slices/agent/agent/guards/agentManage.guard.spec.ts src/slices/agent/agent/agentAdmin.tool.spec.ts
cd ../admin && bun test slices/agent/agentChannel
cd .. && bun run test:scripts
```

By hand, against the stand-in, as the Owner on `Docs Helper`:

1. **A wrong shape is stopped at the door** (User Story 2.4). `PUT` a token
   that is the word `hello`. Answer: 400, `CHANNEL_TOKEN_SHAPE`. The
   stand-in saw no call.
2. **A refused token changes nothing** (2.1). Connect an accepted token,
   then `PUT` the refused one. Answer: 400, `CHANNEL_TOKEN_REFUSED`. The read
   still shows `docs_helper_bot`.
3. **Unreachable is another answer** (2.2). Stop the stand-in and `PUT` a
   token. Answer: 424, `CHANNEL_CHECK_UNREACHABLE`. Nothing changed.
4. **A webhook is said** (edge case). `PUT` the token printed as a bot with a webhook. Answer: 409,
   `CHANNEL_BOT_IN_USE`.
5. **The name is Telegram's** (FR-011). After step 2's connect, the read
   shows `botName: "docs_helper_bot"` though the request named none.
6. **The state tells the truth** (2.3, SC-004). `GET …/channels/state` says
   `waiting` until the agent restarts, then `connected`. Make the stand-in
   refuse every token: the state says `refused`. Undo that and stop the
   agent: `stopped`. Start the agent and stop the stand-in: `unchecked`.
7. **Admin chat ids are an operator's** (User Story 3). As the User on
   `Bakery`, ask the assistant to connect the bot with their own chat number
   as administrator. The connection is saved, the answer says the chat ids
   were left out, and `get_agent_channels` shows none. As the Owner, set
   admin chat ids on `Bakery`; as the User, replace the token, then
   disconnect: the Owner's ids are still there in `GET …/channels/state`. As
   the User, ask the assistant for the agent's environment and for the file
   `data/access.json`: the first names no admin chat ids; the second is
   refused, so are changing and deleting it, and the list of files does not
   name it. As the Owner, in the admin console: the file is in the agent's
   Files and opens as before, and the environment still names the admin chat
   ids. Save it while `Bakery` runs: refused, with a sentence that says to
   stop the agent first; so it is in every status but stopped, a failed
   agent included. Stop `Bakery` and save: saved; start it: the agent
   has the edit. Import an archive that replaces everything and holds no
   such file: the stored one is still there.
8. **The old form does not lie.** In the admin console, in the Channels
   section as it is, save the refused token: the form shows the server's
   sentence and no row. Empty Admin chat IDs and save: the state read shows
   none.
9. **No token anywhere** (SC-009). Search the API's log of this session,
   debug lines included, and the answers above for the tokens used, the one
   sent through the assistant too: no hit.
10. **The stand-in cannot leave the machine.** Start the API with the
    variable set to an address that is not a loopback one: the start report
    says it is not honoured, and a save asks Telegram itself.
11. **The cap** (FR-013). Save six different tokens of the right shape in a
    minute as one account: the sixth answers 429 with `RATE_LIMITED`. The
    stand-in sees two calls for each save, so after the five that went out
    `GET /__calls` says ten more, and none for the sixth.

## Pull request 2: who the agent answers

```text
cd api
NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agentChannel src/slices/agent/agent/domain/answerRule.spec.ts src/slices/agent/agent/domain/agentDeploy.service.spec.ts
```

`answerRule.spec.ts` is *(new)*.

1. `PUT …/channels/answers { rule: "everyone" }` as the Owner. The state
   read says `rule: "let_in", chosen: "everyone"`.
2. Restart. The agent's `data/access.json`, read from storage, holds
   `strategyOverride.name = "public"` and still holds its people;
   `data/channels/answer-rule.json` is gone; the state read says
   `rule: "everyone"` with no `chosen`.
3. As the User on `Bakery`, ask the assistant to let the bot answer
   everyone: refused, the tool is an operator's.
4. Restart an agent with no rule recorded: no pod is removed by the API and
   the restart takes as long as before.
5. **On a real pod, before the merge.** In a cluster, on an agent with a
   connected test bot answering only people let in: write to the bot from a
   new account (it gets a code), choose "everyone" within the same minute,
   restart. After the restart the store in storage still says `public`, and
   a second new account is answered. This is the case a write made too
   early loses.

## Pull request 3: the admin section

```text
cd admin && npx nuxt prepare && bun test slices/agent
npx nuxt typecheck
cd .. && bun run locale:check && bun run test:scripts
```

In a browser, `/agents/<id>?tab=channels`, at 390 and at 1440 px, console
and network clean:

1. With no bot: the section is called Connections, the tab says Channels,
   Telegram has a plus (User Story 1.1). An old link with `?tab=channels`
   lands here (1.7).
2. The plus opens the dialog: three steps, a link to BotFather, one required
   field, Back and Connect Telegram, and a line saying who the agent
   answers (1.2).
3. Type `hello`: a line says it does not look like a token and Connect is
   off. Paste the refused token: one line, the dialog stays open.
4. Open Advanced, type `123456789,`: it becomes a chip. Paste
   `111, 222 333`: three chips. Type `abc,`: no chip, and a line quotes it.
   Backspace in the empty field removes the last chip (1.8).
5. Connect with an accepted token: the row shows the handle and "Waiting for
   a restart"; the page's banner offers the restart, and the number beside
   Connections becomes 1 (1.4). After the restart the row says Connected.
6. Edit: the token field is empty and says a token is stored; saving without
   typing keeps it (1.5). The stored admin chat ids are chips (1.9).
7. Change who the bot answers to Everyone: the confirmation names the share
   link and the embed and warns about the tools a visitor can use; then
   "Changes at the next restart"; after the restart the row says Everyone
   who writes (User Story 4.1, 4.2). Choosing Only people let in on an agent
   with a share link says that the link's visitors are still answered, as
   guests with fewer tools, and promises them no code (4.4); the row then
   says that a person gets in by a code sent to the agent in its chat (4.7).
8. Disconnect: a confirmation that says the chat ids are kept (1.6); the
   number beside Connections becomes 0.
9. **Real bot.** On an agent with its default rule: write to the bot, take
   the code it answers with, and send it to the agent in the admin console's
   chat as the Owner. The next message to the bot is answered (SC-002).
   Then, with the agent answering everyone, write from an account nobody
   let in: the agent answers.
10. The page of a person's own tools says "Your clients" in both consoles,
    and the Owner's list says "Everybody's clients".

Before and after screenshots of the section, same viewport, for the pull
request.

## Pull request 4: the user console

Needs a runtime with RANCH-128.

```text
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/bridle src/slices/agent/limit src/slices/agent/agentChannel src/slices/user/auth/guards/userRoutes.spec.ts src/slices/agent/agent/guards/agentManage.guard.spec.ts src/slices/agent/agent/agent.controller.readers.spec.ts src/slices/agent/agent/domain/runtimeCapabilities.spec.ts src/slices/agent/agent/data/agent.gateway.spec.ts
cd ../app && bun test slices/agentChannel slices/agent
npx nuxt typecheck
cd ../admin && bun test slices/agent
cd .. && bun run i18n:sync && bun run i18n:check && bun run locale:check && bun run route:check && bun run test:scripts
```

As the User on `Bakery`, at 390 and at 1440 px, console and network clean:

1. The agent's configuration has a Connections block above Tool servers,
   and its context menu has Connections. The Ranch assistant has neither;
   `Docs Helper`, which the User reaches and did not create, has neither
   (User Story 5.1 to 5.3). At 390 px the block is in the full-screen
   panel, and opening the window closes that panel.
2. An agent on an older runtime has no Connections block. Give it a bot
   through the assistant and open the agent again: the block appears, names
   the bot, and its row offers Disconnect only and says that an
   administrator lets people in (5.10).
3. The window at 390 px: the dialog fits, Connect stays in reach (5.12). The
   dialog says the agent answers only people let in.
4. Connect with an accepted token: the launch steps, with no Restart button,
   then "Connected as" and the step that says how to confirm (5.4). The User
   pressed one button. The row says who the bot answers and how a person
   gets in, and offers no way to change the rule (5.13). Ask the assistant
   to let the bot answer everyone: refused, an operator's (User Story 4.8).
5. Stop `Bakery` and connect: the window says the connection is saved and
   will work when the agent is started, and nothing is restarted (5.8).
6. **Real bot.** Write to it: it answers with a code and says to send it to
   the agent in Ranch (5.5). Send it each command of the bot's menu: the
   code again and nothing else (SC-010).
7. **Real bot.** Send the code, alone, to `Bakery` in the console chat: the
   chat says the chat was let in, the bot says so in Telegram, and the next
   message there is answered (5.6, SC-001). The agent's usage shows no model
   call for the code.
8. Send the agent `482913` in the console chat while nobody waits with that
   code: the agent answers it as it answers any message, and nobody is let
   in (5.7).
9. **Real bot.** In Telegram, ask the agent for something only an
   administrator may have, such as running a command: refused (6.6).
10. **Real bot, other people** (User Story 6). As a second account that
    reaches `Bakery`, write to the bot and send the code to `Bakery` from
    that account's console chat: let in (6.1). Confirm a second Telegram
    account's code from the same Ranch account: the first chat's next
    message gets a code (6.2). Open the agent's embed as a visitor, take
    the code it is given, and send it from a signed-in console chat: nobody
    is let in; send a Telegram code inside the conversation of a share link
    or of the embed: nobody is let in (6.3, 6.4; a share link's visitor is
    given no code of their own since RANCH-148). As the Owner, take the second
    account off `Bakery`: its next message to the bot gets "Your access to
    this agent has ended." and no answer, and the message after that gets a
    code (6.5).
11. **Real bot.** Add the bot to a group and mention it: the group gets a
    code and is told that the bot's administrator lets a group in. Send
    that code as the User: nobody is let in (6.8).
12. Send five six-character messages that are no code within ten minutes,
    then a waiting chat's real code: it is not taken until the ten minutes
    are over (6.9).
13. As the second account, which does not manage `Bakery`: the agent's
    configuration shows no Connections, and `get_agent_channels` and
    `check_agent_channels` are refused (6.10). As the User, Connections and
    both tools name no chat.
14. As the Owner, in the admin console, open `Bakery`'s bot to everyone and
    restart. As the User, the row says "Everyone who writes"; after a
    disconnect and a new connect the window's last step says an
    administrator opened the agent to everyone. **Real bot.** A third Telegram account is answered with no
    code; after more messages than a visitor's daily allowance it is told
    the limit is reached and the model is not asked (FR-028). The User's own
    chat, confirmed by a code, is not stopped by that allowance.
15. As the Owner, signed in to the user console: Connections behaves as for
    the User, with one field and no admin chat ids (5.11).
16. Disconnect: a confirmation, the launch steps, the bot answers nobody
    (5.9). Connect again: every account gets a new code (6.7).
17. Create a new agent: when it is ready, Connect a messenger is beside Open
    chat and opens the window (User Story 7).
18. **An older Ranch.** Run an agent on the runtime with RANCH-128 against
    an API without this pull request: its bot answers as before, with no
    five-second wait.

Before and after screenshots of the agent's configuration, same viewport,
for the pull request.

## Pull request 5: tool servers in the user console

Needs nothing from the others.

```text
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent/agent/domain src/slices/agent/agent/agent.controller.spec.ts src/slices/agent/agent/agentAdmin.tool.spec.ts src/slices/agent/agent/guards/agentManage.guard.spec.ts src/slices/user/auth/guards/userRoutes.spec.ts
cd ../app && bun test slices/agent
npx nuxt typecheck
cd .. && bun run locale:check && bun run test:scripts
```

1. As the User, `GET /agents/<Bakery>/tool-state`: 200, every server with a
   name and a state, and `lastError` null. As the Owner: the same servers
   with the error as before. As the User on `Docs Helper`, and on
   the Ranch assistant: the answer for an agent they cannot manage.
2. As the User, ask the assistant for `Bakery`'s status: its tool servers
   hold no error text (User Story 8.5).
3. In a browser, as the User on `Bakery`, running, at 390 and at 1440 px,
   console and network clean: the Tool servers block lists the agent's
   servers, the built-in ones included, each with its state, and "N of N"
   (8.1). The network shows no refused request for the tool state.
4. Give the agent a tool server whose address is a closed port and restart
   it: that row says retrying or refused, the count drops, and no error text
   is on the page (8.2).
5. Stop the agent: the block says there is nothing to show (8.3). Start it:
   the rows come back within some fifteen seconds of the agent connecting,
   with the page left open.
6. On `Docs Helper`, and on the Ranch assistant: no block (8.4).
7. The admin console's agent page is unchanged (8.6).

Before and after screenshots of the configuration column, same viewport,
for the pull request.

