# Implementation Plan: MCP-first Ranch

**Branch**: `feat/RANCH-119-mcp-first` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/053-mcp-first/spec.md`

**Task**: [RANCH-119](https://tasks.dreamvention.com/dreamvention/browse/RANCH-119/)

## Summary

Ranch already is one tool server with about 200 tools, and the assistant
already works through it alone. Three things are missing for "everything
through MCP", and they are three deliveries that do not depend on each other:

1. **One server, every tool once.** Hand every agent `Ranch` and stop handing
   out `Knowledge` and `Documents`, which are the same address under other
   names. A migration, the resolver, and the two places that say whether a
   tool is offered. No runtime change.
2. **A person's own client.** A personal key, kept as a hash in a table of its
   own, accepted on the tool server's endpoints and nowhere else, read as the
   person the account is at that request. A page in both consoles to create,
   see and revoke it, and four tools.
3. **The coverage list.** One table with a row per console route (298 today)
   and a spec that fails on a route nobody filed.

The fourth story of the spec is held by a spec that exists
(`agentRoutes.spec.ts`); it gets a pointer in the documentation and no code.

## Technical Context

**Language/Version**: TypeScript 5; Node 22 for `api`, Bun for the consoles

**Primary Dependencies**: NestJS and Prisma (`api`); Nuxt 4, Vue 3, Pinia (`admin`, `app`); the MCP TypeScript SDK already used by `api/src/slices/mcp`

**Storage**: PostgreSQL through Prisma: one new table (`McpConnection`), one data migration over `McpServer` and `Template.mcpServerIds`, one new setting key

**Testing**: jest in `api` (`NODE_OPTIONS=--experimental-vm-modules npx jest <path>`), `bun test slices/<slice>` in a console, Playwright for the pages

**Target Platform**: the API as one process behind the installation's ingress; agent pods on the runtime as released (no runtime release needed)

**Project Type**: web application: `api` + twin consoles `admin` and `app`

**Performance Goals**: a request with a personal key costs one account read by id more than a console token does; an agent's prompt carries each Ranch tool once (today two or three times)

**Constraints**: the key opens the tool server only and is never returned after creation; the role is read at each request; nothing an installation runs today stops working before its pods restart; no real name in any file

**Scale/Scope**: about 200 tools, 298 routes in 59 controllers to file; 2 console pages (one per console, the same files); 4 new tools; 1 migration

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Answer |
|---|---|
| I. The slice is the unit | New sub-slice `user/mcpConnection` in `api`, `admin` and `app`. Changes inside `mcpServer` (resolver, seeder), `mcp` (coverage table, hidden-tools policy), `reins/knowledge` (listing hook), `bridle` (one hint text), `agent/toolCatalog`, `agent/assistantBuild` and `rancher` (lists of built-in ids). The key is read by `user/auth`'s guard through the sub-slice's service, the way `ApiKeyGuard` reads `ApiKeyService`. |
| II. Twin consoles | `user` is a twin slice: `user/mcpConnection` lands in both consoles, file for file. The built-in server lists are in `admin/slices/mcpServer` and `admin/slices/agent/template` only; `app` was searched for `ALWAYS_ON_MCP_IDS`, `mcp-documents` and `mcp-knowledge` and has none, so it needs nothing there. |
| III. Secrets behind `api/` | The key is made in `api`, stored as a hash, returned once. No environment variable is added. Nothing goes into `runtimeConfig.public`: the server address shown on the page comes from the API with the list. |
| IV. One entity, one store | `McpConnection` lives in one Pinia store per console; the create answer upserts the row and hands the key to the dialog that shows it once, never into the store. |
| V. The console is a window | Four tools for the new capability (list and revoke, for the person and for the Owner). Creating a connection has no tool, stated: the key would be written into a conversation (research R5). |
| VI. English is the source | The app's strings are in `app/slices/user/mcpConnection/i18n/en.json`; `ru` is generated. Client commands shown on the page are code, not copy, and travel through script constants. `admin` is English. |
| VII. A rule stays a rule | No model call. Coverage is a table and a comparison; who a key acts as is a lookup. |
| No real names | Fixtures use `Docs Helper`, `Bakery` and `example.com`. |
| Surface marking | The task is `[API]`; with the connect page it is `[ADMIN][APP]` as well. The title and labels are corrected when the page is started. |

**Result**: passes, no waiver. Re-checked after Phase 1: unchanged.

## Project Structure

### Documentation (this feature)

```text
specs/053-mcp-first/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── api-changes.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
api/src/slices/
├── user/mcpConnection/              # new: prisma model, gateway, service, controller, tool, specs
├── user/auth/guards/                # jwtAuth.guard.ts reads a key on marked routes; the mark
├── mcpServer/domain/                # agentMcpResolver.service.ts, mcpServer.seeder.ts
├── mcp/
│   ├── toolCoverage.table.ts        # new
│   ├── toolCoverage.spec.ts         # new
│   ├── toolList.spec.ts             # new: docs/mcp-tools.md against the registered tools
│   └── (hidden-tools policy, registered on the catalogue)
├── reins/knowledge/knowledge.tool.ts    # isListedForRequest
├── bridle/domain/attachment.constants.ts
├── agent/toolCatalog/, agent/assistantBuild/, rancher/   # lists of built-in ids
└── setting/                         # catalogue entry for agent_defaults.hidden_tools
api/prisma/migrations/               # McpConnection; retire two built-in rows
api/src/app.module.ts                # the mark on the MCP routes

admin/slices/
├── user/mcpConnection/              # new: page, store, gateway, components
├── mcpServer/domain/mcpServer.types.ts
└── agent/template/components/template/mcps/Provider.vue

app/slices/
└── user/mcpConnection/              # new: the same files, plus i18n/en.json

docs/
├── mcp.md                           # new: the server, who sees what, connecting a client
├── mcp-tools.md                     # new: every tool the server offers, held to the server by a spec
├── adr/one-tool-server.md           # new: the decisions of this feature
└── agent-tools.md                   # audiences table, the coverage table in the review checklist
CLAUDE.md, .specify/memory/constitution.md   # the coverage rule, in the same pull request
```

**Structure Decision**: the existing three projects. One new sub-slice,
repeated in each; everything else is a change inside a slice that already
owns the code.

## Delivery order

Three pull requests, each releasable alone, in this order:

1. **One server** (Story 3), with the decision record and the tool list.
   Smallest, and it is what the connect page and the documentation name. Its migration is the only step that cannot be half
   done, so it ships by itself.
2. **A person's own client** (Story 1), with `docs/mcp.md`.
3. **The coverage list** (Story 2). The table can be filed section by section
   in more than one pull request; the spec that enforces it lands with the
   last section, or lands first with the unfiled sections named as gaps.

## Risks

- **Instructions outside this repository that name a tool with its old
  prefix** (research R9). The repositories were searched and name none; what
  operators wrote on an installation is not visible from here. The release
  notes and the decision record carry the rename and what to search for.
- **A key is the person's power outside the console.** Bounded by its term
  (30, 90 or 365 days, research R14), by the hash being all that is kept, by
  the tool server being all it opens, and by the role being read at each call.
- **The first coverage list may be long.** Its size is unknown until the
  table exists; a large gap is split into tasks by console section.
- **The migration deletes two rows.** An older build recreates them at start,
  so a rollback is safe; template lists are not restored and do not need to
  be (research R6).

## Complexity Tracking

No violation to justify.
