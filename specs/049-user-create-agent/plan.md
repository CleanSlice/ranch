# Implementation Plan: A User creates an agent of their own

**Branch**: `feat/RANCH-64-user-create-agent` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/049-user-create-agent/spec.md`. Builds on RANCH-61 (v0.3.156) and RANCH-62 (v0.3.157).

## Summary

Two routes for the signed-in person, outside the admin routes: `GET /me/agent-offer` says before any input whether they can create (the templates they get, their quota, how many they own, a `reason` when not) and `POST /me/agents` creates from a template and a name only, everything else from the template, private, the caller as creator. The quota check and the creation run under a per-account lock, so two submits cannot pass the quota together; a full cluster refuses with `NO_ROOM` and no number. The app console's `/agents/create` placeholder becomes the prototype's page (template cards, name, private access, orbit preview, summary), and an agent's first launch is shown as the prototype's launch screen, driven by the launch tracking of specs/037. The orbit map and the preview get a gentle ring drift, still under reduced motion; the preview's centre is the hub logo.

## Technical Context

**Language/Version**: TypeScript 5 (api: NestJS 11; app: Nuxt 4, Vue 3)

**Primary Dependencies**: Prisma; Pinia and the hey-api SDK in app; `@nuxtjs/i18n` (English source, `ru` generated)

**Storage**: PostgreSQL; no schema change (agents, quotas and template exceptions exist since 047/048)

**Testing**: jest in `api`; `bun test slices/agent` in app; e2e script under `specs/049-user-create-agent/e2e/`

**Target Platform**: the Ranch API (one process) and the app console

**Project Type**: web service plus a web console

**Performance Goals**: the offer is one read of templates, exceptions and quota; creating stays the existing deploy path

**Constraints**: the API runs as one process with `replicas: 1` (CLEAN-140), which is what makes an in-process per-account lock enough (research R2); app strings through `en.json` + `i18n:sync`

**Scale/Scope**: a User owns a handful of agents; the quota is small by design

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How this plan meets it |
|---|---|
| I. The slice is the unit | The offer and the creation live in the agent slice (`agent/agent/domain/userAgent.service.ts`, `me.controller.ts`); they read RANCH-62's `TemplateAccessService.offered` and `AgentQuotaService.quotaOf` through their exported services. |
| II. Twin consoles | `agent` is a twin slice. The New agent page and the launch screen are app-only (the admin console keeps its own create form and admins are not counted). The ring drift is app-only too: the admin console has no orbit map. The PR says so. |
| III. Secrets stay behind `api/` | A User chooses no model, key, tool server or secret; the template brings them, server-side. The offer sends template name, description, size and counts only. |
| IV. One entity, one store | The created agent is upserted into the app agent store; the offer lives in a small `agentOffer` store keyed by nothing (one per account). |
| V. The console is a window, the chat is the hands | `create_agent` stays operator-only (`requireOperator`), so a User's assistant cannot create agents; FR-013 holds because the tool refuses a User. A User tool for creating agents is out of scope and noted. |
| VI. English is the source | New app strings in `slices/agent/i18n/locales/en.json`; `i18n:sync` makes `ru`. |
| VII. A rule stays a rule | Quota, offer and room are comparisons; no judgment. |

Gate: **pass**.

## Project Structure

```text
api/src/slices/agent/agent/
├── domain/userAgent.service.ts      # offer(), create(): template from the offer, quota, room, per-account lock
├── domain/userAgent.service.spec.ts
├── me.controller.ts                 # GET /me/agent-offer, POST /me/agents (any signed-in person)
└── dtos/userAgent.dto.ts

app/slices/agent/
├── pages/agents/create.vue          # the prototype's page, replacing the placeholder
├── components/agent/create/{Provider,TemplateCard,OrbitPreview,Summary,Closed}.vue
├── components/agent/launch/FirstLaunch.vue   # the prototype's launch screen over specs/037 tracking
├── components/agent/workspace/{Orbit,Rail,Provider}.vue  # drift; New agent unavailable with the reason
├── stores/agentOffer.ts, data/agent.gateway.ts (offer, createMine)
├── utils/previewPlacement.ts (+ test)  # orbitLayout over own agents + the new one
└── i18n/locales/en.json
```

## Phase 0 and Phase 1

[research.md](./research.md) · [data-model.md](./data-model.md) · [contracts/api.md](./contracts/api.md) · [contracts/ui.md](./contracts/ui.md) · [quickstart.md](./quickstart.md)

## Constitution Check (after design)

Unchanged, **pass**.

## Complexity Tracking

None.
