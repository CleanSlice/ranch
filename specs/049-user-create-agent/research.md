# Research: a User creates an agent (049)

## R1. Own routes, not POST /agents

**Decision**: `GET /me/agent-offer` and `POST /me/agents`, open to any signed-in person (`@Roles(User)` admits Admin and Owner too). `POST /agents` stays the operators' route with its full body.

**Rationale**: a User's request carries a template and a name and nothing else (FR-002); reusing `POST /agents` would mean filtering a body built for operators. One route for "create mine" also serves an Admin in the app console (FR-014), with no quota for them.

## R2. The quota holds under concurrent submits

**Decision**: an in-process lock per account (a promise chain keyed by user id) around: count owned → compare with quota → `AgentDeployService.createAgent`. The reason is stated beside it: the API runs as one process (`replicas: 1`, CLEAN-140 guard).

**Alternatives**: `pg_advisory_xact_lock` in a transaction around the create. Rejected for now: `createAgent` is not transaction-aware and deploys after the insert; the lock would have to span the deploy. If the API ever runs replicas, this becomes an advisory lock; the comment says so.

## R3. "No room right now"

**Decision**: before creating, `AgentStatusService.getCapacity()`; `freeAgentSlots === 0` → 409 `NO_ROOM`, no number. Capacity unknown (`null`, cluster unreachable) does not refuse: the deploy path already reports a pod that cannot start.

## R4. What the agent is made of

**Decision**: `templateId` must be in `TemplateAccessService.offered(userId)` for a User (404 "Template not found" otherwise, FR-004); for an operator, visible under RANCH-61. Name trimmed, 1–64 characters (the agent name limit), unique among the person's own agents case-insensitively → 409 `NAME_TAKEN`. Model credential, resources, config, knowledge come from the template; `isPublic: false`, no `allowedOrigins`, `createdById` = caller. `allowCreated` (agent access) already runs in the gateway, so a limited account reaches its new agent.

## R5. The offer

`{ canCreate, reason: null | 'quota_reached' | 'no_templates' | 'quota_zero', quota: { quota, owned } | null, templates: [{ id, name, description, cpu, memory, skills, mcpServers, knowledgeBases }] }`. Operators get `quota: null` and the templates they can see.

## R6. The preview's place

**Decision**: `previewPlacement(ownAgents, newAgent)` runs `orbitLayout` (the map's own rules) over the person's agents plus the new one with status `pending` and the template's resources, and returns its ring and angle. Pure, tested.

## R7. The first launch screen

**Decision**: `/agents/:id` shows `FirstLaunch.vue` instead of the chat while the agent has never deployed (`firstDeployedAt` null) and its launch (specs/037 `useAgentLaunch`) is not finished or failed; after that, the chat. The steps, their state and the failure come from `useAgentLaunch`; the orbit shows the one agent lighting up as it comes online. Restarts keep today's overlay.

**As built**: `firstDeployedAt` alone does not hold the screen: the API stamps it when the deploy is submitted, seconds into the launch, not when the agent comes online. The first launch is read as `launchContext === 'initial'` (the server's word for the whole launch), or, before the server has named the launch, a row with neither field (`utils/firstLaunch.ts`), and only for whoever manages the agent (a reader gets both fields emptied). The workspace keeps the screen once shown until Open chat or Back to agents, so a retry after a failure (a `start` on the server) stays on it.

## R8. Ring drift

**Decision**: each ring scales between 0.985 and 1.015 over 14–22 s with staggered phases (CSS on the ellipse, `transform-box: fill-box`), nodes do not move; none under `prefers-reduced-motion`. The amplitude keeps a node at most ~1.5% of the radius off its ring, under its own radius, so it still reads as on the ring.
