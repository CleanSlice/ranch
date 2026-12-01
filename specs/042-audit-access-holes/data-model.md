# Data model: Close the access-control holes found by the security audit

**Feature**: RANCH-8 | [spec.md](./spec.md) | [research.md](./research.md)

No new table. Two columns on two existing tables, one data step, one new
value set on a token claim. `S/` = `api/src/slices/`. Schemas live per slice
(`*.prisma`) and are merged into `api/prisma/schema.prisma` by `prisma-import`
(`api/package.json`); the migration is one folder under `api/prisma/migrations/`.

## Entities from the spec, mapped to what exists

| Spec entity | Where it lives today | Change |
|---|---|---|
| Account | `User` (`S/user/user/user.prisma`), role and status | none |
| Access lists / Ceiling | `UserAgentAccess` + `UserAgentAccessEntry` (`S/user/agentAccess/agentAccess.prisma:8-36`); ceiling = `AgentReach` of an Admin (`S/user/agentAccess/domain/agentAccess.types.ts:171-314`) | none to the schema; new rows written at account creation (copy) |
| Assistant ability grant | `AssistantAccountAccess.custom {on, known}` (`S/user/assistantAccess/assistantAccess.prisma:27-35`); role picks in `AssistantRoleAccess` (Owner-only) | **+ `grantedById`** |
| Credential kind | JWT claim `typ` (`S/user/auth/domain/auth.types.ts:37`) | **+ `'vnc' | 'ext-browser' | 'ext-integration' | 'open-link'`** |
| Secret store file | S3 objects under `agents/<id>/`: `data/secrets/`, `data/channels/`, `data/channels.json`, `browser-state/` | none; a path rule (`secretStorePaths.ts`) |
| Tool-server sign-in | `McpOauthState` (`S/mcpServer/mcpServer.prisma:42-61`) while pending; the bundle in the agent's secret store once complete | **+ `startedById`, `startedVia`**; pending rows cleared |

## Schema changes

### `AssistantAccountAccess.grantedById`

```prisma
model AssistantAccountAccess {
  // … existing fields …
  updatedById String?
  // Who ticked the custom pick in force (RANCH-8, FR-014). Set when `level`
  // becomes 'custom' or `custom.on` changes; carried over by every other
  // write (a switch toggle, a reset of something else). Null for a pick made
  // by a trusted party, and on rows that hold no custom pick. A bare user id,
  // as `updatedById`: the account may be gone, which then opens no agent.
  grantedById String?
}
```

`AssistantRoleAccess` gets no column: only the Owner writes role rows
(`setRole`, `S/user/assistantAccess/domain/assistantAccess.service.ts:428-454`),
so a role pick's granter is always the Owner.

### `McpOauthState.startedById` and `startedVia`

```prisma
model McpOauthState {
  // … existing fields …
  // Who started this sign-in (RANCH-8, FR-021): the person behind
  // start_mcp_oauth, null when a trusted party started it. Re-read at the
  // callback, with today's role.
  startedById String?
  // 'tool' (start_mcp_oauth, a person or a trusted party) or 'runtime'
  // (POST …/oauth/start with the bridle key, the agent's own «server»__connect).
  startedVia  String   @default("runtime")
}
```

### Migration `2026120xxxxxxx_audit_access_holes`

1. `ALTER TABLE "AssistantAccountAccess" ADD COLUMN "grantedById" TEXT;`
2. `UPDATE "AssistantAccountAccess" SET "grantedById" = "updatedById" WHERE "level" = 'custom';`
   — the best record of who made each pick there is; grants made by limited
   Admins before the release follow FR-014 at once (spec Assumptions; the
   release note says so).
3. `ALTER TABLE "McpOauthState" ADD COLUMN "startedById" TEXT, ADD COLUMN "startedVia" TEXT NOT NULL DEFAULT 'runtime';`
4. `DELETE FROM "McpOauthState";` — every row is a pending PKCE state with a
   10-minute life (`STATE_TTL_MS`, `S/mcpServer/oauth/domain/mcpOauth.service.ts:29`).
   Rows started before the release carry no starter and cannot be re-checked;
   dropping them is what makes story 5 scenario 4 hold. A person mid-sign-in
   starts again.

No backfill of access lists: accounts created by limited Admins before the
release keep what they have. Finding them needs `User.createdById`, which does
not exist; the release note tells the Owner to review accounts created by
limited Admins (the user list's access mark shows `all` for them).

## Writes, and the invariants they keep

**I-1 — No account a limited Admin creates is ever wider than that Admin.**
`UserGateway.create` runs in one `$transaction` with
`AgentAccessService.seedCreated(tx, creator, newId)`, which takes the advisory
locks `agent-access:<creatorId>` then `agent-access:<newId>` (lock helper
`S/user/agentAccess/data/agentAccess.gateway.ts:180-182`), reads the creator's
state with `loadWith(tx, …)`, and writes a copy:

```text
creator state (limited, entries)        new account rows
--------------------------------        ----------------------------------------------
no row / limited=false, no entries  ->  nothing (the defaults)
otherwise                           ->  UserAgentAccess{limited, updatedById: creator}
                                        + one UserAgentAccessEntry per creator entry
```

If the creator's assistant switch is off and the new account's role setting
would give it the assistant, the same transaction writes
`AssistantAccountAccess{userId: new, enabled: false, level: <role default>,
custom: null, updatedById: creator, grantedById: null}` through
`IAssistantAvailability.withholdFor(tx, …)`.

Lock order is always creator first. `change()` locks only its target, and
`allowCreated` only the creator of an agent, so no cycle: a creator never
holds a lock another transaction acquires before it.

**I-2 — A copied account stays within the creator's reach under any Admin edit.**
Already enforced by `change()` step 4 (`S/user/agentAccess/domain/agentAccess.service.ts:404-418`)
and `refuseAccessEdit` (:61-78). Pinned by new cases, no code.

**I-3 — Grant authority is evaluated at the call.**
`canManage` line 4 admits only when
`reaches(person, agent) ∧ (grantedBy = null ∨ granterReaches(grantedBy, agent))`,
where `granterReaches` = account live ∧ (role Owner ∨ (role Admin ∧
reaches(granter, agent))). Nothing about the granter's reach is stored.

**I-4 — `grantedById` names the author of the pick in force.**
Changed only when the pick changes; `updatedById` keeps "last writer".

**I-5 — A sign-in state completes only if its start would be allowed now.**
Re-check before the code exchange; the state is single-use and deleted first
(existing, `mcpOauth.service.ts:262-264`).

## Credential kinds after the change

| Kind | `typ` | Accepted on chat paths | Accepted on |
|---|---|---|---|
| console session | none (with `sid` and a person role) | yes, if the account is live and reaches the agent | console routes, chat |
| embed | `embed` | yes | chat |
| agent service | none (`sub: agent:<id>`) | yes, its own side | runtime routes, MCP, chat |
| acting / handover | `acting` / `handover` | no (unchanged) | MCP / peer |
| VNC view | `vnc` (new); old tokens: none + `scope` | **no** | browser pool proxy |
| browser extension | `ext-browser` (new); old: none + `scope` | **no** | `browser/extension/*` import-state |
| integration extension | `ext-integration` (new); old: none + `scope` | **no** | `integrations/extension/*` |
| file open-link | `open-link` (new); old: none, `sub: open-link` | **no** | `GET agents/:id/files/raw` |

## Path rule (no storage)

`SECRET_STORE_PATHS = ['data/secrets/', 'data/channels/', 'data/channels.json', 'browser-state/']`.
A path is normalised once (`normaliseWorkspacePath`: percent-decode once, `\`→`/`,
drop empty and `.` segments, drop a trailing `/`, compare lower-cased) and is
a secret store when it equals `data/channels.json` or starts with one of the
folder entries. For prefix operations (delete folder, export selection) a
selection is never refused for being an ancestor; the secret keys under it
are skipped one by one.
