# Research: The Orbit layout for the user console

Phase 0 of [plan.md](./plan.md). Each decision is checked against the code on `main` at v0.3.213 and against the prototype (a Claude Design bundle, unpacked and served locally; its sample agent names are client names and stay out of the repository).

## R1. Where the new frame lives

**Decision**: The signed-in frame is drawn by the existing `LayoutProvider` (`app/slices/common/components/layout/Provider.vue`, used by `layouts/default.vue`): when the person is signed in it renders the new left column plus the page; a visitor keeps today's header. No page changes its `definePageMeta`.

**Rationale**: Every signed-in console page (`/agents`, `/agents/:id`, `/agents/create`, `/profile`, `/templates`, `/chats/:id`) already uses the default layout; the landing, install, share and auth pages use their own layouts and are untouched. One switch in one component moves all of them into the frame (FR-005).

**Alternatives considered**: A new `console` layout set on each page — six `definePageMeta` edits and a second header to keep for `/templates`, which visitors can open. Rejected.

## R2. The agents column

**Decision**: The left column is a new `AgentNavColumn` in the `agent` slice, built from the existing `AgentWorkspaceRail` / `AgentWorkspaceRailItem` (status line, pin, last activity, owner filter, ⌘K search) and the shared `useAgentFleet()` poll; the brand, Create agent (`useNewAgentEntry`), Connect a client and the account menu (moved from the header: profile, language, motion pause, sign out) sit around it. The common layout composes it.

**Rationale**: The rail already renders every state the prototype draws ("waits for your decision", "new reply", "working", "error") from the agent store; only its placement and its collapsed form (avatars with status dots) are new. The fleet poll is already shared, so mounting the list on every signed-in page adds no second poll.

**Alternatives considered**: Drawing the list afresh from the prototype's markup — would duplicate the status-line logic in `RailItem.vue` (344 lines) and drift from it.

## R3. The workspace: four columns instead of map-or-list

**Decision**: `AgentWorkspaceProvider` keeps its data and actions (fleet, open agent, first launch, turn status region, delete, identity editor, node-menu actions with their failure line) and changes only its template: conversations column | chat | configuration column. The `orbit` / `list` view switch and its `agent:view` key are removed: the list is always the left column, the map opens on demand (R5).

**Rationale**: All behaviour the spec asks to keep (FR-011, FR-013, FR-018, FR-021) is in this component already; rearranging the template keeps it.

**Alternatives considered**: A new workspace component beside the old one — two copies of the same actions until the old is deleted.

## R4. The conversations column

**Decision**: The column reuses `ChatHistoryList` (groups Today / This week / Earlier via `groupClosed`, search, retry) with the open conversation as the "going on now" row at the top, `BridleChatNewChat` for New chat with its confirmation, and a Sync button that refreshes the list. Opening a past conversation keeps using the panel address (`panelLocation`) so Back and reload keep working; the live chat stays mounted under it (`v-show`), as today (FR-011).

**Rationale**: Grouping, search, the confirmation copy ("the dialogue moves to history, the agent starts clean") and the address scheme exist; only their place changes.

## R5. The Orbit in three sizes

**Decision**: `AgentWorkspaceOrbit` gains a `mini` mode (dots only: no labels, no hub logo, no node menu, no drift) used above the configuration; choosing it opens an overlay that holds today's map (legend, search with dimming, owner filter, node menu, failure line, explanatory note) and closes with its button or Escape, focus returning to the mini map (FR-019–FR-022). On a phone the mini map sits in the top bar.

Built as its own component, `OrbitMini`, on the shared `orbitLayout`, not as a mode of `AgentWorkspaceOrbit`. The flight lays the full map out once and moves its parts by transform and opacity from the small map's measured dots; only an empty panel changes size. Resizing the live map instead was tried first and drew the full map crushed into the small box.

On the full map every way of choosing a node opens `AgentWorkspaceNodeMenu`: today a left click emits `select` (opens the chat) and only right click, long press, the menu key or Shift+F10 open the menu; the left click, Enter and Space join them (FR-021a, the user's decision). The admin hub in the middle keeps opening its chat.

**Rationale**: One layout function for all sizes keeps a node where the person saw it when the map grows (the prototype calls it "one block in three sizes"). The component already measures itself with a `ResizeObserver`, so it scales to its box.

**Alternatives considered**: A separate static thumbnail — would place nodes differently from the map it opens.

## R6. The configuration column

**Decision**: `AgentWorkspaceSheet` becomes the configuration column, in the prototype's order: header (avatar, name, status line, Restart / Stop-Start / Pin / Delete), Personality (three read-only tabs from `agentStore.loadIdentity`, Edit opens `AgentIdentityEditor`), Tool servers, About the agent (template and what it brings, resources, access with origins, created by and when). Start-up steps, the turn line and the refresh-failed notice stay in it (FR-018). The chat/history switch that sat in the sheet moves to the conversations column.

**Rationale**: The identity route admits whoever manages the agent (`@ManagesAgent`, roles Owner/Admin/User), the same audience as Edit, so the tabs show exactly when Edit does (FR-015). Everything else in "About" is already on the sheet.

## R7. Tool servers on a placeholder

**Decision**: The block reads a list of `{ name, state }` from one function in the agent slice that returns an empty list today, marked `shortcut: placeholder until per-agent tool state is readable by the person, then read agentStore.fetchToolState`. The block shows its empty state. No API change.

**Rationale**: The user's decision (2026-12-28): another piece of work opens the per-agent tool state to people; the block must exist and be wired later. `GET /agents/:id/tool-state` is Owner/Admin only today, and `useAgentToolState` / `agentStore.fetchToolState` are the read path the block will switch to.

## R8. Message bubbles

**Decision**: `BridleChatBubble` in `app` takes the prototype's palette: the person's bubble `#4a2f27` with a 1 px copper border at 28 %, light text, 18 px corners with 5 px bottom-right, at most 78 % wide; the agent's answer has no bubble and `BridleChatMessage` drops the avatar beside it. The copper glow at the top of the message area (`agent/chat/Provider.vue`) stays (FR-012a, FR-012b).

**Rationale**: The bubble is one component shared by the live chat, history, the public share page and the landing's agent dock. Giving it one look keeps every place where a person talks to an agent the same; a per-page variant would thread a prop through the bridle provider and message for no gain the user asked for. This amends the spec's assumption that the public pages keep their look in one respect: their chat bubbles change with the console's. The admin console's bubble (twin slice `bridle`) is not changed; `chat-md.css`, which is pinned byte-for-byte between the consoles, is not touched.

**Amended 2026-12-28 (user)**: the share page takes the new look; the landing's demo agent (`common/components/landing/agent/Dock.vue`) keeps today's. So `BridleChatBubble` gets a `look` prop, `'console'` (the new palette, default) or `'classic'` (today's primary-coloured bubble for the person, muted bubble with avatar for the agent); `BridleChatProvider` and `BridleChatMessage` pass it down, and the Dock passes `look="classic"` to its provider and to its own greeting bubble.

## R8a. What the prototype draws and this work does not

Found by shooting every state of the prototype beside the console (2026-12-28). These would be new capabilities, not a new look: Confirm / Decline on a file proposal in the chat (the card is read-only for a person here), and copy / rate under an answer of the live chat (both exist for a closed conversation only). Tool servers: R7.

## R9. Collapsing and breakpoints

**Decision**: Three collapse flags (agents, conversations, configuration) are kept in `localStorage` under one key, `console:layout`, read by a `useConsoleLayout()` composable in `common` (the motion preference, `useMotionPref`, is the pattern). Widths: ≥ 1280 px all four columns; 1024–1279 px agents as avatars, conversations behind a button in the chat header, configuration beside the chat; < 1024 px one column with a top bar, lists and configuration as panels over the chat.

**Rationale**: Matches the prototype at 1440, 1024 and 390 px. 768 px falls in the phone layout, where a three-column arrangement would leave the chat narrower than on a phone.

## R10. Twin consoles and checks

**Decision**: Only `app` changes. Twin slices touched in `app`: `agent`, `chat`, `common`, `bridle` (Bubble, Message). Their `admin` twins are looked at and left as they are: admin has its own layout and its operators' workspace, and the redesign is for the user console (FR-026). The files pinned between consoles by `scripts/*-twin.test.ts` (`chat-md.css`, `launchSteps`, `origin`, `viewableTypes`) are not edited.

**Checks**: `bun test slices` in `app` for new pure helpers (layout flags, orbit summary line); `npx nuxt typecheck` in `app`; `bun run test:scripts` (locale and route checks); Playwright on a local console at 390, 768, 1024, 1440 px, never on production.
