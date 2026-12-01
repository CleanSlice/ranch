# Contract: chat credentials (Story 2)

FR-006 … FR-009. `S/` = `api/src/slices/`.

## Chat paths

Every path that reads, writes, resets, archives or streams a conversation:

| Path | Gate (file:line) |
|---|---|
| `POST /api/agent/:agentId/message`, `…/message/sync` | `resolveRequester`, `S/bridle/bridle.controller.ts:567`, `:651` |
| `GET` / `DELETE /api/agent/:agentId/transcript`, `POST …/transcript/archive` | `requireChannelAccess` via `resolveRequester`, `:1050`, `:1167`, `:1229` |
| `GET /api/agent/:agentId/health` | `consoleSessionOfRequest` `:1016` |
| attachment upload / download, source content, source rating | `BridleChatAuthGuard`, `S/bridle/guards/bridleChatAuth.guard.ts:74` |
| `/ws/client` handshake (live stream, replay buffer, sends) | `S/bridle/handlers/bridleClientWs.handler.ts:211` |
| `/ws/me` (activity) | `S/bridle/activity/activityWs.handler.ts:73` — already console-only |

All of them derive the identity with `clientIdFromJwtPayload`
(`S/bridle/domain/chatIdentity.ts:217`). The contract is stated on that function.

## Accepted credentials

A verified bearer is a chat identity only when it is one of:

| Kind | Test on the payload | `clientId` |
|---|---|---|
| console session | `typ` absent, `scope` absent, `consoleSessionOf(payload)` non-null (string `sid`, a person role, `sub` not `agent:`) | Owner → `admin`; Admin/User → their user id (unchanged) |
| embed | `typ === 'embed'`, `scope` absent | its `sub` (unchanged) |
| agent's own | `typ` absent, `scope` absent, `sub` starts `agent:` | its `sub` (unchanged) |

Anything else returns `null`: acting and handover tokens (already), every
purpose token with or without `typ`, any payload with `scope`, `sub ===
'open-link'`, a token with roles but no `sid`.

## Refusal

The same answer as no credential at all, with no hint the token was valid
elsewhere:

- HTTP routes and `BridleChatAuthGuard`: `401` with the existing body of a
  missing/invalid bearer (unchanged text; share headers still fall through to
  the share branch exactly as with no bearer).
- `/ws/client`: the existing unauthenticated connect error.

## Live account (FR-009)

For a console session, `ConsoleReachService.admits` and `manages`
(`S/bridle/domain/consoleReach.service.ts:45-79`) first read
`AgentAccessService.liveAccount(userId)`; a deleted or disabled account is not
admitted → `404 CHAT_AGENT_NOT_FOUND` on HTTP (the existing hidden-agent answer
of `refuseHiddenAgent`, `bridle.controller.ts:300-307`), refused handshake on
the socket. For the Owner's session too (an Owner account is never disabled,
but the rule is uniform).

Disabling an account (`PUT /users/:id` or `update_user` with
`status: 'disabled'`) calls `AgentAccessService.accountDisabled(userId)`, which
notifies the existing `onRemoved` listeners: every `/ws/client` and `/ws/me`
socket of that person's console sessions is closed at once.

## Purpose tokens get a `typ`

| Token | Signed at | New claim | Own endpoint check after the change |
|---|---|---|---|
| VNC view | `S/browser/data/browserless.client.ts:143-152` | `typ: 'vnc'` | proxy `k8s/browser-pool-image/auth-proxy.mjs:51` keeps `scope === 'browser:vnc'`; extra claim ignored |
| browser extension | `S/browser/browser.extension.controller.ts:112-120` | `typ: 'ext-browser'` | `:182-201`: `scope === 'browser:cookies'` and `typ` absent or `'ext-browser'` |
| integration extension | `S/integration/integration.extension.controller.ts:84-90` | `typ: 'ext-integration'` | `:186-205`: `scope === 'integration:cookies'` and `typ` absent or `'ext-integration'` |
| file open-link | `S/agent/file/domain/openLink.service.ts:30-33` | `typ: 'open-link'` | `:37-56`: `sub === 'open-link'` and `typ` absent or `'open-link'` |

`typ` absent is accepted on the own endpoint so tokens issued before the
release keep working there until they expire (FR-008); a token of another
`typ` is refused there. The union in `S/user/auth/domain/auth.types.ts:37`
gains the four values, and `isPurposeToken(payload)` sits next to
`isCallToken` (:70).

`JwtAuthGuard` (`S/user/auth/guards/jwtAuth.guard.ts:80-88`) refuses
`isPurposeToken` as it refuses embed and call tokens: 401 on console routes.
(Old untyped purpose tokens are already refused there by `RolesGuard`, having
no roles.)

## Unchanged

Console sessions in both consoles, embed chats, share visitors and anonymous
public chats, the agent's own token, and each purpose token on its own
endpoint. `docs/guides/auth.md:80-101` is updated to list the accepted kinds.
