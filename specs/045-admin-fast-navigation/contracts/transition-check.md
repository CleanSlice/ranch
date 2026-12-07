# Contract: the transition check

Two checks. One reads the code, one drives a browser.

## 1. Static check: `scripts/async-data-check.ts`

Run by `bun run test:scripts`, on every pull request.

**Input**: every `.vue` file under `admin/slices` and `app/slices`.

**The rule, as built**: any `await` at the top level of a `<script setup>`,
read off the syntax tree. The first draft of this contract named three calls
(`useAsyncData`, `useLazyAsyncData`, `useFetch`). That was too narrow: a page
is held back by any top-level `await`, and admin also had
`await Promise.all([...])`, `await load()`, `ref(await store.fetchById(id))`
and `await create.ready`, a promise handed back by a composable. An `await`
inside a function is not one. `await navigateTo(...)` is let through: it is how
a page that only redirects is written.

**Fails when**:

- a file has a top-level `await` in its `<script setup>`, and is not in `scripts/async-data-check.allow.json`;
- an allow-list entry lacks `file`, `reason` or `task`;
- an allow-list entry names a file that no longer awaits anything, or that does not exist.

**Output on failure**: the file and line, and one sentence saying what to do
instead, with a pointer to `docs/state.md`.

**Its own test** (`scripts/async-data-check.test.ts`) feeds it fixtures: an
awaited call, a non-awaited call, a call split across lines
(`} = await useAsyncData(`), `Promise.all`, a composable's promise, an await
inside a function, the word in a comment and in a string, a redirect, and each
allow-list fault. Its last block runs the check over the real tree with the
real allow list: that is what `bun run test:scripts`, and so CI, enforces.

## 2. Browser check: `specs/045-admin-fast-navigation/e2e/transitions.mjs`

Run by hand against a scratch stack (quickstart.md). Not in CI.

**Setup**: signs in as an Owner it creates; seeds one of each thing a page
lists (an agent, a template, a skill, a model credential, an MCP server, a
user, an API key, a conversation), so that no page is empty by accident.

**Destinations**: every entry of the console's navigation, plus one detail and
one edit page per section. The list is in the script and is checked against
the navigation the console renders: an entry in the menu that the script does
not visit fails the run.

### Pass 1: slow server (SC-001, SC-004, SC-005)

Every API answer is held for `DELAY_MS` (default 3000) by request interception
in the browser.

For each destination, from a different page:

| Measured | How | Limit |
|---|---|---|
| time to frame | from the click to the destination's page title in the DOM with the address changed | 300 ms |
| frozen time | the longest stretch after the click with no DOM change in the main area | 300 ms |
| false states | any `data-load-state="empty"` or the text "not found" before the part's request has answered | none |
| time to filled | from the click to no `data-load-state="loading"` left | slowest request of the page + 300 ms |

Each destination is visited 3 times and the worst value counts. Three, because
the first visit also downloads the page's code and the later ones do not; the
limit has to hold for both.

### Pass 2: return visit (SC-003)

After pass 1 every destination has been seen. Visit each again with the delay
still on: content (`data-load-state="shown"`) within 300 ms, and no
`loading` state in between.

### Pass 3: quick clicks and failures (FR-006, FR-007)

- Click destination A, and 100 ms later destination B: B's frame within 300 ms of the second click, nothing of A in the main area.
- For three list pages: make the list request fail. The part is `failed`, has a "Try again", the menu still navigates within 300 ms. Then let it succeed on retry: the part is `shown`.

### Pass 4: no delay (FR-011)

No artificial delay. For each destination print every data request with its
duration, and the total. No limit: this pass is a report. A request over 1 s
is listed at the end under "slow on their own".

### Output

A table per pass on the console, and a JSON file in `E2E_OUT` (default: the
system temp directory, never the repository). Exit code 1 when any limit is
exceeded.

### Baseline

Run on `main` before any change, pass 1 must fail on most destinations with a
time to frame near `DELAY_MS`. A check that passes on `main` is not measuring
the complaint.
