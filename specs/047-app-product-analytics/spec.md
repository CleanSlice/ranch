# Feature Specification: Product analytics for the app console

**Feature Branch**: `feat/RANCH-56-app-product-analytics`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "Analyse analytics for the app console from the team's self-hosted analytics service (PostHog); the key comes from Infisical; work out how best to implement it, possibly with a project of its own for Ranch; it replaces Google Analytics."

## Context

The app console (`app/`) reports nothing about how it is used. Errors go to
error tracking, and the install's own statistics (`docs/statistics.md`) count
what the agents do, but nobody can answer "how many people opened the landing
this week, how many of them signed up, and how many came back to a chat". The
team wants that answer from the self-hosted product analytics service it already
runs for its other products, instead of Google Analytics: the data stays on the
team's own server, and a visitor who has not agreed to cookies is still counted
without being followed.

Ranch is one image that many installs run: the public site, a second
production, forks, staging clusters, laptops. Only the installs whose operator
asks for analytics may send anything, and each sends only to its own
destination. This is the same rule the console already follows for error
tracking and for search indexing (`app/slices/seo/ADR.md`): off by default,
switched on at run time by the install's own deployment, never baked into the
image.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The team sees traffic and sign-ups on the public install (Priority: P1)

A team member opens the analytics service and sees, for the public install
only: visitors and page views per day, the pages they land on, where they came
from (referrer, campaign tags), and how many of them reached sign-up and
finished it. The numbers include visitors who declined cookies, counted
without being followed across days.

**Why this priority**: This is what Google Analytics would have given and the
reason for the task. Without it nothing else here has anything to stand on.

**Independent Test**: With analytics switched on for a local install, open the
landing, the install guide and the sign-up page in a fresh browser, finish a
sign-up, and see the page views and the sign-up step in the analytics project
within a few minutes.

**Acceptance Scenarios**:

1. **Given** an install with analytics switched on, **When** a visitor opens the landing and then the sign-up page, **Then** both page views arrive with the page path, the language of the address, the referrer and the campaign tags of the first visit.
2. **Given** a visitor who has not answered the consent question, **When** they browse the public pages, **Then** their page views are counted without a cookie or other identifier stored in the browser, and two of their visits on different days are not linked.
3. **Given** a visitor who accepted analytics, **When** they come back the next day, **Then** the visit is recognised as a returning one.
4. **Given** a visitor who finished sign-up, **When** the team looks at the sign-up funnel, **Then** the steps "sign-up page opened", "sign-up submitted" and "first sign-in" are shown with the drop-off between them.

---

### User Story 2 - The team sees which parts of the console are used (Priority: P2)

A team member sees how signed-in people use the console: how many are active
per day and week, which pages they open, and how often the key actions happen
(starting a chat with an agent, creating an agent from a template, sharing an
agent, pinning one). They can tell new users from returning ones and see
whether people who signed up last week are still coming back.

**Why this priority**: It turns "we shipped a feature" into "people use it".
It depends on Story 1's switch and consent but adds its own events.

**Independent Test**: Sign in on a local install with analytics on, start a
chat, create an agent from a template, and see the three actions as named
events, each tied to the same signed-in person, in the analytics project.

**Acceptance Scenarios**:

1. **Given** a signed-in user who accepted analytics, **When** they start a chat with an agent, **Then** one named event arrives that says which kind of action it was, and nothing of what they wrote.
2. **Given** a signed-in user, **When** they sign out, **Then** the next events in that browser are no longer tied to them.
3. **Given** a signed-in user, **When** any event is sent, **Then** it carries no email, no name, no message text, no agent instructions, no file content and no key.
4. **Given** the same user signs in from a second browser, **When** the team looks at active users, **Then** they are counted once: after sign-in, and only with consent, events are tied to the account by an opaque id and the user's role, never email or name.

---

### User Story 3 - An operator of another install decides for themselves (Priority: P2)

An operator runs Ranch from the published image. Their install sends nothing
anywhere until they set its analytics address and project key on their own
deployment. When they do, it sends only to them. Nothing in the image points at
the team's service.

**Why this priority**: The repository is public and the image is pulled as it
is. A default that reports to the team would leak other people's users to us
and could not be turned off without a rebuild, which is exactly what happened
with the search console code before RANCH-45.

**Independent Test**: Run the published image with no analytics settings and
watch the network in the browser: no request to any analytics host, no
analytics script loaded, no consent question shown.

**Acceptance Scenarios**:

1. **Given** an install with no analytics settings, **When** any page is opened, **Then** no analytics script is loaded, no request goes to an analytics host and no consent question appears.
2. **Given** an operator who sets their own address and project key, **When** the install restarts, **Then** events go only to that address.
3. **Given** the repository and the built image, **When** they are searched for an analytics address or project key, **Then** none is found.

---

### User Story 4 - A visitor chooses, and can change their mind (Priority: P3)

A visitor sees a short, unobtrusive question the first time they open a page
of an install that has analytics on: allow analytics cookies, or not. Declining
is as easy as accepting. The choice is remembered, and a link in the footer and
on the profile page lets them change it at any time.

**Why this priority**: It is what makes Story 1's returning-visitor numbers
lawful, but the cookieless count from Story 1 works without it.

**Independent Test**: Open the landing in a fresh browser, decline, reload:
the question does not come back and no analytics cookie is stored. Change the
choice from the footer: the question's effect is reversed on the next page.

**Acceptance Scenarios**:

1. **Given** a first visit, **When** the page opens, **Then** the question is shown in the visitor's language without covering the page's main action.
2. **Given** the visitor declined, **When** they browse, **Then** no analytics cookie or stored identifier exists, and page views are still counted cookielessly.
3. **Given** the visitor accepted, **When** they withdraw from the footer link, **Then** the stored analytics identifier is removed and later events are cookieless.

---

### Edge Cases

- **The embedded chat widget** runs on other people's websites. It never loads analytics and never shows the consent question, whatever the install's settings: its visitors are not the operator's visitors.
- **Shared agent pages and chats** opened through a share link are counted as page views of a share page, without the share token, the chat id or any other part of the address that identifies a conversation.
- **Addresses carrying ids or tokens** (agent, chat, invitation, password reset) are reported with the variable part replaced by a placeholder, so the analytics service never stores a token that grants access.
- **Text the user types** (chat composer, agent instructions, knowledge, settings) is never captured, either by named events or by automatic click capture.
- **The analytics service is down or blocked** (ad blocker, firewall): the console works exactly as before, with no error shown, no delay in page loads and nothing reported to error tracking.
- **Server-rendered pages** (RANCH-46) send nothing from the server; the first page view is sent once, from the browser, after the page is shown.
- **Language prefix**: `/ru/agents` and `/agents` are the same page; both views carry the path and the language separately, so the page can be counted across languages.
- **Local development and automated tests** send nothing unless the developer switches analytics on themselves.
- **Session recording** is not done anywhere in the console, even if the analytics project has it switched on for other products: the console holds conversations with agents, and a recording would carry them.

## Requirements *(mandatory)*

### Functional Requirements

**Switch and destination**

- **FR-001**: The console MUST send nothing, load no analytics script and show no consent question unless the install's deployment provides both an analytics address and a project key at run time.
- **FR-002**: The analytics address and project key MUST be read at run time from the install's own settings and MUST NOT be present in the repository or in the built image. The project key is the service's public ingestion key; no key that can read or change data in the analytics service may reach the browser.
- **FR-003**: The embedded chat widget MUST never load analytics, whatever the install's settings.

**Consent and identity**

- **FR-004**: Before a visitor answers, and after they decline, the console MUST count page views and events without storing any identifier in the browser, and MUST NOT link visits on different days.
- **FR-005**: The console MUST ask for consent once per browser, in the visitor's language, with accept and decline equally prominent, and MUST remember the answer.
- **FR-006**: The visitor MUST be able to change the answer at any time from a link on the public pages and from the profile page; withdrawing MUST remove the stored analytics identifier.
- **FR-007**: After sign-in, if the user consented, events MUST be tied to the account by an opaque identifier and the user's role only, never email or name; after sign-out, the browser MUST stop being tied to that account.
- **FR-007a**: The console MUST NOT record sessions (screen, clicks and inputs replayed as video), whatever the analytics project's own settings.

**What is captured**

- **FR-008**: Every page view MUST carry the page's path with ids and tokens replaced by placeholders, the language of the address, the referrer and campaign tags.
- **FR-009**: The console MUST send named events for the sign-up funnel (sign-up page opened, sign-up submitted, first sign-in) and for a fixed list of key console actions (chat started, agent created from a template, agent shared, agent pinned). The list lives in one place in the code, and adding to it is a code change with review.
- **FR-010**: No event MUST carry message text, agent instructions, file names or content, knowledge content, keys, emails, names, share tokens or chat ids.
- **FR-011**: Automatic click capture, if used, MUST NOT record the text of elements or the values of fields inside chat, agent editing, knowledge and settings areas.
- **FR-012**: Basic page performance measurements (load and interaction timings) MAY be sent with page views when the install has analytics on.

**Resilience**

- **FR-013**: When the analytics service cannot be reached, the console MUST behave as if analytics were off for that page: no visible error, no slower page load, no error report.
- **FR-014**: Server-rendered responses MUST NOT send analytics; only the browser does.

**Operations (team install)**

- **FR-015**: The team's public install MUST be configured to send to the team's analytics service, with a dashboard showing Stories 1 and 2 (traffic, sources, sign-up funnel, active users, key actions, retention). The data lives in the team's existing shared analytics project and the dashboard is filtered by the install's host, the way the team's other products are kept; this is an operational setting, not something the repository knows.
- **FR-016**: The operator documentation MUST explain how to switch analytics on for an install, which settings to set, and what is and is not sent.

### Key Entities

- **Analytics settings of an install**: the address of the analytics service and the public project key, both empty by default; together they are the on/off switch.
- **Consent choice**: per browser — not asked, accepted, declined — and when it was given.
- **Page view**: cleaned path, language, referrer, campaign tags, time.
- **Named event**: one of a fixed list of event names, with a few non-personal properties (for example the kind of agent template), time, and the visitor or account it belongs to.
- **Visitor / account identity**: anonymous and per-day without consent; a stored random identifier with consent; an opaque account id and role after sign-in with consent.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Within 15 minutes of a visit to the public install, its page views appear in the analytics service; daily visitor counts for the public pages are within 10% of the visits seen in the install's web server log for the same day, excluding bots.
- **SC-002**: The team can read the sign-up funnel (page opened → submitted → first sign-in) for any chosen week without help from a developer.
- **SC-003**: An install started without analytics settings makes zero requests to any analytics host across the landing, sign-up, console and widget pages.
- **SC-004**: A review of one week of captured events finds no email, name, message text, token, chat id or key in any event or property.
- **SC-005**: Page load time of the landing and the console does not get worse by more than 100 ms at the 75th percentile after analytics is switched on, and not at all when it is off.
- **SC-006**: Declining consent takes one click, the same as accepting.

## Assumptions

- **No Google Analytics exists today.** The console, the admin console and the public site carry no Google Analytics tag (checked in the repository, its history and the live public pages). "Replace Google Analytics" therefore means: choose the self-hosted service instead of adding Google Analytics. Search Console ownership (RANCH-33) stays as it is: it is not analytics.
- **Scope is the app console**, including its public pages (landing, install guide, sign-in and sign-up) and the signed-in console. The admin console is out of scope: it is used by operators, not by the people the funnel counts. It can follow later with the same switch.
- **The team's service is self-hosted PostHog**, which supports cookieless counting, consent, page views, named events, funnels and retention. The spec does not depend on it beyond those capabilities.
- **Consent model** follows what the team's other products already do on the same service: cookieless until the visitor accepts.
- **Ad blockers** will hide part of the traffic; sending events through the install's own address instead of the analytics host is a planning decision, not a requirement here.
- **Data retention** is the analytics service's own setting, managed by the team, not by Ranch.
- **The project key in the browser is public by design** (it can only send events). The team's personal key for reading the analytics service lives in the secret store and is used only by people and tools, never by the console.
