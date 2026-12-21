# Feature Specification: Growth dashboard in the admin console

**Feature Branch**: `feat/RANCH-89-growth-dashboard`

**Created**: 2026-12-21

**Status**: Draft

**Input**: User description: "Необходима реализация Growth дашборда по макету. Implement this design in this codebase. Read the design's files from that link. Match how it looks, using this codebase's own components and conventions." Design: "Growth · dashboard (DEMO data)", one artboard, 1440 × 2040, admin console.

Task: [RANCH-89](https://tasks.dreamvention.com/dreamvention/browse/RANCH-89/).

## Context

The team runs a growth push: a goal of new GitHub stars by a date, a plan of how
many by the end of each week, and outreach (posts, releases, a Show HN) meant to
move the number. Today the figures behind it live in four places (GitHub's
traffic page, site analytics, npm, a spreadsheet of plans and notes), and
GitHub forgets its traffic after 14 days. The design puts all of it on one admin
page, **Growth**, in the sidebar's Admin group.

What the page answers, top to bottom:

1. **Are we on plan?** New stars since the goal started against the goal and the
   plan to date, how far ahead or behind, how many a week are needed from here;
   this week against its own plan; GitHub visitors this week and how many of
   them became stars.
2. **Weekly figures**: site visitors, site → GitHub clicks, npm downloads,
   install prompt copies, each against last week.
3. **Stars against the plan**, cumulative by week across the whole goal, with
   today marked and each logged activity drawn on the week it happened.
4. **GitHub, last 14 days**: unique visitors and new stars per day, two charts
   on one day axis.
5. **Site funnel** (visitors → clicked a GitHub link, by placement → new
   stars), **Sources** (GitHub referrers or site sources), **Activities** (the
   outreach log, with Log activity).
6. **Weekly tracker**: one row per week of the goal, plan and notes editable in
   place, everything else collected; when each source was last collected and
   when the next run is.

### What changes against the design

| The design | This spec | Why |
|---|---|---|
| "DEMO DATA" badge and hard-coded numbers | Real collected figures; no demo badge. A source that is not connected shows "Not connected" where its figures would be | The design is a mock; the badge marked its data as fake |
| A fixed repository, site and time zone in the header | The repository and site this installation is configured with, and the goal's time zone | The repository is public and installed by others; nothing in the product names one installation |
| Goal "1 000 by 28 Feb", start 1 Dec, 13 weeks written into the page | One goal set by an admin: start date, end date, target stars. Weeks are derived from it | The same reason; the next goal is not a code change |
| Its own palette, Geist fonts, inline styles | The admin console's theme, components and type; the chart accents map to the console's chart colours | One look across the console |
| Period switch: This week / Plan · dates / Custom… | This week and the goal's period. Custom range is left out (see Assumptions) | Every block on the page is defined per week or per goal; a custom range has no plan to compare with |
| "Refresh now" spins for 1.6 s | Starts a real collection; the button is busy until it finishes or fails, then the page shows the new figures and collection times | The mock only animated |
| "Saved W4 plan · visible to everyone with Growth access" | Kept: plan and notes save on change, and the line says what was saved | As drawn |
| Activities kept in page state | Activities are stored and shared by everyone with Growth access | A log nobody else sees is not a log |
| Nothing for the Ranch agent | The agent can read the growth figures and log an activity | Constitution V: the console is a window, the chat is the hands |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See whether the goal is on track (Priority: P1)

An admin opens Growth and sees, without scrolling, how many new stars there are
since the goal started, the goal and its date, the plan to date, how far ahead
or behind that is, how many stars a week are needed from here, how this week
stands against its plan, and how many GitHub visitors this week became stars.

**Why this priority**: It is the question the page exists for; everything else
explains this number.

**Independent Test**: With a goal set and collected star history, open Growth
and compare the headline figures with GitHub's star count and the plan.

**Acceptance Scenarios**:

1. **Given** a goal of 1 000 stars from 1 Dec to 28 Feb, 4 stars before 1 Dec, 194 stars today, and a plan of 150 to date, **When** an admin opens Growth, **Then** the page shows 190 new stars of 1 000, "+40 ahead of plan", the days left, the total of 194 with 4 before the start, and the weekly pace needed for the rest.
2. **Given** the actual is below the plan to date, **When** the page loads, **Then** the gap reads "behind plan" in the warning colour instead of "ahead".
3. **Given** today is the 4th day of week W4, **When** the page loads, **Then** the This week card shows W4, day 4 of 7, the stars this week, the week's plan, and the difference, with four of seven day marks filled.
4. **Given** GitHub reports this week's daily unique visitors, **When** the page loads, **Then** the GitHub visitors card shows their sum, the share of them that became stars, and last week's share.
5. **Given** no goal is set yet, **When** an admin opens Growth, **Then** the page asks for a goal (start, end, target) instead of showing progress.

---

### User Story 2 - Follow the plan week by week and edit it (Priority: P1)

The weekly tracker lists every week of the goal (Monday to Sunday): the plan
(cumulative), the actual (cumulative, and the week's own gain), a status
(On track / Behind / In progress), GitHub visitors, conversion, site visitors,
clicks to GitHub, top source, npm downloads and a note. An admin clicks a plan
figure or a note to edit it; the change saves without a separate button and is
seen by everyone with Growth access.

**Why this priority**: The plan is what "ahead" and "behind" are measured
against; without editing it the page cannot follow a changed plan.

**Independent Test**: Edit W7's plan and note, reload, and see both kept and the
stars chart's plan line moved.

**Acceptance Scenarios**:

1. **Given** a past week whose actual is at or above its plan, **Then** its status reads "On track · +N"; below it, "Behind · −N"; the current week reads "In progress · ±N" and is highlighted.
2. **Given** a future week, **Then** its collected columns show a dash and the row is muted, but its plan and note are editable.
3. **When** an admin changes a plan figure and leaves the field (or presses Enter), **Then** it is saved, the stars chart and headline recompute, and the tracker header says what was saved. Escape leaves the field.
4. **When** an admin enters something that is not a whole number of zero or more, **Then** it is not saved and the previous value stays.
5. **When** a save fails, **Then** the previous value comes back and the failure is shown.
6. **When** an admin clicks Export CSV, **Then** a file with one row per week and the tracker's columns downloads.

---

### User Story 3 - Collected figures stay complete (Priority: P1)

Figures are collected from GitHub (stars, daily views and unique visitors,
referrers), from the site's analytics (visitors, GitHub link clicks by
placement, sources, video opened and finished, questions to the demo agent,
install prompt copied) and from npm (downloads), once a night on a schedule and
when an admin presses Refresh now. Each day's figures are kept, so nothing is
lost when GitHub drops traffic older than 14 days.

**Why this priority**: Without collection there are no figures; without keeping
them the weekly history disappears after two weeks.

**Independent Test**: Run a collection, then run it again the next day: the
first day's GitHub visitors are still there after GitHub's window has moved on.

**Acceptance Scenarios**:

1. **Given** the nightly run, **When** it finishes, **Then** the footer shows each source's last collection time and the next run.
2. **When** an admin presses Refresh now, **Then** the button shows it is collecting, and when collection ends the figures and times update.
3. **Given** one source fails (expired token, rate limit), **When** collection runs, **Then** the others still update, the failed source is marked with its last good time, and its old figures stay.
4. **Given** a source is not configured, **Then** its figures show "Not connected" and nothing about it is reported as an error.
5. **Given** collection runs twice for the same day, **Then** that day's figures are replaced, never added twice.

---

### User Story 4 - See what drove the numbers (Priority: P2)

The stars chart draws the plan (dashed) and the actual (solid) by week, shades
the weeks after today, and marks each logged activity on its date; planned
activities are hollow. Hovering or focusing a week shows its plan, actual, the
gap and its activities. The 14-day GitHub charts show visitors and new stars per
day, with the current week shaded; hovering a day shows both figures, and
today is marked as partial. The funnel, Sources (switch between GitHub
referrers for the last 14 days and site sources for the period) and the
Activities list sit below.

**Why this priority**: It explains the headline, but the headline is useful
without it.

**Independent Test**: Log an activity on a date, and see it on the stars chart
in that week and in the Activities list.

**Acceptance Scenarios**:

1. **When** a week on the stars chart is hovered or focused with the keyboard, **Then** a tooltip shows the week's dates, the plan and actual (cumulative), the gap, and the activities of that week.
2. **When** the Sources switch is set to Site, **Then** the list shows the period's site sources with visitors; on GitHub, the top referrers of the last 14 days with unique visitors.
3. **Given** site visitors and clicks to GitHub by placement (hero, header, closing, footer, menu), **Then** the funnel shows the share that clicked and the placements, and new stars from all sources as the last step with the note that it is not a strict subset.

---

### User Story 5 - Log an activity (Priority: P2)

An admin presses Log activity, picks a date, a channel (Hacker News, Reddit,
Product Hunt, Telegram, Newsletter, Article, Release, YouTube, X / LinkedIn,
Other), an optional link and a note, and adds it. A date in the future makes it
planned. It appears in the Activities list, on the stars chart, and in that
week's tooltip.

**Why this priority**: Without it the chart cannot say what moved the number,
but the figures stand alone.

**Independent Test**: Add an activity dated in the future; it shows as planned
(hollow marker, "planned" label), and as done once the date has passed.

**Acceptance Scenarios**:

1. **When** an admin submits the form with a date and channel, **Then** the activity is stored, the dialog closes, and the list and chart show it.
2. **When** the link is not a valid http(s) address, **Then** the form says so and does not submit.
3. **When** an admin edits or removes an activity, whoever logged it, **Then** the change shows for everyone with Growth access.

---

### User Story 6 - Ask the Ranch agent (Priority: P3)

An admin asks the Ranch agent in chat how growth stands this week, or tells it
to log an activity; the agent answers with the same figures the page shows and
logs the activity as the form would.

**Why this priority**: Required by the console rule (Constitution V), and cheap
once the figures exist.

**Independent Test**: Ask "how many stars this week against the plan?" and
compare with the page; ask it to log a Telegram post for today and see it on the
page.

**Acceptance Scenarios**:

1. **Given** an admin, **When** they ask for the growth figures, **Then** the agent returns the headline and this week's figures.
2. **Given** a person without Growth access, **When** they ask the same, **Then** the agent says they have no access and returns no figures.

### Edge Cases

- **Before the goal starts or after it ends**: before, the headline shows 0 and the days to the start; after, the final result against the target, no "needed from here", and the tracker stays as a record.
- **Stars removed**: GitHub's count can go down; a week's gain may be negative and is shown as such, never clamped to zero.
- **The first collection happens mid-goal**: weeks before it have no traffic (GitHub keeps only 14 days); they show a dash, not zero. Stars are rebuilt from the star dates GitHub keeps, so the cumulative line is complete from the start.
- **Goal dates change**: weeks are re-derived; plan values and notes stay attached to their week's dates, and a week that falls outside the goal is hidden, not deleted.
- **Time zone**: weeks and "today" follow the goal's time zone, shown in the header; GitHub's daily figures are in UTC and the 14-day chart says so.
- **Two admins edit the same plan cell**: the last save wins, and each sees the saved value after it.
- **Narrow screen (390 px)**: cards stack, the charts keep their proportions, the tracker scrolls sideways inside its card.
- **Refresh pressed while a collection runs**: no second collection starts; the button stays busy.
- **A source answers with a rate limit**: that source is marked as failed with the time it will be retried; the next nightly run tries again.

## Requirements *(mandatory)*

### Functional Requirements

**Access and place**

- **FR-001**: The admin console MUST have a page Growth in the sidebar's Admin group, placed first in that group as the design shows (before Users).
- **FR-002**: Only Owners and Admins MUST be able to open Growth, read its figures, edit the plan and notes, manage activities, change the goal and sources, or start a collection; anyone else gets no figures, from the page or from the agent.

**Goal and plan**

- **FR-003**: An admin MUST be able to set one goal: start date, end date, target number of new stars, and the time zone its weeks and days are counted in. Weeks run Monday–Sunday from the week containing the start date to the week containing the end date.
- **FR-004**: Each week MUST have a cumulative plan figure (a whole number, zero or more) and a free-text note, both editable in place on the tracker, saved on change, shared with everyone with access.
- **FR-005**: The plan to date MUST be the current week's cumulative plan (what the week is meant to end on); a week with no plan entered carries the last planned figure before it.

**Figures**

- **FR-006**: New stars MUST count stars gained since the goal's start date; stars before it are shown separately (for example "194 in total, 4 before 1 Dec").
- **FR-007**: The headline MUST show new stars, target, days left, the gap to the plan to date (ahead or behind), and the stars per week needed from today to reach the target by the end date.
- **FR-008**: This week MUST show the week's number and day, stars gained this week, the week's plan (this week's cumulative plan minus last week's), the difference, and one mark per elapsed day.
- **FR-009**: GitHub visitors per week MUST be the sum of daily unique visitors GitHub reports, and conversion MUST be the week's new stars ÷ that sum; the page says so in its footnote.
- **FR-010**: The weekly figures row MUST show site visitors, site → GitHub clicks (with their share of visitors), npm downloads, and install prompt copies (with questions to the demo agent), each with last week's value.
- **FR-011**: The site funnel MUST show site visitors, visitors who clicked a GitHub link (with the share and the split by placement), and new stars from all sources, plus video opened / finished, questions to the demo agent and install prompt copies.
- **FR-012**: Sources MUST switch between GitHub referrers (last 14 days, unique visitors, top five) and site sources (the selected period, visitors, top five).
- **FR-013**: The period switch MUST offer This week and the goal's period; it sets the period of the weekly figures, the funnel and the site sources.

**Charts**

- **FR-014**: The stars chart MUST draw the cumulative plan and the cumulative actual by week over the whole goal, mark today, shade the future, mark each activity on its date (hollow when planned), and label the current actual and the target.
- **FR-015**: The 14-day chart MUST show daily unique visitors and daily new stars as two charts with separate scales on one day axis, shade the current week, mark today as partial, and state that days are in UTC.
- **FR-016**: Every point the design makes hoverable (a week, a day) MUST also be reachable by keyboard and carry a text label with its figures.

**Activities**

- **FR-017**: An admin MUST be able to log an activity with a date, a channel from a fixed list (Hacker News, Reddit, Product Hunt, Telegram, Newsletter, Article, Release, YouTube, X / LinkedIn, Other), an optional http(s) link and a note; to edit it; and to remove it.
- **FR-018**: An activity dated after today MUST be shown as planned.

**Collection**

- **FR-019**: Figures MUST be collected from each configured source once a night and on Refresh now; at most one collection runs at a time.
- **FR-020**: Each day's collected figures MUST be kept, a re-collected day replacing its earlier figures rather than adding to them, so weekly history survives GitHub's 14-day traffic window.
- **FR-021**: A failing source MUST NOT stop the others; the page shows, per source, its last successful collection time, a failure if the last run failed, and the next scheduled run.
- **FR-022**: Which repository, site analytics project and npm package are collected, and their credentials, MUST be installation settings held by the server; no credential ever reaches the browser, the page, an export or the agent's answers.
- **FR-023**: A source that is not configured MUST show "Not connected" in place of its figures, without errors.

**Export and agent**

- **FR-024**: Export CSV MUST download the weekly tracker as shown: one row per week, the tracker's columns, notes included.
- **FR-025**: The Ranch agent MUST have a tool to read the growth headline and a given week's figures, and a tool to log an activity, both limited to Owners and Admins; logging is not destructive and needs no confirmation; removing an activity is not offered to the agent.

### Key Entities

- **Growth goal**: start date, end date, target new stars, time zone; one per installation.
- **Week plan**: a week of the goal (its Monday), the cumulative plan figure, a note; who changed it last and when.
- **Daily figures**: one record per day and source: stars (total), GitHub views and unique visitors, site visitors, GitHub clicks by placement, video opened / finished, demo questions, install prompt copies, npm downloads.
- **Sources snapshot**: per collection, the top GitHub referrers for the last 14 days, and the site's sources per day.
- **Activity**: date, channel, link (optional), note, who logged it.
- **Collection run**: per source, when it started and finished, whether it succeeded, and the error in plain words if it did not.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can tell whether the goal is ahead of or behind plan, and by how much, within 5 seconds of the page loading, without scrolling at 1440 px.
- **SC-002**: The new-stars figure equals GitHub's star count minus the stars before the start date, after every collection.
- **SC-003**: After 30 days of nightly collection, every completed week of that period has GitHub visitors and conversion filled in; none has dropped out.
- **SC-004**: The weekly growth review is done from this one page; the spreadsheet of plans and notes is no longer needed.
- **SC-005**: A plan or note edit is visible to a second admin on their next page load, every time.
- **SC-006**: When one source fails, the page still shows the other sources' fresh figures and the failed source's last good time, in every run.
- **SC-007**: The page matches the design's layout at 1440 px and stays usable at 390 px, checked by screenshots at both widths.

## Assumptions

- Audience: Owners and Admins only, as the design's place in the Admin group says; Users never see it.
- One goal at a time per installation; a history of past goals is out of scope.
- Custom date range (the design's "Custom…") is out of scope for this version: no block on the page has a plan for an arbitrary range.
- Plan to date is the current week's whole plan, not a share of it: the design shows "Plan to date 150" on day 4 of W4, whose plan is 150, and "+40 ahead" for 190 stars.
- The site's analytics is the installation's own product analytics (`docs/operations/analytics.md`). Click placements, video, demo questions and install prompt copies are events the public site sends or will send; an event it does not send yet shows as "Not connected" until it exists.
- Site analytics figures exclude internal and test users, as the analytics project's default filter does.
- Star history from before the first collection is rebuilt from the star dates GitHub keeps; traffic before the first collection cannot be rebuilt.
- The admin console is English-only; dates and numbers go through the console's format module.
- The nightly run time is a setting, by default shortly after midnight in the goal's time zone.
- The public site sends the events the site figures need (GitHub link clicks by place, video opened and finished, demo questions, install prompt copied); adding them to the site is part of this feature, so the task covers both the admin console and the app.

## Dependencies

- A GitHub token that may read the repository's traffic, held by the server.
- Read access to the site analytics project, held by the server.
- npm's public download counts (no credential).
