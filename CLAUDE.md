# CLAUDE.md

Guidance for coding agents working in this repository. Project overview: `README.md`.

## Who you are working for

**You have `.env.project` in this checkout: you are on the Ranch team.** The
team's delivery cycle (tracker, time, branch and commit names, merge and
rollout) is not kept in this repository, which is public. Before any task, open
the project `Ranch` in Shadow (`project_open` on the `shadow` MCP server), go to
its knowledge base, and follow the page "Ranch: team delivery rules for agents"
there (`knowledge_get_page`), start to finish. If you cannot read that page,
do not commit, push or open a pull request: say that the team rules could not
be read, and carry on only with what needs none of the three.

**You have no `.env.project`: you are installing Ranch or contributing from
outside.** There is no tracker for you to file in and no time to log. The
engineering rules below are everything this file asks of you. If you were asked
to run Ranch on this machine, follow "Run Ranch locally" in `AGENTS.md`. Changes come as a
pull request into `main`.

Whoever you are: never write a customer's name, an internal address or a key
into this repository. It is public, history included. A link to a task on the
team's tracker (`https://tasks.dreamvention.com/dreamvention/browse/RANCH-<n>/`)
is not an internal address: it may go into a pull request or a spec.

Commit subjects follow Conventional Commits (`feat(bridle): thinking event relay`).
Commit as this clone's own `user.name` and `user.email`; never overwrite them.
`RANCH-<n>` in commits and specs is the team's task id; `CLEAN-<n>` in older
ones is the tracker it replaced.

## Engineering rules

**OpenAPI:** if SDK/types or `api/swagger-spec.json` are missing, regenerate first (`cd api && bun run generate:swagger` or `bun run build`, then `cd admin && bun run build:api` / `cd app && bun run build:api`). Ask where the schema is only after that fails. Do not hand-write types that OpenAPI should emit.


**Running tests:** while you work, run only the tests you touched; run the whole
suite once, before the PR, and leave the rest to CI, which runs everything on
every pull request. In `api`:
`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>` — a spec
file, a slice (`src/slices/agent`), or `--changedSince=origin/main` for whatever
your branch changed; the same command with no path is the whole suite. In a
console: `bun test slices/<slice>`. Never `bun run test` while a dev API is
running: its `pretest` regenerates the Prisma client under it. The api suite is
capped at four workers (`maxWorkers` in `api/package.json`), and the number has
a reason: every jest worker type-checks the whole API, holds 1.5 GB from its
first file and about 3 GB by the end of a run. Four workers finish the suite in
43 s and peak at 12 GB; jest's default of one worker per logical CPU, less one,
is 23 of them on a 24-thread machine with 31 GB, and agents finishing at the
same time multiplied it (CLEAN-251). A task list that sends every checkpoint to
the full suite brings that back: name the affected specs there instead. The
speckit tasks template says the same, in
`.specify/templates/overrides/tasks-template.md` — an override, so that a
speckit reinstall, which restores the core templates, keeps it.

**i18n (`app` console):** read `docs/i18n.md` before adding any user-visible
string. `en.json` per slice is the source, `bun run i18n:sync` generates `ru`,
templates use the injected `$t`, and copy decided in script travels as a key.
Never hand-write `ru.json` as the first step. `admin/` stays English-only.
Dates, numbers and name order go through the console's format module
(`#common/utils/format`; in `app`, `useFormat()`), never `toLocale*String` or
`Intl.*` in a component: admin is English whatever the browser says, app follows
its active language. Logs and anything else the server sent are shown as
received, never translated or reformatted. `bun run locale:check` enforces it.
The language is in the address (`/ru/…`, English without a prefix): every
internal link goes through `NuxtLinkLocale` or `useLocalePath()`, and
`bun run route:check` enforces it (`docs/i18n.md`, *Addresses*).

**Client state (`admin` + `app`):** read `docs/state.md` before adding a store,
a fetch or a live feed. An entity lives once in its Pinia store: fetches upsert,
pushes patch, components render by id, `useAsyncData` is for loading state only,
optimistic changes go through the store's `patch()` with a rollback.

**Twin consoles (`admin` + `app`):** eight slices exist in both — `agent`,
`agentChannel`, `bridle`, `chat`, `common`, `setup`, `share`, `user`.
`agentChannel` sits under `agent` in admin and at the top level in app, where
a slice under another slice does not register. Touching one of them is
not finished until you have looked at its twin. Grep the symbol in both trees,
and say in the PR which console you checked and why the other needed nothing.
Shared behaviour gets copied rather than shared, and the copies drift silently:
`share` shipped two `buildShareUrl` functions with different env vars and
different token encoding, because CLEAN-104 and CLEAN-110 fixed the same problem
a day apart without meeting — CLEAN-111 went back and collapsed them. A fix that
lands in one console and leaves the other behind is half a fix, and the missing
half is the one the user clicks. Where a twin file can be the same text in both
consoles (no imports, no sentences), it is, and a test compares the copies:
`scripts/agent-channel-twin.test.ts` holds the list of messengers and the
shape of a bot token.

**Error tracking (`api` + `admin` + `app`):** read
`docs/operations/error-tracking.md` before changing what is reported. The rules
live in `sentry.rules.ts`, which exists three times, byte for byte — edit the
copy in `api/src/slices/setup/sentry/`, copy it to both consoles in the same
commit. `admin/slices/setup/sentry` and `app/slices/setup/sentry` are the same
directory, file for file. `bun run test:scripts` enforces both, and fails on a
real DSN anywhere in the repo: destinations live in a cluster secret, so a
fork that merges this code reports nowhere. Never print a DSN into a file, a
ticket or a PR.

**Product analytics (`app`):** read `docs/operations/analytics.md` before
counting anything new. A new event is one line in the closed catalogue
`app/slices/analytics/domain/events.ts`, sent with `trackEvent()` from the
store action that owns it, with no free-text property; no analytics host or
key is ever committed (`bun run test:scripts` fails on one). An agent is not a
visitor: UI checks run on a local console, where analytics is off; whether
production is up is checked with `curl` or an HTTP check, which runs no script;
when production must be opened in a browser, the first address is
`/?analytics=off`, which keeps that browser out of the numbers for good; and
nobody signs up or creates test data on production. The Playwright browser
reports itself as an ordinary Chrome, so the analytics service's own bot filter
does not catch it (`docs/operations/analytics.md`, *Keeping agents and the team
out*).

**Agent tools (`api`):** read `docs/agent-tools.md` before adding or changing
any admin-console capability. The console is a window, the chat is the hands:
a module is not done until the Ranch agent has a tool for what the console
can do — in the slice, with `topic`/`title`/`template`/`effect`, gated to the right
audience (the party the call is made for, never the agent's own token; a tool
that names an agent also checks that party reaches it), `confirm` on anything destructive, no secrets in results, and a spec.
The API refuses to boot a tool without that metadata; the reviewer checks the
rest against the checklist at the end of that doc. Every route a person may
call is filed in `api/src/slices/mcp/toolCoverage.table.ts` with its tool, the
reason it has none, or a gap with its task: a new route gets its row in the
same pull request, and `toolCoverage.spec.ts` fails until it does.

**Tool server (`api`):** Ranch has one tool server of its own, the built-in
row `mcp-ranch`, handed to every agent once (`docs/mcp.md`). A tool is
registered on it and never on a second built-in row. Whether a caller is
offered a tool is decided by the party the call is made for and by the tool
itself (`isListedForRequest`), never by which server a connection came
through. The ids `mcp-knowledge` and `mcp-documents` stay reserved. A new or
renamed tool goes into `docs/mcp-tools.md`, which
`api/src/slices/mcp/toolList.spec.ts` writes (`UPDATE_TOOL_LIST=1`) and fails
on when it falls behind. Why: `docs/adr/one-tool-server.md`.

**Statistics (`api`):** read `docs/statistics.md` before adding a number to a
page or changing how one is counted. A fact is kept once, by time, by the slice
that owns it: what already exists as a row with a time (a rating, a citation, a
hand-over, an incident, a day of spend) is read where it is and never copied
into a counter; only what nothing keeps by time gets a table (`ChatActivityHour`,
`AgentLoadDay`), written in the same transaction as its fact and repaired by a
pass that only ever raises. A page view never counts conversations and never
opens a transcript. A record that outlives its agent (spend, an incident, a
hand-over) is read through the reach over records
(`AgentAccessService.recordsReach` or `reachOverRecords`), never
`reachableIds` alone: an account that has access lists on record is shown no
removed agent. A new figure is one definition in
`api/src/slices/stats/domain/figures/`, and its interval, cap or retention
carries the reason where it is defined.

**Names (public repository):** a real name never goes into this repository as
text: not a client, a partner, their product, domain, repository or
installation, and not the name of a real agent, template or knowledge base made
for one. This holds for code, comments, tests and fixtures, docs, specs, commit
messages and pull requests. Write the abstraction instead:

- a client or a partner in prose is a numbered placeholder: `Client-1`,
  `Partner-1`. "The bug showed on Client-1's knowledge base", never whose;
- a domain is a host under `example.com`; a repository or an installation
  takes the placeholder (`partner-1/client-1-gitops`, `client-1-prod`);
- a product name, a code or a document name in test data becomes a made-up one
  of the same shape, so the code is still tested on the form real names take:
  letters stay letters, digits stay digits, separators stay where they were;
- an agent, a template or a knowledge base gets a plain made-up name that says
  what it does: `Docs Helper`, `Bakery`, not the client's.

Real data never becomes a fixture as it is: convert it first. If a person
gives you a real name in a task, use it to understand the task and keep it out
of what you write. The team keeps the table of who is behind each placeholder
with its delivery rules, outside the repository: look a name up there, and add
a row there first for a client that has none. There is no automatic check,
because a list of forbidden names would publish them; the reviewer holds the
rule. Why: `docs/adr/no-real-names.md`.

**Stored secrets (`api`):** a column that holds a secret is listed in
`SECRET_COLUMNS` (`api/src/slices/setup/prisma/secretColumns/`, with a
README): the Prisma client then seals it on every write and opens it on
every read, when the installation has a `RANCH_SECRETS_KEY`. Never look a
row up by such a column, sort by it or read it with raw SQL: the stored
form is different in every row. A lookup by a secret goes through a hash
column filled with `secretValueHash`. Nothing may make an installation
without a key refuse to start, and whether a database is sealed is decided
by the record the sealing pass wrote, never by what a value looks like.
Why: `api/src/slices/setup/prisma/secretColumns/ADR.md`; for operators:
`docs/operations/sealed-secrets.md`.

**Start rules (`api`):** "released build" is one predicate, the baked
`RANCH_VERSION` (`api/src/slices/setup/releasedBuild.ts`); never gate on
`NODE_ENV`, which is `dev` on real installations. A released build refuses to
start only on a state that is unsafe already (a printed signing secret, a
sealed database without its key). A setting your change introduces is opt-in:
the API starts without it and names what is missing in the start report
(`api/src/slices/setup/startChecks/`), by kind and name, never by value.
Why: `docs/adr/upgrade-start-rules.md`.

**Outside addresses (`api`):** a call to an address that a person typed or a
fetched document named goes through `api/src/slices/setup/outsideAddress/`:
https, public, no redirects followed unchecked. Do not write another check in
a slice, and do not add a switch that turns this one off; the Owner's
internal host list is the only exception. Why: `docs/adr/outside-addresses.md`.

**Runtime capabilities (`api`):** an installation runs agents on different
runtime images at once, so what one agent's runtime can do is never worked out
from a version or a release date. The runtime names it in its hub handshake
(`auth.capabilities`), Ranch keeps the names it knows on the agent
(`Agent.runtimeCapabilities`), and the hub says back what it answers
(`welcome`); both only on a socket that proved itself with the agent's own
token. A feature that needs the runtime adds one name to the closed list in
`api/src/slices/agent/agent/domain/runtimeCapabilities.ts` and is offered by a
console only where the agent has the name. A name widens what a console
offers, never what a route allows. Why: `docs/adr/runtime-capabilities.md`.

**Decision records:** a decision that outlives its pull request is written
down as an ADR: about one slice, in that slice as `ADR.md`; about the whole
repository, in `docs/adr/` (`docs/adr/README.md` says how). The rule itself
goes into this file.

**Licence boundary (`ee/`):** the core is Apache-2.0, and `ee/` is the only
place for code under the commercial licence (`ee/README.md`). Nothing outside
`ee/` imports from it, and the core builds, starts and passes its tests with
that folder removed. Do not move code from the core into `ee/`, or the other
way, as part of other work: that is a decision by CleanSlice, made in a pull
request of its own. A new dependency whose licence is not permissive (GPL,
AGPL, SSPL, a source-available licence) is not added to the core without the
same kind of decision. Why: `docs/adr/open-core-licence.md`.

**Pull request descriptions:** write for a teammate who did not follow the
work and has a minute. Two or three short paragraphs of plain language, then a
short tail. That is the whole description.

1. What changed and why: the problem, in the words of the product or the team,
   not of the code.
2. How it was done, and which practice or pattern it follows, in plain words.
3. Optional and short: why this way beats the obvious alternative, and what the
   reviewer must know (a risk, a migration, a follow-up).

The tail, one line each: `Task: RANCH-<n>` (team work only); `Checked:` the
commands that ran and the visual check, or "no UI change"; and, when a twin
slice was touched, `Twin consoles:` which console changed and, if only one
did, why the other needed nothing. No file-by-file lists, no type or interface
listings, no heading trees, no retelling of the diff, no jargon a newcomer
would have to look up: the diff is one click away. Name code only where the
reader needs it to find the change.

A change that shows on screen gets a Before | After pair right after the
paragraphs: the affected route on `main` and on the branch, same viewport,
taken with Playwright. Screenshots are never committed. Once the PR has its
number, attach them to the prerelease `pr-screenshots`, which stores images
and ships nothing (`gh release upload pr-screenshots pr-<number>-before.png
pr-<number>-after.png --clobber`), and link them from
`https://github.com/CleanSlice/ranch/releases/download/pr-screenshots/<file>`.
Without write access to the repository, drag them into the description on
github.com instead. No UI change: no screenshots, and `Checked:` says so.

An example of the shape:

```text
fix(chat): keep an unsent message when switching agents (RANCH-123)

People lost a half-written message whenever they opened another agent and
came back: the chat box was empty again. Now it keeps what they typed until
they send it or clear it.

The draft lives in the chat store next to the conversation it belongs to, the
way the conversation's messages already do, so leaving the page no longer
throws it away. It stays in memory and never goes to the server.

Saving it in the browser would also survive a reload, but on a shared computer
the next person would see someone else's draft. Nothing to migrate.

| Before | After |
| --- | --- |
| ![](…/pr-screenshots/pr-412-before.png) | ![](…/pr-screenshots/pr-412-after.png) |

Task: RANCH-123
Checked: cd app && bun test slices/chat; the chat at 390 and 1440 px.
Twin consoles: the same change in admin and app.
```

**Releases:** a release is the version in the root `package.json`; after a
merge into `main`, *Release Platform* tags `v<version>` and publishes it. The
bump is a commit in a pull request, never a push or a web-editor edit on
`main`: either in the feature's own PR, or in a PR of its own (team work:
branch `chore/RANCH-<n>-release`, commit `chore(release): <version> (RANCH-<n>)`).
`bun run release patch` (or `minor`) changes the file only; push no `v*` tag
yourself, since a pushed tag releases whatever commit it points at.

**Plans (`SpecKit`):** `.specify/memory/constitution.md` holds the principles a
plan is checked against at its Constitution Check gate — slice boundaries, twin
consoles, secrets behind `api/`, one entity per store, an agent tool per console
capability, English as the i18n source, and a rule before a judgment. The rules
above and that file must agree; when a change makes one wrong, fix both in the
same PR.

Project overview: `README.md`.
