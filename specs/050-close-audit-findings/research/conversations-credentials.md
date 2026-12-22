# Research: conversations and credentials (stories 6 and 7)

Fix planning for RANCH-79, findings A6, A39, A33, A30 (story 6) and A8, A23, A34, A11, A10 (story 7).
Read-only pass: nothing was built, run or changed in either repository.

**Code read**

- Ranch: this worktree at `545bbbe0` (2026-12-19), which is `main` plus the spec commit.
- Runtime: the local clone's checked-out HEAD is `1ddadcb`, dated **2026-10-08** (release 0.31.0), on an old
  feature branch, so it is stale. Its `origin/main` ref is `82527f0`, dated **2026-12-02** (package version
  0.41.0, tags up to `v0.41.0`); the clone was not fetched for this pass. Runtime paths below are relative to the
  runtime repository and were read at `origin/main` (through a sibling worktree that differs from it only in
  `CLAUDE.md`).

**Status in one line:** all nine findings are open on current `main`. None is partly or already fixed; two
places already do the right thing and serve as the pattern (the personal-channel branch of
`requireChannelAccess`, and the self-scope check of `GET agents/:id/mcps`).

Paths are relative to the Ranch repository root unless they say "runtime".

---

## A6 — a share conversation opens to any signed token (FR-021)

- **Status on current main:** open.
  `api/src/slices/bridle/bridle.controller.ts:512` — on the `share-` branch of `requireChannelAccess`
  (lines 505-535) the check is `if (requester.kind === 'jwt') return;`. Any verified token passes: an embed
  token, another agent's service token, a console session of a person who does not manage this agent.
- **Where:**
  - `api/src/slices/bridle/bridle.controller.ts:510-513` — the rule itself. Reached from `transcript`
    (1044-1111, check at 1051), `resetTranscript` (1160-1195, check at 1168) and `archiveTranscript`
    (from 1222, check at 1230).
  - `api/src/slices/bridle/domain/attachment.service.ts:146-156` — `mayRead` has the same shape at line 150:
    `if (requester.kind === 'jwt') return true;`, so a file attached in a share conversation opens the same way.
  - `api/src/slices/bridle/guards/bridleChatAuth.guard.ts:96-100` — the guard that feeds `mayRead` builds
    `{ clientId, kind: 'jwt', isAdmin }` and drops the console session, so `mayRead` cannot tell a person from
    a service token today.
- **Fix:**
  - In `requireChannelAccess`, share branch: admit (a) the visitor themselves
    (`requester.kind === 'share' && requester.clientId === channel`, already line 513), or (b) a console session
    that manages the agent: `requester.console && await this.reach.manages(requester.console, agentId)`.
    Everything else gets the existing 403 `SHARE_LINK_INVALID`. This is the same test the personal-channel
    branch already makes at lines 524-534, without the `isAdminRequester` shortcut: since spec 049 a User
    manages the agents they created, so the rule must be "manages", not "is Admin".
  - In `mayRead`: "any object of this agent" only for a console session that manages the agent; an embed token
    or an agent service token reads only what its own `clientId` uploaded. Carry `console` into `IChatAuth` in
    `bridleChatAuth.guard.ts` so the service can ask.
  - Reuse: `ConsoleReachService.manages` (`api/src/slices/bridle/domain/consoleReach.service.ts:45-60`),
    `consoleSessionOf` (`api/src/slices/bridle/domain/chatIdentity.ts:80-97`).
- **Tests:** extend `api/src/slices/bridle/bridle.controller.spec.ts` (it has `makeController({ verify })` and
  `request({...})`). The check that fails before and passes after: with
  `verify: () => ({ sub: 'agent:agent-a', roles: ['Agent'] })`, calling
  `controller.transcript('agent-b', request({ authorization: 'Bearer t' }), { channel: 'share-visitor-7' })`
  is refused with 403 `SHARE_LINK_INVALID`. Same case for an embed payload (`typ: 'embed'`), for a console
  session whose `manages` answers false, and for `resetTranscript` and `archiveTranscript`. Keep one case each
  for the visitor's own token and a managing console session, which still pass. For attachments extend
  `api/src/slices/bridle/domain/attachment.service.spec.ts` and `guards/bridleChatAuth.guard.spec.ts`.
- **Surfaces:** REST only (`GET|DELETE|POST api/agent/:agentId/transcript...`, attachment download). Assistant
  tools read transcripts through the chat slice with their own audience checks, not through this method: no
  tool change. Admin console: the chats page opens a share conversation through these routes as a managing
  session, unaffected. App console: the visitor page uses its share headers, unaffected. Extension, runtime,
  deploy recipes: none.
- **Data:** no.
- **Breaking / rollout:** an embed widget or a script that read share transcripts with an embed or agent token
  stops being able to. No supported client does that (the app share page sends share headers; the admin chats
  page sends a console session).
- **Open questions:** none.

---

## A39 — the visitor's visible name is also their proof (FR-022)

- **Status on current main:** open.
  `api/src/slices/agent/shareLink/domain/shareLink.service.ts:155` — `authorizeChat(token, agentId, visitorId)`
  returns `` `${SHARE_CLIENT_PREFIX}${visitorId}` ``: the value the browser sends as proof becomes the
  conversation's name, and that name is then stored and shown in many places.

### How a visitor is identified today, end to end

1. **Link.** The owner creates a link; the token is `sl_` + 43 base64url characters (`AgentShareLink`,
   `api/src/slices/agent/shareLink/shareLink.prisma`). The link carries the token only; it names no visitor.
2. **Browser.** Only the app console has a visitor page. `app/slices/share/composables/useShareVisitorId.ts`
   mints a 22-character base64url id with WebCrypto (falling back to `Math.random` at lines 29-34) and keeps it
   in **localStorage** under `bridle:share:visitor`: one value per browser origin, the same for every link and
   every agent. No cookie is involved. `app/slices/share/components/share/page/Provider.vue:42,107-111` puts it
   into the conversation as `share: { token, visitorId }` and into the local conversation key
   `share:<agentId>:<visitorId>` (`app/slices/bridle/utils/storageKeys.ts:24`).
3. **Wire.** REST: headers `X-Share-Token` and `X-Share-Visitor`
   (`app/slices/bridle/data/bridle.gateway.ts:46-62`). Socket: `shareToken` and `shareVisitor` in the handshake
   (same file, 110-111).
4. **API.** `resolveShareIdentity` (`api/src/slices/bridle/domain/chatIdentity.ts:281-291`), the controller
   (`bridle.controller.ts:431-438`), the attachment guard (`guards/bridleChatAuth.guard.ts:115-128`) and the
   socket handler (`handlers/bridleClientWs.handler.ts:358-387`, re-checked per message) all call
   `authorizeChat`, which checks the token and the shape (`SHARE_VISITOR_RE = /^[A-Za-z0-9_-]{1,64}$/`) and
   returns `share-<visitorId>`.
5. **Channel id.** That string is the hub client id and the channel. The socket sends it back in `welcome`, and
   the app stores it and uses it as the channel (`app/slices/bridle/stores/bridle.ts:1966-1968`, used at 1253,
   1316, 1399, 2971). So the app already works with whatever channel name the server chooses.
6. **Storage.** Transcript file `data/sessions/bridle:<channel>.jsonl` in the agent's storage; chat index row
   `ChatSession { agentId, externalUserId, sessionKey }`, unique on `[agentId, sessionKey]`
   (`api/src/slices/chat/chat.prisma:15-16,63`); also `ChatMessageSource.sessionKey/clientId`,
   `ChatActivityHour.externalUserId`, attachment `owner`, proposal `channel`, the sender id the runtime sees,
   and an API log line (`bridleClientWs.handler.ts:385`).
7. **Where the name is shown.** Admin chat list and detail (`admin/slices/chat/utils/chatList.ts:43,89`),
   statistics, logs, and the agent itself.

- **Where (every site):** the single line `shareLink.service.ts:155`; the weak inputs around it are
  `shareLink.types.ts` (`SHARE_VISITOR_RE` admits one character) and `useShareVisitorId.ts:29-34`
  (`Math.random` fallback).
- **Fix — separate the proof from the name, keep the names that exist:**
  - New table in `shareLink.prisma`, for example
    `ShareVisitor { id, agentId, proofHash @unique, channel, legacy Boolean, createdAt, lastSeenAt }`, with
    `@@unique([agentId, channel])`. `proofHash = sha256(agentId + ':' + presented value)`: the stored value
    cannot be turned back into the proof, and one browser value gives unrelated rows for two agents.
  - `authorizeChat` stops deriving the name. It hashes the presented value and looks the row up:
    - **row found** → return `row.channel`;
    - **no row, and no conversation named `share-<value>` exists for this agent** → new visitor: create a row
      whose `channel` is `share-` + a fresh server-side random string, unrelated to the proof. The browser keeps
      sending what it always sent; it now proves and no longer names.
    - **no row, but a conversation named `share-<value>` exists for this agent** → a visitor from before the
      change. Keep their channel `share-<value>` (so the transcript file, the chat index, attachments and
      statistics stay untouched and they see the same conversation), but the value they hold is the one that
      has been on display, so it must be replaced once: the API issues a new secret, stores its hash against the
      old channel with `legacy = true`, and never accepts the old value for that agent again.
  - The replacement needs a way back to the browser. Smallest: a field on the socket `welcome` and a response
    header on the REST routes (for example `X-Share-Visitor-Next`), which the app writes over its stored value.
    The app change is confined to `useShareVisitorId.ts` (store per agent, key such as
    `bridle:share:visitor:<agentId>`, seeded from the old global value), `Provider.vue` (stop putting the proof
    into the local conversation key; key on the channel from `welcome`) and `bridle.gateway.ts` /
    `stores/bridle.ts` (read the replacement).
  - Alongside: new proofs must be at least 22 characters (keep accepting shorter ones only in the legacy
    branch); drop the `Math.random` fallback (no WebCrypto → no visitor chat, said plainly); do not log the
    header value.
  - All four callers keep calling `authorizeChat`; only its return value changes meaning. `resolveShareIdentity`
    and the socket handler need no rule of their own.
- **Tests:** extend `api/src/slices/agent/shareLink/domain/shareLink.service.spec.ts`. The check that fails
  before and passes after: for a new visitor, `authorizeChat(token, agent, x)` never returns `share-` + `x`.
  Further cases: the same value on two agents gives two different channels; the suffix of a channel shown in
  the chat list, sent as `X-Share-Visitor` by someone else after the owner has returned once, opens a new empty
  channel and not the listed one; a returning legacy visitor gets the same channel and a replacement proof, and
  the old value is refused afterwards. App: a unit test next to `useShareVisitorId.ts` for the per-agent key
  and the replacement.
- **Surfaces:** REST (every share-authenticated bridle route) and the client socket. Assistant tools: none
  (the share-link tools manage links, not visitors). App console: `share` and `bridle` slices as listed. Admin
  console: no visitor page exists there; `admin/slices/share` is the owner's link panel and
  `admin/slices/chat/utils/chatList.ts` only displays the channel, which is now safe to display — say so in the
  twin check. Extension: none. Runtime: none (the sender id it receives is still the channel). Deploy recipes:
  one migration.
- **Data:** yes — one new table, additive migration, no backfill. Existing transcript files, `ChatSession`
  rows, attachments and statistics are not renamed or rewritten.
- **Breaking / rollout:** a returning visitor notices nothing: same conversation, new stored secret. A cached
  old app build keeps working for a new visitor; for a legacy visitor it cannot store the replacement, so the
  API must keep accepting the old value from that browser until the new build is loaded — see the limit below.
- **Limit, stated plainly:** until a legacy visitor comes back, the old displayed value is the only proof they
  have ever been given, so their conversation is exactly as exposed as today. Nothing on the server can tell
  the first returning owner from someone else who learned the name. The plan has two honest options: accept
  that window and close it with a cutoff date after which unclaimed legacy conversations stop accepting any
  visitor (they stay readable to the agent's managers), or cut over at once and give up acceptance scenario 3.
  The first is recommended; the cutoff length is a product decision.
- **Open questions:**
  1. Cutoff for unclaimed legacy conversations: how long (30 days?), and is it a setting.
  2. Are there other clients that mint their own visitor value (an embed integration using share headers)?
     None was found in this repository; the 22-character minimum for new proofs would refuse a short one.

---

## A33 — a proposal's update goes to every conversation of the agent (FR-023)

- **Status on current main:** open.
  `api/src/slices/agent/file/domain/fileProposal.service.ts:549` — `publishUpdate` (531-550) calls
  `this.hub.sendToAgentClients(row.chatAgentId, event, PROPOSALS_CAPABILITY)`, which reaches every browser
  socket of that agent that declared the capability, share visitors included. The first announcement,
  `publishProposal` (514-529), is already addressed: `this.hub.sendToClient(row.clientId, row.chatAgentId, event)`.
- **Where:** that one call. The hub methods are `sendToClient`
  (`api/src/slices/bridle/data/bridle.gateway.ts:721-724`) and `sendToAgentClients` (726-745), declared in
  `api/src/slices/bridle/domain/bridle.gateway.ts:101-113`. `sendToAgentClients` has no other caller.
- **Fix:** `publishUpdate` sends with `sendToClient(row.channel, row.chatAgentId, event)` and does nothing when
  the row has no conversation (`clientId` is null, `channel` is the `'admin'` default from lines 174-181 and
  225-232). Then remove `sendToAgentClients` from the gateway and its interface, so the wide path cannot be
  picked up again by accident.
- **Tests:** `api/src/slices/agent/file/domain/fileProposal.service.spec.ts` — the stub hub at lines 147-151
  records `sent` and `broadcast`. The check that fails before and passes after: after applying or rejecting a
  proposal, `broadcast` is empty and `sent` holds one update addressed to the row's `channel`. Add one case to
  `api/src/slices/bridle/data/bridle.gateway.spec.ts`: two sockets on one agent, an owner's and a share
  visitor's, both declaring `proposals`; an update for the owner's channel is not delivered to the visitor's.
- **Surfaces:** client socket only. REST and assistant tools unchanged (they create and decide proposals; the
  event is a side effect). Admin console: `admin/slices/bridle/stores/bridle.ts:1432-1442` patches the proposal
  store on the event and `admin/slices/agent/file/components/agentFile/Provider.vue:302` shows it — no code
  change. App console: `app/slices/bridle/data/bridle.gateway.ts:172` subscribes — no code change. Extension,
  runtime, deploy recipes: none.
- **Data:** no.
- **Breaking / rollout:** a second manager who has the agent's file page open, but is not in the conversation
  that asked, no longer sees the card flip live; they see the new state on the next fetch. If that live flip
  matters, the right way to keep it is a separate send to console sessions that manage the agent, not the wide
  broadcast — a follow-up, not part of the smallest fix.
- **Open questions:** `row.channel` is only as right as `findActiveTurn` at the moment the proposal was made
  (the audit's lead 30: with two conversations in flight it can name the wrong one). That is a separate lead and
  out of scope here; the fix above does not make it worse.

---

## A30 — hub status routes tell anyone how many browsers are connected (FR-024)

- **Status on current main:** open. The controller is `@Public()`
  (`api/src/slices/bridle/bridle.controller.ts:264`) and three routes return browser counts with no question
  about who asks:
  - `health()` — `bridle.controller.ts:1000-1003` → `bridle.gateway.ts:964-970`
    (`browserClients` for the whole installation);
  - `agentHealth()` — `bridle.controller.ts:1011-1018` (only `refuseHiddenAgent`) → `bridle.gateway.ts:972-983`;
  - `listAgents()` — `bridle.controller.ts:1025-1033` (only `reach.reached`) → `bridle.gateway.ts:1025-1035`
    (`{ agentId, clients }`).
- **Where:** those three handlers; the response shapes in `api/src/slices/bridle/dtos/bridleHealth.dto.ts:14,29`
  and `api/src/slices/bridle/domain/bridle.types.ts:642,649`, where the count is a required field.
- **Fix:**
  - `health()` returns `ok` (and whether any agent is connected, if a caller still needs it) and no count.
  - `agentHealth()` and `listAgents()` include `browserClients` / `clients` only when the caller is a console
    session that manages that agent: `this.reach.manages(consoleSessionOf(...), agentId)` — the same helper as
    A6. Everyone else gets the answer without the field.
  - Make the fields optional in the DTOs, regenerate `api/swagger-spec.json` and both SDKs
    (`admin/slices/setup/api/data/repositories/api/*.gen.ts`, `app/...` likewise), where the field is required
    today.
- **Tests:** `api/src/slices/bridle/bridle.controller.spec.ts`. The check that fails before and passes after:
  `health()` and `agentHealth('agent-a', request({}))` with no Authorization header return an object with no
  `browserClients`. Plus: a managing console session still gets the count; a console session that does not
  manage the agent does not. Name the three routes in `api/src/slices/agent/limit/limitPrivacy.spec.ts`, which
  already keeps the list of answers that must not carry visitor-derived numbers.
- **Surfaces:** REST (`GET api/agent/health`, `GET api/agent/:agentId/health`, `GET api/agent/agents`).
  Assistant tools: none read these. Admin and app consoles: no hand-written code reads these fields or calls
  these three operations (searched outside generated files); the change there is the regenerated SDK only.
  Extension, runtime: none. Deploy recipes: the cluster probes use the API's root `/health`, not these routes.
- **Data:** no.
- **Breaking / rollout:** an outside monitor that scraped the count stops getting it. Nothing in the repository
  does.
- **Open questions:** none.

---

## A8 — the hub key alone names an agent and a person (FR-025)

- **Status on current main:** open. `api/src/slices/bridle/guards/bridleApiKey.guard.ts` (25 lines) compares
  the header `x-bridle-api-key` with the installation-wide `BRIDLE_API_KEY` and attaches no identity; every
  route behind it then believes whatever agent and person the request names. The same key is in every agent
  pod (`api/src/slices/workflow/data/agent-workflow.manifest.ts:155`).

### Inventory: what the key guards, and what each takes from the request

| # | Surface | File | Taken from the request on trust |
|---|---------|------|---------------------------------|
| 1 | `POST browser/internal/sessions` | `api/src/slices/browser/browser.internal.controller.ts:66-74` | `userId`, `accountKey`, `loginUrl?` (body); answers `{ session, cdpUrl, vncUrl }` |
| 2 | `POST browser/internal/sessions/:id/status` | same, 82-91 | `userId`, `status` |
| 3 | `POST browser/internal/sessions/:id/reset` | same, 99-107 | `userId` |
| 4 | `POST browser/internal/sessions/:id/harvest` | same, 115-123 | `userId` |
| 5 | `POST browser/internal/sessions/cleanup` | same, 131-138 | `idleMinutes?` (untyped body); called by the cluster CronJob, not by a runtime |
| 6 | `GET integrations/internal/secrets?service=` | `api/src/slices/integration/integration.internal.controller.ts:102-114` | nothing about who asks: installation-wide answer |
| 7 | `GET integrations/internal/accounts` | same, 116-134 | nothing: installation-wide |
| 8 | `POST integrations/internal/request-login` | same, 136-150 | `service`, `accountKey` |
| 9 | `GET integrations/internal/browser-state?profile=` | same, 152-164 | `profile` |
| 10 | `POST mcp-servers/:serverId/oauth/start` | `api/src/slices/mcpServer/oauth/mcpOauth.controller.ts:49-76` | `agentId`, `subject?`, `email?`, `returnTo?` (body) |
| 11 | `GET mcp-servers/:serverId/oauth/status` | same, 138-154 | `agentId`, `subject` (query) |
| 12 | `POST agents/:agentId/usage` | `api/src/slices/usage/usage.controller.ts:64-98` | the agent, from the path |
| 13 | Socket namespace `/ws/agent` | `api/src/slices/bridle/handlers/bridleAgentWs.handler.ts:75-123` | handshake `auth { apiKey, agentId \| botId }`; the socket then *is* that agent on the hub |

Other holders of the key: the cleanup CronJob (`k8s/deploy/51-browser-pool-cleanup.yaml`), the API's own
deployment (`k8s/deploy/30-api.yaml:88-92`, `terraform/modules/apps/main.tf:125` and its template), the admin
setting page (`admin/slices/setting/pages/settings/bridle.vue:22`, `api/src/slices/setting/domain/settingCatalog.ts:126`).

### What the runtime sends today (0.41.0)

Every call below carries `x-bridle-api-key` and **no `Authorization` header**:

| Call | Runtime file | Body / handshake |
|------|--------------|------------------|
| Socket `/ws/agent` | `src/slices/setup/channel/data/repositories/bridle/bridle.repository.ts:531-543` | `auth: { apiKey, agentId }` |
| `POST agents/:id/usage` | `src/slices/bot/usage/data/usage.gateway.ts:58-72` | usage rows |
| `POST browser/internal/sessions`, `.../:id/harvest`, `.../:id/status` | `src/slices/agent/tool/data/repositories/browser/browserLogin.repository.ts:27-44, 204-211, 246-250` | `userId` = the chat sender id (`ctx.from`), `accountKey` |
| `GET integrations/internal/accounts`, `browser-state`, `secrets`; `POST request-login` | `src/slices/setup/session/data/repositories/ranch/ranch.repository.ts:43-118` | a `userId` query the API ignores |
| `POST mcp-servers/:id/oauth/start` | `src/slices/setup/mcp/data/mcp.gateway.ts:888-905` | `{ agentId, subject, email?, returnTo? }` |

Not called by the runtime at all: `reset`, `cleanup`, `oauth/status`.

**Does the runtime hold its own agent token? Yes.** The API mints an agent service token at every deploy
(`api/src/slices/agent/agent/domain/agentDeploy.service.ts:312`, `AuthService.issueAgentServiceToken`: a JWT
with `sub: 'agent:<id>'`, one year) and puts it in the pod as `RANCH_API_TOKEN`
(`agent-workflow.manifest.ts:180`); `submitAgentWorkflow` has one caller and it always passes a fresh one.
The runtime uses it in exactly one place: as the bearer of Ranch's own tool server
(`src/slices/setup/mcp/data/mcp.gateway.ts:153-157, 1046`). It is sent on none of the thirteen surfaces above.
The per-message acting token (the proof of the person, `aud` = the agent) is likewise sent only to Ranch's tool
server, in `_meta`; `ToolContext.acting` (`src/slices/agent/tool/domain/tool.types.ts:53-58`) already carries
it to native tools, which do not forward it.

So the proof FR-025 asks for already exists in every pod. The work is to send it and to require it.

- **Where:** the guard (one file) and the handshake (`bridleAgentWs.handler.ts:75-123`); the trust in
  body, path and query values at each row of the inventory.
- **Fix:**
  - **A new guard for runtime routes** (for example `AgentServiceGuard`, in `api/src/slices/bridle/guards/`
    next to the old one), used on rows 1-4 and 6-12, and the same check as a function for the handshake
    (row 13). It reads `Authorization: Bearer`, verifies the signature, requires `sub = 'agent:<id>'` and no
    `typ` (so embed, acting and scoped tokens are not accepted), checks the agent still exists, and puts the
    agent id on the request. These routes are `@Public()`, and `JwtAuthGuard` refuses nothing here, so the
    guard must verify the token itself.
  - **The agent comes from the token.** Path, body or handshake `agentId` that differs from the token's agent
    → 403. The pattern exists: `api/src/slices/agent/agent/agent.controller.ts:512-565`, and
    `callerAgentId` in `api/src/slices/mcp/tooling.ts:49-54`.
  - **The person comes from an acting token**, sent by the runtime in a header on rows 1-4 and 10-11 and
    verified with the logic `ActingPartyService.resolve` already has (audience equals the calling agent, live
    session, active account). `userId` / `subject` in the body are accepted only when they equal the proven
    person (their user id or their chat client id, so existing browser profiles and OAuth bundles keep their
    keys). `mcpOauth.service.runtimeRefusal(agentId, subject)` stays as the second check.
  - **Row 5 (`cleanup`)** names no agent and no person; it keeps the key, gains a DTO that validates
    `idleMinutes` as a positive integer, and is the only thing the key still opens. Better still, in a later
    step: run cleanup from a timer inside the API and stop mounting the key into agent pods at all.
  - **Rows 6-9** take nothing from the request, so the token only makes them say which agent asked; what they
    may answer is A34.

### Order of the two releases

| Step | Ships | Behaviour | What an older runtime image notices |
|------|-------|-----------|-------------------------------------|
| 1. API release A | new guard in "accept and prefer" mode | With an agent token: full checks above. With the key alone: works exactly as today, and the API logs one warning per agent per start ("agent X is connected without its own token"). | Nothing. |
| 2. Runtime release (0.42) | runtime sends `Authorization: Bearer $RANCH_API_TOKEN` on every REST call, `auth.token` in the handshake, and the acting token on browser and OAuth calls; keeps sending the key | Against API release A: identity is now proven. Against an older API: the extra header and field are ignored. | n/a (this is the new image). It is safe to roll out before or after step 1. |
| 3. API release B | guard in "require" mode | The key alone is refused everywhere except `cleanup`. | The socket handshake is refused: the agent never registers on the hub and shows as not connected. Usage reports get 401 (spend stops being recorded for that agent). `browser_login`, connect and integration lookups return errors to the model. Redeploying the agent on a runtime of step 2 or later fixes it. |

Rules that make the order safe:

- Release B goes out only after the warning from release A has been silent for the supported runtime versions.
  The release notes of A must name the minimum runtime version that B will require.
- The runtime change is additive, so step 2 can never lock an agent out, whichever API it meets.
- A pod started before the API began minting the token, or whose token is older than a year, has no usable
  token: the runtime falls back to the key alone when the variable is empty (works until B), and B needs that
  agent redeployed. Evaluation sandboxes get a placeholder that is not a JWT and no hub key
  (`api/src/slices/paddock/evaluation/data/paddockSandbox.ts:73,92,169-171`); they do not call these surfaces
  and must keep not calling them.

- **Tests:** new `api/src/slices/bridle/guards/agentService.guard.spec.ts`. The check that fails before and
  passes after (release B): a request with a valid hub key and no agent token to `POST agents/agent-b/usage` is
  refused; and already in release A: a request with agent A's token and `agentId: 'agent-b'` in the path, body
  or handshake is refused with 403. Further: an acting token for another agent is refused; a body `userId` that
  is not the proven person is refused. Handshake: a new `bridleAgentWs.handler.spec.ts` case (the folder has
  `bridleAgentWs.sources.spec.ts` and `.toolState.spec.ts` to copy the harness from). Extend
  `api/src/slices/usage/usage.controller.spec.ts`. Update the route inventories that name the old guard:
  `api/src/slices/user/auth/guards/publicRoutes.spec.ts:43`, `routeRoles.spec.ts:42`, `agentRoutes.spec.ts:30-35`,
  `api/src/slices/user/agentAccess/guards/agentScopedRoutes.spec.ts:60`,
  `api/src/slices/agent/assistantBuild/guards/assistantBuildRoutes.spec.ts:217-219`,
  `api/scripts/audit-routes.mjs:57`, and `api/src/slices/browser/README.md`.
  Runtime: specs next to each of the five calling files asserting the header and the handshake field.
- **Surfaces:** REST rows 1-12 and the agent socket. Assistant tools: none (they sit behind the tool server,
  which already takes the agent token). Admin console: the hub-key setting page text should say what the key
  still opens. App console, extension: none. **Runtime repository: yes**, five files, one release. Deploy
  recipes: no change for A and B; the CronJob keeps its key.
- **Data:** no.
- **Breaking / rollout:** see the table. A fork or a pinned older runtime image is locked out at release B and
  not before.
- **Open questions:**
  1. What is the supported runtime floor, and how long between release A and release B?
  2. Should release B carry a temporary switch to keep key-only access for an installation that cannot upgrade
     a pinned image yet? It would be a documented hole with an end date; recommended only if a known
     installation needs it.
  3. Turns with no person behind them (a schedule, a share visitor) cannot present an acting token. For OAuth
     the subject of a share or anonymous visitor stays an unproven channel name, as today. For
     `browser_login`: refuse without a person, or key the session on the agent? Recommended: refuse.
  4. The administrative agent's service token carries the Owner role, and no agent token can be revoked before
     it expires. Both are another finding's subject, but they bound what "the agent's own proof" is worth, and
     the plan should order that fix before or with release B.

---

## A23 — a manager of the agent can write a secret that is another person's connection (FR-026)

- **Status on current main:** open. The rule "a person's connection is written only by that person" exists in
  the connect flow only (`api/src/slices/mcpServer/oauth/mcpOauth.tool.ts:128-146`,
  `domain/mcpOauth.service.ts:158-180`, refusal text `SUBJECT_NOT_YOURS` at 53-55). The agent secret store
  accepts any name from anyone who manages the agent.
- **Where (six sites, none asks about the name):**
  - `api/src/slices/agent/secret/secret.controller.ts` (`@ManagesAgent('agentId')`): `set` line 56,
    `delete` line 71, `replace` line 86.
  - `api/src/slices/agent/secret/secret.tool.ts` (`@ToolAudience('manage-agent')`): `set_agent_secret` line 133,
    `delete_agent_secret` line 181, `replace_agent_secrets` line 233.
  - Beneath them `data/fileSecret.gateway.ts` (`splitName` 172-182 reads a `<scope>/<key>` name;
    `replaceAll` 82-89) and `data/awsSecret.gateway.ts` store what they are given.
- **Fix:** one function in the secret slice's domain, for example
  `personalSecretRefusal(name, caller): string | null`, asked at all six sites before the gateway is touched:
  - take the bare name, or the part after the file provider's `<scope>/` prefix, and parse it with
    `parseMcpOauthSecretKey` (`api/src/slices/mcpServer/oauth/domain/mcpOauth.types.ts:62-94`);
  - a name with a subject may be written or deleted only by that subject (their user id or their chat client
    id) or by the Owner; anyone else gets the `SUBJECT_NOT_YOURS` sentence. Agent-wide connection names and
    ordinary keys are unaffected;
  - `replaceAll` for a caller who is not the Owner: refuse a new set that names somebody else's entry, and
    carry the existing personal entries over unchanged, so a replace cannot delete them by omission;
  - the service's own writers stay as they are: `mcpOauth.service.ts:400` (callback) and `:511` (sweep) go to
    the gateway directly and do not pass through the controller or the tools.
  Tools take the caller from `manageCaller(httpRequest)` / `callerPerson`, the routes from the session.
  The rule must not assume Admin: since spec 049 a User manages agents they created.
- **Tests:** extend `api/src/slices/agent/secret/secret.tool.spec.ts`; add
  `api/src/slices/agent/secret/secret.controller.spec.ts`. The check that fails before and passes after: an
  Admin who manages the agent calls `set` with `mcpOauthSecretKey('srv-1', 'user-b')` — refused, and the store
  is unchanged. Further: the same for `delete` and for a `replace` that omits or overwrites the entry; the
  person themselves and the Owner succeed; an agent-wide name and a plain key still work; the scoped form
  `<scope>/<key>` is caught too.
- **Surfaces:** REST (`PUT|DELETE|POST agents/:agentId/secrets...`) and the three assistant tools — both, with
  the same sentence (FR-054, FR-055). Admin console: `admin/slices/agent/secret/*` only has to show the
  refusal it now may receive; check that the store rolls the optimistic row back. App console: no agent secret
  slice. Extension, runtime, deploy recipes: none.
- **Data:** no migration. Existing entries stay.
- **Breaking / rollout:** a manager who used the secrets page to remove a colleague's stale connection can no
  longer do so; the Owner can, and the person can disconnect themselves.
- **Open questions:** in the file provider, is a whole scope file named after a person
  (`data/secrets/<userId>.json`) that person's alone? If yes the same refusal should cover every name under
  another person's scope, not only connection names. Recommended: yes.

---

## A34 — runtime lookups use credentials of accounts that are gone, disabled or not operators (FR-027)

- **Status on current main:** open, in `api/src/slices/integration/domain/integration.service.ts`:
  - `resolveSecretsForRuntime` (244-275) keeps rows with `mechanism === 'secret' && status === 'connected'` and
    never asks whose row it is;
  - `findAccountByProfile` (280-289) takes the newest row for `(service, accountKey)` with no check of owner or
    of status, and `resolveBrowserState` (215-221) answers from it — so a newer row that is not connected
    shadows a good one;
  - `listAllForRuntime` (206-208) and `requestLoginByProfile` (116-133) read the same installation-wide list
    (`data/integration.gateway.ts:51-57`, `findGlobal`).
- **Where else:** `api/src/slices/integration/integration.tool.ts:76` gives the whole tool class the `person`
  audience, so `create_integration_account` (120-158) and `delete_integration_account` (from 203) are open to
  any person, while the console routes are Admin by default (`integration.controller.ts`) and the extension
  token is Admin-only with a live re-check (`integration.extension.controller.ts:113-119`). Rows therefore can
  come from accounts that were never operators. `IntegrationAccount.userId` has no foreign key, so rows outlive
  a deleted account.
- **Fix:**
  - One predicate in the service, for example `usableOwner(userId)`: the account is live
    (`AgentAccessService.liveAccount`, `api/src/slices/user/agentAccess/domain/agentAccess.service.ts:492-498`)
    and is Admin or above today (`hasAtLeastRole(role, Admin)`) — the same two lines the extension controller
    already has. Cache the answer per call.
  - Apply it in `resolveSecretsForRuntime`, `findAccountByProfile`, `listAllForRuntime` and
    `requestLoginByProfile`. In `findAccountByProfile` also require `status === 'connected'` and choose the
    newest row *among those that pass*.
  - Give the two writing tools the role the console routes have (Admin), so the tool and the route agree.
  - Optional tidy-up, not required for the requirement: delete rows and their stored credentials from the
    `onRemoved` / `onDisabled` listeners `AgentAccessService` already offers.
- **Tests:** no service spec exists; add `api/src/slices/integration/domain/integration.service.spec.ts`. The
  check that fails before and passes after: with a connected row owned by a removed account,
  `resolveSecretsForRuntime(service)` does not include its value. Further: disabled and demoted owners likewise;
  a newer pending row of another account does not change what `resolveBrowserState(profile)` returns. Extend
  `integration.tool.spec.ts` for the role on the two tools.
- **Surfaces:** the four internal REST routes (rows 6-9 of the A8 inventory) and the integration assistant
  tools. Admin console: none (its routes were already Admin). App console, extension: none. Runtime: none (it
  receives fewer rows). Deploy recipes: none.
- **Data:** no migration; stale rows are filtered when read.
- **Breaking / rollout:** an installation whose working credential belongs to an account that was since
  demoted or disabled loses that integration until an Admin reconnects it. Worth one line in the release notes.
- **Open questions:** does "active" mean status `active` exactly, or "not disabled" (an invited account that
  has not signed in yet)? `liveAccount` means the second today. Recommended: keep `liveAccount`, since an
  account that never signed in cannot have connected anything.

---

## A11 — the browser's control address is returned to people and to the model (FR-028)

- **Status on current main:** open.
  - `api/src/slices/browser/browser.tool.ts:62-69` (`open`) and `118-128` (`reset`) return the gateway's whole
    answer, `cdpUrl` included, into the conversation; the description at line 50 even mentions it.
  - `api/src/slices/browser/browser.controller.ts:57-66` (`open`) and `91-99` (`reset`) return
    `BrowserSessionConnectionDto` to the console.
  - `api/src/slices/browser/dtos/sessionResponse.dto.ts:27-43` documents the field as "never expose to UI" and
    exposes it. The address carries the pool's shared token
    (`api/src/slices/browser/data/browserless.client.ts:99-133`).
- **Who legitimately needs it:** only the agent's runtime, and only from `POST browser/internal/sessions`:
  `browser_login` holds the page open over that address
  (runtime `src/slices/agent/tool/data/repositories/browser/browserLogin.repository.ts:60-103, 154`) and the
  cookie harvest connects to it (`cookieHarvest.ts:68-72`). No person, no console page and no model needs it;
  no hand-written console code reads it (searched outside generated files).
- **How the API tells the runtime from a person:** by the door and the credential, not by a flag. The internal
  route is reached with the agent's own service token (A8); the console routes with a person's session; the
  tools with a person behind an acting token. The control address goes out through the first door only.
- **Fix:**
  - A response type without the address (`{ session, vncUrl }`, for example `BrowserSessionViewDto`) for the
    two console routes and the two tools; `BrowserSessionConnectionDto` stays for the internal route alone.
  - Tool descriptions lose the mention; regenerate swagger and both SDKs.
  - Add the browser tools to `api/src/slices/mcp/tool-secrets.spec.ts`, with the pool token as the planted
    value, so a later change cannot put it back.
  - After release, rotate `BROWSER_POOL_TOKEN`: it has been returned to consoles and into transcripts, so treat
    it as disclosed. The release notes should say so.
- **Tests:** `api/src/slices/browser/browser.tool.spec.ts` — line 19 stubs `resetSession` with a control
  address and the spec asserts it in the result; turn that around. The check that fails before and passes
  after: the result of `open` and of `reset`, serialised, contains neither `cdpUrl` nor the planted pool token.
  Add `browser.controller.spec.ts` with the same assertion for the two routes.
  `data/browser.gateway.spec.ts:167-169` keeps asserting the address at the gateway, which is right.
- **Surfaces:** REST (`POST browser/sessions`, `POST browser/sessions/:id/reset`), assistant tools (`open`,
  `reset`). Admin and app consoles: regenerated SDK only. Extension: none. Runtime: none (the internal route is
  unchanged). Deploy recipes: token rotation is an operator step.
- **Data:** no. Past transcripts that already hold an address are not rewritten; the rotation is what makes
  them harmless.
- **Breaking / rollout:** none for supported clients. Rotation needs the pool and the API restarted together.
- **Open questions:** the pool's ingress in `k8s/deploy/50-browser-pool.yaml` routes `/live`, `/vnc` and
  `/websockify` to the auth proxy (lines 165-185) and then everything else, path `/`, to the pool's control
  port 3000 on the same public host (lines 188-194). The shared token is then the only thing in front of the
  control port. Should that catch-all rule be removed in this change? Recommended: yes — the API and the
  runtimes reach the pool inside the cluster, and nothing in the repository needs the public route.

---

## A10 — one view link shows every session of the pool (FR-029)

- **Status on current main:** open.

### How the pool serves the view

- `k8s/browser-pool-image/start.sh:20-39` starts **one** virtual display (`Xvfb :99`, 1280x800), **one**
  `x11vnc` on it (`-shared -forever -nopw`, input enabled, not view-only), one websockify on 6080, the
  auth proxy on 7900, and the browser pool itself. Every browser the pool launches draws on that one display.
- `k8s/browser-pool-image/auth-proxy.mjs`: `/live` (94-109) verifies an HS256 token signed by the API
  (`scope: 'browser:vnc'`, expiry) and compares its `sid` with the `id` parameter **only when the parameter is
  present** (line 98); the WebSocket upgrade (130-164) verifies the token alone (line 137) and bridges everyone
  to the same local websockify (line 144). Nothing maps a session to a window, and a bridged socket is not
  closed when the token expires. The file's own header (10-14) and the image README ("Tenancy") say as much.
- API side: `browserless.client.ts:143-154` signs `{ sub, sid, scope, typ }` for 15 minutes;
  `browser.gateway.ts:170-174` (`mintVncUrl`) mints one for any owned session row, whether or not that session
  has a browser on the display; `data/browser-warmer.service.ts` holds each session's page open in memory.

So the link is checked for *who* but the picture is *everybody's*, and so is the keyboard.

- **Where:** `start.sh:20-39` (one display), `auth-proxy.mjs:98, 137, 144`, `browser.gateway.ts:170-174`.

### The real fix is large — say so in the plan

One display per session means: a display and a VNC server started and stopped per session inside the pod, the
proxy routing each link to its session's display, the API assigning a display and passing it to the launch,
cleanup when a session ends or the pod restarts, a rebuilt and republished image, and a check on a real pool.
Whether the pool software honours a display chosen per launch was not verified in this pass (nothing was run).
This is an image redesign of its own, not a line in this hardening work. It should be a separate ticket with
its own acceptance.

### Interim rule that satisfies FR-029 for the common case

**One session on the display at a time, and the link belongs to that session.**

- **API — an exclusive lease.** `openSession` / `resetSession` take the display for one session; while a lease
  or any unexpired view link exists, a request for a *different* session is refused with a sentence that says
  when to try again. `mintVncUrl` mints only for the session that holds the lease. Persist the lease (a nullable
  column on `BrowserSession`, for example `viewUntil`) so it survives an API restart. Shorten the link to five
  minutes; the console asks again while the page is open.
- **Proxy — three small changes** in `auth-proxy.mjs`: require `id` on `/live` and carry `sid` into the
  upgrade check; close the bridged socket when the token expires; refuse a second concurrent viewer for a
  different `sid`. Optionally let the API tell the proxy which `sid` is current, so a handover is immediate.
- **Docs.** `k8s/browser-pool-image/README.md` and `api/src/slices/browser/README.md` stop calling the link
  session-scoped until it is.

Limits, stated plainly:

- one interactive browser session per pool pod at a time; a second person waits. For an installation where
  logins are occasional that is the common case; for a busy one it is a queue;
- it still needs an image rebuild and publish (the proxy lines), though a small one;
- it relies on a single pool pod and a single API process, which is how the recipes deploy today;
- a runtime that reaches the pool directly over the control address does not pass through the lease — which is
  one more reason for A11 and A8 to land first;
- the Argo CD recipe set under `k8s/platform` ships no pool; this concerns `k8s/deploy` and
  `api/docker-compose.yml`.

- **Tests:** API: `api/src/slices/browser/data/browser.gateway.spec.ts`. The check that fails before and passes
  after: with session A holding the display, `mintVncUrl` for session B (same or another person) is refused,
  and `openSession` for B is refused with the waiting message. Proxy: `k8s/browser-pool-image/verify-vnc.mjs`
  is the existing script; add a case for a token whose `sid` is not current, and for a socket that outlives its
  token. The proxy cases need a running image, so they belong to the image's own check, not to the API suite.
- **Surfaces:** REST (console and internal browser routes return the waiting refusal), assistant tools (`open`,
  `reset`, `view` relay the same sentence). Admin and app consoles: show the refusal; no new page. Extension:
  none. Runtime: `browser_login` must relay the waiting message and not retry in a loop. Deploy recipes: new
  image tag in `k8s/deploy/50-browser-pool.yaml` (it uses `latest` today — pin it) and in `api/docker-compose.yml`.
- **Data:** yes — one nullable column on `BrowserSession` for the lease.
- **Breaking / rollout:** two people can no longer log in through the pool at the same moment. The API and the
  image must go out together; an old image with a new API still has the lease but not the proxy checks.
- **Open questions:**
  1. Is "one at a time" acceptable as the shipped state of FR-029 for this release, with per-session displays
     as a follow-up ticket? The spec's wording ("shows that session and no other") is met by the lease for
     sessions opened through the API; it is not met by construction.
  2. The image is built and published by the manual workflow `.github/workflows/ops-build-browser-pool.yaml`
     (tag `latest`, optional restart of the StatefulSet). An installation that builds its own pool image has to
     rebuild too: the release notes must say that the API change and the image change belong together.
  3. The pool pod holds the API's signing secret to verify links. A separate, pool-only signing key would be
     cleaner; in scope here or with the follow-up?

---

## Twin slices: files in each console

Required by FR-057. For every finding above the "Surfaces" line says which console changes; this is the list
to grep when checking the twin.

**`share`**

- admin (owner's link panel only, no visitor page): `components/share/menu/Sub.vue`,
  `composables/useShareLink.ts`, `data/{index,share.gateway,share.mapper}.ts`,
  `domain/{index,share.gateway,share.service,share.types}.ts`, `stores/share.ts`, `utils/shareUrl.ts` (+ test),
  `plugins/di.ts`, `nuxt.config.ts`, `index.d.ts`.
- app (owner's panel and the visitor page): `components/share/page/{Info,Provider}.vue`,
  `components/share/panel/Provider.vue`, `composables/useShareVisitorId.ts`,
  `data/{index,share.gateway,share.mapper}.ts` (+ test),
  `domain/{index,share.gateway,share.service,share.types,shareOrigin}.ts` (+ test), `i18n/locales/{en,ru}.json`,
  `layouts/blank.vue`, `pages/share.vue`, `stores/share.ts`, `utils/shareInfo.ts` (+ test), `plugins/di.ts`,
  `nuxt.config.ts`, `index.d.ts`.
- A39 changes app only (`useShareVisitorId.ts`, `page/Provider.vue`); admin has no visitor identity.

**`bridle`**

- admin: `assets/chat-md.css`, `components/bridle/{AttachmentChip,Avatar,Bubble,DebugPanel,DelegationStep,
  DropZone,Input,Markdown,Message,ProposalCard,Provider,Sources,Thinking,Toggles}.vue`,
  `components/bridle/queue/{Item,Provider}.vue`, `components/bridle/index.ts`, `composables/useQueueOrder.ts`,
  `stores/bridle.ts` (the socket lives here), `utils/{attachment,chatFlow,citations,citedSource,citedSourceFile,
  composerDraft,delivery,diffLines,draftLink,interim,markdown,newChat,offlineHint,ownChannel,proposalMerge,
  queue,storageKeys,visitorLimit}.ts`, `nuxt.config.ts`.
- app: `assets/chat-md.css`, `components/bridle/chat/{Alert,AttachmentChip,AttachmentList,Avatar,Bubble,
  DropZone,Empty,Input,LimitNotice,Message,NewChat,Placeholder,ProposalCard,Provider,Queue,QueueItem,Sources,
  Thinking}.vue`, `composables/{useLimitCountdown,useQueueOrder}.ts`,
  `data/{bridle.gateway,bridle.mapper,index}.ts`, `data/socket.server.mjs`,
  `domain/{attachment.constants,bridle.gateway,bridle.service,bridle.types,index}.ts`,
  `i18n/locales/{en,ru}.json`, `stores/bridle.ts`, `utils/{alert,chatFlow,citations,composerDraft,delivery,
  draftLink,interim,limit,limitOffer,limitTime,markdown,newChat,noticeParams,proposalMerge,queue,storageKeys,
  toolNotice,transcriptMerge,transcriptTail,turnPhase}.ts`, `plugins/di.ts`, `nuxt.config.ts`, `index.d.ts`.
- A39 changes app (`data/bridle.gateway.ts`, `stores/bridle.ts`, `utils/storageKeys.ts`); admin sends no share
  headers. A33 changes neither (both only receive the event). A6 and A30 change neither.

**`chat`**

- admin: `components/chat/detail/{MetaCard,NavMap,Provider,SummaryCard}.vue`,
  `components/chat/list/{DayHeading,Provider}.vue`, `components/chat/message/{Bubble,Steps,ToolEvents}.vue`,
  `composables/{useChatFeedback,useChatTranscript}.ts`, `data/{chat.gateway,chat.mapper,index}.ts`,
  `domain/{chat.gateway,chat.service,chat.types,index}.ts`, `pages/chats/{index,[id]}.vue`,
  `plugins/{di,menu}.ts`, `stores/chat.ts`, `utils/{chatList,transcript}.ts`.
- app: `components/chat/history/{Conversation,List,NavMap,Overview,Provider,Row}.vue`,
  `components/chat/message/Bubble.vue`, `data/*`, `domain/*`, `i18n/locales/{en,ru}.json`,
  `pages/chats/{index,[id]}.vue`, `plugins/di.ts`, `stores/chat.ts`, `utils/{historyGroups,transcript}.ts`.
- No finding here changes either `chat` slice. `admin/slices/chat/utils/chatList.ts` displays the share
  channel; after A39 that is a name and no longer a proof.

---

## Shared helpers

1. **"A console session that manages this agent"** — `ConsoleReachService.manages` with `consoleSessionOf`.
   Used by A6 (transcript and attachments) and A30 (counts). Worth one small private method on the bridle
   controller so the three call sites read the same.
2. **Agent service guard** — verifies the agent's own token and puts the agent on the request; one function
   shared by the REST guard and the `/ws/agent` handshake. Used by every A8 surface, and it is what makes the
   A11 "which door" answer true. Builds on `callerAgentId` (`api/src/slices/mcp/tooling.ts:49-54`) and the
   self-scope pattern in `agent.controller.ts:512-565`.
3. **Person proven by an acting token on a runtime route** — a thin wrapper over
   `ActingPartyService.resolve`, used by the browser and OAuth internal routes (A8).
4. **Personal secret name rule** — `personalSecretRefusal`, on top of `parseMcpOauthSecretKey`; six call sites
   (A23). Shares the `SUBJECT_NOT_YOURS` sentence with the connect flow.
5. **Usable owner of an integration row** — `liveAccount` + `hasAtLeastRole(..., Admin)`; four call sites
   (A34), same lines as `integration.extension.controller.ts:113-119`, which should then call the helper too.
6. **SDK regeneration** — A30 and A11 change response shapes; one regeneration of swagger and both console
   SDKs covers both if they land together.
7. **`tool-secrets.spec.ts`** — the place to pin "this tool never returns that value" (A11).

## Suggested order

1. **A33, A30, A6** — bridle, API only, small, independent, each with a one-line failing check. A6 and A30
   share helper 1.
2. **A34, A23** — API only, independent of everything else.
3. **A11** — API only; regenerate the SDKs once together with A30. Token rotation in the release notes.
4. **A39** — migration, API, app console. Ship the API so that an old app build still works, then the app.
5. **A8 release A** (accept and prefer) → **runtime release** → wait for the warning to go silent →
   **A8 release B** (require). Releases A and the runtime can go in either order.
6. **A10 interim** (lease + proxy lines + image rebuild) alongside 5; it is the only item that needs an image
   publish. **A10 per-session displays**: a separate ticket.

Items 1-3 can be one API release. A39 and A8 release A can share the next. Release B stands alone.

## Risks

- **A8 lock-out.** Release B stops every runtime older than the one that sends the token, including forks and
  pinned images. The warning in release A is the only early signal; it must name agents, and somebody must
  read it before B ships.
- **A8 person key.** Browser sessions and OAuth bundles are keyed today by the chat sender id, which is not
  always the user id. The check must accept either form for the proven person, or existing profiles are
  orphaned and people are asked to log in again.
- **A8 is bounded by the token it relies on.** The administrative agent's token carries Owner, and no agent
  token can be revoked. Requiring the token closes "the key names anyone"; it does not close what one
  over-powered token can do. That is another finding and should not ship after release B.
- **A39 legacy window.** Until a pre-change visitor returns, or the cutoff passes, their conversation is as
  exposed as today. A cached old app build cannot store a replacement proof. Both are inherent to keeping old
  conversations.
- **A33 depends on the recorded channel.** If the proposal was attributed to the wrong conversation, the
  update now goes only there. The attribution is a separate lead.
- **The pool's control port is routed on the public host** (`k8s/deploy/50-browser-pool.yaml:188-194`), behind
  the shared token alone. Outside the nine findings as written, but it decides how much A11's rotation is worth.
- **A10 interim is a queue.** One browser session at a time per pool; and its proxy half is unverified until an
  image is built and run. The pool's behaviour was read, not exercised.
- **A11 rotation.** Until `BROWSER_POOL_TOKEN` is rotated, addresses already returned stay usable.
- **A34 may switch an integration off** where the only connected row belongs to a demoted or disabled account.
- **Runtime source was read at `origin/main` of 2026-12-02.** Anything merged to the runtime after that is not
  reflected; re-check the five calling files before writing the runtime tasks.
