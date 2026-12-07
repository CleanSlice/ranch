# Implementation Plan: Agent Turn Indicators and a Draft That Stays

**Branch**: `feat/CLEAN-285-agent-turn-indicators` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Ticket**: [CLEAN-285](https://dreamvention.atlassian.net/browse/CLEAN-285)

**Input**: Feature specification from `/specs/041-agent-turn-indicators/spec.md`

## Summary

The app console starts showing what agents are doing: the phase of the open agent's turn in its header, a state for every agent in the list and on the orbit map, lit lines when agents ask one another, an alert block above the composer for the two cases where the conversation waits for the person, and a tab title for the person who looked away. Both consoles stop losing the text typed into the message box.

Technically it is five moves:

1. **API, the facts**: the hub gives out the coarse phase of a turn when it changes and keeps a conversation's channel while its turn is open; `ChatSession` gets `lastSeenAt` and a route to set it. Nothing else is stored: a state is derived from the hub, the conversation index, pending proposals and delegation rows.
2. **API, the feed**: a new slice `activity` composes those facts for one person: a sparse snapshot (`GET /me/activity`) and a personal socket (`/ws/me`) that pushes changes. `list_agents` reads the same service.
3. **App, one rule**: a pure `turnPhase` for the open conversation, an activity store fed by the feed, a kinds table, and one selector `indicatorFor(agentId)` that every surface renders.
4. **App, the surfaces**: the sheet's status line and ring, the list's edge bar, the map's node ring and lit lines, the alert block, the motion switch, the tab title, the announcer.
5. **Both consoles, the draft**: per-conversation text held in each bridle store and kept in the browser under the account.

## Technical Context

**Language/Version**: TypeScript 5.x. API on Node 22 (NestJS 11), consoles on Nuxt 4 compatibility mode (Vue 3, `ssr: false`).

**Primary Dependencies**: NestJS, Prisma, Socket.IO, class-validator (api); Nuxt, Pinia, Tailwind 4, `socket.io-client`, `@hey-api/openapi-ts` generated SDK, `@nuxtjs/i18n` (app). No new dependency.

**Storage**: PostgreSQL: one nullable column `ChatSession.lastSeenAt` with a backfilling migration, up to two indexes. Browser `localStorage` for drafts (account-scoped key) and the motion preference.

**Testing**: api: jest (`*.spec.ts`), run directly, never through `bun run test` while a dev API is up. app and admin: `bun test slices/<slice>` (`*.test.ts`), `npx nuxt typecheck`. Repo: `bun run test:scripts`, `bun run i18n:check`, `bun run locale:check`. Browser: Playwright at 1440 px and 390 px, list and orbit views, against scripted runtimes.

**Target Platform**: evergreen desktop and mobile browsers; API in the cluster as one process (CLEAN-140), which the in-memory turn state and the personal socket rely on.

**Project Type**: web application: `api/`, the `app/` console, and the composer of the `admin/` console.

**Performance Goals**: a turn's start or end on another agent's row within 5 s (SC-008); list, map and typing as smooth with 200 agents and 30 active as with none (SC-015); one frame per change of state, none per stream frame.

**Constraints**: a person learns nothing about another person's conversation (FR-016, FR-056 to FR-058); nothing is shown that the agent did not report (FR-003); every state readable with motion paused and under forced colours (FR-038, FR-039); the step list in the feed is untouched in both consoles (FR-042); English is the copy source; nothing new in `runtimeConfig.public`.

**Scale/Scope**: one new API slice, changes in four existing ones (`bridle`, `chat`, `agent/peer`, `rancher`), one migration; in the app three slices (`agent`, `bridle`, `common`), about a dozen components and two stores; in admin the composer and its store.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Answer |
|-----------|--------|
| I. The slice is the unit | api: new slice `activity`, which composes and owns nothing but the feed; `bridle` gives out turn changes through its gateway interface; `chat` owns `lastSeenAt` and its route; `agent/file` and `agent/peer` are read through their services; `rancher` owns the changed tool. app: `bridle` owns the turn phase, the alert block and the draft; `agent` owns the activity store, the kinds table, the selector and the surfaces; `common` owns the motion preference, the shared clock, the tab title and the announcer. `agent` reads the bridle store through its exported getters, as the agent chat provider already does. |
| II. Twin consoles | `bridle`: the draft lands in **both** consoles; `composerDraft.ts` and the `storageKeys.ts` addition are twin files, changed together. The turn phase, the alert block and the three new store facts are **app only**: admin keeps its own turn state and its own proposal card, and indicators for admin are a separate ticket. `agent`: admin has no sheet, no map and its own rail; not changed, re-checked by grep. `common`: the motion preference and tab title are app only; admin has no indicator motion to pause. `chat`: admin's Chats pages do not read `lastSeenAt`; checked. `setup`: both SDKs are regenerated. The PR states each of these in words. |
| III. Secrets stay behind `api/` | No credential, no new public runtime config. The personal socket authenticates with the session token the chat socket already uses. |
| IV. One entity, one store | Activity lives once, in the app's activity store, by agent id; the snapshot upserts and frames patch the same record. The open conversation's phase is computed from the bridle store's one conversation record. No surface keeps a copy: all read `indicatorFor`. The draft is a field of the conversation, in the bridle store. The activity store gets `resetForAccount()` and a line in the `accountScope` plugin; the draft key carries the account id through `storageKeys.ts`. |
| V. Console is a window, chat is the hands | The console can now show what a person's agents are doing; `list_agents` gains that state for the calling party, from the same service, with a spec. Answering a request already has a tool (`confirm` on the file tool) and the app only starts calling the existing routes. Marking a chat seen, the draft and the motion switch are not things an agent should do for a person; stated so the reviewer need not look. |
| VI. English is the source | New keys go into `en.json` of `agent`, `bridle` and `common`; `bun run i18n:sync` writes `ru`. Words chosen in script (the kinds table, the tab title, the announcer) travel as keys. Step text from the agent is shown as received. Admin's draft adds no copy. |
| VII. A rule stays a rule | No model call. The phase, the kind, the urgency order, the motion budget and the draft rules are pure functions with tests. Every number carries its reason where it is defined: 30 s quiet, 75 s unfinished (existing), 10 s feed loss, 5 s silence check, 400 ms hold, 1.2 s shortest lit line, 8 moving elements, 300 ms draft write, 20,000 characters. |

**Gate result**: pass. Nothing to waive.

**Post-design re-check (after Phase 1)**: unchanged. The design added one API slice, which Principle I calls cheap, and no dependency. The one place two sources meet, the open conversation and the feed, is resolved by a stated order in a single function (research R5), not by two renderers.

## Project Structure

### Documentation (this feature)

```text
specs/041-agent-turn-indicators/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md
│   └── ui.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
api/src/slices/activity/                    # new slice
├── activity.module.ts
├── activity.controller.ts (+ .spec.ts)     # GET /me/activity
├── handlers/activityWs.handler.ts (+ .spec.ts)   # /ws/me
├── domain/activity.service.ts (+ .spec.ts) # compose, push, 5 s silence check
├── domain/activity.types.ts                # kinds, AgentActivity, Exchange
├── domain/activityKind.ts (+ .spec.ts)     # pure: facts -> kind
└── dtos/activity.dto.ts

api/src/slices/bridle/
├── domain/bridle.gateway.ts                # + turn changes, turn phase of a conversation
├── data/bridle.gateway.ts (+ .spec.ts)     # emit on change; keep a channel while its turn is open
└── domain/turnPhase.ts (+ .spec.ts)        # pure: channel fields -> phase

api/src/slices/chat/
├── chat.prisma                             # + lastSeenAt
├── data/chat.gateway.ts (+ .spec.ts)       # markSeen, unseen state of a person's conversations
├── myChat.controller.ts (+ .spec.ts)       # POST /me/chats/seen
└── dtos/chatSeen.dto.ts

api/src/slices/agent/peer/domain/delegation.service.ts   # tell the feed on open and close
api/src/slices/agent/peer/data/delegation.gateway.ts     # open exchanges for a person, for a manager
api/src/slices/agent/file/data/fileProposal.repository.ts# pending requests of a person across agents
api/src/slices/agent/file/domain/fileProposal.service.ts # tell the feed on create and settle
api/src/slices/rancher/rancher.tool.ts (+ .spec.ts)      # list_agents: + activity
api/prisma/migrations/<ts>_chat_session_last_seen/       # column + backfill
api/swagger-spec.json                                    # regenerated

app/slices/setup/api/data/repositories/api/*.gen.ts      # regenerated
admin/slices/setup/api/data/repositories/api/*.gen.ts    # regenerated

app/slices/bridle/
├── utils/turnPhase.ts (+ .test.ts)         # pure: the open conversation's phase
├── utils/composerDraft.ts (+ .test.ts)     # twin: draft rules
├── utils/storageKeys.ts (+ .test.ts)       # twin: + draft key
├── stores/bridle.ts (+ bridle.turn.test.ts, bridle.draft.test.ts)
│                                           # turnStartedAt, lastFrameAt, tookTurn; watchdog clears streaming;
│                                           # composing drafts; answerProposal; retryTurn
├── data/ domain/                           # proposal apply and skip through the gateway
├── components/bridle/chat/Alert.vue        # new
├── components/bridle/chat/Provider.vue     # mounts the alert above the queue; posts seen
├── components/bridle/chat/Input.vue        # draft from the store; copper outline and caption
└── i18n/locales/en.json

app/slices/agent/
├── utils/activityKinds.ts (+ .test.ts)     # the one table
├── utils/indicator.ts (+ .test.ts)         # indicatorFor: the one rule
├── utils/motionBudget.ts (+ .test.ts)      # which nodes may breathe
├── utils/agentStatus.ts                    # the rail reads this; no second table
├── stores/activity.ts (+ .test.ts)         # byAgent, exchanges, connection; resetForAccount
├── data/activity.gateway.ts                # snapshot + socket
├── composables/useAgentIndicator.ts        # store + bridle getters -> indicatorFor
├── composables/useActivityFeed.ts          # connect, resync, the 10 s loss rule
├── components/agent/workspace/Sheet.vue    # status line, ring, visible when folded
├── components/agent/workspace/TurnRing.vue # new: ring and step marks, used by sheet and node
├── components/agent/workspace/RailItem.vue # edge bar, kind word; pulse on running removed
├── components/agent/workspace/Orbit.vue    # node ring, lit lines, budget, live reduced motion
├── components/agent/workspace/Provider.vue # starts the feed; the motion switch in the toolbar
└── i18n/locales/en.json

app/slices/common/
├── composables/useMotionPref.ts (+ .test.ts)   # html[data-motion], ui:motion, follows the system
├── composables/useSecondTick.ts                # one shared clock, runs only while needed
├── composables/useTabTitle.ts (+ .test.ts)     # hidden-tab mark
├── components/layout/Announcer.vue             # one polite status region
└── i18n/locales/en.json

app/slices/user/auth/plugins/accountScope.client.ts   # + activity store

admin/slices/bridle/
├── utils/composerDraft.ts (+ .test.ts)     # twin
├── utils/storageKeys.ts (+ .test.ts)       # twin: + draft key
├── stores/bridle.ts                        # draft on the conversation record; cleared on New chat
└── components/bridle/Input.vue             # draft from the store

docs/state.md                               # the activity store and the draft key, as worked examples
package.json                                # version bump for the release
```

**Structure Decision**: one new API slice, `activity`, because the feed belongs to none of the four slices whose facts it reads and must not reach into their internals. In the consoles, existing slices only: no new app slice, since the surfaces are the agent workspace's and the turn is the chat's.

## Delivery

One ticket, three PRs into `main`, each shippable alone and in this order:

1. **The draft** (Story 3), both consoles. No API. Smallest and independent, so it does not wait for the rest.
2. **The open agent** (Stories 1, 2, 7, 8 for the open agent): turn phase, status line and ring, alert block with the app answering requests, quiet state, motion switch, announcer, tab title. No new API surface; it runs on what the conversation socket already brings.
3. **The fleet** (Stories 4, 5, 6): the migration, `lastSeenAt`, the `activity` slice and its socket, the activity store, the list, the map, exchanges, `list_agents`. API and app ship in the same release; the app treats a missing feed as "lifecycle only", so a console loaded before the API is harmless.

Each PR bumps the root version (no bump, no release), names the commands it ran, states the twin check in words, and carries a Playwright pass at 1440 px and 390 px. After each merge the `Release Platform` run and its tag are checked and the ticket gets a line. The ticket goes to Done after the third has shipped.

The Client-1 fork takes all of it with its next catch-up merge. The fork has a global JWT guard that upstream lacks; the personal socket authenticates at its own handshake, so it does not depend on either.

## Risks

| Risk | Answer |
|------|--------|
| A turn's state is in memory: an API restart forgets it | The socket sends `resync`, the snapshot rebuilds from rows; a turn that was open shows as unfinished or as a new reply, whichever the index says. Never a stale "working". |
| "Waiting for you" exists only for held file changes | Stated in the spec. Plain-text questions from an agent are a runtime change and a separate ticket. |
| How lively "analysing" looks depends on how often a runtime reports steps | The state breathes on its own; step marks are only for the open agent. Measured on a real long turn and recorded in the PR. |
| The map with 200 nodes | One opacity-only element per node, a budget of 8 moving, pause off-screen. Measured in quickstart scenario 10. |
| Owners share one chat identity (CLEAN-273) | Two Owners share marks as they already share the conversation. Not made worse; noted on that ticket. |

## Complexity Tracking

No violations to justify.
