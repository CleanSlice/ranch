# Tasks: The Orbit layout for the user console

**Input**: Design documents from `specs/054-orbit-layout/` (plan.md, spec.md, research.md, data-model.md, contracts/ui.md, quickstart.md)
**Task**: [RANCH-137](https://tasks.dreamvention.com/dreamvention/browse/RANCH-137/)

**Tests**: Unit tests only for the new pure helpers (layout flags, orbit summary), as the plan says; the rest is proven by the Playwright visual check in quickstart.md.

**Running tests**: A checkpoint names the affected tests, never the whole suite: `cd app && bun test slices/<slice>`. The whole suite appears once, as the last task before the PR; CI runs everything on every pull request. The reason is in `CLAUDE.md`, *Running tests*.

**Paths**: all under `app/slices/` unless written otherwise. Read each component in full before changing it; keep every `data-*` hook that today's checks or scripts use, and add the hooks named in contracts/ui.md.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task)
- **[Story]**: US1–US5 from spec.md

---

## Phase 1: Setup

- [X] T001 Bring up the local console for visual checks (portable Postgres stand without Docker, mocked workflows, `app` dev server), signed in as an account with ≥ 6 agents in different states (running, starting, stopped, error, waiting for the person, one pinned, one the person only uses) and one agent with past conversations; note the URL and credentials in the scratchpad, not in the repo
- [X] T002 Take "Before" Playwright screenshots of `/agents/<id>` at 390, 1024 and 1440 px into the scratchpad (for the PR's Before | After pair)
- [ ] T003 Write the action inventory of today's workspace (every button and menu item in rail, map, node menu, sheet, chat header, history) into the scratchpad, to tick off against the new layout (SC-001)

---

## Phase 2: Foundational (blocks every story)

- [X] T004 [P] Create `common/utils/consoleLayout.ts`: type `IConsoleLayout { agents: boolean; threads: boolean; config: boolean }`, `parseConsoleLayout(raw: string | null)` (unreadable or foreign → all false, unknown fields ignored) and `serialiseConsoleLayout()`; key constant `CONSOLE_LAYOUT_KEY = 'console:layout'`
- [X] T005 [P] Unit test `common/utils/consoleLayout.test.ts`: null, garbage, partial object, extra fields, round trip
- [X] T006 Create `common/composables/useConsoleLayout.ts` on the pattern of `useMotionPref`: shared reactive flags read once on the client, `toggle(name)` writes them back; SSR returns defaults
- [X] T007 [P] Create `agent/utils/orbitSummary.ts`: from a list of agents → `{ running, total, failed }` using the same status buckets the map legend uses in `agent/components/agent/workspace/Provider.vue` (`legend` computed); export it and make the workspace legend use the same function
- [X] T008 [P] Unit test `agent/utils/orbitSummary.test.ts`: empty list, all running, mixed with errors, unknown status
- [X] T009 Add the new English keys to the owning slices' `en.json` (common: account menu, column names, collapse/expand labels, panel buttons; agent: configuration sections, tool servers empty state, orbit summary line and open/close labels, nav column; chat: conversations column title, going on now, sync); run `bun run i18n:sync` to generate `ru`

**Checkpoint**: `cd app && bun test slices/common slices/agent/utils` passes.

---

## Phase 3: User Story 1 — four-column workspace (P1) 🎯 MVP

**Goal**: agents | conversations | chat | configuration on a wide screen, header gone, account menu in the left column.

**Independent Test**: quickstart steps 1–5, 9 (agents and conversations columns), 10 (account menu) at 1440 px.

- [X] T010 [US1] Create `common/components/layout/AccountMenu.vue`: button with initials, name and role (logic moved from the header in `common/components/layout/Provider.vue`: `roleKey`, `userInitials`), menu with Profile (`NuxtLinkLocale` to `/profile`), Language (the existing `setLocale` switch), Pause motion (`useMotionPref`, `aria-pressed`), Sign out (`onLogout`); closes on Escape and outside click; `data-account-menu`
- [X] T011 [US1] Create `agent/components/agent/nav/Column.vue` (`AgentNavColumn`): `nav` landmark `data-console-nav` with brand, collapse button (`useConsoleLayout().toggle('agents')`), the existing `AgentWorkspaceRail` (search with ⌘K / Ctrl+K moved from the workspace's `onGlobalKeydown`, owner filter, rows), Create agent via `AgentCreateEntry` / `useNewAgentEntry`, Connect a client (link to the existing client-connection place in profile), and `<AccountMenu />` at the bottom; selecting an agent navigates to `/agents/:id` through `useLocalePath`
- [X] T012 [US1] Add the collapsed form to `agent/components/agent/workspace/RailItem.vue` (or a `collapsed` prop on `Rail.vue`): avatar with status dot only, name and status line in `title` and the accessible name; add `data-nav-agent="<id>"` to rows
- [X] T013 [US1] Rework `common/components/layout/Provider.vue`: signed in → a full-height row of `<AgentNavColumn />` and the page slot (no header, no footer, no container on workspace pages; the existing `isFlush` decides padding for the other pages); visitor → today's header and footer unchanged; keep `useHead` (dark class, title) and the registration check for visitors
- [X] T014 [US1] Rework the template of `agent/components/agent/workspace/Provider.vue` into three regions after the nav: conversations column (`section` `data-console-threads`), chat (`main`, keep `data-agent-pane`), configuration column (`aside` `data-console-config`); remove the `orbit`/`list` view switch, `VIEWS`, `VIEW_KEY` and the rail aside; keep the turn status region, first launch overlay, delete confirm, identity editor, node-menu `onAct` and its failure line; height becomes `h-dvh` (no header above it)
- [X] T015 [US1] Build the conversations column from `chat/components/chat/history/List.vue`: header (title, Sync → the list's refresh, collapse → `toggle('threads')`), `BridleChatNewChat` with its confirmation, search, a "going on now" row for the live conversation above the groups (marked current when the chat is shown), groups unchanged; opening a row goes through `toConversation` (panel address), the live chat stays mounted with `v-show` (FR-011)
- [X] T016 [US1] Chat header in `agent/components/agent/chat/Provider.vue` (compact mode): status dot, agent name, `/`, the open conversation's title (live one: its title or "New chat"), Share (as today, when `canShareOpen`), conversations button (shown when the column is collapsed or below 1280 px), configuration toggle `data-config-toggle` (`toggle('config')`); keep the copper glow on the message area (FR-012b)
- [X] T017 [P] [US1] Bubble palette in `bridle/components/bridle/chat/Bubble.vue`: prop `look?: 'console' | 'classic'` (default `'console'`); console → person: `bg-[#4a2f27] border border-[rgba(242,163,110,0.28)] rounded-[18px] rounded-br-[5px] text-foreground`, max width 78 % (values from the prototype, say so in a comment); agent: no fill, no padding box, `chat-md`; classic → today's classes unchanged
- [X] T018 [P] [US1] `bridle/components/bridle/chat/Message.vue`: prop `look`, passed to the bubble; in `console` look no `BridleChatAvatar` beside the agent's answer
- [X] T019 [US1] `bridle/components/bridle/chat/Provider.vue`: prop `look` (default `'console'`) passed to every `BridleChatMessage`; `common/components/landing/agent/Dock.vue`: `look="classic"` on its `BridleChatProvider` and on its greeting `BridleChatBubble` (landing's demo agent unchanged, user 2026-12-28)
- [ ] T020 [US1] Check `chat/components/chat/message/Bubble.vue` and `chat/components/chat/history/Conversation.vue` (history reading) render with the console look; `share/components/share/page/Provider.vue` takes the console look (default)
- [X] T021 [US1] Visual check US1 at 1440 px (quickstart 1–5, 9–11) with Playwright on the local console; console and network clean; fix what differs from the prototype

**Checkpoint**: `cd app && npx nuxt typecheck` clean; comment on RANCH-137.

---

## Phase 4: User Story 2 — configuration column (P1)

**Goal**: everything the sheet does, in the prototype's order, beside the chat.

**Independent Test**: quickstart step 6 and 7, for a managed agent and for one the person only uses.

- [X] T022 [US2] Reorder `agent/components/agent/workspace/Sheet.vue` into the configuration column: header (avatar, name, status line, Restart, Stop/Start, Pin/Unpin, Delete → existing emits); remove the chat/history switch from it (now in the conversations column); keep start-up steps, turn line, refresh-failed notice with retry, ownership note, origins (FR-018)
- [X] T023 [US2] Personality section in `Sheet.vue`: title, Edit (emits `identity`), tabs Character / About you / Routine (`SOUL.md`, `USER.md`, `HEARTBEAT.md`, the editor's `FILES` map) with `data-identity-tab`, showing the file text read-only from `agentStore.identityFor(id)`, loaded once with `agentStore.loadIdentity(id)` when the column shows a managed agent; loading and failed states; absent for an agent the person may not manage
- [X] T024 [P] [US2] Create `agent/utils/toolServers.ts`: type `IToolServerRow { name: string; state: 'connected' | 'retrying' | 'refused' }` and `toolServersFor(agentId): IToolServerRow[]` returning `[]` with the comment `// shortcut: placeholder until the person can read the agent's tool state (another task opens it); then read agentStore.fetchToolState`
- [X] T025 [US2] Create `agent/components/agent/workspace/ToolServers.vue` (`data-tool-servers`): title, "N of M" when there are rows, a row per server with a coloured dot and its state word, empty state text when there are none; used in `Sheet.vue` after Personality
- [X] T026 [US2] "About the agent" block in `Sheet.vue`: template and what it brings (skills, tool servers, knowledge bases counts as today), resources, access (public / domains / limits, origins), created (date through `useFormat()`, by you / by name); dates and numbers through the console's format module
- [X] T027 [US2] Collapse of the configuration column: `useConsoleLayout().config` hides the `aside`; the chat header toggle shows pressed state
- [ ] T028 [US2] Visual check US2 at 1440 px: managed agent (all actions, identity editor save, delete confirm), only-used agent (no management, ownership note), collapse + reload

**Checkpoint**: typecheck clean; comment on RANCH-137.

---

## Phase 5: User Story 3 — the Orbit on demand (P2)

**Goal**: small Orbit above the configuration, full map as an overlay, one menu for every click.

**Independent Test**: quickstart step 8.

- [X] T029 [US3] `agent/components/agent/workspace/Orbit.vue`: prop `mini?: boolean` — dots only (no labels, no hub logo, no node menu, no drift animation, no keyboard focus per node), the open agent marked; the whole mini map is one button "Open orbit" (`data-orbit-mini`) emitting `expand`
- [X] T030 [US3] Same file: on the full map a left click on a node opens `AgentWorkspaceNodeMenu` like a right click does, and Enter / Space on a focused node do too (FR-021a); the admin hub keeps emitting `select`; read `NodeMenu.vue` first and add an imperative `open()` or a `v-model:open` rather than synthesising a contextmenu event
- [X] T031 [US3] Create `agent/components/agent/workspace/OrbitOverlay.vue` (`data-orbit-full`, `role=region` named "Agents orbit"): fixed over the console, header with title, legend (counts per status), search (dimming), owner filter, close button; the full `AgentWorkspaceOrbit`; the note "Closer to the centre: more CPU and memory…"; the node-menu failure line; Escape and the close button close it and return focus to the opener; `Open chat` from the menu closes it and navigates
- [X] T032 [US3] In the configuration column (`Sheet.vue` top or the workspace `aside`): the mini Orbit with the summary line from `orbitSummary` ("N of M running, K errors") and the "Orbit" expand button; wire `expand` → overlay open state in `workspace/Provider.vue`
- [X] T033 [US3] Motion: drift, pulse and dash animations of the mini map, the overlay and the layout honour `useMotionPref` paused and `prefers-reduced-motion` (FR-024)
- [X] T034 [US3] Visual check US3 at 1440 px: open from mini, legend counts, search dims, left and right click give the same menu, each menu action, failure line, Escape returns focus

**Checkpoint**: typecheck clean; comment on RANCH-137.

---

## Phase 6: User Story 4 — tablet and phone (P2)

**Goal**: the three widths of contracts/ui.md.

**Independent Test**: quickstart step 12 at 1024, 768, 390 px.

- [X] T035 [US4] Widths in `common/components/layout/Provider.vue` and `agent/components/agent/nav/Column.vue`: ≥ 1280 column (collapsible), 1024–1279 avatars only, < 1024 hidden (opened as a panel)
- [X] T036 [US4] Widths in `agent/components/agent/workspace/Provider.vue`: conversations column only ≥ 1280 (and not collapsed); configuration column ≥ 1024 (and not collapsed); below 1024 the chat takes the width
- [X] T037 [US4] Phone top bar (< 1024) in `workspace/Provider.vue`: agents button, conversations button, status dot + agent name, configuration button, mini Orbit (opens the overlay); replaces today's `rail.switch` bar
- [X] T038 [US4] Phone panels: agents (the nav column content), conversations, configuration — each a full-screen panel over the chat with a close button and Escape, focus trapped while open; choosing an agent or a conversation closes the panel; generalise today's `railOverlayOpen` into one `panel: 'agents' | 'threads' | 'config' | null`
- [X] T039 [US4] Wide content: messages, proposals (diffs), tables and code scroll inside themselves; no horizontal page scroll at 390 / 768 / 1024 / 1440
- [X] T040 [US4] Visual check US4 at 1024, 768 and 390 px: layout per contract, each panel opens and closes, send a message, open a past conversation, open the map; `document.documentElement.scrollWidth <= innerWidth` at each width

**Checkpoint**: typecheck clean; comment on RANCH-137.

---

## Phase 7: User Story 5 — the rest of the console in the frame (P3)

**Goal**: profile, templates, create agent, first launch, `/chats/:id`, the empty state — inside the frame.

**Independent Test**: quickstart step 10 and the empty-state check.

- [X] T041 [US5] Walk `/profile`, `/templates`, `/agents/create`, `/chats/:id`, `/agents` (no agents / no access / load failed states in `agent/pages/agents/index.vue`) inside the frame at 1440 and 390 px; fix spacing so each page fills the space right of the nav (container and padding kept for non-workspace pages)
- [ ] T042 [US5] First launch (`agent/components/agent/launch/FirstLaunch.vue`): still covers the workspace area (not the nav) and Open chat lands in the new layout
- [ ] T043 [US5] A person with no agents: the nav shows Create agent; the main area shows the existing empty state leading to creating one

---

## Phase 8: Polish & cross-cutting

- [X] T044 [P] Twin check: grep each touched component and helper (`Bubble`, `Message`, `Provider` of bridle chat, `Sheet`, `Orbit`, `NodeMenu`, `Rail`, `RailItem`, `List`, layout `Provider`) in `admin/slices/`; confirm admin is untouched and note why it needs nothing (own operator layout, FR-026)
- [ ] T045 [P] Accessibility pass at 1440 and 390: landmarks named, every button named, focus ring visible, menus and panels reachable and closable with the keyboard, ⌘K works; no new serious or critical issue (SC-005)
- [ ] T046 [P] Action inventory from T003 ticked against the new layout: none missing (SC-001)
- [X] T047 Remove what the redesign left unused (the view switch keys `orbit.view_*` if no longer used, the header markup only visitors no longer need, dead props), with `bun run i18n:sync` after key removal
- [X] T048 `cd app && npx nuxt typecheck`; `bun run test:scripts` (locale, route, twin files); `bun run locale:check`, `bun run route:check`
- [X] T049 Full gate, once, before the PR: `cd app && bun test slices`
- [ ] T050 "After" Playwright screenshots at 390, 1024 and 1440 px; upload Before / After to the `pr-screenshots` release
- [ ] T051 Version bump (`bun run release minor` — a visible redesign), commit `feat(app): the Orbit layout (RANCH-137)`, PR into `main` with the plain-language description, Before | After pair, twin-check sentence and the commands run; link the PR on RANCH-137
- [ ] T052 Merge when CI is green, watch the release run and the tag's deploy, check production with `curl`; move RANCH-137 to Done with the release tag in a comment; log time

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → US1 (Phase 3). US1 creates the frame and the regions every later story fills.
- US2, US3 depend on US1's regions; they touch different files except `Sheet.vue` (US2 T022–T026, US3 T032) — do US2 before US3's T032.
- US4 depends on US1–US3 (it decides when each region shows).
- US5 depends on US1 (the frame).
- Polish after all stories.

## Parallel opportunities

- Phase 2: T004/T005 with T007/T008.
- US1: T017 and T018 (bubble, message) while T010–T016 build the frame.
- US2: T024 (placeholder source) with T022/T023.
- Polish: T044, T045, T046.

## Implementation strategy

MVP is US1 + US2 (both P1): the four columns with the configuration in place already replace today's workspace without losing anything. Then US3 (map on demand), US4 (tablet, phone), US5 (other pages in the frame). One PR at the end, with a checkpoint comment on RANCH-137 after each story; the branch stays usable after each.
