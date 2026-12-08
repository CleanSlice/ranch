# Feature Specification: Server-rendered public pages, Russian under `/ru`

**Feature Branch**: `feat/RANCH-46-app-ssr-locale-routes`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Move our app to SSR, with i18n by route: `/ru`, `/en`. Redirects may be a problem here: the addresses have to be rewritten everywhere. I know of a problem with routes like these that gets solved with an edge (CDN) redirect: another site suffered from it."

Task: RANCH-46.

## Context

The `app` console is today a client-only application. The server sends an empty
shell; the page, its text and its language appear only after the browser runs
the scripts. The language is not part of the address: it is kept in a cookie,
so `/install` is English for one visitor and Russian for another.

Two consequences:

- A crawler or a messenger that previews a link and runs no scripts sees no
  page content. Only the head that the `seo` slice writes on the server
  (RANCH-33, RANCH-45) reaches it. Search finds the repository, not the site.
- A search engine sees one address with two languages behind it, so at most
  one of them can be indexed, and which one depends on a cookie it does not
  keep.

The known failure on another site with language prefixes, checked on
2026-12-08: `/en` and `/ru` answer with their language, but `/en/` (with a
trailing slash) answers `200` with the default-language page, and every page
names a canonical address (`/en.html`) other than the one it was served on.
One page lives under several addresses, and some of them carry the wrong
language. That site patched it with redirect rules at its CDN. Ranch is
installed by other people, often with no CDN in front of it, so the rules
have to live in the app itself.

The address scheme follows the team's other public site: the default language,
English, has no prefix; every other language has one. Today that is only
`/ru`. Every address that exists today therefore keeps working, unchanged, as
the English page.

## Clarifications

### Session 2026-12-08

- Q: Which pages are rendered on the server? → A: The public pages (landing,
  install guide) and the sign-in pages. The console behind the sign-in keeps
  rendering in the browser as today: its server does not see the session, and
  nothing behind the sign-in is indexed.
- Q: How does the language go into the address, and what does the bare root
  do? → A: English, the default, has no prefix (`/`, `/install`, `/agents`);
  Russian lives under `/ru` (`/ru`, `/ru/install`, `/ru/agents`). The bare root
  answers the English landing, except that a visitor whose remembered choice,
  or failing that whose browser, is Russian is sent to `/ru` with a temporary
  redirect, on the root only. `/en/…` is not an address: it is sent to the
  same path without a prefix.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A crawler reads the public pages in each language (Priority: P1)

A search engine or a messenger fetches `/install` or `/ru/install` and runs no
scripts. It receives the full page: headings, text, links, in the language the
address names, with the head (title, description, canonical, language
alternates, preview image) to match.

**Why this priority**: this is why the task exists. Without it the public site
cannot be found by its own content, and the Russian page cannot be found at
all.

**Independent Test**: fetch each public page in each language with a client
that runs no scripts, and compare the text with what a browser shows.

**Acceptance Scenarios**:

1. **Given** an install with its public address set, **When** a client that
   runs no scripts fetches `/install`, **Then** the response is `200`, the body
   holds the install guide's text in English, and the document is marked as
   English.
2. **Given** the same install, **When** it fetches `/ru/install`, **Then** the
   body holds the same guide in Russian and the document is marked as Russian.
3. **Given** either page, **When** its head is read, **Then** the canonical is
   exactly the address the page was served on, and the page names its other
   language version and the default version (the English one).
4. **Given** the sitemap, **When** it is read, **Then** it lists every public
   page in both languages, each with its language alternates, and every listed
   address answers `200` without a redirect.
5. **Given** a crawler that sends no language preference and no cookie, **When**
   it fetches `/`, **Then** it receives the English landing with `200`, the same
   on every request.
6. **Given** an install with no public address set (a private install),
   **When** any page is fetched, **Then** it stays `noindex` exactly as today
   (RANCH-33), with or without the prefix.

---

### User Story 2 - The address carries the language (Priority: P1)

A person reads the landing in Russian, at `/ru`. They copy the address and send
it to a colleague, who opens it and sees Russian, whatever their own browser
prefers. Every link they follow inside the console keeps the language: under
`/ru/…` while in Russian, without a prefix while in English.

**Why this priority**: it is the other half of indexing (one language per
address), and it is what makes a shared link mean the same thing for everyone.

**Independent Test**: switch the language on a page and check the address
changes; open that address in a clean browser set to the other language and
check the page is in the language of the address; click through the console
in Russian and check the prefix never drops.

**Acceptance Scenarios**:

1. **Given** a page at `/install`, **When** the person switches to Russian,
   **Then** the address becomes `/ru/install`; switching back gives `/install`.
   The query and the fragment are kept both ways.
2. **Given** a browser that prefers Russian, **When** it opens `/agents` or
   `/install`, **Then** the page is English and stays at that address: the
   address wins over any preference everywhere but the bare root.
3. **Given** a page under `/ru/…`, **When** the person follows any link, button
   or automatic redirect inside the console (sign-in, sign-out, the guard that
   sends a signed-out person to the sign-in page and back, creating an agent,
   opening a chat), **Then** the next address is also under `/ru/…`.
4. **Given** a person who switched to Russian once, **When** they later open the
   bare root, **Then** they are taken to `/ru`; a person who switched back to
   English stays on `/`.

---

### User Story 3 - One page, one address (Priority: P2)

Every variant of an address that could mean the same page leads to exactly one
address, by one permanent redirect or by a "not found". No variant answers
`200` with other content, and none sends a crawler round in a loop.

**Why this priority**: this is the failure the other site patched at its CDN.
Duplicates with the wrong language confuse search engines and readers alike,
and Ranch cannot count on a CDN being in front of an install.

**Independent Test**: request a fixed list of address variants for each public
page and for one console page, and check each one's status and target.

**Acceptance Scenarios**:

1. **Given** `/en/install` or `/en`, **When** requested, **Then** one permanent
   redirect to `/install` or `/`: English has one address, without a prefix.
2. **Given** `/install/` or `/ru/install/` (trailing slash), **When** requested,
   **Then** one permanent redirect to `/install` or `/ru/install`. `/ru/` goes
   to `/ru`.
3. **Given** `/RU/install` or `/Ru/install`, **When** requested, **Then** one
   permanent redirect to `/ru/install`.
4. **Given** `/de/install`, `/install/no-such-page` or `/ru/no-such-page`,
   **When** requested, **Then** a real "not found" status with a not-found page
   (Russian under `/ru`, English otherwise), never `200` with some other page
   and never a redirect to the home page.
5. **Given** `/ru/ru/install` or `/ru/en/install`, **When** requested, **Then**
   a "not found", not a page.
6. **Given** any page, **When** its canonical is read, **Then** it equals the
   address that answered `200` for it, character for character.
7. **Given** any combination of the variants above (for example `/EN/install/`),
   **When** followed, **Then** it reaches its `200` or its "not found" in one
   redirect, and never loops.

---

### User Story 4 - Existing links keep working (Priority: P2)

Addresses already out there (bookmarks, shared chat links `/share?token=…`,
links in messages an agent has written, the sitemap Search Console has read,
documentation) keep leading to the same page. They are English addresses now
as they were English or cookie-dependent before, and they answer `200`
directly.

**Why this priority**: breaking shared links breaks conversations visitors are
having with agents; breaking indexed addresses throws away what search has
already learned. The chosen address scheme makes this almost free, and the
story is here so that nothing undoes it.

**Independent Test**: request the list of every route the console has today,
exactly as it is today, and check each answers as before.

**Acceptance Scenarios**:

1. **Given** an old shared link `/share?token=abc`, **When** it is opened,
   **Then** the share page opens with that token and the visitor's conversation
   works as before, with no redirect.
2. **Given** a sign-in page reached with a return address (`?redirect=/agents/<id>`
   or `?redirect=/ru/agents/<id>`), **When** the person signs in, **Then** they
   land on that address.
3. **Given** a Russian-speaking person who had chosen Russian before this
   change, **When** they open the bare root, **Then** they are taken to `/ru`
   (their choice carries over); when they open a deep English address such as
   `/agents`, it opens in English, and the switcher takes them to Russian.

---

### User Story 5 - The console behind the sign-in works as before (Priority: P3)

A signed-in person uses agents, chats, templates and their profile exactly as
today: deep links, refreshing a page, the back button, live chat updates. The
only visible change is `/ru` in the address while in Russian.

**Why this priority**: the console is the product. The change is for the
public pages, and it must not cost the people who use the console anything.

**Independent Test**: the existing console flows (sign in, open an agent, chat,
share a chat, sign out) pass in both languages, and refreshing on any console
page lands on that page.

**Acceptance Scenarios**:

1. **Given** a signed-in person on `/ru/chats/<id>`, **When** they refresh,
   **Then** they stay on that chat, signed in, in Russian, with no flash of
   another page or of the signed-out view.
2. **Given** a signed-out person, **When** they open `/ru/agents`, **Then** they
   are sent to `/ru/login` with a return address, and come back there after
   signing in.
3. **Given** any page the server sent, **When** its source is read, **Then** no
   signed-in person's data is part of it: no names, agents, chats or tokens.

### Edge Cases

- A first visit to the bare root with no remembered choice and no Russian in the
  browser's preferences: the English landing, `200`.
- Files that are not pages keep their address and are never prefixed or
  redirected: `/robots.txt`, `/sitemap.xml`, the icons and the manifest, the
  Search Console ownership file, static assets, health checks.
- A shared chat (`/share`, `/ru/share`) is a visitor page that must not restore
  the owner's session (CLEAN-239). The prefix must not change that.
- A visitor whose browser blocks cookies: the language still follows the
  address; only the memory of the choice at the bare root is lost, and the
  browser's preference is used there instead.
- A redirect keeps the query string intact, including values a sign-in provider
  or a share link depends on; the fragment is kept by the browser.
- The landing's in-page links by fragment (`/#section`, `/ru#section`) keep
  working in both languages.
- A `HEAD` request gets the same status and redirect as a `GET`.
- An install behind a CDN or a proxy: the app's own rules give the same answers
  whether or not the CDN adds rules of its own, and do not loop with a CDN that,
  say, adds a trailing slash.
- The root redirect to `/ru` is temporary and depends on the visitor, so the
  root's answer must not be stored by a shared cache as if it were the same for
  everyone.
- A page with text not yet translated: the existing fallback to English stays;
  the address still names Russian.

## Requirements *(mandatory)*

### Functional Requirements

**Rendering**

- **FR-001**: The public pages (landing and install guide, and any page added
  to the list of public pages later) and the sign-in pages MUST be delivered as
  complete documents: their text, headings and links readable by a client that
  runs no scripts.
- **FR-002**: The console behind the sign-in (agents, chats, templates,
  profile) and the share page MUST keep rendering in the browser as today.
- **FR-003**: What the server sends MUST never contain data that belongs to a
  signed-in person or depends on who is asking, except the language. Two
  visitors who request the same address receive the same document.
- **FR-004**: The settings an install is configured with at run time (its API
  address, its public address, its ownership codes, its error-tracking
  destination) MUST keep reaching the page at run time, as today (RANCH-33,
  RANCH-45). A page MUST NOT freeze them at build time.
- **FR-005**: A page delivered by the server MUST look the same before and
  after the browser's scripts take over: same language, same theme (dark from
  the first byte, as today), no flash of another page.

**Language in the address**

- **FR-006**: English, the default language, MUST live at addresses without a
  prefix; every other shipped language MUST live under its code as a prefix
  (`/ru/…` today). Adding a language to the list of shipped languages MUST add
  its prefix with no other change to routing.
- **FR-007**: The address MUST decide the language of the page, over any
  cookie, remembered choice or browser preference, on every address except the
  bare root (FR-011).
- **FR-008**: The language switcher MUST move the person to the same page in the
  other language, keeping the query and the fragment, and MUST remember the
  choice for FR-011.
- **FR-009**: Every link, button and automatic navigation inside the console
  MUST produce an address in the current language: with `/ru` while in Russian,
  without a prefix while in English. A hand-written internal address that skips
  this in the console's code is a defect; the build or the tests MUST catch one.
- **FR-010**: The document MUST declare its language, and each public page MUST
  name its own canonical address, its version in each shipped language, and the
  English version as the default.
- **FR-011**: The bare root `/` MUST answer the English landing with `200`,
  except for a visitor whose remembered choice is Russian, or who has no
  remembered choice and whose browser prefers Russian: that visitor MUST get a
  temporary redirect to `/ru`. No other address redirects by preference.
- **FR-012**: Addresses the platform produces for the app console from outside
  it (share links, links in agent messages and notifications, the sitemap, the
  documentation) MUST stay valid. They MAY keep the English form; where the
  producer knows the person's language is Russian, they SHOULD carry `/ru`.

**One address per page**

- **FR-013**: `/en` and every address under `/en/` MUST answer with one
  permanent redirect to the same path without a prefix, keeping the query.
- **FR-014**: A trailing slash, and a prefix in another letter case, MUST be
  answered with one permanent redirect to the one canonical form: lower-case
  prefix, no trailing slash. The combination of FR-013 and FR-014 is still one
  redirect.
- **FR-015**: An unknown page, an unknown prefix and a doubled prefix MUST be
  answered with a real "not found" status and a not-found page, never `200`
  with other content and never a redirect to the home page.
- **FR-016**: No redirect in this feature may chain into another or loop.
- **FR-017**: These rules MUST hold in the app itself on every install, with no
  rule needed at a CDN or a proxy. A CDN that is present MUST NOT be required,
  and its absence MUST NOT change any answer.
- **FR-018**: Files that are not pages (robots, sitemap, icons, manifest,
  ownership file, static assets, health checks) MUST keep their current
  addresses, without a prefix and without a redirect.

**Behaviour that stays**

- **FR-019**: Every address that leads to a page today MUST keep answering
  `200` with that page, in English, with no redirect.
- **FR-020**: The share page MUST keep not restoring the owner's session
  (CLEAN-239), under both its English and its Russian address.
- **FR-021**: Sign-in, sign-out, the guard that sends a signed-out person to
  the sign-in page and back, and its return address MUST keep working in both
  languages; a return address that points off the console MUST still be
  refused, as today.
- **FR-022**: An install with no public address set MUST stay `noindex` on
  every page in both languages, with `robots.txt` closed (RANCH-33).
- **FR-023**: The `admin` console MUST NOT change. It is English-only by
  decision (docs/i18n.md) and has no public pages, so it needs no prefix and no
  server rendering. The pull request MUST say so under the twin-console rule
  for every twin slice this task touches (`common`, `share`, `user`, `setup`).

### Key Entities

- **Public page**: a page a search engine may index: its path without a
  language, its title and description keys, its structured data. One list,
  already kept by the `seo` slice; both language versions and the sitemap are
  derived from it.
- **Language**: one of the languages the console ships (`en`, `ru` today).
  English is the default and has no prefix; each other language's prefix is
  its code.
- **Remembered choice**: the language a person last chose with the switcher,
  kept in the browser; used only to answer the bare root. The cookie that keeps
  the choice today is reused, so existing choices carry over.
- **Address variant**: any spelling of an address that should mean an existing
  page (`/en` prefix, trailing slash, other case), mapped to its one canonical
  address.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For 100% of public pages, in both languages, a client that runs
  no scripts receives the page's main text: every heading a browser shows is
  present in the response body.
- **SC-002**: 100% of the addresses in the sitemap answer `200` directly, with
  no redirect and with a canonical equal to themselves.
- **SC-003**: 100% of the console's routes, requested exactly as they are
  addressed today, answer as they do today: zero new redirects and zero
  broken links among existing addresses.
- **SC-004**: Every variant in the list of User Story 3 (one list, checked in
  tests) reaches its page or its "not found" in at most one redirect, keeping
  the query; zero variants answer `200` with other content and zero loop.
- **SC-005**: Zero responses for an unknown path, an unknown prefix or a doubled
  prefix answer `200`.
- **SC-006**: Zero internal addresses in the console's code skip the current
  language, enforced by a check that fails the build.
- **SC-007**: Within four weeks of the release, Search Console reports both
  language versions of each public page as indexed, and reports none of them
  as a duplicate, as an alternate by mistake, or as a redirect error.
- **SC-008**: The landing's main heading is visible to a person on a slow
  mobile connection before the page's scripts have finished loading, where
  today nothing is visible until they have.
- **SC-009**: The console's existing end-to-end flows (sign in, open an agent,
  chat, share a chat, sign out) pass in both languages.
- **SC-010**: A search of the source of every server response, made while
  signed in, finds none of the signed-in person's data (FR-003).

## Assumptions

- English stays the default language and the source of every translation
  (constitution, principle VI); Russian is the only other shipped language.
- The prefix is the bare language code (`/ru`), not a region (`/ru-ru`).
- The scheme mirrors the team's other public site (default language without a
  prefix, the others prefixed, the browser's language consulted at the root
  only), so both sites behave alike for people and for search.
- Sessions keep working as today: an httpOnly session cookie on the API host
  and a marker in the browser. The console's own server does not see the
  session, which is why the console behind the sign-in stays rendered in the
  browser (FR-002) and why FR-003 forbids personal data in what the server
  sends.
- Pages keep being produced per request and not prebuilt (the `seo` ADR):
  run-time settings must not be frozen into a file. Response caching stays as
  today (`no-cache` for pages, long-lived for hashed assets).
- A Russian speaker who opens a deep English address sees English until they
  switch: deep addresses do not redirect by preference, so that an address
  always means one language for people and crawlers alike.
- Out of scope: the `admin` console (FR-023), new languages, translating server
  messages and logs (shown as received), rewriting addresses the platform
  already sent, and any change at a CDN.
