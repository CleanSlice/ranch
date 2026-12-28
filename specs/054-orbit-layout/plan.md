# Implementation Plan: The Orbit layout for the user console

**Branch**: `feat/RANCH-137-orbit-layout` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md) | **Task**: [RANCH-137](https://tasks.dreamvention.com/dreamvention/browse/RANCH-137/)

**Input**: Feature specification from `specs/054-orbit-layout/spec.md`

## Summary

Rearrange the signed-in user console into the prototype's columns — agents, conversations, chat, configuration with a small Orbit — and turn the Orbit from a page mode into a map that opens over everything. Almost every piece exists (rail, history list, sheet, orbit, node menu, identity editor, delete, new-chat confirmation); the work moves them, adds the collapsed and phone forms, moves the header into an account menu, gives the chat the prototype's bubble palette, and adds a "Tool servers" block on a placeholder source. No API change.

## Technical Context

**Language/Version**: TypeScript 5, Vue 3 (Nuxt 4) in `app/`

**Primary Dependencies**: Nuxt, Pinia, Tailwind CSS v4, @nuxtjs/i18n, the generated hey-api SDK (unchanged)

**Storage**: none new; one `localStorage` key on the device (`console:layout`)

**Testing**: `bun test slices` (pure helpers), `npx nuxt typecheck`, `bun run test:scripts`, Playwright visual check on a local console

**Target Platform**: modern desktop and mobile browsers; widths 390–1440+ px

**Project Type**: web application — the `app` console of a monorepo (`api/`, `admin/`, `app/`)

**Performance Goals**: the console opens to a usable chat no slower than today (SC-004); no second fleet poll

**Constraints**: dark theme only; no horizontal scroll at 390 / 768 / 1024 / 1440 px; reduced motion honoured; English source with generated Russian

**Scale/Scope**: ~15 components moved or reworked across 5 slices (`common`, `agent`, `chat`, `bridle`, plus i18n in each); 0 API endpoints

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design: unchanged.*

| Principle | Status | How |
| --- | --- | --- |
| I. The slice is the unit | Pass | Slices named: `common` (frame, account menu, layout preference), `agent` (nav column, workspace, configuration, orbit sizes, tool-servers placeholder), `chat` (conversations column), `bridle` (bubble, message). The common frame composes the agent column through its public component, no reach into internals. |
| II. Twin consoles | Pass | Touched twins: `agent`, `chat`, `common`, `bridle`. Admin counterparts checked and left unchanged: admin has its own operator layout, the redesign is user-console only (FR-026). Files pinned by `scripts/*-twin.test.ts` are not edited. The PR says this in words. |
| III. Secrets behind `api/` | Pass | No credential, no `runtimeConfig.public` change. |
| IV. One entity, one store | Pass | All data read from existing stores by id; the layout preference is device UI state, not an entity; the tool-servers placeholder holds nothing. |
| V. Console is a window, chat the hands | Pass | No new capability: every action already exists and already has its agent tool where it needs one. |
| VI. English source, generated translations | Pass | New strings go into each slice's `en.json` as keys; `bun run i18n:sync` generates `ru`; `locale:check` and `route:check` run. |
| VII. A rule stays a rule | Pass | No model call, no judgment: layout decisions are rules (widths, flags). |
| No real names | Pass | The prototype's sample names (clients) are not copied into code, tests, fixtures or screenshots in the repository. |
| Quality gates | Planned | Typecheck and tests named in the PR; twin check stated; the 78 % / 18 px / 5 px / 28 % values come from the prototype and say so where they are set. |

## Project Structure

### Documentation (this feature)

```text
specs/054-orbit-layout/
├── plan.md              # this file
├── research.md          # Phase 0: decisions R1–R10
├── data-model.md        # Phase 1: what is read, the layout preference, placeholder rows
├── quickstart.md        # Phase 1: how to check it
├── contracts/ui.md      # Phase 1: regions, widths, hooks, message look
├── checklists/requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
app/slices/
├── common/
│   ├── components/layout/Provider.vue        # signed in → frame (nav + page); visitor → today's header
│   ├── components/layout/AccountMenu.vue     # new: profile, language, motion, sign out
│   ├── composables/useConsoleLayout.ts       # new: console:layout flags
│   └── utils/consoleLayout.ts (+ .test.ts)   # new: parse / serialise flags
├── agent/
│   ├── components/agent/nav/Column.vue       # new: agents column (rail inside, collapsed avatars, footer links)
│   ├── components/agent/workspace/Provider.vue   # template → threads | chat | config; view switch removed
│   ├── components/agent/workspace/Sheet.vue      # → configuration column order; personality tabs; tool servers; about
│   ├── components/agent/workspace/Orbit.vue      # + mini mode
│   ├── components/agent/workspace/OrbitOverlay.vue  # new: full map over the console (legend, search, filter, note, Escape)
│   ├── components/agent/workspace/ToolServers.vue   # new: block on the placeholder source
│   ├── utils/toolServers.ts                       # new: placeholder source (shortcut comment)
│   ├── utils/orbitSummary.ts (+ .test.ts)         # new: "N of M running, K errors"
│   └── components/agent/chat/Provider.vue         # chat header per contract; glow kept
├── chat/components/chat/history/                  # List as the conversations column; going-on-now row; Sync
├── bridle/components/bridle/chat/Bubble.vue       # prototype palette
├── bridle/components/bridle/chat/Message.vue      # agent: no avatar
└── */i18n/en.json                                 # new keys; ru generated
```

**Structure Decision**: Web application, `app/` console only. Files above are the expected touch points; `tasks.md` fixes the exact list after reading each component in full.

## Delivery

One PR into `main` with the version bump, in story order so the branch is usable after each: frame + agents column (US1, US5) → conversations + chat header + bubbles (US1) → configuration column (US2) → Orbit sizes (US3) → phone and tablet (US4) → visual check at four widths. Checkpoint comment on RANCH-137 after each.

## Complexity Tracking

No violations to justify.

One deviation from the spec's assumptions, recorded in research R8: the chat bubble is shared, so the share page and the landing's agent dock get the new bubble palette too. Reversible with a `look` prop if the user wants them unchanged.
