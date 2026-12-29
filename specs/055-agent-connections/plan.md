# Implementation Plan: Agent connections

**Branch**: `feat/RANCH-126-connections` | **Date**: 2026-12-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/055-agent-connections/spec.md`

**Task**: [RANCH-126](https://tasks.dreamvention.com/dreamvention/browse/RANCH-126/)

## Summary

An agent gets one Connections screen in both consoles: a list of messengers,
a guided dialog per messenger, an honest state per connection, and a choice
of who the bot answers, which is an operator's. Telegram is the only
messenger. A bot answers only people let in unless an operator opens it,
and a person who uses the agent in Ranch gets in by sending the bot's code
to the agent in its console chat. The user console also shows an agent's
tool servers.

Five pull requests here and one piece of work in the runtime. 1 to 4 are in
order, each needing the ones before it; 5 needs nothing and can be done at
any time:

1. **A token is checked, and operators' things stay with operators** (User
   Stories 2 and 3). A token is checked with Telegram before it is saved, on
   the route and on the assistant's tool through one service. The bot's
   username comes from that check. A caller who is not an operator can
   neither set nor read admin chat ids, and cannot reach the agent's store
   of who is let in through the assistant's file tools. Nobody saves that
   store while the agent runs. A state read says
   what a connection really is. The admin form that exists gets three small
   changes so that it does not lie against the new answers.
2. **Who the agent answers** (the API half of User Story 4). The rule is read
   from the agent's own files and, when an operator changes it, written
   there once the agent's previous instance is gone. This changes how an
   agent restarts when a rule is waiting, so it is a pull request of its own
   and is checked on a real pod before it is merged.
3. **The admin Connections section** (User Stories 1 and 4): the Channels
   section renamed in place, a tab bar with one tab, a row per messenger, a
   dialog built from the primitives the console already uses, admin chat ids
   as chips. The page of a person's own tools stops saying connections, in
   both consoles.
4. **The user console** (User Stories 5, 6 and 7), after **RANCH-128 in the
   runtime's own repository**. The runtime takes a code from a person Ranch
   signed in, for their own chat, and asks Ranch before it answers a
   messenger message. This plan gives it a contract
   ([contracts/runtime.md](contracts/runtime.md)). Here: the read, the save
   and the state open to an agent's creator, a Connections block in the
   agent's configuration with its window, the step that says how to
   confirm, the offer on the ready screen, and the hub's half of the
   contract.
5. **Tool servers in the user console** (User Story 8): the read of an
   agent's tool state opens to whoever manages it, without a server's last
   error, and the block the Orbit layout left empty is filled.

Pull requests 1 to 3 and 5 need nothing from the runtime.

**Changed on 2026-12-29**, after the product owner's remarks and a review
of the result: the default of "everyone" for a bot a User connects is gone,
and with it the field for a code on the screen, its route, its tool and its
hub frames, since a code is now a message to the agent; choosing "everyone"
is an operator's and no route of it opens to a User; the store of who is
let in stays an operator's file; pull request 5 is new; the user console's
part was laid out again on the Orbit layout, which reached `main` in
between.

## Technical Context

**Language/Version**: TypeScript 5. `api` runs on Node 22 in development and under jest, and on Bun in the released image; the consoles and the root scripts run on Bun

**Primary Dependencies**: NestJS and Prisma (`api`); Nuxt 4, Vue 3, Pinia, reka-ui 2.10 (`admin`, `app`). No new dependency: the chips are reka-ui's `TagsInput`, which the lockfile already resolves

**Storage**: the agent's own files in object storage, as today. `data/channels/telegram.json` gains `savedAt` and keeps admin chat ids through a disconnect; a new `data/channels/answer-rule.json` holds a choice of rule until it is applied; `data/access.json` gets its `strategyOverride` written by Ranch. No table and no migration in pull requests 1 to 3 and 5. Pull request 4 adds one column, `Agent.runtimeCapabilities`. The tool state stays where it is, in the API's memory

**Testing**: jest in `api` (`NODE_OPTIONS=--experimental-vm-modules npx jest <path>`), `bun test slices/<slice>` in a console, `bun run test:scripts` for the twin tests, Playwright for the screens, and a stand-in for Telegram committed with the feature

**Target Platform**: the API as one process; agent pods on the runtime as released (0.45.0) for pull requests 1 to 3 and 5, on the RANCH-128 release for 4

**Project Type**: web application: `api` + twin consoles `admin` and `app`

**Performance Goals**: saving a connection costs two calls to Telegram, each cut off at 10 s; opening the screen costs one. The list, the section's count and the block in the user console's configuration call nobody. A restart that carries a change of rule waits for the old instance to go, 35 s at most. The Tool servers block adds one read of memory per open

**Constraints**: a token is never returned, logged or reported; a released build calls one address fixed in code; a refused token changes nothing; Ranch's connection tools and its environment read give admin chat ids to operators only; a rule is written only when no instance of the agent is alive; connecting a bot never changes who an agent answers; nothing an installation runs today changes until an operator saves or chooses something; no real name in any file

**Scale/Scope**: 1 messenger. Routes: 2 changed and 1 new in pull request 1, 1 new in 2, 1 changed in 5. Tools: 2 changed and 1 new in 1, plus the file tools and the env read; 1 new in 2; 1 changed in 5. 3 admin components (1 rewritten, 2 new); 1 new app slice with 6 components; 2 files kept the same across projects by a test

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Answer |
|---|---|
| I. The slice is the unit | `api/src/slices/agent/agentChannel` holds the check, the state and the rule's record. Other slices are touched through what they already expose: `agent/agent` (the deploy step that writes the creator into the store also writes the rule, with pure functions beside `creatorAccess.ts`; in pull request 5 the tool-state route and a reducer beside `detailOf`), `agent/file` (one path rule in its tool file, beside the one for transcripts, and one path an import skips), `bridle` (the hub's half of the runtime contract). `mcp` loses a token from its request log; `setup/sentry` gains one mask; `setup/startChecks` gains two kinds. `admin/slices/agent/agentChannel` is rewritten in place. `app` gets a top-level `app/slices/agentChannel`, because a slice nested under `app/slices/agent` would not register (research R12). |
| II. Twin consoles | `agentChannel` becomes a twin in pull request 4. What both consoles must agree on (the list of messengers, the shape of a token) is two files with no imports, the same text in each project, held by `scripts/agent-channel-twin.test.ts` from pull request 1 (api and admin) and extended in 4 (app). `agent`, a twin slice, is touched in `app` for the configuration's blocks, the context menu and the ready screen, which admin does not have (its entry point is the settings section; it has no list of tool servers), and in both consoles for `runtimeCapabilities` (the agent's type and mapper). `user`, a twin slice, has one page reworded in both consoles in pull request 3 (decision 14). `setup/sentry` changes in all three copies in one commit. `agentChannel` joins the list of twin slices in `CLAUDE.md` and in the constitution together, in one pull request of its own merged just before pull request 4: the two files must not disagree, and the constitution is amended apart from feature work. |
| III. Secrets behind `api/` | The bot token is typed into a console, sent once, checked and stored by `api`, and never returned. Nothing in `runtimeConfig.public`. No variable for an installation. One variable, `CHANNEL_CHECK_TELEGRAM_API`, lets a run from source point the check at a stand-in on the same machine; a released build ignores it, and so does any run when the address is not a loopback one (research R3). A code that lets a chat in is not a secret of Ranch's: it never passes through a route. |
| IV. One entity, one store | A connection and its state live in the `agentChannel` Pinia store of each console; the screen renders from the store. Today's component keeps its own copy and its gateway ignores a failed write: the second goes in pull request 1, the first in 3 (research R10). The token is an argument of the save, never state. The tool state already lives in the app's agent store; pull request 5 renders from it and adds no second copy. |
| V. The console is a window | Connect, replace and disconnect keep `set_agent_channels`. Reading the state gets `check_agent_channels` (pull request 1); choosing who the bot answers gets `set_agent_answer_rule`, an operator's, with `confirm` (2). Letting a chat in is no capability of a console: it is a message to the agent, so it has no route and no tool. The tool state keeps its tool, `get_agent_status`. Each new route gets its row in `toolCoverage.table.ts` in its own pull request. |
| VI. English is the source | The app slice's strings are in `app/slices/agentChannel/i18n/locales/en.json`, `ru` is generated. Brand and code names (Telegram, BotFather, `/newbot`, a bot's handle) travel as named placeholders, so no message holds an at sign. Refusals are mapped from the server's code to a key; anything else the server says, the runtime's answers to a code included, is shown as received. `admin` is English literals, as its neighbours. |
| VII. A rule stays a rule | No model call. A token's shape is a pattern, a state is a table of five rows, a rule is a lookup, and a code is matched by the runtime before any model is asked. |
| No real names | Fixtures use `Docs Helper`, `Bakery`, `docs_helper_bot` and tokens of the real shape made of obvious filler. |
| Surface marking | The task is `[ADMIN][APP]`. Pull requests 1 and 2 are the API with a few lines in admin, and say so with a twin-console line. |
| Start rules | The stand-in variable is opt-in, changes nothing when absent, and is named in the start report in both directions: in force, and set but not honoured (research R3). |
| Decision records | `api/src/slices/agent/agentChannel/ADR.md`: a provider's token is checked before it is saved, by a call to an address fixed in code (pull request 1); Ranch writes the rule into the agent's own store, and only once no instance is alive (2); an agent has one bot per messenger, and what is a person's own is their chat with it (4). `docs/adr/runtime-capabilities.md`, with its row in `docs/adr/README.md`: a runtime names what it can do and Ranch offers by it (4). |
| A number carries its reason | Every number is in research with its reason: the 10 s cut-off (R3), the caps (R4), the 35 s wait (R8), the 30 characters of a token (R1), the 5 s of the hub (R14), the day, the five tries and the ten minutes of a code (R15), the 5 s between reads of the tool state (R18). |

**Result**: passes, no waiver. Re-checked after Phase 1, after the plan's
review, and after the changes and the review of 2026-12-29: unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/055-agent-connections/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md           # routes, refusals, tools, the lists each pull request must extend
│   ├── ui.md            # the screen in each console, components, copy, hooks for scripts
│   └── runtime.md       # what Ranch relies on today, and what RANCH-128 provides
├── e2e/telegramStandIn.mjs   # pull request 1: answers for Telegram on this machine
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks, not created here
```

### Source Code (repository root)

The number is the pull request.

```text
api/src/slices/
├── agent/agentChannel/
│   ├── agentChannel.controller.ts        # 1: two routes changed, the state read; 2: the rule
│   ├── agentChannel.tool.ts              # 1: two tools changed, check_agent_channels; 2: set_agent_answer_rule
│   ├── agentChannel.module.ts            # 1, 2
│   ├── ADR.md                            # 1, 2, 4
│   ├── data/agentChannel.gateway.ts      # 1: savedAt, a disconnect keeps admin chat ids; 2: the rule's record; 4: forgetBefore
│   ├── data/agentChannel.mapper.ts       # 1
│   ├── domain/channelTokenShape.ts       # 1: new, no imports; same text in admin (1) and app (4)
│   ├── domain/channelCheck.service.ts    # 1: new, the call to Telegram and the caps
│   ├── domain/channelConnect.service.ts  # 1: new, what a save does, for the route and the tool
│   ├── domain/channelState.service.ts    # 1: new, the state read; 2: who the agent answers
│   ├── domain/answerRule.service.ts      # 2: new, read the rule, record a choice
│   ├── domain/agentChannelAsRead.ts      # 1: what a non-operator reads
│   └── dtos/                             # 1, 2
├── agent/agent/
│   ├── domain/answerRule.ts              # 2: new, pure: the rule of a store, a store with a rule
│   ├── domain/agentDeploy.service.ts     # 2: a waiting rule is written once the old instance is gone
│   ├── domain/toolState.ts               # 5: no error text for a non-operator
│   ├── agent.controller.ts               # 5: the tool-state route opens to an agent's creator
│   ├── agentAdmin.tool.ts                # 1: the env read withholds admin chat ids from a non-operator; 5: get_agent_status
│   └── agent.prisma                      # 4: runtimeCapabilities
├── agent/file/
│   ├── file.tool.ts                      # 1: data/access.json is an operator's
│   ├── file.controller.ts                # 1: the store is not saved or deleted while the agent runs
│   └── domain/                           # 1: the path predicate; an import skips the file
├── mcp/transport/, mcp/utils/summarize-request.ts   # 1: the request log holds no tool arguments (replaces redact-actor.ts)
├── mcp/toolCoverage.table.ts, mcp/tooling.ts   # 1, 2, 4: pinned lists
├── setup/sentry/sentry.rules.ts          # 1: a bot token's shape is masked; with its copies in admin and app
├── setup/startChecks/                    # 1: two kinds for the stand-in variable
├── bridle/handlers/bridleAgentWs.handler.ts    # 4: what each side says it can do; a messenger message is asked about
├── bridle/data/bridle.gateway.ts               # 4: the answer: the account's reach, the allowance, the limits
└── agent/limit/domain/visitorLimit.ts    # 4: an allowance for a key that is not an address

admin/slices/
├── agent/agentChannel/data/agentChannel.gateway.ts, components/agentChannel/Provider.vue   # 1: three small changes
├── agent/agent/components/agent/workspace/sections.ts, Canvas.vue    # 3
├── agent/agent/composables/useAgentSectionCounts.ts                  # 3: the count follows the store
├── agent/agent/domain, agent/agent/data                              # 4: runtimeCapabilities
├── agent/agentChannel/                                               # 3; 4: the line on who confirms
│   ├── components/agentChannel/Provider.vue                          # rewritten: the tab, the list, the dialogs
│   ├── components/agentChannel/Row.vue, Dialog.vue                   # new
│   ├── utils/messengers.ts                                           # new, no imports; same text in app
│   ├── utils/channelTokenShape.ts                                    # 1: the API's text
│   ├── utils/chatIds.ts, connectionView.ts, messengerCopy.ts         # new
│   └── stores/agentChannel.ts, domain/, data/                        # changed
└── user/mcpConnection/                                               # 3: clients, not connections

app/slices/
├── agentChannel/                                                     # 4: new slice, alias #agentChannel
│   ├── components/agentChannel/{Block,Window,List,Row,Dialog,Mark}.vue
│   ├── utils/{messengers,channelTokenShape,applyPlan}.ts
│   └── stores/, domain/, data/, plugins/di.ts, i18n/locales/en.json
├── agent/
│   ├── components/agent/workspace/Sheet.vue, Provider.vue, NodeMenu.vue   # 4: the block, the window, the menu item; 5: who sees Tool servers
│   ├── components/agent/workspace/ToolServers.vue                    # 5
│   ├── components/agent/launch/FirstLaunch.vue                       # 4: Connect a messenger
│   ├── utils/agentMenu.ts                                            # 4
│   ├── utils/toolServers.ts                                          # 5
│   ├── stores/agent.ts                                               # 5: an answered "no report" drops what was held
│   └── domain, data                                                  # 4: runtimeCapabilities
└── user/mcpConnection/                                               # 3: clients, not connections

scripts/agent-channel-twin.test.ts                                    # 1: new
specs/032-agent-user-access/e2e/, specs/034-rancher-access/e2e/       # 1: scripts that plant tokens or copy pinned lists
docs/agent-tools.md, docs/mcp-tools.md, docs/operations/error-tracking.md, docs/guides/deploy.md   # 1
docs/adr/runtime-capabilities.md, docs/adr/README.md, CLAUDE.md       # 4
docs/operations/agent-tools-state.md                                  # 5
```

**Structure Decision**: the feature stays in the slice that owns channels in
each project. The API slice grows by four small services, one per thing it
does, so the route and the tool call the same code. The app gets a slice of
its own because of how slices register there. Two files with no imports are
the only code that exists more than once, and a test compares them. The Tool
servers block stays in the `agent` slice, where the layout put it.

## Delivery

| # | Pull request | Stories | Needs |
|---|---|---|---|
| 1 | `fix(api)`: a token is checked before it is saved; admin chat ids and the store of who is let in are an operator's; a connection's state | 2, 3 | nothing |
| 2 | `feat(api)`: who the agent answers, read and set by an operator | API half of 4 | 1 |
| 3 | `feat(admin)`: the Connections section; a person's own tools are called clients in both consoles | 1, 4 | 1, 2 |
| | RANCH-128, in `CleanSlice/runtime` | none of this spec's code | [contracts/runtime.md](contracts/runtime.md) |
| 4 | `feat(app)`: Connections for whoever manages an agent, confirming by a code in its chat, and the offer on the ready screen | 5, 6, 7 | 1, 2, 3, RANCH-128 |
| 5 | `feat(app)`: an agent's tool servers, for whoever manages it | 8 | nothing |

Each pull request carries its own version bump.

**What the admin form that exists does between 1 and 3.** Pull request 1
changes it only as far as it takes to stay truthful: a refused save is shown
as refused (today the form shows any save as done); typed text that is not
shaped like a token is said to be so and is not sent; the bot's name is
shown as read, and the field that asked for it goes; the Admin chat IDs
field is sent only when it was changed, an emptied one as empty; when a bot
is added again the field shows the ids kept from the one removed; and the
status badge with its sentence goes, since the list no longer carries a
status. Pull request 3 replaces the form.

**What a User can do before pull request 4.** What they can today: connect a
bot through the assistant, where their assistant offers the tool. From pull
request 1 that no longer sets admin chat ids, and the tool's answer says who
lets people in: an operator, until the agent's runtime has RANCH-128 and
Ranch has pull request 4.

**The two releases can come in either order.** The runtime asks Ranch about
a messenger message only where the hub said it answers that question, which
it says from pull request 4. A runtime with RANCH-128 on an older Ranch
answers messengers as it does today; a Ranch with pull request 4 offers
nothing new on an agent whose runtime has not named the capability.

**What changes for agents that run today when their runtime gets
RANCH-128** is listed at the end of [contracts/runtime.md](contracts/runtime.md),
for the runtime's release notes. The two an operator will notice: a person
who uses the agent in Ranch can confirm their own chat, and a bot that
answers everyone starts counting each person against the installation's
daily allowance of a visitor.

**What this plan does not settle.** What a conversation or a turn that is
not a bot administrator's can reach inside an agent is the runtime's own
work, filed apart from this feature. Until it is done, opening a bot to
everyone and letting in a person who has no Ranch account stay with
operators, in both consoles.

## Complexity Tracking

No violation to justify.
