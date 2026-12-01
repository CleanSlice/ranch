# Contract: tool-server sign-in (Story 5)

FR-019 … FR-021. `S/` = `api/src/slices/`. Owner decision C11: only the Owner
starts a sign-in on the Ranch assistant, and only the Owner starts one for
another person on any agent; completion re-checks.

## Start through the tool `start_mcp_oauth`

`S/mcpServer/oauth/mcpOauth.tool.ts:94-150`, audience `admin` (unchanged).

| Caller | Agent | `subject` | Answer |
|---|---|---|---|
| Owner (or trusted party) | any reached | any / none | authorize URL (unchanged) |
| Admin | Ranch assistant | any, none, own, Owner's (`admin`) | owner-only refusal |
| Admin | ordinary agent in reach | none (agent-wide) | authorize URL (unchanged) |
| Admin | ordinary agent in reach | own (`userId` or `clientIdOfAccount`) | authorize URL (unchanged) |
| Admin | ordinary agent in reach | anybody else's, or a reserved id | `err(SUBJECT_NOT_YOURS)` |
| Admin | out of reach | any | not found (unchanged) |

Owner-only refusal = the existing shape (`S/mcp/tooling.ts:721-757`), kind
`change`:

```json
{ "error": "Ranch is the Ranch assistant. Only the Owner can restart, stop or change it.", "reason": "owner_only" }
```

New sentence `SUBJECT_NOT_YOURS`:

```text
You can connect only your own account, or the agent-wide connection of an
agent you manage. Only the Owner connects an account for another person.
```

The previous sentence at `mcpOauth.tool.ts:109-112` (unreachable) is removed.
`mcpOauth.tool.spec.ts:72-93` ("lets an Admin start a connection for another
user") is inverted.

## Start through the runtime `POST mcp-servers/:serverId/oauth/start`

`S/mcpServer/oauth/mcpOauth.controller.ts:48-69` (bridle key, no person).

| Agent | `subject` | Answer |
|---|---|---|
| Ranch assistant | the Owner: `admin` (the Owner's chat channel) or the id of a live account whose role is Owner | as today |
| Ranch assistant | anything else, or none | `403 { message: "<assistant name> is the Ranch assistant. Only the Owner can connect a tool server on it." }` |

The runtime sends `subject = ctx.user?.id ?? ctx.from` (runtime `origin/main`, `src/slices/setup/mcp/data/mcp.gateway.ts`, `subjectOf` and the `__connect` tool). In the console the Owner's turns therefore carry the Owner's account id; over the `admin` channel without a user they carry `admin`. Both are the Owner and must pass. A non-Owner person talking to the assistant sends their own id and is refused, which is the C11 decision. The runtime never starts an agent-wide sign-in through this route (the `?? cfg.id` fallback only names the shared bundle when there is no sender), so refusing "none" breaks nothing.
| any other agent | any | as today |

## Recorded at start

`McpOauthState.startedById` (the tool's person, null for a trusted party or the
runtime) and `startedVia` (`'tool'` | `'runtime'`).

## Completion `GET mcp-servers/:serverId/oauth/callback`

`McpOauthService.handleCallback` (`S/mcpServer/oauth/domain/mcpOauth.service.ts:246-328`):
after the single-use delete (:262-264) and the TTL check (:265-267), and
before the code exchange (:275-282):

- `startedVia === 'tool'` and `startedById` set: re-read the starter
  (`liveAccount`); gone or disabled → refuse; Owner → allowed; otherwise apply
  the tool table above with today's role and reach.
- `startedVia === 'tool'` and `startedById` null (trusted party) → allowed.
- `startedVia === 'runtime'`: apply the runtime table above.

Refused: the callback page shows its existing failure page
(`mcpOauth.controller.ts:108-111`) with the owner-only sentence (assistant) or
`SUBJECT_NOT_YOURS`; no code exchange, no `secrets.set`, no
`notifyMcpConnected`.

States started before the release are deleted by the migration
(data-model.md): their sign-in cannot complete.

## Unchanged

A person connecting their own account on an ordinary agent; an Admin
connecting the agent-wide account of an agent they manage; the Owner anywhere;
status and token lookup order.
