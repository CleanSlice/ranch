# Research: Fast page transitions in the admin console

All of this was read from the code on `origin/main` at `50bd18cb` and from
timing requests against a deployed API on 2026-12-07. Nothing here was measured
in a browser yet: step 1 of the plan does that.

## R1. Why a transition takes as long as the server

**Finding.** The admin console is client-rendered (`ssr: false`, Nuxt 4.5.2).
A component whose `<script setup>` contains a top-level `await` is an async
component. The page outlet keeps the previous page on screen until every async
component of the next page has resolved. `await useAsyncData(...)` resolves
when the request answers. So the old page stays for as long as the server
takes, and the only sign of life is the loading bar at the top.

Two `await`s in one setup run one after the other: the second request is not
sent until the first has answered. The chats list does this three times, and
its second step is itself four requests.

26 components in `admin/slices` do this, 32 awaited calls in all. 24 other
calls in the same console already pass `{ lazy: true }` and do not block.

(The first count was 22 and 27. It searched for `await useAsyncData(` and so
missed five places that wait through `await Promise.all([useAsyncData(...)])`.)

**And five more that are not `useAsyncData` at all.** The browser check showed
the empty agents page still taking three answers in a row, which led to them:
any `await` at the top level of a `<script setup>` holds the page back, not
only an awaited request.

| Component (`admin/slices/…`) | What it awaited |
|---|---|
| `agent/agent/components/agent/create/Provider.vue` | `await create.ready`, a promise from `useAgentCreate` over four requests |
| `agent/agent/components/agent/first/Provider.vue` | the same, inside the empty agents page |
| `paddock/components/paddock/evaluation/Provider.vue` | `ref(await store.fetchById(id))` |
| `reins/components/knowledge/sources/Provider.vue` | `await load()` and `await reloadImports()` |
| `reins/pages/knowledges/[id].vue` | `await refresh()` |

31 components in all. The static check of R10 was rewritten for this: it reads
the syntax tree and reports every top-level `await`, whatever is awaited.

One store made its two requests one after the other inside a single call:
`skillStore.fetchAll` asked for the skills, then for their order. They go out
together now.

**Evidence.** `admin/nuxt.config.ts:23`, `admin/app.vue`, and the list in R5.
From outside, the deployed API answered the smallest request in about 0.15 s
and `GET /agents` and `GET /agents/status` in 0.7 to 0.9 s, three samples each.
Three or four such answers in a row is the 3 to 5 seconds that were reported.
The admin-only routes could not be timed: the account at hand is not allowed
to read them.

**Not the cause.** The global route middleware checks first-run status once
and remembers it (`admin/slices/setup/init/stores/init.ts:23`). The auth
middleware makes no request. Page code is downloaded once per page and cached
for a year.

## R2. Decision: keep `useAsyncData`, stop waiting for it

**Decision.** Every data request in a page component is made with
`useAsyncData(key, fn, { lazy: true })` and is never awaited. The composable
stays as what `docs/state.md` rule 4 says it is: the carrier of `status`,
`error` and `refresh`. Content comes from the store.

**Rationale.**

- With `lazy: true` the request starts when the component mounts and the setup
  does not wait. Requests declared one after another start together, so the
  serial chains disappear without anyone having to write `Promise.all`.
- It is what 24 call sites in this console already do and what
  `docs/state.md` ("The first frame") already prescribes for one component.
  This widens an existing rule; it does not introduce a second way.
- `key`, `watch`, `refresh` and the cancelling of a superseded request keep
  working, so filters and pagination need no new plumbing.

**Alternatives considered.**

| Alternative | Why not |
|-------------|---------|
| Replace `useAsyncData` with loading flags in the stores, or a composable of our own | 69 call sites rewritten to get back `status`, `error`, `refresh`, keyed de-duplication and `watch`, which the framework already gives. More code, same behaviour. |
| A query library with its own cache | A second place where an entity lives, next to the Pinia store. Principle IV exists because of exactly that. |
| Keep the `await`, give each page its own suspense boundary with a fallback | Shows a placeholder, but the requests still run one after another, and a page seen before still starts from nothing. Fixes story 1 only, and not SC-002. |
| Prefetch on hover | Hides the wait when the pointer rests on a link first. Does nothing for keyboard, touch or a quick click, and nothing for a slow answer. |
| Make the API faster | Worth doing where an answer is slow on its own (R8), but a page that waits for its data is frozen for however long that is. |

## R3. Content comes from the store, so a page seen before is instant

**Decision.** A component draws `storeToRefs(store).items` or
`store.byId(id)`, never the `data` a request returned.

**Rationale.** The value held by `useAsyncData` belongs to the components
using its key and is expected to be dropped when the last of them unmounts, so
a page drawn from it starts empty on every visit. This is how the framework is
understood to behave in this version, not something observed here yet: pass 2
of the browser check settles it. A store lives for the session either way. A page drawn from the store shows
what is known in its first frame and the request refreshes it behind. This is
story 2, and it comes from following a rule the project already has.

Nine components do not follow it yet (class B in R5). For six of them the store
already keeps the collection and only the component changes. Three stores hand
rows back without keeping them: `chat`, and the filtered lists of `paddock`.
What they start keeping is in `data-model.md`.

## R4. Four states, derived in one place

**Decision.** One pure function, `partState`, in
`admin/slices/common/utils/partState.ts` (not `loadState`: the peer store
already has a method of that name that means something else):

```text
has content                          -> shown   (whatever the request is doing)
no content, request open or not yet  -> loading
no content, request failed           -> failed
no content, request answered         -> empty
```

A refresh that fails behind content that is on screen leaves the content alone
and is said in a quiet line next to it, as `docs/state.md` already asks.

**Rationale.** "Empty" and "not found" before the answer (FR-005) and a failure
that reads as "nothing here" (FR-006) are the two mistakes that become possible
once a page is shown before its data. Today the templates decide this each in
their own way (`v-if="pending"`, `v-if="pending && !items"`, a bare `v-else`).
22 hand-written copies of a four-way decision will not stay the same. It is a
rule, so it is code, with a test (principle VII).

Note for whoever implements it: with `lazy: true` the request starts just
before the first render, so during setup the status is still `idle`. `idle`
therefore counts as loading. Reading `pending` alone during setup would say
"not loading" and let "empty" through.

## R5. Inventory: what each page waits for today (FR-008)

Class A: only the wait goes. Class B: the wait goes and the render source
moves to the store. Class C: a form that fills its fields right after the
`await`.

| Component (`admin/slices/…`) | Waits for | In a row | Draws from | Class |
|---|---|---|---|---|
| `agent/agent/pages/agents/index.vue` | agents | 1 | store | A |
| `agent/template/components/template/list/Provider.vue` | templates, then assistant status | 2 | store | A |
| `agent/template/components/template/item/Provider.vue` | one template | 1 | store | A |
| `agent/templateFile/components/templateFile/Provider.vue` | file list | 1 | store | A |
| `skill/components/skill/list/Provider.vue` | skills | 1 | store | A |
| `skill/components/skill/edit/Provider.vue` | one skill | 1 | store | A + C |
| `user/user/components/user/list/Provider.vue` | users | 1 | store | A |
| `user/user/components/user/item/Provider.vue` | one user | 1 | store | A |
| `user/user/components/user/edit/Provider.vue` | one user | 1 | store | A + C |
| `reins/pages/knowledges/index.vue` | knowledge status | 1 | store | A |
| `llm/components/llm/list/Provider.vue` | credentials | 1 | request | B |
| `llm/components/llm/edit/Provider.vue` | one credential | 1 | request | B + C |
| `mcpServer/components/mcpServer/list/Provider.vue` | MCP servers | 1 | request | B |
| `user/apiKey/components/apiKey/Provider.vue` | API keys | 1 | request | B |
| `sessions/components/session/Provider.vue` | sessions | 1 | request | B |
| `paddock/components/paddock/evaluation/list/Provider.vue` | evaluations, then agents, then templates | 3 | request | B |
| `paddock/components/paddock/scenario/list/Provider.vue` | scenarios | 1 | request | B |
| `chat/components/chat/list/Provider.vue` | rows, then 4 counts, then agents | 3 (6 requests) | request | B |
| `chat/components/chat/detail/Provider.vue` | one conversation (up to 2 tries) | 1 | request | B |
| `setting/components/setting/Form.vue` | settings | 1 | store | C |
| `setting/components/setting/github/StatusCheck.vue` | settings | 1 | store | C |
| `setting/pages/settings/auth.vue` | settings | 1 | store | C |
| `setting/pages/settings/knowledge.vue` | settings and credentials, through `Promise.all` | 1 (2 requests) | store | C |
| `agent/template/components/template/create/Provider.vue` | knowledge bases and status, through `Promise.all` | 1 (2 requests) | request | A |
| `agent/template/components/template/edit/Provider.vue` | one template, knowledge bases and status, through `Promise.all` | 1 (3 requests) | request | B + C |
| `reins/components/knowledge/list/Provider.vue` | a page of knowledge bases and status, through `Promise.all` | 1 (2 requests) | request | A |

`template/item/Provider.vue` above also waits a second time, for the knowledge
bases and their status, through `Promise.all`.

How class C turned out, file by file:

- The four edit pages (`skill/edit`, `user/edit`, `llm/edit`, `template/edit`)
  mount their form only when the record is there, and the form takes its
  values when it mounts. Nothing has to be seeded later. To keep a form from
  starting on a record the list left in the store, which may be older or
  shorter than the record itself, the form is shown only once the request for
  that record has answered. The page's frame is on screen at once either way.
- `setting/Form.vue` draws its fields from the store, then fills each field
  still as drawn when the answer arrives (`seedValues`), once (`createFormSeed`).
- `settings/auth.vue` and `settings/knowledge.vue` take the saved values when
  the answer arrives, once, and only if nothing was changed meanwhile.
- In all three, Save is off until the saved values are known: what a save
  sends is worked out against them.

Some of these components are mounted inside others (the chats list inside an
agent's Chats tab, the evaluations list inside a template), so one fix covers
more than one address. The browser check walks addresses, not files.

## R6. Forms that fill themselves from the data (class C)

**Finding.** Code that runs after an `await` may read the store and seed form
fields with what it finds. Once the wait is gone that code runs before the
data exists.

**Decision.** A form seeds its fields when its record first arrives, and again
only when the record's identity changes. It never writes over a field the
operator has changed. Until the record is there the form shows its placeholder
and its submit is disabled. Each class C component gets a test for "the answer
arrives after the operator started typing".

**Rationale.** This is the one place where removing the wait can lose input
rather than only show a placeholder. It is why class C is its own step, last.

Each of the six files has to be read for what follows its `await` before it is
changed. `setting/Form.vue` and `template/item/Provider.vue` are the long ones.

## R7. Late answers and quick clicks (FR-007)

**Finding.** A request belongs to the component that made it. When the
operator leaves, the component is gone; a late answer still upserts into the
store, which is correct and harmless, and touches nothing on screen. A list
that asks again on a filter change cancels the superseded request by default,
so the latest filter wins.

**Decision.** Nothing to build. The browser check proves it: click a second
destination 100 ms after the first and assert the second page's frame and no
content from the first.

## R8. Slow answers on their own (FR-011)

**Finding.** `GET /agents` took 0.7 to 0.9 s from outside for a 1.9 KB answer,
against 0.15 s for the smallest request. Part of that is the connection; part
may be the server. One sample from one place is not a diagnosis.

**Decision.** The browser check runs a second pass with no artificial delay
and prints, per page, every data request with its duration. An answer over 1 s
on the scratch stack gets its own task. It is not fixed here: after this
feature a slow answer costs a placeholder, not a frozen screen.

## R9. The other console (FR-012)

**Finding.** `app` is client-rendered too and awaits data in 10 components
(11 calls):

- `agent/pages/agents/index.vue`, `agent/components/agent/Provider.vue`: the agents list and one agent.
- `template/components/template/list/Provider.vue`, `template/components/template/Provider.vue`: both draw from the request, not the store.
- Five places that wait for "is registration open" before deciding whether a button says Register or Log in: the landing header, hero and call to action, the layout, the login form, and the register form.
- `common/components/landing/hero/Provider.vue`: the public agents on the landing page.

**Decision.** `app` is not changed in this work. It gets its own task.

**Rationale.** The registration flag is not a list with a placeholder: without
the wait, a button would say one thing and then another. That needs a decision
about what a visitor sees first, which is a design question for `app`, not a
copy of the admin fix. Mixing it in would hold the admin fix back.

The static check (R10) covers both consoles from the first day; `app`'s files
are in its allow list with the task id (RANCH-42), so the debt is written down
and cannot grow. There are eleven: the ten above and `profile/pages/profile.vue`,
which awaits a promise from its fleet composable and was found once the check
looked at every top-level `await`.

## R10. Keeping it fixed

**Decision.** Two guards.

1. `scripts/async-data-check.ts`, run by `bun run test:scripts`, which CI runs
   on every pull request. It fails when a `.vue` file under `admin/slices` or
   `app/slices` has an `await` at the top level of its `<script setup>`
   (`await navigateTo(...)` excepted). An allow list names exceptions, each
   with a reason and a task id. It follows `scripts/locale-check.ts`, which
   guards another rule the same way.
2. `specs/045-admin-fast-navigation/e2e/transitions.mjs`, the browser check of
   FR-010, in the pattern of `specs/044-admin-first-run-setup/e2e`: a scratch
   stack, Playwright, its own Owner. It delays every API answer in the browser
   (request interception, so `api` needs no test switch) and times each
   destination. Not in CI, like the other browser checks here: it needs a
   stack.

**Rationale.** The static check is cheap and catches the cause. The browser
check is the acceptance of the spec and catches anything else that makes a
transition wait, which a pattern match cannot.

## R11. What stays as it is

- The loading bar at the top (`NuxtLoadingIndicator`) stays: it covers the
  first download of a page's own code.
- Requests already made with `{ lazy: true }` are not touched, except where a
  class B component next to them changes its render source.
- No page is redesigned. Existing placeholders are used; where a page has
  "Loading…" as text, it keeps that text.
