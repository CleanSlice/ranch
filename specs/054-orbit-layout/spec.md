# Feature Specification: The Orbit layout for the user console

**Feature Branch**: `feat/RANCH-137-orbit-layout`

**Created**: 2026-12-28

**Status**: Draft

**Task**: [RANCH-137](https://tasks.dreamvention.com/dreamvention/browse/RANCH-137/)

**Supersedes the layout of**: `specs/026-app-console-redesign` and `specs/017-compact-agent-workspace` (their behaviour stays; their arrangement on screen is replaced).

**Input**: User description: "Rework the design of the user console (`app`). The prototype is the design file «Консоль RANCH — новая раскладка, Орбита открыта». Study it and implement it; it was drawn over what the console already does. Check with Playwright and do not forget the responsive layout."

## Context

Today a signed-in person sees a header across the top (brand, motion pause, language, profile, sign out) and, below it, the agent workspace: either the Orbit map with the agent's cockpit beside it, or a list of agents with the cockpit taking the rest. The cockpit stacks the agent's sheet over its chat; past conversations replace the chat when opened.

The prototype rearranges the same things into columns that a person reads left to right: **who** (agents), **which conversation**, **the conversation itself**, and **what this agent is** (its configuration, with the Orbit as a small map above it). The header disappears into the left column. The Orbit stops being a mode the page switches into and becomes a map that opens over everything when asked for.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Work with an agent in the four-column layout (Priority: P1)

A person opens the console on a laptop. On the left they see their agents with a status line each ("waits for your decision", "new reply", "running", "error"), a search, and at the bottom Create agent, Connect a client and their account. Choosing an agent shows, next to the list, that agent's conversations grouped by time (going on now, today, this week, earlier), with New chat and a search. In the middle is the open conversation with the agent's name and the conversation's title at the top, Share, and the composer at the bottom. On the right is the agent's configuration.

**Why this priority**: This is the screen people spend their time on; every other story hangs off it. Shipped alone, it already replaces today's workspace.

**Independent Test**: Sign in as a person with several agents, open one, send a message, open an older conversation from the conversations column, come back to the current one. Everything the old workspace allowed in the chat is reachable without leaving the screen.

**Acceptance Scenarios**:

1. **Given** a signed-in person with agents, **When** they open the console on a wide screen, **Then** they see the agents column, the conversations column, the chat and the configuration column side by side, and no header across the top.
2. **Given** the agents column, **When** the person types in its search, **Then** the list narrows to agents whose name matches, and an empty result says that no agent has that name.
3. **Given** an agent is open, **When** the person picks another agent in the left column, **Then** the conversations, the chat and the configuration switch to that agent, and the text the person had typed for the first agent is still there when they come back to it.
4. **Given** the conversations column, **When** the person opens a past conversation, **Then** it opens in the middle for reading, and the current conversation is one click away and was not interrupted.
5. **Given** the conversations column, **When** the person chooses New chat, **Then** they are asked to confirm that the current dialogue moves into history and the agent starts from a clean slate, and only on confirmation does it happen.
6. **Given** the agents column or the conversations column, **When** the person collapses it, **Then** the agents column shrinks to avatars with status dots, the conversations column hides behind a button in the chat's header, and both choices survive a reload.
7. **Given** the left column, **When** the person opens the account menu, **Then** they find Profile, the language switch, pausing the motion, and Sign out, with their name and role on the button.

---

### User Story 2 - See and change what an agent is, beside the chat (Priority: P1)

Next to the chat, the configuration column shows the open agent: its avatar, name and status line; Restart, Stop or Start, Pin or Unpin, and Delete; its personality as three tabs (Character, About you, Routine) with Edit; and "About the agent": the template it was built from, its resources, its access, and when and by whom it was created.

**Why this priority**: Today the sheet above the chat carries these; the new layout must not lose any of them, or the redesign takes away capability.

**Independent Test**: For an agent the person manages, use every action from the configuration column and see the result: it restarts, stops, starts, pins, the personality editor opens and saves, delete asks first and removes it. For an agent the person may only use, the management actions are absent.

**Acceptance Scenarios**:

1. **Given** an agent the person manages, **When** they look at the configuration column, **Then** they see Restart, Stop (or Start when it is stopped), Pin (or Unpin) and Delete, and each works as it does today.
2. **Given** the personality section, **When** the person switches between Character, About you and Routine, **Then** the text of that file is shown for reading; **When** they choose Edit, **Then** the personality editor opens over the page, and saving behaves as today (including the restart it needs).
3. **Given** Delete, **When** the person chooses it, **Then** a confirmation appears first, and only confirming removes the agent and moves them to another agent or to the empty state.
4. **Given** an agent the person may only use (not manage), **When** they look at the configuration column, **Then** the management actions and the personality editor are not offered, and the column says whose agent it is, as today.
5. **Given** the configuration column, **When** the person collapses it with the button in the chat's header, **Then** the chat takes its width, and the choice survives a reload.
6. **Given** an agent that is starting, failing or waiting for the person, **When** the configuration column is open, **Then** its status line and the agent's line in the left column say so in the same words and colours.

---

### User Story 3 - The Orbit as a map that opens on demand (Priority: P2)

Above the configuration sits a small Orbit: every agent as a dot on rings, the open one marked, with a line under it ("7 of 10 running, 1 error"). Choosing it opens the Orbit over the whole console: a legend with the count per status, a search, the agents laid out by resources (more CPU and memory closer to the centre, agents without a pod on the outer ring), lines between agents that can call each other, and a note explaining this. Choosing an agent on the map opens its menu: Open chat, Pin, Stop, Restart, Personality, Delete. The map closes with its close button or Escape.

**Why this priority**: The Orbit is the console's signature view and already exists; moving it from "a page mode" to "a map on demand" is what makes room for the four columns, but the console works without opening it.

**Independent Test**: Open the map from the small Orbit, find an agent with the search, use each item of its menu, close the map with Escape and see the console where it was.

**Acceptance Scenarios**:

1. **Given** the small Orbit, **When** the person chooses it, **Then** the full map opens over the console, with the legend counts matching the agents' statuses.
2. **Given** the full map, **When** the person types in its search, **Then** the agents that do not match are dimmed and keep their places.
3. **Given** an agent on the map, **When** the person chooses it, **Then** a menu opens with that agent's name, status and resources, and the actions they are allowed for that agent; Open chat closes the map and opens that agent's conversation.
4. **Given** an action from the map's menu fails, **When** it comes back, **Then** the person is told which action failed for which agent, as today.
5. **Given** the full map, **When** the person presses Escape or the close button, **Then** the map closes and focus returns to where it was.
6. **Given** the person has paused the motion, or the system asks for reduced motion, **When** the Orbit is shown in any size, **Then** nothing drifts or pulses.

---

### User Story 4 - The same console on a phone and a tablet (Priority: P2)

On a phone the console is one column: the conversation, with a bar on top holding a menu button (agents), a conversations button, the agent's name with its status dot, a configuration button and the small Orbit. Each list or the configuration opens as a panel over the chat and closes back to it. On a tablet the agents column is avatars only, the conversations are behind a button, and the configuration stays on the right.

**Why this priority**: Part of the request ("не забывай про адаптив"); the current workspace already works on a phone and must not get worse.

**Independent Test**: At 390 px wide, switch agent, open a past conversation, use the configuration and the map, send a message; nothing overflows sideways and every control is reachable with a thumb.

**Acceptance Scenarios**:

1. **Given** a 390 px wide screen, **When** the console opens, **Then** the chat fills the width, the top bar shows the agent and the four buttons, and nothing scrolls sideways.
2. **Given** the phone layout, **When** the person opens the agents, the conversations or the configuration, **Then** it opens as a panel over the chat with a way to close it, and choosing an agent or a conversation closes the panel.
3. **Given** a tablet-width screen, **When** the console opens, **Then** the agents column shows avatars with status dots, the conversations are behind a button in the chat's header, and the configuration column is beside the chat.
4. **Given** any width, **When** the person types a long message or the agent answers with a wide block (a code diff, a table), **Then** the block scrolls inside itself and the page does not.

---

### User Story 5 - The rest of the signed-in console lives in the same frame (Priority: P3)

Profile, Templates, Create agent, Connect a client and the first launch of a new agent are reached from the left column and shown in the space to its right, so the person never meets the old header again.

**Why this priority**: Without it, leaving the workspace would drop the person into the old look; but those pages keep their content, only their frame changes.

**Independent Test**: From the left column open Profile, Create agent and Connect a client; each shows its existing content with the left column still there, and the way back to an agent is one click.

**Acceptance Scenarios**:

1. **Given** the left column, **When** the person chooses Create agent, **Then** the existing create flow opens to the right of the column, and a created agent appears in the list and opens.
2. **Given** the account menu, **When** the person chooses Profile, **Then** the profile page opens to the right of the column with its current content.
3. **Given** Connect a client, **When** the person chooses it, **Then** they reach today's place for connecting a client.
4. **Given** a person with no agents yet, **When** they open the console, **Then** they see the left column with Create agent and an empty state in place of the chat that leads to creating one.

### Edge Cases

- A person with one agent, or with dozens: the agents column scrolls inside itself; the small Orbit still fits and the full map stays readable.
- An agent with no conversations yet: the conversations column says so and offers New chat.
- The agent's record or its list fails to load: the column that could not load says so and offers a retry, the other columns keep working.
- An agent is deleted from elsewhere while open: the person is moved to another agent or the empty state, without an error page.
- A long agent name or conversation title: it is cut with an ellipsis and shown whole on hover or in the screen reader label.
- Russian and English: every label, status line and date follows the active language; long Russian words do not break the columns.
- The public share page, the landing page, install, sign-in and sign-up are outside this frame and do not change.
- Keyboard only: every column, the account menu, the map and the agent menu are reachable and closable with the keyboard; ⌘K / Ctrl+K focuses the agent search as today.

## Requirements *(mandatory)*

### Functional Requirements

**Frame**

- **FR-001**: The signed-in console MUST replace the top header with a left column holding the brand, an agent search, the list of agents, Create agent, Connect a client, and an account button that opens a menu with Profile, the language switch, pausing the motion and Sign out.
- **FR-002**: On a wide screen the console MUST show, left to right: the agents column, the conversations column, the chat, and the configuration column with the small Orbit above it.
- **FR-003**: The agents column, the conversations column and the configuration column MUST each be collapsible by the person, and the choice MUST be remembered on this device.
- **FR-004**: The console MUST adapt to the width: wide (all four columns), medium (agents as avatars, conversations behind a button, configuration beside the chat), and phone (one column with the chat and a top bar; lists and configuration open as panels).
- **FR-005**: The signed-in pages that are not the agent workspace (profile, templates, create agent, first launch, connecting a client) MUST be shown inside the same frame, to the right of the agents column, with their current content.

**Agents column**

- **FR-006**: Each agent row MUST show the avatar with a status dot, the name, a pin mark when pinned, the time of the last activity, and a status line in the words and colours the console uses today for that state (waiting for the person, new reply, working, running, starting, stopped, error).
- **FR-007**: The agent search MUST filter the list by name, say when nothing matches, and be focusable with ⌘K / Ctrl+K.
- **FR-008**: The order of agents, pinning, and which agents the person sees MUST stay as today, including the distinction between the person's own agents and agents they may only use.

**Conversations column**

- **FR-009**: The conversations column MUST list the open agent's conversations grouped as going on now, today, this week and earlier, each with its title, time and number of messages, and mark the one that is open.
- **FR-010**: It MUST offer New chat with a confirmation that the current dialogue moves to history, and a search over the agent's conversations.
- **FR-011**: Opening a past conversation MUST NOT interrupt the current one: an answer on its way finishes, and the typed text and scroll position are kept.

**Chat**

- **FR-012**: The chat MUST show, at its top, the agent's status dot, its name, the open conversation's title, Share (when the person may share this agent), and the button that collapses the configuration column.
- **FR-012a**: Message bubbles MUST take the prototype's palette (clarified 2026-12-28, the user prefers it): the person's message is a warm brown bubble (`#4a2f27`) with a thin copper border (copper at 28% opacity), light text, rounded 18 px except the bottom-right corner (5 px), at most 78% of the chat's width; the agent's answer has no bubble and no avatar beside it, light text on the page background (confirmed 2026-12-28). Proposals, sources and code blocks keep their own frames as drawn in the prototype.
- **FR-012b**: The soft copper glow at the top of the chat's message area, which the console has today and which comes from the product's site rather than the prototype, MUST stay in the new layout (clarified 2026-12-28).
- **FR-013**: Everything the chat does today MUST keep working in the new layout: sending, attachments, the queue, thinking, sources, file-change proposals with Confirm / Decline, copy, rating an answer, and the agent's turn status for screen readers.

**Configuration column**

- **FR-014**: The configuration column MUST show the open agent's avatar, name and status line, and the lifecycle actions the person is allowed for it: Restart, Stop or Start, Pin or Unpin, Delete (with confirmation).
- **FR-015**: It MUST show the agent's personality as three tabs — Character, About you, Routine — with the text of each file for reading, and Edit opening the existing personality editor, for an agent the person manages.
- **FR-015a**: The personality editor MUST be a panel on the right over the whole height of the window, opened on the file that was being read (user, 2026-12-28).
- **FR-015b**: While a closed conversation is read, the right column MUST show that conversation's overview in place of the agent's configuration, as the prototype draws it.
- **FR-016**: It MUST show "About the agent": the template and what it brings, the resources, the access, and when and by whom it was created — the facts the sheet shows today.
- **FR-017**: The configuration column MUST contain the prototype's "Tool servers" block (a count of connected servers out of all, and each server with its state: connected, retrying, refused). Its data comes from a placeholder source in this work, clearly marked as such in the code, that answers "no servers to show" so the block shows its empty state; the real source is plugged in once the separate work that lets a person connect their agent to platforms has landed (the user will say when). No new API is added here.
- **FR-018**: Anything the sheet offers today that the prototype does not draw (the agent's allowed origins, start-up progress steps, the turn line, the refresh-failed notice with retry) MUST remain reachable in the configuration column.

**Orbit**

- **FR-019**: A small Orbit MUST sit above the configuration, showing every agent on its ring with its status colour, the open agent marked, and a one-line summary of how many are running and how many have errors.
- **FR-019a**: When the configuration column is folded, the small Orbit MUST stay, in a smaller form, at the right of the chat's header (user, 2026-12-28).
- **FR-019b**: The full map MUST fly out of the small Orbit it was opened from and back into it: each agent travels between its dot and its place. With motion paused it simply appears (user, 2026-12-28).
- **FR-020**: Choosing the small Orbit MUST open the full map over the console with a legend of counts per status, a search that dims non-matching agents, agents placed by resources (more CPU and memory nearer the centre, agents without a pod on the outer ring), lines between agents that can call each other, and a note explaining the layout.
- **FR-021a**: On the full map a left click, a right click, a long press on a touch screen, and Enter, Space, the menu key or Shift+F10 on a focused node MUST all open the same agent menu (clarified 2026-12-28); a left click no longer opens the chat directly — Open chat is the menu's first item.
- **FR-021**: Choosing an agent on the full map MUST open its menu with its name, status and resources and the actions allowed to the person: Open chat, Pin, Stop, Restart, Personality, Delete; a failed action MUST say which action failed for which agent.
- **FR-022**: The full map MUST close with its close button and with Escape, returning focus to the control that opened it.

**Quality**

- **FR-023**: Every new or moved user-visible text MUST exist in English and Russian and follow the active language.
- **FR-024**: Paused motion and the system's reduced-motion setting MUST stop every drift, pulse and dash animation of the layout and the Orbit.
- **FR-025**: Every interactive element MUST be reachable and operable with the keyboard, have an accessible name, and show a visible focus ring; the columns MUST be landmarks with names.
- **FR-026**: The admin console MUST NOT change; the work touches only the user console.

### Key Entities

- **Agent (as the person sees it)**: name, avatar initials, status and its status line, pinned or not, last activity, resources, access, template, creator and creation date, whether the person manages it or only uses it.
- **Conversation**: title, time of last activity, number of messages, whether it is the one going on now.
- **Personality file**: one of Character, About you, Routine, with its text.
- **Layout preference**: which of the three collapsible columns the person has collapsed, kept on the device.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Every action available in today's agent workspace (across the rail, the map, the node menu, the sheet, the chat and the history) is available in the new layout; an inventory taken before the change has no item missing after it.
- **SC-002**: From any agent, a person reaches any of that agent's past conversations in at most 2 clicks, and another agent's chat in 1 click on a wide screen and at most 2 on a phone.
- **SC-003**: At 390, 768, 1024 and 1440 px wide no screen of the signed-in console scrolls sideways, and every control is visible or one tap away.
- **SC-004**: The console opens to a usable agent chat no slower than today's workspace on the same machine.
- **SC-005**: The automated accessibility check of the console's main screen reports no new serious or critical issues compared with today.
- **SC-006**: Profile, Sign out and the language switch are found from the account menu in one click each.

## Assumptions

- The prototype is the source for layout, spacing, colours and wording; where it shows sample data (agent names, files, servers), the console shows real data, and none of the prototype's sample names enter the repository.
- The prototype is dark only; the user console is dark only today, so no light theme is designed.
- Clarified 2026-12-28: the per-agent tool-server state is being opened to people in a separate piece of work (connecting a user's agent to platforms). Until it lands, the "Tool servers" block runs on a placeholder (FR-017).
- "Connect a client" leads to the existing place where a person connects an MCP client; no new flow is designed for it.
- "Sync" in the conversations column refreshes the list of conversations; it starts nothing on the agent.
- The prototype has no Templates entry; Templates stays reachable from Create agent and by its address, inside the new frame.
- The public pages (landing, install, share, sign-in and sign-up) keep their current look, except that the chat bubbles on the share page follow FR-012a, because it is the same chat (research R8). The landing's demo agent keeps today's bubbles (user, 2026-12-28).
- The admin console is not part of this work: the twin slices `agent`, `chat` and `common` are checked against admin and left as they are there, because admin has its own layout.
- Every screen is checked with Playwright on a local console at 390 and 1440 px (and 768 / 1024 for the medium layout), never on production.
