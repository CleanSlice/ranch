# Research: Close the access-control holes found by the security audit

**Feature**: RANCH-8 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

Every file:line below was read in the tree at `1d5f07d8` (main after the
audited `59c1df86`). `S/` stands for `api/src/slices/`. Audit records:
`security-audit-skill/ranch/run-1/FINDINGS-DETAIL.md` §1–§3 (confirmed) and
`NEEDS-VALIDATION.md` §2 (C10) and §3 (C11).

---

## R1. Where accounts are created and edited, and how a new account gets the creator's ceiling

**Today.**

- `POST /users` is `UserController.create` (`S/user/user/user.controller.ts:113-118`),
  class `@Roles(Admin)` (:67). It passes the DTO straight to
  `IUserGateway.create`. `AgentAccessService` is injected (:71) but used only
  for summaries in `present()` (:79-88).
- The tool `create_user` (`S/user/user/user.tool.ts:132-170`) runs
  `requireOperator` (:161) and then `users.create` (:162). No ceiling either.
- `UserGateway.create` (`S/user/user/data/user.gateway.ts:35-41`) writes only
  the `User` row, outside any transaction.
- An account without a `UserAgentAccess` row reads as "not limited, no
  entries" (`S/user/agentAccess/data/agentAccess.gateway.ts:190-201`
  `loadWith`, mapper `toAccountState`), so `AgentReach`
  (`S/user/agentAccess/domain/agentAccess.types.ts:171-314`) reaches every
  agent except the assistant, which has its own switch.
- The lists have exactly one write path, `AgentAccessService.change`
  (`S/user/agentAccess/domain/agentAccess.service.ts:323-449`). It runs inside
  `IAgentAccessGateway.transaction`, which takes the per-account advisory lock
  `agent-access:<userId>` (`agentAccess.gateway.ts:74-101`, lock at :180-182).
- There is already one "seed inside someone else's transaction" precedent:
  `AgentGateway.create` (`S/agent/agent/data/agent.gateway.ts:68-81`) opens
  `prisma.$transaction` and calls `AgentAccessService.allowCreated(tx, …)`
  (`agentAccess.service.ts:529-531`, `agentAccess.gateway.ts:103-125`), which
  takes the lock on the same client.

**Decision.** Account creation becomes one transaction that writes the `User`
row and, for a limited creator, the copied lists:

1. `IUserGateway.create(data, opts?: { within?: (tx: unknown, user: IUserData) => Promise<void> })`.
   `UserGateway.create` wraps `prisma.user.create` in `$transaction` and calls
   `within(tx, user)` before commit. One shape, used by the controller and the
   tool alike.
2. New `AgentAccessService.seedCreated(tx, creator: IAccessEditor, newUserId)`
   backed by `IAgentAccessGateway.copyCeiling(tx, creatorId, newUserId)`. Inside
   the transaction it takes the creator's lock (`agent-access:<creatorId>`) and
   then the new account's lock, reads the creator's state with the same
   `loadWith(tx, …)` query, and when the creator is limited writes
   `UserAgentAccess {limited, updatedById: creatorId}` and one
   `UserAgentAccessEntry` per creator entry. Returns whether it wrote.
   Taking the creator's lock is what makes the edge case hold: the Owner's
   narrowing of that Admin (`change()` → `transaction(creatorId)`) takes the
   same lock, so the copy sees either the state before or the state after,
   never a mix, and never a wider one after the narrowing commits.
3. "Limited creator" = a person whose role is Admin and whose stored state is
   not `summarize(...).kind === 'all'` (`agentAccess.service.ts:39-53`): an
   allowed list (`limited: true`, including "limited with nothing allowed"),
   or any denied entry. The Owner, a trusted party (the assistant acting for
   itself) and an Admin with no lists get no row: FR-002, unchanged.

**What "a copy of the ceiling" means, precisely.** The creator's row is copied
as stored, entry for entry, so `new AgentReach(copy).has(x) ===
new AgentReach(creator).has(x)` for every agent but the assistant:

| Creator's lists | New account gets | Reaches |
|---|---|---|
| none (`all`) | no row (as today) | every agent but the assistant |
| allowed `[A]` (`limited: true`) | `limited: true`, allowed `[A]` | A only |
| allowed `[A,B]`, denied `[C]` (limited) | the same three entries | A, B |
| denied `[C]` only (`limited: false`) | `limited: false`, denied `[C]` | every agent but C, new agents included — as the creator |
| `limited: true`, no allowed entry (needs review) | `limited: true`, no entries | none; the response's `agentAccess.kind` is `none` |

Copying entries rather than "the set of agents the creator reaches today" is
deliberate: a denied-list creator reaches agents created later, and so must the
copy; a reach snapshot as an allowed list would silently diverge from the
creator on the first new agent. The copy is not linked afterwards (spec,
Assumptions): later changes to the creator do not touch it.

**The Ranch assistant.** It is never an entry (`change()` refuses it,
`agentAccess.service.ts:380-388`) and the copy carries none. Whether a person
has the assistant is the assistant setting (`AssistantAccountAccess` /
`AssistantRoleAccess`, `S/user/assistantAccess/assistantAccess.prisma:7-35`),
whose role defaults are `enabled: true` for both Admin and User
(`S/user/assistantAccess/domain/assistantAccess.types.ts:53-59`), read through
`IAssistantAvailability.forPerson` (`S/user/assistantAccess/assistantAccess.wiring.ts:31-43`).
So today a new account gets the assistant by role default whoever creates it.
Decision: when the creator is limited **and** the creator's own switch is off
while the new account's effective switch would be on, the same transaction
writes an `AssistantAccountAccess {userId: new, enabled: false, level: <role
default>, updatedById: creatorId}` exception. Otherwise nothing is written and
the role setting applies as today. This keeps "never more than the creator"
for the assistant too without inventing a new rule; the hand-off goes through
`IAssistantAvailability` (a new optional `withholdFor(tx, userId, role)`),
so `agentAccess` still knows nothing of the assistant's tables.

**Response.** Unchanged shape. `POST /users` already answers `UserDto` with
`agentAccess` (summary kind); for a limited creator it now says
`only` / `all_except` / `none` instead of `all`. No SDK regeneration is needed
for Story 1. The tool's answer gains a `note` sentence (contracts/accounts.md).

**Rationale.** One transaction, one lock order (creator, then new account),
one existing reader. No account ever exists unlimited, not even between two
statements (FR-001 "at any moment").

**Alternatives considered.**
- *Make creating Admins Owner-only* (the audit's first option): rejected by the
  owner (spec Clarifications).
- *Create, then call `change()` as the creator*: two transactions, and the
  account is unlimited between them; `change()` would also refuse because an
  Admin may not edit another Admin's lists (`refuseAccessEdit`, :61-78).
- *Store a link "inherits ceiling of X"*: a new concept in the reach model,
  and the spec says the copy is not linked.

---

## R2. Password / email change of a wider account, and widening

**Today.** `refuseUserEdit` (`S/user/user/domain/userEdit.ts:41-58`) is the
only check for `PUT /users/:id` (`user.controller.ts:120-146`, call at
:134-139) and `update_user` (`user.tool.ts:194-258`, call at :218-233). An
Admin editing any User gets `null` (:56).

The widening rule already exists and needs no change: `change()` step 4
(`agentAccess.service.ts:404-418`) refuses any outcome that newly reaches an
agent outside the editor's reach (`ACCESS_EXCEEDS_CEILING`), entries outside
the editor's view are carried over untouched (:395-400), and an Admin cannot
edit another Admin's lists at all (`refuseAccessEdit` :72-74). Applied to a
copied account: clearing the allowed list of a User created by a limited Admin
would newly reach agents outside the Admin's view → refused. FR-005 therefore
holds by construction once FR-001 seeds the copy; it gets a pinning spec, not
code.

Role changes are Owner-only already (`user.controller.ts:148-159`,
`set_user_role` `@ToolAudience('owner')` `user.tool.ts:260-320`), so an Admin
cannot promote their copy.

**Decision.** New `AgentAccessService.reachesBeyond(editor: IAccessEditor,
targetId: string): Promise<boolean>`:

- `false` when the editor is trusted, the Owner, not an Admin, the target
  itself, or an Admin whose stored state is `all` (no lists — unrestricted
  Admins keep every current power, spec Assumptions);
- otherwise loads both reaches with the existing private `reachOf` (lists +
  assistant switch, one query each plus the switch) and `gateway.agentIds()`,
  and returns `agentIds.some(id => target.has(id) && !editor.has(id))`.

`agentIds()` includes the assistant, so a target who has the assistant while
the limited Admin does not counts as reaching beyond — the same "never more
than the Admin gets" rule specs/034 FR-016 applies to the switch. It is the
same comparison `toView` already makes for `hasEntriesOutsideView`
(:612-615), restricted to reach (not stray entries), so the cost is the same
two indexed reads and one `SELECT id FROM Agent`.

Both callers ask it only when `password` or `email` is among the changed
fields, after `refuseUserEdit` passes, and refuse with a new
`USER_EDIT_REFUSALS.reachesBeyond` sentence (contracts/accounts.md): 403 on
the route, `err()` on the tool. Name and status changes are not gated (spec
limits FR-003 to sign-in credentials; a status change hands nobody a sign-in).

**Rationale.** `refuseUserEdit` stays a pure function of role; the reach
question lives where reach is computed. One method, two callers, identical
answers (FR-004).

**Alternatives.** Making `refuseUserEdit` async with an injected reach
(mixes a pure role rule with I/O and breaks its 14 pure-unit cases);
comparing only listed entries (`hasEntriesOutsideView`) — wrong, a denied
entry outside the view is not reach.

---

## R3. JWT kinds, chat verifiers, and the `typ` allowlist

**Every signer uses `JWT_SECRET`** (`S/user/auth/auth.module.ts:22-31`,
`S/bridle/bridle.module.ts:85-91`, `S/agent/file/file.module.ts:31-37`,
`S/browser/browser.module.ts:41-47`, `S/integration/integration.module.ts:24-30`):

| Kind | Signed at | Claims | Life |
|---|---|---|---|
| console session | `S/user/auth/domain/auth.service.ts:218-226` | `sub`, `email`, `roles:[role]`, `sid`; no `typ` | `JWT_EXPIRES_IN`, 15m |
| agent service | `auth.service.ts:228-242` | `sub:'agent:<id>'`, `roles:[Agent]` or `[Owner]`; no `typ` | 365d |
| embed | `auth.service.ts:260-311` (sign :307) | `sub`, `roles`, `typ:'embed'` | 15m (admin ≤7d) |
| acting | `S/user/auth/domain/actingParty.service.ts:57-71` | `typ:'acting'`, `aud`, `sid` | 60m |
| handover | `S/agent/peer/domain/handover.ts:93-106` | `typ:'handover'`, `aud` | caller ttl |
| VNC view | `S/browser/data/browserless.client.ts:143-152` | `sub:userId`, `sid`, `scope:'browser:vnc'` | 15m |
| browser extension | `S/browser/browser.extension.controller.ts:112-120` | `sub`, `agentId`, `userId`, `scope:'browser:cookies'` | 1–365d |
| integration extension | `S/integration/integration.extension.controller.ts:84-90` | `sub`, `scope:'integration:cookies'` | 1–365d |
| file open-link | `S/agent/file/domain/openLink.service.ts:30-33` | `sub:'open-link'`, `agentId`, `path`, `kind` | 900s |

The `typ` union is `'embed'|'acting'|'handover'` (`S/user/auth/domain/auth.types.ts:37`);
`isCallToken` (:70-72) is acting or handover.

**Chat paths and what they accept today.**

- `clientIdFromJwtPayload` (`S/bridle/domain/chatIdentity.ts:217-237`)
  accepts any payload with a non-reserved string `sub`. `consoleSessionOf`
  (:80-94) needs no `typ`, a `sid`, a person role.
- `BridleController` (`S/bridle/bridle.controller.ts`, class `@Public`
  :264-265): `verifyJwt` (:443-456) drops only call tokens (:451);
  `resolveRequester` (:388-441); `refuseHiddenAgent` (:300-307);
  `requireChannelAccess` (:505-535). Routes: `POST :agentId/message` (:559),
  `message/sync` (:643), `GET/DELETE :agentId/transcript` (:1044, :1160),
  `POST transcript/archive` (:1222), `GET :agentId/health` (:1011).
- `BridleChatAuthGuard` (`S/bridle/guards/bridleChatAuth.guard.ts:74-147`,
  call-token drop :142): attachment upload/download (:748, :823), source
  content (:880), source rating PUT/DELETE (:943, :968).
- `/ws/client` handshake (`S/bridle/handlers/bridleClientWs.handler.ts:211-416`):
  verify :290, call-token drop :293, identity :302, reach only for a console
  session :350-355.
- `ConsoleReachService.admits` (`S/bridle/domain/consoleReach.service.ts:71-79`)
  returns true when there is no console session — which is why a purpose
  token skips the access lists.
- `/ws/me` (`S/bridle/activity/activityWs.handler.ts:73-96`) already requires
  a console session (:87-89): the intended rule, already applied there.

**Decision.**

1. *Allowlist in one function.* `clientIdFromJwtPayload` accepts exactly:
   - a console token: no `typ`, no `scope`, `consoleSessionOf(payload) !== null`;
   - an embed token: `typ === 'embed'`, no `scope`;
   - the agent's own token: no `typ`, no `scope`, `sub` starting `agent:`.
   Everything else returns `null`, which every caller already turns into
   "unauthenticated" (401 on HTTP routes and the guard, connect error on the
   socket). Because all three chat surfaces and `/ws/me` call this one function
   (bridle.controller :388+, guard :74+, ws :302, activity :87), the fix is one
   place; the `isCallToken` drops stay as a second wall.
2. *Old purpose tokens without `typ` are refused by the allowlist itself*: they
   carry no person role (so no console session), are not `agent:` tokens and
   are not `embed`. FR-008 needs no grace logic. The extra `scope` and
   `sub === 'open-link'` refusals are belt and braces for any future token that
   carries roles.
3. *Give every purpose token a `typ`* (FR-007): `'vnc'`, `'ext-browser'`,
   `'ext-integration'`, `'open-link'`, added to the union in
   `auth.types.ts:37`. Each own-endpoint verifier keeps checking what it
   checks today (`scope`/`sub`), so tokens issued before the change keep
   working there until they expire (FR-008); new tokens additionally carry the
   `typ`, and the verifiers accept "`typ` absent or equal to mine" — never
   another `typ`. Verifiers: VNC in `k8s/browser-pool-image/auth-proxy.mjs:38-54`
   (checks `scope` :51, ignores extra claims: unchanged), browser extension
   `browser.extension.controller.ts:182-201`, integration extension
   `integration.extension.controller.ts:186-205`, open-link
   `openLink.service.ts:37-56`. The global `JwtAuthGuard`
   (`S/user/auth/guards/jwtAuth.guard.ts:54-100`) gains a refusal of the four
   purpose `typ`s next to its embed/call refusals (:80, :88), so the console
   routes refuse them by design rather than by `RolesGuard` accident.
4. *Disabled and deleted accounts on chat paths (FR-009).* Today nothing on a
   chat path reads `user.status` (only refresh/login do,
   `auth.service.ts:84,143,164-169`); a disabled person's console token works
   until it expires, and their open sockets stay open. Deleted accounts are
   already refused for Admin/User console sessions, because `reachOf` reads
   `accountMissing` (`agentAccess.types.ts:188-194`) and `admits` asks reach.
   Decision: `ConsoleReachService.admits` (and `manages`) first asks
   `AgentAccessService.liveAccount(session.userId)` (`agentAccess.service.ts:491-497`)
   for every console session, the Owner's included; null → not admitted. One
   indexed read per chat request/handshake. On the socket side, disabling an
   account (`PUT /users/:id` / `update_user` with `status: 'disabled'`) calls a
   new `AgentAccessService.accountDisabled(userId)` that fires the existing
   `onRemoved` listeners, which already close every `/ws/client` and `/ws/me`
   socket of that console session (`bridleClientWs.handler.ts:147-149,162-173`,
   `activityWs.handler.ts:59-64`).
   Embed tokens name no account (`mintEmbedToken` refuses account ids,
   `auth.service.ts:294-300`) and the agent's own token is not a person: no
   status to read.

**Does anything legitimate send a purpose token to a chat path?** No. The
extension (`extension/popup.js`) calls `/auth/refresh` (:227), `/agents`,
`/integrations/catalogue` (:273-274), the two mints (:276, :280) and its two
import-state endpoints (:906, :960) only. The admin console opens `/ws/client`
with `auth.accessToken` (`admin/slices/bridle/stores/bridle.ts:1154-1159`) and
uses the open link only for `window.open` on `/agents/:id/files/raw`
(`admin/slices/agent/file/stores/agentFile.ts:563-570`). The app console uses
`auth.token()` or the share pair (`app/slices/bridle/data/bridle.gateway.ts:96-112`)
and the console token on `/ws/me` (`app/slices/agent/stores/activity.ts:126-130`).
The runtime authenticates on `/ws/agent` with the bridle key
(`S/bridle/handlers/bridleAgentWs.handler.ts:76-87`) and uses its `agent:` token
on `GET /agents/:id/mcps` and MCP, not on a chat route. The agent's own token
stays accepted on chat paths only because spec FR-006 says so
(`chatIdentity.ts:204-215` keeps it deliberately).

**Rationale.** An allowlist in the one function every chat surface already
calls is smaller and safer than four denylists. Typing the purpose tokens is
for the future and for the global guard; the allowlist alone closes the hole.

**Alternatives.** A separate secret or `aud` per purpose (audit's "preferably"):
rotates the VNC proxy's secret in `k8s/`, a deployment change for no extra
safety once the allowlist exists — deferred. Denylisting `scope`: misses the
open-link token (no `scope`) and the next purpose token.

**Side note, not in scope.** `requireChannelAccess` lets any `jwt` requester
read `share-*` channels (`bridle.controller.ts:512`). With the allowlist that is
console, embed and agent tokens only; whether a console person should read a
share visitor's transcript is a separate question (spec 033 territory).

---

## R4. Workspace file surfaces and the one place to deny secret stores

**Secret-store paths, verified.**

- `S/agent/agentChannel/data/agentChannel.gateway.ts`: `TELEGRAM_PATH =
  'data/channels/telegram.json'` (:21, holds `botToken`), `STATUS_PATH =
  'data/channels/status.json'` (:23, not secret, same folder),
  `LEGACY_CHANNELS_PATH = 'data/channels.json'` (:26, legacy, holds
  `telegram.botToken`). Writes through `IFileGateway.save` (:71, :78), reads
  through `files.read` (:119).
- `S/agent/secret/data/fileSecret.gateway.ts`: `agents/<id>/data/secrets/<scope>.json`
  (:23, :62, :71, :87), per-person scopes `data/secrets/<userId>.json`. Talks
  to S3 directly, not through `IFileGateway`. MCP OAuth bundles land here too
  (key `mcpOauth:<server>[:<subject>]`, `S/mcpServer/oauth/domain/mcpOauth.types.ts:71`).
- Found during planning (spec Assumptions allow adding): `S/browser/data/browser.gateway.ts:238,241`
  saves `browser-state/<identity>/<profile>.json` and the legacy
  `browser-state/<identity>-<profile>.json` (`S/browser/domain/browserStatePath.ts:32,60-68`):
  a person's browser cookies and storage state, i.e. live session
  credentials, written through `IFileGateway`.

Deny set: `data/secrets/`, `data/channels/`, `data/channels.json`,
`browser-state/`. (`data/channels/status.json` goes with its folder; the
channel route already answers status.)

**Surfaces** (`S/agent/file/`): `FileController` (`file.controller.ts`,
`@ManagesAgent` :62): list :74-84, `GET content` :100-121, `PUT content`
:123-145, `DELETE content` :147-166, `DELETE` selection :168-208, export GET
:271-284 / POST :286-303, `POST open-link` :305-329, `GET raw` (`@Public`,
token) :333-380. `FileImportController` (`fileImport.controller.ts:87`, stage
:100, resolve :165, stage-files :193, plan :310, apply :340-400).
`FileProposalController` → `FileProposalService` (`domain/fileProposal.service.ts`,
`headEtag` :137, `read` :149, `save` :294). `WorkspaceArchiveService`
(`domain/workspaceArchive.service.ts`, plan :186-255 with replace-mode removals
:247-254, `putObjectRaw` :327, `delete` :344). `FileTool` (`file.tool.ts`,
`manage-agent` :86): `list_agent_files` :114, `read_agent_file` :161,
`write_agent_file` :212, `create_agent_file` :255, `import_agent_files` :341,
`delete_agent_file` :777, `sync_agent_files` :844, `export_agent_files` :923.
There is no search route or method, and no rename/move: "move" is
write-then-delete through the same methods.

**Gateway** `S3FileGateway` (`data/file.gateway.ts:160`): `list` :170,
`streamRaw` :240, `read` :284, `readRange` :325, `save` :397, `saveRaw` :483,
`delete` :514, `deletePrefix` :530, `exportZip` :855 (object loop :880-905),
`listWithEtags` :921, `putObjectRaw` :953, `headEtag` :1153,
`wasWrittenByRanch` :1170; `assertSafePath` :1239-1248 refuses only empty,
leading `/`, NUL and `.`/`..` segments — not `\`, empty segments
(`data//secrets/x.json`), a trailing `/`, or case. The stricter normaliser
already exists: `safeEntryPath` (`domain/importPath.ts:25-45`).

**Choke point.** The gateway is the only place every caller passes, but two
legitimate internal callers use the same gateway on denied paths:
`AgentChannelGateway` (data/channels) and `BrowserGateway` (browser-state).
Bridle/transcript (`data/sessions/`), chat sync, usage (`data/usage.json`),
paddock envelope, wipe/seed/resync touch no denied path.

**Decision.** A deny facade in the file slice, not a deny inside
`S3FileGateway`:

- `S/agent/file/domain/secretStorePaths.ts` (pure): `SECRET_STORE_PATHS`,
  `normaliseWorkspacePath(path)` (decode `%2F`/`%5C` once, `\`→`/`, collapse
  empty segments, drop `./` segments and a trailing `/`, lower-case for the
  comparison only — S3 keys are case-sensitive but a pod's filesystem may not
  be), `isSecretStorePath(path)` (the normalised path equals a denied file, is
  inside a denied folder, or is an ancestor folder whose selection would
  include one — the last only for prefix operations), and `SECRET_STORE_REFUSAL`.
- `S/agent/file/domain/workspaceFiles.ts`: `WorkspaceFiles`, an injectable that
  wraps `IFileGateway` for the caller-facing surfaces: `read`/`readRange`/
  `streamRaw`/`headEtag`/`save`/`saveRaw`/`delete`/`putObjectRaw` refuse a
  denied path with `ForbiddenException(SECRET_STORE_REFUSAL)`; `list`/
  `listWithEtags` drop denied entries; `deletePrefix` and `exportZip` skip
  denied keys object by object (a selection of `data/` must still leave
  `data/secrets/*` alone); `exportZip` adds a `SECRET_STORES_NOT_EXPORTED.txt`
  note entry only when something was left out.
- `FileController`, `FileImportController`, `FileTool`, `FileProposalService`,
  `WorkspaceArchiveService`, `SyncGuardService` and `OpenLinkService.mint`
  switch from `IFileGateway` to `WorkspaceFiles`. `mint` refuses a denied path
  so no link is ever signed for one; `GET raw` goes through
  `WorkspaceFiles.streamRaw`, which refuses again (a link minted before the
  change).
- Import: `WorkspaceArchiveService.plan` treats denied paths like the
  runtime-owned prefixes (`importPath.ts:14-18`): archive entries for them are
  skipped and reported, and replace mode never marks an existing secret store
  for removal — otherwise excluding them from export would make a
  replace-import delete the agent's bot token and secrets.
- `AgentChannelGateway` and `BrowserGateway` keep `IFileGateway` (internal,
  fixed paths).
- The tool answers `err(SECRET_STORE_REFUSAL)`; routes 403 with the same
  sentence (contracts/workspace-files.md). One rule for every caller, the
  Owner and the assistant included (FR-010).

**Census (FR-013).** Adding `'IFileGateway'` to `SECRET_BEARING`
(`S/setup/writeOnly/writeOnly.census.spec.ts:348-354`) as the audit suggested
would pass and enforce nothing: the census's line regexes (:384-417) look for
`return this.<gw>.x(` / `ok(` of a variable assigned from it, and every file
surface answers through a spread or a mapped variable. And the secret is in a
file's path and content, not in a row field. Decision: a new census section,
"a controller or tool that holds `IFileGateway` directly is filed": the
file-slice surfaces must hold `WorkspaceFiles` instead; the allowed direct
holders are listed with their fixed paths — `agent/agent/agent.controller.ts`
and `agent/agent/agentAdmin.tool.ts` (wipe only), `bridle/bridle.controller.ts`
(`data/sessions/`), `usage/usage.controller.ts` (`data/usage.json`),
`rancher/rancher.tool.ts` (injected, unused). A new controller or tool that
injects `IFileGateway` fails until it is filed or moved to `WorkspaceFiles`.
Plus a `secretStorePaths.spec.ts` table of spellings, and `tool-secrets.spec.ts`
cases that feed a sentinel bot token and secret through `read_agent_file`,
`list_agent_files` and `export_agent_files` with a direct `IFileGateway` stub
(the existing row proxy at :80-94 cannot model file content).

**Rationale.** A facade keeps the internal writers working without giving them
a bypass method that any caller could also reach, and it is the shape the
census can check by type name.

**Alternatives.** Deny inside `S3FileGateway` and give the channel and browser
gateways their own raw S3 client (as `FileSecretGateway` does): more moved
code, and three S3 clients for one bucket. Controller-only deny: misses the
tool, proposals, import, open-link minting and export.

**Not in scope, noted.** The paddock envelope copies `browser-state/*.json`
into its temp dir (`S/paddock/evaluation/data/ranchAgentEnvelope.ts:19,92-97`):
paddock hardening branch (spec Out of scope). `FileSecretGateway.splitName`
does not validate the scope (`fileSecret.gateway.ts:172-182`): separate ticket.

---

## R5. Assistant grants: granter, use-time ceiling, editor note

**Today.**

- Storage: `AssistantAccountAccess` / `AssistantRoleAccess`
  (`S/user/assistantAccess/assistantAccess.prisma:7-35`), each with `custom Json?`
  `{on, known}` and `updatedById String?` — "last writer".
- `setAccount` (`S/user/assistantAccess/domain/assistantAccess.service.ts:507-543`)
  checks names against `editorCeiling` (:520-535, :972-979) and saves
  `updatedById` (:537-540). `merge` (:1027-1072) keeps the stored pick when a
  "custom" input carries no `on` (:1042-1045), so a switch toggle re-stamps
  `updatedById` while keeping somebody else's pick.
- `setRole` is Owner-only (:428-454). Role-level custom picks are therefore
  always the Owner's.
- `grantFor` (:270-285) → `effectiveFor` (:287-294): account row, else role
  row, else defaults. `IAssistantGrant` (`domain/assistantAccess.types.ts:86-91`)
  carries `enabled`, `names`, `level` — no granter.
- `AssistantToolPolicyService.grantedToolsFor` (`domain/assistantToolPolicy.service.ts:89-96`)
  returns names only for `level === 'custom'`. Built-in levels open nothing
  through line 4 (CLEAN-254).
- MCP handler `noteAssistantGrant` (`S/mcp/services/handlers/mcp-tools.handler.ts:248-280`)
  → `setCallerAssistantGrant` (`S/mcp/tooling.ts:317-327`); `manageCaller`
  (:401-413) adds `grantedThroughAssistant: true` to the person party.
- `AgentPermissionService.canManage` (`S/agent/agent/domain/agentPermission.service.ts:111-136`):
  line 4 at :128-134 asks only `reach.reaches(caller, agent)`. `IAgentReach`
  (:27-29) has only `reaches`.
- Other consumer of the flag: `S/agent/peer/domain/peer.service.ts:813`.

**Decision (FR-014/015/017).**

1. *Record the granter.* New column `AssistantAccountAccess.grantedById String?`
   (data-model.md). `setAccount` sets it to the editor's id (null for a trusted
   editor) when the saved `level` is `custom` and the saved `custom.on`
   differs from the stored one or the level changed to `custom`; otherwise it
   carries the stored value. `updatedById` keeps meaning "last writer" for the
   overview. Migration backfills `grantedById = updatedById` where
   `level = 'custom'`, so grants made by limited Admins before the release
   follow FR-014 at once (spec Assumptions).
   Why not reuse `updatedById`: the Owner flipping the switch of an account
   whose pick a limited Admin made would silently widen that pick to every
   agent the User reaches, and the reverse.
2. *Carry it to the call.* `IAssistantGrant` gains `grantedBy: string | null`
   (role row or defaults → null = the Owner's). `grantedToolsFor` exposes it
   through `IAssistantGrantResolver` (`S/mcp/interfaces/assistant-grant.interface.ts:25`),
   `noteAssistantGrant` notes it, `manageCaller` sets
   `grantedBy` on the party next to `grantedThroughAssistant`
   (`ICallerParty` person variant, `S/user/auth/domain/auth.types.ts:107-124`).
3. *Check at use time.* In `canManage`, only when line 4 is what admits
   (`!isAdmin && !isCreator && isGranted`) and `grantedBy` is set, also
   require `reach.granterReaches(grantedBy, agent.id)`. New on `IAgentReach`,
   implemented by `AgentAccessService`:
   `liveAccount(granter)`; null (deleted, disabled) → false; role Owner → true;
   role Admin → `reaches({userId, role: Admin}, agentId)` with today's lists;
   any other role (demoted to User) → false (FR-015). Reach is read at the
   call, never cached (the lists are read per call already, :97-101).
4. *Refusal that reveals nothing (FR-017).* `canManage` stays boolean. The
   refusal sentence is produced the way the owner-only one is: when the
   granter check (and only it) fails, `AgentPermissionService` notes the agent
   on the request's party (`setCallerGrantNotCovering`, a non-enumerable
   property like `setCallerOwnerOnlyAgent`, `tooling.ts:679-697`) and
   `agentNotFound` (`tooling.ts:552-561`) asks `grantNotCoveringRefusal` right
   after `ownerOnlyRefusal`. Answer: `{error: "<ability> through the assistant
   does not cover <agent name>. Ask the Owner.", reason: "not_covered"}`. It
   names the agent the User already sees and nothing about the granter.
   For this to reach the request, `manageCaller` caches the party it builds on
   the request (non-enumerable) and `manageable` receives that same object.

**Two grants.** The spec's edge case "the same ability from two grants, the
Owner's wins" cannot arise in this model: a person has one effective setting —
their account row if any, else the role row (`effectiveFor` :287-294). An
account row made by a limited Admin replaces the Owner's role pick for that
person entirely, today and after. See the open question in plan.md.

**Editor note (FR-018).** The editor is `AccountRow.vue`
(`admin/slices/user/assistantAccess/components/assistantAccess/AccountRow.vue`,
caption :162-179), rendered inside the agent-access card
(`admin/slices/user/agentAccess/components/agentAccess/Editor.vue:245-249`);
the custom pick sheet is `Advanced.vue` (header description :213-216). The
console already knows the editor is an Admin with a ceiling from the view's
`ceiling` (`IAssistantAccountView.ceiling`, API service :80; used in
AccountRow.vue:58-66) but not whether the Admin is *limited by agent lists*.
Decision: the admin console reads the viewer's own `agentAccess.kind` from
the user store (R1, `GET /users/:id` for self, already returned) through a
small getter `viewerLimited` in `admin/slices/user/user/stores/user.ts`, and
both `AccountRow.vue` (under the caption) and `Advanced.vue` (under the sheet
description) render `<AccessNote data-grant-ceiling-note>` (`admin/slices/common/components/access/Note.vue`)
for a limited Admin only. AccessNote is the existing "left out because of who
is looking" line (CLEAN-269), which is exactly this.

**Alternatives.** Refuse at grant time when the User's reach exceeds the
Admin's (audit's first option): denies a legitimate grant on the shared agents
and does not follow later narrowing of the Admin (FR-015 says use time).
Copy the Admin's reach into the grant: stale by design.

---

## R6. Tool-server sign-in (C11)

**Today.**

- Tool `start_mcp_oauth` (`S/mcpServer/oauth/mcpOauth.tool.ts`, audience
  `admin` :43, `requireOperator` :103): the subject check (:104-113) can never
  fire after `requireOperator`, so any Owner or Admin names any subject; with a
  subject the reach gate is plain reach, without it `forChanges()` (:129-132);
  `oauth.start` (:134-138) is not told who started.
- REST `POST mcp-servers/:serverId/oauth/start` (`mcpOauth.controller.ts:48-69`):
  `@Public` + `BridleApiKeyGuard`; the runtime's «server»__connect path. No
  person on the request; `agentId` and `subject` come from the body
  (`dtos/startMcpOauth.dto.ts:10,20`).
- `McpOauthService.start` (`domain/mcpOauth.service.ts:176-238`) persists
  `McpOauthState` (:211-221; model `S/mcpServer/mcpServer.prisma:42-61`, no
  starter column). `handleCallback` (:246-328): state lookup :257-260,
  single-use delete :262-264, TTL 10 min (:29, :265-267), exchange :275-282,
  `secrets.set` :302-306.
- No console UI starts a sign-in (`admin/slices/mcpServer/components/mcpServer/item/Form.vue:164-175`
  only describes it).

**Decision.**

1. *Start, tool (FR-019/020).* After `requireOperator`:
   - `callerIsOwner` (`tooling.ts:191-193`; a trusted party counts as Owner)
     → as today.
   - Otherwise, if the target agent is the Ranch assistant → answer
     `ownerOnlyRefusal(req, owner, 'change')` / `agentNotFound(req, owner,
     'change')`, whatever the subject — the caller's own included.
     Implementation: check with `reach.forChanges()` always for a non-Owner
     (the assistant is exactly what `forChanges` cuts), which also covers the
     subject case that used plain reach.
   - Otherwise, a `subject` must be the caller's own chat identity:
     `subject ∈ {person.userId, clientIdOfAccount(person)}`
     (`S/bridle/domain/chatIdentity.ts:246-251`); anything else, reserved ids
     (`isReservedClientId` :169-175) included, → `err(SUBJECT_NOT_YOURS)`.
2. *Start, REST runtime path.* The runtime cannot prove who is asking (shared
   bridle key — the C2 lead, out of scope). Rule: for the Ranch assistant only
   `subject === OWNER_CLIENT_ID` ('admin', :148) is accepted; any other
   subject, and the agent-wide connection, answer 403 `owner_only`. For other
   agents: unchanged (the runtime starts the sender's own connection).
3. *Record the starter.* `McpOauthState` gains `startedById String?` and
   `startedVia String` (`'tool' | 'runtime'`). The tool passes
   `callerPerson(req)?.userId` (null for a trusted party); REST passes
   `runtime`.
4. *Completion re-check (FR-021)*, in `handleCallback` after the TTL check and
   before the code exchange (so a refused state costs no provider call and
   stores nothing): via `'tool'` with a `startedById` → `liveAccount`;
   gone/disabled → refuse; not Owner → re-apply rule 1 with today's role and
   reach; via `'runtime'` → re-apply rule 2. Refusal → the existing error page
   the callback renders (`mcpOauth.controller.ts:108-111`) with the owner-only
   sentence; the state is already deleted (single-use), nothing is stored.
5. *Sign-ins started before the change (story 5 scenario 4).* States live 10
   minutes and carry no starter. The migration deletes every `McpOauthState`
   row: a pending sign-in started before the release cannot complete and is
   simply started again. No guessing about who started an old row.

**Rationale.** The tool is the only place a person is named; the runtime path
gets the one rule that needs no identity. Re-check before the exchange
fulfils "store nothing".

**Alternatives.** Requiring `subject` = caller on the REST path: the runtime
names the chat sender, there is no caller to compare with. Keeping old states
and refusing those without a starter on the assistant only: leaves old
"for someone else" states completable on ordinary agents for up to 10 minutes,
against scenario 4.

---

## R7. End-to-end coverage, existing and new

Existing scripts under `specs/032-agent-user-access/e2e/` (entry `all.mjs`;
order at `all.mjs:SCRIPTS`):

| Area | Script | Covers today |
|---|---|---|
| Accounts / ceiling | `ceiling.mjs`, `http.mjs`, `owner-editor.mjs`, `seed.mjs` (limited Admin = alpha+bravo) | list editing, no creation |
| Chat identity | `acting.mjs`, `enforce.mjs`, `switch.mjs` | console tokens, reach, no purpose tokens |
| Secrets | `secrets.mjs`, `leak-sweep.mjs` (+ `.lib`, `.fixtures`) | forms and every route/tool/page; files not planted |
| Assistant | `assistant.mjs`, `assistant-pages.mjs`, `../../034-rancher-access/e2e/badge.mjs` | switch, levels |
| Owner-only | `owner-only.mjs`, `assistant-built-from.mjs` | manage/built-from refusals |
| Routes | `routes.mjs` | role per route |

New scripts in `specs/042-audit-access-holes/e2e/`, each importing
`../../032-agent-user-access/e2e/lib.mjs` and running against the same seed,
plus an entry `all.mjs` that runs them after `seed.mjs`:

- `accounts.mjs` (Story 1): API + browser. As the seeded limited Admin, create
  a User and an Admin through `POST /users`, through the admin form and through
  `create_user` (fake runtime); assert `agentAccess.kind === 'only'` and that
  the new Admin's console lists only alpha and bravo; password change of the
  second User (open, reaches charlie) refused, of a User limited to alpha
  allowed; clearing a created account's list refused. **Visual:** the warning
  block above "Create user" at 390 and 1440 px for the limited Admin, absent
  for the Owner and for an Admin with no lists; screenshot to `E2E_OUT`.
- `chat-credentials.mjs` (Story 2): API only. Mint each purpose token in the
  local stack (VNC via `buildVncUrl` shape signed with the local `JWT_SECRET`
  from `api/.env`, the two extension tokens through their mint routes, an
  open link through `POST files/open-link`), then hit transcript GET/DELETE,
  archive, message, attachment and `/ws/client`; all 401. Each token still
  works on its own endpoint. Disabled account: console token refused at once,
  socket closed.
- `files.mjs` (Story 3): plant markers through the channel and secret forms
  (file provider) and a `browser-state` object, then sweep list, read, raw,
  open-link, export (unzip and grep) and the tools for Owner, open Admin,
  limited Admin; write/delete refused; ordinary file still works. Also add a
  `files` canary class to `leak-sweep.lib.mjs` so the general sweep covers it.
- `grants.mjs` (Story 4): fake-runtime tool calls with the assistant token
  acting for a User: Admin-ticked `set_agent_secret` works on alpha, refused
  with `not_covered` on charlie; Owner re-grant works on charlie; Admin
  demoted → refused. **Visual:** the editor note in the account row and the
  custom sheet at 390 and 1440 px for the limited Admin, absent for the Owner.
- `signin.mjs` (Story 5): `start_mcp_oauth` on the assistant as Admin (self,
  Owner, other) → `owner_only`; on alpha for another person → refused, for self
  → authorize URL; as Owner on the assistant → URL; REST start for the
  assistant with a non-Owner subject → 403; callback for a state whose
  starter was demoted → refused, nothing in `secrets`.

## R8. Twin consoles

| Slice touched | Admin | App twin | Why |
|---|---|---|---|
| `user/user` (create form, warning) | `admin/slices/user/user/` | none: `app/slices/user` has only `assistantAccess` and `auth` | the people's console has no account management |
| `user/assistantAccess` (editor note) | `AccountRow.vue`, `Advanced.vue` | `app/slices/user/assistantAccess` has only `Badge.vue` and "mine" | no editor in app; the badge reads `GET .../mine`, unchanged |
| `bridle` (chat credentials) | `admin/slices/bridle/stores/bridle.ts:1154-1159` uses the console token | `app/slices/bridle/data/bridle.gateway.ts:96-112` uses the console token or the share pair | both send only accepted kinds; nothing to change, checked by the e2e (FR-024) |
| `agent/file` (secret stores) | `admin/slices/agent/file/` list/export | app has no workspace file browser | the 403 sentence reaches admin through the global toast (`admin/slices/setup/error/utils/error-handle.ts:22`) |
| `setup/api` SDK | regenerate (new `typ`s are not in any DTO; the only DTO change is none) | regenerate | Constitution: generated code is generated; expected diff is empty or whitespace |

`common`, `chat`, `share`, `setup` (other than the SDK) and `agent` twins are
not touched.
