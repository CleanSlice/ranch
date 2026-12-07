# Feature Specification: Fast page transitions in the admin console

**Feature Branch**: `perf/RANCH-40-admin-fast-navigation`

**Created**: 2026-12-07

**Status**: Draft

**Input**: User description: "Look at the admin console: moving between pages is very slow, 3 to 5 seconds per transition. What can it be caused by?"

## Context: what was found

An operator clicks a link in the admin console and the screen stays as it was
for 3 to 5 seconds. Only a thin bar at the top moves. Then the next page appears
all at once, already filled.

The console does not show the next page until every piece of data that page
asks for has arrived. On pages that need several pieces, the requests go out
one after another, so the wait is the sum of all of them. The loading
placeholders these pages already have are never seen, because by the time the
page is allowed on screen there is nothing left to load.

So the transition time is not the time of drawing a page. It is the time of the
server answering, spent in front of the old page with no sign of what is
happening. This specification is about what the operator sees during that time.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The next page appears at once (Priority: P1)

An operator works through the console: agents, chats, templates, skills,
settings. Each click on a navigation link shows the destination page straight
away, with its title, its layout and placeholders where the data will be. The
data fills in as it arrives.

**Why this priority**: This is the complaint. A console that looks frozen for
seconds after every click reads as broken, and the operator cannot tell a slow
answer from a click that did not register.

**Independent Test**: With the server deliberately slowed so that every answer
takes 3 seconds, click through every navigation destination and time how long
the previous page stays on screen. Delivers the whole value on its own.

**Acceptance Scenarios**:

1. **Given** an operator on any page of the console, **When** they click a link to another page, **Then** the destination's frame (title, layout, placeholders) is on screen within 0.3 seconds, whatever the server's answer time.
2. **Given** a destination page whose data has not arrived, **When** it is shown, **Then** every part still waiting shows a loading placeholder, and no part says "empty" or "not found".
3. **Given** a page that needs several independent pieces of data, **When** it opens, **Then** all of them are asked for at the same moment, and each part appears when its own answer arrives.
4. **Given** an operator who clicked the wrong link, **When** they click another one before the first page has its data, **Then** the second page is shown at once, and the late answer for the first changes nothing on screen.

---

### User Story 2 - A page seen before shows what is known (Priority: P2)

The operator goes back to a list they looked at a minute ago. It is there
immediately, as it was, and is brought up to date behind what is shown.

**Why this priority**: Most navigation in a working session is between a few
pages already visited. Showing placeholders again for data the console already
holds would trade a frozen screen for a flickering one.

**Independent Test**: Open a list, go to another page, come back; the list is
on screen in its last known state within 0.3 seconds, and a change made on the
server in between shows up without a reload.

**Acceptance Scenarios**:

1. **Given** a list or a record the console has already loaded in this session, **When** the operator returns to it, **Then** its last known content is shown within 0.3 seconds, with no placeholder in between.
2. **Given** that content changed on the server meanwhile, **When** the fresh answer arrives, **Then** the page updates in place, without losing scroll position or what the operator has typed.

---

### User Story 3 - A slow or failed answer is said, not hidden (Priority: P3)

The server is slow, or one request fails. The operator sees which part of the
page is still loading or could not be loaded, can retry that part, and can
leave the page at any time.

**Why this priority**: Once the page no longer waits for its data, a missing
answer becomes visible, and it has to be told honestly. A failure must not look
like an empty list.

**Independent Test**: Make one request of a page fail and another take 10
seconds; the rest of the page is usable, the failed part says so and offers a
retry, and navigation away works immediately.

**Acceptance Scenarios**:

1. **Given** a page where one piece of data fails to load, **When** the failure arrives, **Then** that part says it could not be loaded and offers a retry, and the rest of the page stays usable.
2. **Given** a page still waiting for data, **When** the operator navigates away, **Then** the next page is shown within 0.3 seconds.
3. **Given** a list whose request failed, **When** the page is shown, **Then** it never reads as "nothing here yet" or offers to create the first item.

---

### Edge Cases

- The very first load of the console, or a hard reload: the frame of the page is shown before its data, as on a transition.
- A page that redirects on the strength of its data (the agents entry point picks the agent to land on): the operator sees a placeholder, not the previous page, until the destination is known.
- The session ends while a page is waiting: the sign-in dialog takes over as it does today, and the waiting page does not turn into an error.
- A record that does not exist or is not the operator's to see: "not found" is said only after the server has answered, never while the request is open.
- Filters, search and pagination inside a page: changing one keeps the page and its current rows on screen while the new rows load.
- A page opened in two tabs, or data changed by somebody else: the refresh behind a known page brings it up to date.
- A slow first visit to a page caused by downloading the page itself, not its data: the console shows that a transition is in progress within 0.3 seconds.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A transition between console pages MUST NOT wait for the destination's data. The destination's frame MUST be on screen within 0.3 seconds of the click, for every page reachable from the console's navigation.
- **FR-002**: Every part of a page that is waiting for data MUST show a loading placeholder for as long as it waits.
- **FR-003**: Independent pieces of data needed by one page MUST be requested at the same moment, never one after another.
- **FR-004**: A list or record the console has already loaded in the session MUST be shown at once on return, and refreshed behind what is shown.
- **FR-005**: "Empty" and "not found" MUST be said only after the server has answered. A request that is open or has failed MUST NOT be presented as either.
- **FR-006**: A failed request MUST be reported in the part of the page it belongs to, with a retry, and MUST NOT block the rest of the page or the navigation.
- **FR-007**: Leaving a page before its data arrives MUST be immediate, and a late answer MUST NOT change what the next page shows.
- **FR-008**: The change MUST cover every page of the admin console. The plan MUST list the pages and say for each one what it waits for today.
- **FR-009**: What each page shows once loaded, and who may see it, MUST stay exactly as it is today.
- **FR-010**: A repeatable check MUST exist that slows the server's answers on purpose, visits every navigation destination, measures how long the previous page stays on screen, and fails when any transition exceeds the limit. It is how this feature is accepted and how a later regression is caught.
- **FR-011**: The same check MUST report, per page, how long each data request took, so that a server answer slow enough to be its own problem is named rather than guessed at.
- **FR-012**: The second console (the one for end users) MUST be examined for the same behaviour. What is found there MUST be written down, and either fixed in the same work or filed as its own task with the reason.

### Key Entities

- **Console page**: a destination reachable by navigation. Has a frame (title, layout) that needs no data, and one or more data parts.
- **Data part**: a region of a page that depends on one answer from the server. Is in one of four states: loading, shown, empty, failed.
- **Transition**: the time from the operator's click to the destination's frame being on screen. This is what the feature limits.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With every server answer delayed by 3 seconds, the destination's frame is on screen within 0.3 seconds of the click on every navigation destination of the console (today: 3 seconds or more on most of them).
- **SC-002**: The time until a page is completely filled is no longer than its single slowest answer plus 0.3 seconds, on every page (today: the sum of all its answers).
- **SC-003**: A page already visited in the session shows its content within 0.3 seconds of the click, on every such page.
- **SC-004**: In a recorded walk through every navigation destination, there is no moment longer than 0.3 seconds where the operator has clicked and nothing on screen has changed.
- **SC-005**: No page shows "empty" or "not found" at any moment before the server has answered, in the same recorded walk.
- **SC-006**: The operator who reported the 3 to 5 second transitions confirms on the released console that the pages no longer feel frozen.

## Assumptions

- The slowness was observed on a deployed console, in a normal browser (confirmed by the reporter on 2026-12-07). The extra time a development server spends preparing each page on first visit is a different thing and is not addressed here.
- "Fast" means the transition is acknowledged at once; it does not promise that the server answers faster. Server answers that turn out slow on their own (FR-011) are separate work unless one keeps a page from meeting SC-002.
- 0.3 seconds is the limit because it is about where a delay after a click starts to read as "nothing happened". It is a perception threshold, not a property of the code.
- The 3 second delay in SC-001 is chosen to match the reported experience, so that the check reproduces the complaint before the fix and proves its absence after.
- Pages keep their current content, layout and permissions. Redesigning any page is out of scope.
- The console's existing rule for client state applies: an entity lives once in its store, and a page draws from the store in its first frame.
- No new console capability is added, so no new agent tool is needed.
