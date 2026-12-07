# Implementation Plan: Fast page transitions in the admin console

**Branch**: `perf/RANCH-40-admin-fast-navigation` | **Date**: 2026-12-07 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/045-admin-fast-navigation/spec.md`

## Summary

Moving between pages of the admin console takes 3 to 5 seconds on a deployed
install, because 26 page components wait for their data before the router is
allowed to show them, and several of them wait for one request after another.

The fix is not a migration away from `useAsyncData`. It stays as the carrier of
a request's state, which is the job `docs/state.md` already gives it. What
changes is that no page waits for it: every call becomes non-blocking
(`{ lazy: true }`, no `await`), every page draws its frame and its content from
the store in its first frame, and each data part says which of four states it
is in. Nine components that still draw the value a request returned are moved
onto their stores, which is what makes a page seen before appear at once.

Two guards keep it fixed: a static check in `bun run test:scripts` that fails
on an awaited data request in a console, and a browser check that slows every
API answer by 3 seconds and times every navigation destination.

## Technical Context

**Language/Version**: TypeScript 5, Vue 3.5 single-file components

**Primary Dependencies**: Nuxt 4.5.2 (`ssr: false`, client-rendered), vue-router 5, Pinia 3, the generated API SDK (hey-api)

**Storage**: N/A. Client state only: the Pinia stores of the slices listed below. No schema or API change.

**Testing**: `bun test slices/<slice>` in `admin` for stores and the state rule; `bun run test:scripts` for the static check; a Playwright script under `specs/045-admin-fast-navigation/e2e/` against a scratch stack for the timings; `npx nuxt typecheck` in `admin`

**Target Platform**: Desktop and mobile browsers, checked at 390 px and 1440 px

**Project Type**: Web application: the `admin` console of a monorepo with `api`, `admin`, `app`

**Performance Goals**: destination frame on screen within 0.3 s of the click with every API answer delayed by 3 s; a page filled within its slowest single answer plus 0.3 s; a page seen before shows its content within 0.3 s

**Constraints**: what each page shows once loaded, and who may see it, does not change; no new dependency; no change in `api`; `admin` has no formatter, so files are patched surgically

**Scale/Scope**: 26 components with 32 awaited requests across 11 slices of `admin`; 9 of them also change their render source; 1 new rule module, 1 static check, 1 browser check; `docs/state.md` amended

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Answer |
|-----------|--------|
| I. The slice is the unit | Touched in `admin`: `agent` (agent, template, templateFile), `chat`, `llm`, `mcpServer`, `paddock`, `reins`, `sessions`, `setting`, `skill`, `user` (apiKey, user), and `common` for one rule module. Each change stays inside the component and the store of its own slice. The rule module goes to `common` deliberately: every slice derives the same four states and none of them owns the rule. |
| II. Twin consoles | Twin slices touched: `agent`, `chat`, `common`, `user`. `app` was examined (research R9): it has the same defect in 10 components, with consequences of its own (a sign-in button that depends on a setting). It is not changed here; it gets its own task, and the static check lists its files as known debt with that task's id. The rule module is copied to `app/slices/common` only when `app` starts using it. |
| III. Secrets stay behind `api/` | No credential is introduced or moved. |
| IV. One entity, one store | Strengthened. Nine components that render `data` from a request move to `storeToRefs` / `byId`. The chat and paddock stores, which today return rows without keeping them, start keeping them once. |
| V. The console is a window, the chat is the hands | No console capability is added, removed or changed. No tool is needed. |
| VI. English is the source | `admin` is English-only. The new strings ("could not be loaded", "Try again") are literals in `admin`. Nothing in `app` changes. |
| VII. A rule stays a rule | The four states are one pure function with a unit test, not a judgment repeated in 22 templates. The numbers carry their reasons: 0.3 s and 3 s in the spec's Assumptions, the check's sample size in the contract. No model call. |

**Gate result**: passes, no waiver. Re-checked after Phase 1: unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/045-admin-fast-navigation/
├── plan.md              # This file
├── research.md          # Phase 0: cause, decision, alternatives, inventory
├── data-model.md        # Phase 1: load states, list views, store changes
├── quickstart.md        # Phase 1: how to prove it
├── contracts/
│   ├── page-states.md       # what a data part shows and exposes in each state
│   └── transition-check.md  # what the browser check and the static check assert
├── e2e/                 # the browser check (written during implementation)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
admin/slices/
├── common/utils/partState.ts            # NEW: the four-state rule (+ .test.ts)
├── agent/agent/pages/agents/index.vue                    # A
├── agent/template/components/template/list/Provider.vue  # A (2 in a row)
├── agent/template/components/template/item/Provider.vue  # A
├── agent/templateFile/components/templateFile/Provider.vue  # A
├── skill/components/skill/list/Provider.vue              # A
├── skill/components/skill/edit/Provider.vue              # A + C
├── user/user/components/user/list/Provider.vue           # A
├── user/user/components/user/item/Provider.vue           # A
├── user/user/components/user/edit/Provider.vue           # A + C
├── reins/pages/knowledges/index.vue                      # A (gate on a status)
├── llm/components/llm/list/Provider.vue                  # B
├── llm/components/llm/edit/Provider.vue                  # B + C
├── mcpServer/components/mcpServer/list/Provider.vue      # B
├── user/apiKey/components/apiKey/Provider.vue            # B
├── sessions/components/session/Provider.vue              # B
├── paddock/components/paddock/evaluation/list/Provider.vue  # B (3 in a row)
├── paddock/components/paddock/scenario/list/Provider.vue    # B
├── chat/components/chat/list/Provider.vue                # B (3 in a row, 6 requests)
├── chat/components/chat/detail/Provider.vue              # B
├── setting/components/setting/Form.vue                   # C
├── setting/components/setting/github/StatusCheck.vue     # C
├── setting/pages/settings/auth.vue                       # C
└── {llm,chat,paddock}/stores/*.ts       # keep what they fetch (data-model.md)

scripts/
├── async-data-check.ts          # NEW: fails on an awaited data request in a console
├── async-data-check.allow.json  # NEW: known debt, each entry with its task id
└── async-data-check.test.ts     # NEW: runs under `bun run test:scripts`

docs/state.md                    # "The first frame" widened from one component to every page
```

A, B, C are the classes of change, defined in research R5:

- **A**: the request stops being awaited; the component already draws from the store and already has a placeholder.
- **B**: the same, and the component stops drawing the value the request returned and draws from the store.
- **C**: a form that fills its fields from the data right after the `await`; the fields are filled when the record arrives, once, and never over what the operator typed.

**Structure Decision**: the work stays in the existing slices of `admin`. One
new file in `common`, three in `scripts/`, one amended doc. No new slice, no
new dependency, nothing in `api`.

## Order of work

1. **Baseline.** Write the browser check and run it on `main`. It must reproduce the complaint: with a 3 s delay the old page stays for 3 s or more. This is the "before" number, and it proves the check can fail.
2. **The rule.** `partState` with its unit test; the `data-load-state` attribute (contracts/page-states.md).
3. **Class A**, slice by slice. The largest gain for the least risk: nothing but the wait changes.
4. **Class B**, store first, then the component. `chat` last: it is the page with six requests and a paginated, filtered list.
5. **Class C**, one form at a time, each with a test that typed input survives a late answer.
6. **The guards.** The static check with `app`'s files in the allow list; `docs/state.md`.
7. **Proof.** The browser check again, the visual pass at 390 px and 1440 px, the per-request report (FR-011).

Each step leaves the console working, so the branch can ship after step 3 if the rest has to wait.

## Complexity Tracking

No violation to justify.
