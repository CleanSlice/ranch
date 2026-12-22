# Research: stored content and the assistant (A3, A9, A4, A5, A13, A14, A18)

Scope: Story 3 (FR-007..FR-009) and Story 4 (FR-010..FR-014) of
`specs/050-close-audit-findings/spec.md`, with FR-054..FR-057 applied to each.

Method: reading the source of this worktree only. Nothing was run: no build, no
test, no request. Every status below is what the code says, not what a run
showed. Line numbers are those of this worktree on the day of writing and will
move.

Status in one line: all seven findings are open on current main. A13 is the
only one partly closed (REST and chat already read an agent's token as a plain
agent; the tool layer does not).

---

## A3 — Stored knowledge source is served under its own type and previewed without isolation (FR-007, FR-008)

- **Status on current main**: open.
  `api/src/slices/reins/source/source.controller.ts:165-200` sends the stored
  type as it is (`:180`) with `inline` by default (`:181-184`) and sets neither
  `X-Content-Type-Options` nor a content security policy.
- **Where**:
  - `api/src/slices/reins/source/source.controller.ts:165-200` `content()`; the
    local `contentDisposition` helper at `:78`.
  - `api/src/slices/reins/source/data/source.gateway.ts:521-557` `readContent`:
    a file source answers `source.mimeType ?? object.contentType ??
    'application/octet-stream'` (`:544-545`).
  - The type is whatever the uploader's browser said:
    `source.controller.ts:253-258` (`add`) and `:279+` (`addFiles`) store
    `file.mimetype`.
  - `admin/slices/reins/components/knowledge/sources/PreviewSheet.vue`:
    `kindFor` `:35-49` puts `application/pdf`, `text/html` and every `image/*`
    in the `frame` kind; the `<iframe :src="preview.url">` at `:140-145` has no
    `sandbox`; `openInNewTab` `:107-113` opens the blob for any type.
  - `admin/slices/reins/stores/knowledge.ts:161-179` `previewSource` turns the
    response into an object URL. An object URL keeps the content type and
    nothing else: the response headers do not travel with it, so the API fix
    alone does not isolate the preview.
- **Fix**:
  1. API: answer through the shared rule (see Shared helpers). A type on the
     safe list is sent as itself and may be `inline`; anything else is sent as
     `application/octet-stream` with `attachment`. Always
     `X-Content-Type-Options: nosniff`,
     `Content-Security-Policy: sandbox; default-src 'none'`,
     `Cache-Control: private, no-store`. The query's `disposition=inline` is
     honoured only for a safe type. The model already exists and is correct:
     `api/src/slices/bridle/bridle.controller.ts:881-929` (cited source), with
     `INLINE_SAFE_TYPES` `:145-154` and `contentTypeForBrowser`
     (`api/src/slices/bridle/domain/sourceAccess.service.ts:33-40`).
  2. Console: in `PreviewSheet.vue` frame only PDF, with a `sandbox` attribute
     on the iframe; draw the four raster image types with `<img>`; show HTML,
     SVG and XML as text in the existing `<pre>` branch or offer the download;
     keep "Open in new tab" only for the safe kinds. Decide the kind from the
     same explicit list as the API, not from a prefix test.
  3. Optional, cheap: at upload, store the type the server derives from the
     file name when the browser's type is not on the list, so the row stops
     carrying a type nobody checked. Not required for the requirement once (1)
     is in.
- **Tests**:
  - New `api/src/slices/reins/source/source.content.spec.ts`: a file source
    whose stored type is `text/html` (and one with `image/svg+xml`) is answered
    as `application/octet-stream`, `attachment`, with `nosniff`; a PDF stays
    `application/pdf` inline. Fails today on the first assertion.
  - New `admin/slices/reins/utils/previewKind.test.ts` after moving `kindFor`
    out of the component into a util (the admin slice has no component tests;
    its tests are `utils/*.test.ts`): `text/html` and `image/svg+xml` are not
    `frame`.
- **Surfaces**: REST `GET knowledges/:knowledgeId/sources/:sourceId/content`;
  admin console preview sheet. No assistant tool sends these bytes to a
  browser. `app/` has no `reins` slice (it is not one of the seven twins), so
  there is no twin to change; say so in the PR. No extension or deploy change.
- **Data**: no.
- **Breaking / rollout**: an HTML or SVG source no longer renders in the
  preview sheet; it shows as text or downloads. A link somebody kept with
  `?disposition=inline` for such a file now downloads.
- **Open questions**: none that block. Whether plain `text/html` sources
  deserve a rendered preview at all is a product choice; the safe answer is
  "as text".

---

## A9 — Attachment route serves any object under the prefix with the object's own type (FR-007, FR-009)

- **Status on current main**: open.
- **Where**:
  - `api/src/slices/bridle/bridle.controller.ts:823-852` `downloadAttachment`:
    `Content-Type: stored.mimeType` (`:842`), `inline` (`:846-849`),
    `Cache-Control: private, max-age=3600`; no `nosniff`, no policy.
  - `api/src/slices/bridle/data/attachment.gateway.ts`: `fetch()` `:65-99`
    takes any string as the id and answers `stored.metadata.mime ||
    stored.contentType || 'application/octet-stream'` (`:77-80`); `keyFor`
    `:102-104` builds `agents/<agentId>/data/attachments/<attachmentId>`.
  - What an upload leaves behind: `store()` `:37-63` generates the id with
    `randomUUID()` and writes object metadata `name`, `mime`, optional `owner`.
    `AttachmentService.upload`
    (`api/src/slices/bridle/domain/attachment.service.ts:75-111`) accepts only
    types in `ALLOWED_MIME_TYPES`
    (`api/src/slices/bridle/domain/attachment.constants.ts:86-90`), which holds
    no HTML and no SVG.
  - What a workspace write leaves behind: only the origin marker and a type
    guessed from the path — `api/src/slices/agent/file/data/file.gateway.ts`
    `putObject` `:495-512`, `putObjectRaw` `:967-993`. No `mime` metadata.
    Nothing under `api/src/slices/agent` reserves `data/attachments/`.
  - `api/src/slices/agent/file/domain/transcriptReader.service.ts:137-160`
    `sanitizeAttachments` keeps any string as an attachment id.
  - Consoles: `admin/slices/bridle/components/bridle/Message.vue:161-171` — the
    file chip is `<a :href target="_blank">` with no `download`;
    `admin/slices/bridle/stores/bridle.ts:2675-2721` `_hydrateAttachments`
    (object URL at `:2702`).
    `app/slices/bridle/components/bridle/chat/AttachmentList.vue` — the image
    link `:104-116` opens the blob in a tab whatever the blob's type is; the
    file chip has `:download` (`:142`).
- **Fix**:
  1. `BridleAttachmentGateway.fetch`: answer `null` (the route then says 404)
     unless the id is a UUID and the object carries `mime` metadata whose value
     is in `ALLOWED_MIME_TYPES`. Return that recorded value and never fall back
     to the object's own content type. Doing it in the gateway covers the three
     other readers too: `api/src/slices/agent/file/file.tool.ts:461, 567` and
     `api/src/slices/bridle/attachment.tool.ts:156`.
  2. `downloadAttachment`: answer through the shared rule (raster images, PDF
     and plain text inline; the rest as a download) with the same three
     headers, and `private, no-store` in place of the hour of caching.
  3. Reserve the prefix: refuse `data/attachments/` in workspace writes,
     uploads and imports through the API (`S3FileGateway.putObject` /
     `putObjectRaw` and the archive import in
     `api/src/slices/agent/file/domain/workspaceArchive.service.ts`), so that
     the only API path that creates an object there is the upload.
  4. `sanitizeAttachments`: drop an attachment whose id is not a UUID.
  5. Consoles (twin slice `bridle`, both must change): admin `Message.vue` chip
     gets `download`; app `AttachmentList.vue` links and draws an image only
     for the four raster types and treats anything else as a file chip.
- **Tests**:
  - Extend `api/src/slices/bridle/data/attachment.gateway.spec.ts`: an object
    under the prefix without `mime` metadata, one with a type outside the
    list, and one with a non-UUID id all answer `null`. The first fails today.
  - Extend `api/src/slices/bridle/bridle.controller.spec.ts`: the route sets
    `nosniff` and sends a type outside the inline list as a download.
  - Extend `api/src/slices/agent/file/domain/transcriptReader.service.spec.ts`:
    a non-UUID attachment id is dropped.
- **Surfaces**: REST `GET api/agent/:agentId/attachment/:attachmentId`;
  assistant tools `query_attachment` and the two file tools that read an
  attachment; admin and app chat. The extension uploads but does not render
  stored attachments (not re-verified line by line). No deploy change.
- **Data**: no migration. Objects under the prefix that no upload created stop
  being served.
- **Breaking / rollout**: an attachment that lost its metadata — an agent
  exported and imported again is the likely case, because the import writes
  through the workspace path — shows as "no longer available". Step 3 makes
  that explicit: decide whether the import should restore attachments through
  the upload path instead of dropping them.
- **Open questions**:
  1. Is "UUID id + `mime` metadata on the list" enough proof of "created by an
     upload"? The agent's pod holds bucket credentials and can write metadata
     itself. If that is in scope, the proof has to live where the pod cannot
     write: a database row per attachment (schema change) or a marker signed by
     the API.
  2. Export → import of an agent: keep attachments (re-upload path) or accept
     the loss.

---

## A4 — Routes that reach the assistant indirectly read live settings (FR-010)

- **Status on current main**: open. The mechanism exists and is sound; what
  decides the scope is the shape of the request.
- **How the mechanism works**:
  - `api/src/slices/setting/domain/settingScope.ts` keeps the scope in
    `AsyncLocalStorage`. Three states: approved (`withApprovedSettings` `:68`),
    live (`withLiveSettings` `:73`), undeclared. `approvedSettingsFor`
    `:103-110` answers approved for undeclared work, so forgetting to declare
    is safe; only an explicit "live" reads live values.
  - `api/src/slices/agent/assistantBuild/assistantSetting.interceptor.ts:47-72`
    declares the scope for every HTTP request: approved when `namesAgent`
    (`:80-90`) finds the assistant's id in the bearer's subject, the path
    parameters, the query or the body; live otherwise.
  - `api/src/slices/agent/assistantBuild/domain/assistantSetting.service.ts`:
    the approved groups are `integrations`, `infrastructure`, `knowledge`,
    `agent_defaults`, `a2a` (`:43-49`). There is no copied snapshot: a
    non-Owner write pins the previous value in `AssistantSettingPin`
    (`onWrite` `:220+`), `overrides()` `:184-190` reads the pins, and the Owner
    accepts with `applyExact` (`:287`).
  - Declared callers today: `servingAssistant` in
    `api/src/slices/agent/agent/domain/agentDeploy.service.ts:58, 112, 176, 245`
    and `api/src/slices/workflow/domain/workflow.service.ts:39, 74`.
    `servingAgentId(agentId, fn)` (`settingScope.ts:191-197`) is exactly the
    helper this finding needs and has no production caller.
- **Where** (handlers that learn the agent from another record, so the
  interceptor sees no agent id and declares "live"):
  - `api/src/slices/mcpServer/oauth/domain/mcpOauth.service.ts:334-426`
    `handleCallback`: the agent comes from the stored state; it reads the
    callback address (`:378`) and writes the agent's secret (`:400-404`). The
    route is public and carries no bearer.
  - `api/src/slices/paddock/evaluation/domain/evaluation.service.ts`: `rerun`
    `:221-280` and the background run it starts (`:411-506`, which inherits the
    request's scope), `getReport` `:309-323`, `getTrace` `:325-332`. Routes in
    `evaluation.controller.ts` (`:139`, `:176`, `:201`), tools in
    `evaluation.tool.ts`.
  - `api/src/slices/paddock/evaluation/data/paddockReport.gateway.ts:173-203`:
    a private `connect()` reads `integrations.*`; its methods take an
    evaluation id only.
  - Chat by conversation id: `api/src/slices/chat/chat.controller.ts`
    `messages` `:237-257`, `summarize` `:312`, `export` `:389-426`, `syncChats`
    `:294-302` (walks every agent when none is named);
    `api/src/slices/chat/myChat.controller.ts` `messages` `:187-198`,
    `syncMine` `:234-240`, `export` `:324-358`; `chat.tool.ts:498`;
    `chatInsight.service.ts:1166`; `chatActivity.service.ts:214`;
    `chatSync.service.ts` `:69, :129, :162`. All read through
    `TranscriptReaderService` / `IFileGateway`.
- **Fix**: declare the scope where the agent is known, at the point the
  settings are read, instead of adding cases to `namesAgent`:
  1. `api/src/slices/agent/file/data/file.gateway.ts:1275-1309`
     `S3FileGateway.connect()` takes the agent id (every public method already
     has it; 26 call sites in the file) and reads its settings inside
     `servingAgentId(agentId, …)`.
  2. Same for `api/src/slices/agent/secret/data/fileSecret.gateway.ts:132-166`,
     `awsSecret.gateway.ts`, `secret.gateway.ts:45-53` (`isAws`), and
     `api/src/slices/bridle/data/attachment.gateway.ts:106` `requireBucket`.
  3. `IPaddockReportGateway`: add the agent id to each method and wrap
     `connect()` the same way; the evaluation service has the row and passes
     `agentId`.
  4. `McpOauthService.handleCallback`: once the state is loaded, run the rest
     inside `servingAgentId(st.agentId, …)`, because it also reads a setting
     that is not behind a gateway.
  5. Keep the interceptor as the default for everything else.
- **Tests**: extend
  `api/src/slices/agent/assistantBuild/domain/assistantSettings.spec.ts`. The
  describe at `:910` ("a request made for the assistant reads the approved
  settings") has the `through()` helper; add cases for a request that names a
  conversation, an evaluation and an OAuth state belonging to the assistant and
  assert the approved value is the one read. Add a census case: every gateway
  that reads an approved group and has an agent id declares it. Fails today:
  those requests read the live value. The existing case at `:980-982` (an Owner
  request naming no agent reads live) must stay green.
- **Surfaces**: the REST routes and tools listed above. No console change. No
  deploy change. `docs/agent-tools.md` was not re-read for a statement about
  which settings a tool reads; check it before the PR.
- **Data**: no.
- **Breaking / rollout**: none for an installation whose settings have no
  pending pin. One behaviour change to accept deliberately: work for an
  ordinary agent that today runs undeclared (and therefore approved) will read
  live through these gateways, because `servingAgentId` declares "live" for a
  non-assistant. That is the intended reading of FR-010 ("decided by the agent
  the work is for") but it is a change.
- **Open questions**:
  1. Routes that address something the assistant is built from by its own id
     (template files under `templates/:id/files`, `POST /rancher/template`,
     knowledge routes) also run live. The audit's list does not name them.
     In scope of FR-010 or a follow-up?
  2. `browser/sessions/:id` addresses a session by id and writes through
     `IFileGateway`; fix 1 covers it, but nobody has listed it as a case.

---

## A5 — Promotion to assistant is a flag change plus an ordinary deploy (FR-011, FR-054)

- **Status on current main**: open.
- **Where**:
  - `api/src/slices/agent/agent/agent.controller.ts:750-772` `promoteAdmin`:
    sets the flag, redeploys the previous assistant, cancels the workflow and
    calls a bare `deploy(id)` — not the restart path, so the template and
    skills are not resynchronised first. `demoteAdmin` `:774-788`.
  - `api/src/slices/rancher/rancher.tool.ts:566-588` `set_agent_admin`: after
    `requireOwner` it calls `this.agents.setAdmin(id, enabled)` and nothing
    else — no redeploy of either agent, no `confirm`, nothing shown. The route
    and the tool already disagree, which is FR-054 on its own.
  - Created as the assistant in one step: `POST /agents` with `isAdmin`
    (`agent.controller.ts:617-635`), `POST /rancher/agent`
    (`api/src/slices/rancher/rancher.service.ts:179`), tool `create_agent`
    (`rancher.tool.ts:384-445`).
  - `api/src/slices/agent/agent/data/agent.gateway.ts:235` `setAdmin`.
  - `api/src/slices/agent/agent/domain/agentDeploy.service.ts:250-342`
    `deployServed`: issues the service token from the flag (`:312-315`).
  - `api/src/slices/workflow/data/argo-workflow.gateway.ts:101-104`
    `toRuntimeConfig` substitutes the service token into the stored credential
    of any tool server that holds the placeholder, not only the built-in rows
    (`INJECTED_MCP_IDS`,
    `api/src/slices/mcpServer/domain/mcpServer.seeder.ts:17`). The admin form
    advertises the placeholder
    (`admin/slices/mcpServer/components/mcpServer/item/Form.vue:231`).
  - `api/src/slices/agent/assistantBuild/domain/assistantBuild.service.ts:99-122`
    `ingredients()` describes the current assistant only (templates, skills,
    tool servers, model credential, knowledge). There is no "what would this
    candidate be built from", and workspace files, secret names and channels
    are not part of it.
  - `admin/slices/agent/agent/components/agent/overview/AdvancedCard.vue:58-94`
    `onAdminAction`: a generic confirm with fixed text. The app console has no
    promotion control.
- **Fix**:
  1. One domain method for promotion and one for demotion (in
     `AssistantBuildService` or a small `AssistantPromotionService` next to
     it), called by the route and by the tool, so both do the same thing.
  2. A read that answers what a candidate is built from: template and image,
     skills, tool servers with address and whether a credential is stored
     (never the credential), model credential by name, knowledge bases, secret
     names, channel, and the count of workspace files the agent wrote itself.
     It carries a version (a hash of the list). Generalise `ingredients()` to
     take an agent id so the same code describes the current assistant and a
     candidate.
  3. Promotion takes that version and refuses when the build changed since it
     was shown — the same exact-version pattern as `applyExact`
     (`assistantSetting.service.ts:287`). Then: flag, previous assistant
     redeployed as an ordinary agent, candidate restarted through the full
     restart path so what runs is what was shown.
  4. Tools: a read-only tool for the list (`effect: 'read'`, Owner audience)
     and `set_agent_admin` reworked to require the version with `confirm`,
     through the shared method. `docs/agent-tools.md` checklist applies.
  5. Substitute the service token only for the built-in tool servers when the
     agent is the assistant (see open question 2 for ordinary agents).
  6. Admin `AdvancedCard.vue`: replace the generic confirm with a dialog that
     shows the list and sends the version. English only (admin).
  7. Creation as the assistant: either refuse `isAdmin` at creation and require
     the two steps, or run the same acceptance on the template the agent is
     created from.
- **Tests**:
  - Extend `api/src/slices/mcp/assistantBuiltFrom.spec.ts` using
    `api/src/slices/agent/assistantBuild/domain/__fixtures__/ranchWorld.ts`
    (`world.assembled()`): promotion without a version is refused; with a stale
    version is refused; `set_agent_admin` and the route leave the same state
    (previous assistant redeployed, candidate restarted). The last one fails
    today because the tool only flips the flag.
  - Extend `api/src/slices/agent/assistantBuild/guards/assistantBuildRoutes.spec.ts`
    for the new read route and the changed promote body.
  - A unit case next to `argo-workflow.gateway.ts` for the narrowed
    substitution.
- **Surfaces**: REST `POST agents/:id/promote-admin`, `demote-admin`, the new
  read route, `POST /agents`, `POST /rancher/agent`; tools `set_agent_admin`,
  `create_agent`, the new read tool; admin console `AdvancedCard.vue`,
  `admin/slices/agent/agent/stores/agent.ts:412-423`,
  `data/agent.gateway.ts:176-183`, and the tool list at
  `admin/slices/setting/pages/settings/mcp.vue:40`. App console: nothing to
  change (no promotion control; say so in the PR). The admin SDK is
  regenerated from OpenAPI, not hand-written.
- **Data**: none required. Optional: record who accepted which version and
  when (one row); useful for the audit trail, not needed by FR-011.
- **Breaking / rollout**: an integration that calls `promote-admin` with an
  empty body gets a refusal that says to read the build first (FR-055). A tool
  server an Owner added with the token placeholder stops receiving the token.
- **Open questions**:
  1. Creation as the assistant from a template other than the built-in one:
     refuse, or accept with the same dialog?
  2. Token placeholder substitution for user-added tool servers: remove for
     every agent, or only for the assistant?
  3. Is an agent's own workspace (files it wrote before promotion) shown as a
     count, listed, or wiped on promotion?

---

## A13 — A token issued to the assistant keeps Owner standing after demotion, replacement or deletion (FR-012)

- **Status on current main**: partly fixed.
  - Already closed on REST: `api/src/slices/user/auth/guards/roles.guard.ts:42-50`
    `heldRoles` reads any `agent:` subject as role Agent whatever the token
    carries.
  - Already closed in chat for standing:
    `api/src/slices/bridle/domain/chatIdentity.ts:220-258` returns
    `isAdmin: false` for an agent token (`:247`).
  - Open at the assistant's tools: `api/src/slices/mcp/tooling.ts:154-159`
    `tokenLevel` reads the roles written into the token.
  - Open everywhere for deletion: no surface checks that the agent still
    exists.
- **Where**:
  - `api/src/slices/user/auth/domain/auth.service.ts:228-242`
    `issueAgentServiceToken`: roles Owner when the flag is set, 365 days, no id
    and no version.
  - `api/src/slices/mcp/tooling.ts`: `tokenLevel` `:154-159`; everything else
    derives from it — `callerLevel` `:180-185`, `callerIsOperator` `:188`,
    `callerIsOwner` `:193`, `isPlainAgentToken` `:247-251`, `audienceAllows`
    `:594-617`, `requireOperator` `:1197`, `requireOwner` `:1202`. One change
    point.
  - `api/src/slices/user/auth/domain/actingParty.service.ts:84-112`: an agent
    bearer that states a trusted party is believed (`:97`). A person's role is
    read from the database on each call (`:153-165`) — the pattern to copy.
  - `api/src/slices/mcp/services/handlers/mcp-tools.handler.ts:121-182`
    `callRequestFor` builds the per-call view; `:425-452` (list) and `:454-557`
    (call) are where a per-call read belongs.
  - `api/src/slices/user/auth/guards/jwtAuth.guard.ts` is stateless by design
    (comment `:28-30`).
  - Deletion: `api/src/slices/agent/agent/agent.controller.ts:910-932` removes
    the row, the pod and the files; nothing about the token.
  - Console text that promises more than the code does:
    `admin/slices/agent/agent/components/agent/overview/DangerCard.vue:57`
    ("revokes its service tokens"); also `workspace/Main.vue:343` and
    `RailItem.vue:50` in the same slice.
- **Fix**:
  1. `tokenLevel` returns nothing from the roles of an `agent:` subject. The
     tool handler reads the agent's row once per call (a new resolver token
     fetched through `moduleRef`, like `ACTING_PARTY_RESOLVER` and
     `ASSISTANT_BUILD_RESOLVER`) and notes the standing on the per-call view:
     current assistant → Owner level, any other agent → none, no row → the call
     is refused with a plain message. `ActingPartyService.resolve` trusts a
     stated trusted party only when that read says the bearer is the current
     assistant.
  2. `issueAgentServiceToken` stops writing Owner into the token; every agent
     token carries role Agent. Tokens already issued keep working because
     nothing reads the role any more.
  3. Deletion on REST and chat: an `agent:` bearer whose row is gone is
     refused. Two ways, pick one (open question 1): a row check for `agent:`
     subjects in a small guard after `JwtAuthGuard` and in
     `clientIdFromJwtPayload`'s callers; or a token version on the Agent row,
     written into the token and compared, bumped on deploy, demotion and
     deletion (this also retires the token of a redeployed agent).
  4. Fix the three console texts to say what happens.
- **Tests**:
  - `api/src/slices/mcp/effectiveCaller.spec.ts`: the cases at `:226-246` pin
    today's answer (standing from the token) and must be rewritten, not
    deleted: a token issued while the agent was the assistant, used after
    demotion, has no Owner standing; used after another agent was promoted, the
    same; used after deletion, the call is refused. The person-demotion case at
    `:301-319` is the template. Fixture
    `api/src/slices/user/auth/domain/__fixtures__/actingParty.ts:105-110`
    `agentBearer(id, isAdmin)`.
  - `api/src/slices/user/auth/guards/agentRoutes.spec.ts`: a deleted agent's
    token is refused on an Agent-role route.
  - `api/src/slices/bridle/domain/chatIdentity.spec.ts` if chat is in scope.
- **Surfaces**: every assistant tool (through `tooling.ts`); REST routes open
  to role Agent (`GET agents/:id/mcps`, `agent.controller.ts:512-548`, is the
  one found; `@AnyBearer` has no user); chat and activity sockets and the
  extension routes that accept a bearer through `clientIdFromJwtPayload`; admin
  console copy. No deploy recipe change.
- **Data**: none for the per-call read. A token version is one integer column
  on Agent with a default, no backfill.
- **Breaking / rollout**: none for a running assistant — its standing now comes
  from the row it already has. One extra indexed read per tool call. With a
  token version, every agent must be redeployed once after the release or its
  old token is refused; that needs a release note and probably a grace rule
  (accept a token with no version until the first deploy).
- **Open questions**:
  1. Per-call row read, or a token version (schema change, wider reach)?
  2. How far "deleted" must reach on chat surfaces, where a deleted agent's
     token is today still a chat identity with no standing.
  3. Should the 365-day life be shortened in the same change?

---

## A14 — The shared search pool returns passages of bases the agent is not attached to (FR-013)

- **Status on current main**: open.
- **How a query is routed**:
  `api/src/slices/reins/lightrag/data/lightragRouting.ts:25-48`. A base whose
  `migrationState` is `done` reads and writes its own instance (and is disabled
  rather than falling back when the instance is not ready). Any other base
  reads the shared pool; it writes to its own instance once that is ready.
- **What identifies a passage's source in the pool's answer**: only the
  chunk's `file_path`. The request to the pool names no base
  (`api/src/slices/reins/lightrag/data/lightragHttp.client.ts:309-394`). Text
  and URL sources are ingested with the Source row's id as that path
  (`api/src/slices/reins/source/data/source.gateway.ts:1511-1571`), so they
  resolve exactly; file uploads keep the file name (`:1578`), which is unique
  within a base only.
- **Where**:
  - `api/src/slices/reins/knowledge/domain/knowledge.service.ts:628-806`
    `retrieveContext`: passages are resolved against the asked base's rows
    (`:716-724`) but an unresolved one is kept with `sourceId: null`; the
    filter at `:727-735` runs only when the caller passed a document filter;
    `facts` built from relations (`:788-793`) are never filtered.
  - `api/src/slices/reins/knowledge/knowledge.tool.ts:121-266`
    `query_knowledge`: asks the pool once through the first pooled base
    (`:171-176`); logs an unresolved passage and shows it anyway (`:198-204`).
  - Same pool, a person's surface:
    `knowledge.service.ts:571-619` `query()` (the console's written answer,
    route `knowledge.controller.ts:231`), graph labels and graph
    (`knowledge.controller.ts:140, 157`), tool `list_knowledge_graph_labels`
    (`knowledgeAdmin.tool.ts:209`).
- **Fix**:
  1. In `retrieveContext`, for a base that is not `done`: keep a passage only
     when it resolves to a Source row of the asked base (reuse
     `resolveReference` `:132-146`), drop references the same way, and return
     no facts — a relation carries no source that can be checked.
  2. In `query_knowledge`: ask once per attached pooled base by its own id and
     merge, because after (1) a single question through the first base would
     silently lose the others.
  3. Ingest file uploads with the Source id as the path from now on, so new
     uploads resolve exactly. Existing ones keep their file name (residual,
     see Risks).
- **Tests**:
  - `api/src/slices/reins/knowledge/knowledge.isolation.spec.ts`: the pooled
    case at `:389-404` passes only because the source is named like the chunk.
    Add: the pool answers a chunk whose path belongs to no source of the asked
    base → the answer holds no passage and no fact. Fails today.
  - `api/src/slices/reins/knowledge/knowledge.tool.spec.ts` near `:370` pins
    that an unattributed passage stays visible. Change it deliberately, with
    the reason in the test name; do not delete it.
  - A tool case with two attached pooled bases: both are asked.
- **Surfaces**: tool `query_knowledge` (the finding). REST
  `POST knowledges/:id/query`, the graph routes and
  `list_knowledge_graph_labels` read the same pool for a person who manages
  bases. Admin copy that states bases are isolated (the knowledge provider
  component in `admin/slices/reins`, reported at lines 72-74 by the audit; not
  re-read) should match what is true after the fix. App console: no `reins`
  slice. Deploy: none.
- **Data**: no migration. Re-indexing an uploaded file would give it an exact
  path, but that is optional and costs model spend.
- **Breaking / rollout**: an agent on a pooled base gets fewer passages and no
  graph facts until the base finishes migrating to its own instance; one
  retrieval per attached pooled base instead of one in total.
- **Open questions**:
  1. Are the console's written answer and the graph routes in scope of FR-013
     ("a knowledge search … the asking agent")? A written answer from the pool
     cannot be filtered after the fact; the honest options are to build it from
     filtered passages or to refuse it for a pooled base.
  2. Is "thinner until migrated" acceptable, or should a pooled base be refused
     for the assistant altogether?

---

## A18 — A template id can nest under another template's id (FR-014)

- **Status on current main**: open.
- **Where a template id is accepted from outside** (one place):
  `api/src/slices/agent/templateInstall/data/manifest.gateway.ts:105-113` —
  the manifest's `metadata.id`, any non-empty string. Reached by
  `POST templates/install` and `/preview`
  (`templateInstall.controller.ts:136-177, 91-134`),
  `POST templates/install/from-git` and its preview (`:179+`), and tools
  `install_template_from_git` / `preview_template_install_from_git`
  (`templateInstall.tool.ts:143, 90`). Used unchanged in
  `templateInstall.service.ts`: `:169`, `:223`, `:271-285` (`createWithId`),
  `:301`, `:304-308`, `:510`.
- **Where the id is generated** (safe): `template.mapper.ts:55`
  (`template-<uuid>`) for `POST /templates` and `create_template`; the
  built-in constant (`rancher.service.ts:239`). The column is a free string.
- **Where a storage key is built from it** (every site):
  - `api/src/slices/agent/templateFile/data/templateFile.gateway.ts:192-194`
    `prefix()` — used by list, read `:68`, save `:122`, `uploadMany` `:139`,
    wipe `:164`.
  - `api/src/slices/agent/file/data/file.gateway.ts:571` `seedFromTemplate`,
    `:626` `resyncFromTemplate`.
  - `api/src/slices/agent/template/data/template.gateway.ts:198` `delete`
    (wipes `templates/<id>/`).
  - Through the gateway: `templateExport.service.ts:134, 178`;
    `rancher.tool.ts:789, 816, 865`; `rancher.service.ts:107-422`.
- **Why it matters**: the "built from" rule compares ids exactly
  (`assistantBuild.service.ts:143-153`, `tooling.ts:1043-1053`) while storage
  works by key prefix, so the two disagree for an id that contains a
  separator.
- **Fix**:
  1. One helper `assertTemplateId(id)` in the template slice's domain: a single
     plain name — letters, digits, dot, dash, underscore; starts with a letter
     or digit; at most 128 characters; no separator; not `.` or `..`.
  2. Call it in `ManifestGateway.validate` (a 400 that names the field, before
     anything is written — FR-055) and in every key builder above, so a bad id
     already in the table cannot build a key either.
  3. Second line of defence: `assertMayChange` and `isBuiltIntoAssistant`
     treat `<ingredient id>/…` as that ingredient.
- **Tests**:
  - New `api/src/slices/agent/templateInstall/data/manifest.gateway.spec.ts`
    (none exists): an id with a separator, with `..`, empty, or over the length
    is refused; a `template-<uuid>` id and a short slug pass. Fails today.
  - New `api/src/slices/agent/templateFile/data/templateFile.gateway.spec.ts`:
    `prefix()` refuses the same ids.
  - Extend `api/src/slices/agent/assistantBuild/guards/assistantBuildRoutes.spec.ts`
    (install case near `:785`): installing a template whose id nests under one
    the assistant is built from is refused.
- **Surfaces**: the four install routes and two install tools; template file
  routes and tools; export; deploy seeding. No console change beyond showing
  the refusal. No deploy recipe change.
- **Data**: no migration. Before shipping, list Template rows whose id fails
  the shape (a read-only query); with the key builders guarded, such a row
  could no longer be seeded from, exported or deleted until renamed.
- **Breaking / rollout**: a manifest whose id holds a separator stops
  installing. No shipped manifest with such an id was found in this worktree
  (a grep for manifests carrying `metadata.id` found none at all, so the shape
  of ids in manifests kept elsewhere is unverified).
- **Open questions**: the exact allowed shape (dots, upper case, length), and
  what to do with an existing row that fails it — rename by hand, or allow
  delete only.

---

## Shared helpers

**One rule for bytes sent to a browser.** Move the pieces that already exist
into one module both slices can import (for example
`api/src/slices/common/http/browserContent.ts`; `bridle` importing from `reins`
or the reverse would cross slice boundaries):

- `INLINE_SAFE_TYPES` — `api/src/slices/bridle/bridle.controller.ts:145-154`
  (PDF, PNG, JPEG, GIF, WebP, plain text, Markdown, CSV).
- `contentTypeForBrowser` —
  `api/src/slices/bridle/domain/sourceAccess.service.ts:33-40`.
- `sanitizeFilename` — `bridle.controller.ts:199`, and the second
  implementation `contentDisposition` at
  `api/src/slices/reins/source/source.controller.ts:78`.
- A single `sendStoredContent(res, { body, storedType, filename, wantInline })`
  that sets type, disposition, `nosniff`, the sandbox policy and
  `private, no-store`.

Routes that send stored or uploaded bytes, and where each stands:

| Route | File | Type sent | Disposition | nosniff / policy | Action |
|---|---|---|---|---|---|
| `GET knowledges/:knowledgeId/sources/:sourceId/content` | `reins/source/source.controller.ts:165-200` | stored, as is | query or inline | none | A3: shared rule |
| `GET api/agent/:agentId/attachment/:attachmentId` | `bridle/bridle.controller.ts:823-852` | metadata or object's own | inline | none | A9: shared rule |
| `GET api/agent/:agentId/message/:messageId/source/:n/content` | `bridle/bridle.controller.ts:881-929` | safe list, else octet-stream | inline only if safe | both | the model; move to the helper |
| `GET agents/:agentId/files/raw` (open link) | `agent/file/file.controller.ts:343-395`, `agent/file/domain/rawHeaders.ts` | text kinds as plain text; binary keeps its type unless active | inline for text, attachment for binary | both | already safe; a deny list where the others use an allow list — align when touched |
| `GET agents/:agentId/files/proposals/:proposalId/content`, `/diff` | `agent/file/fileProposal.controller.ts:102-151` | plain text; diff | none | none | add `nosniff` |
| `GET knowledges/:knowledgeId/sources/export` | `reins/source/source.controller.ts:129-161` | zip | attachment | none | add `nosniff` |
| `GET`/`POST agents/:agentId/files/export` | `agent/file/file.controller.ts:281-313, 397-402` | zip | attachment | none | add `nosniff` |
| `GET templates/:id/download` | `agent/templateInstall/templateExport.controller.ts:29-43` | zip | attachment | none | add `nosniff` |
| `GET chats/:id/export`, `GET me/chats/:id/export` | `chat/chat.controller.ts:389-426`, `chat/myChat.controller.ts:324-358` | json / markdown / csv | attachment | none | add `nosniff` |
| `GET integrations/extension/download` | `integration/integration.extension.controller.ts:146-159` | zip | attachment | none | not stored content; `nosniff` for uniformity |
| `GET mcp-servers/:serverId/oauth/callback` | `mcpServer/oauth/mcpOauth.controller.ts:85-135` | the API's own HTML page | — | both | not stored content; leave |

A census spec (the repository already has this style in
`api/src/slices/user/auth/guards/publicRoutes.spec.ts` and `routeRoles.spec.ts`)
can hold the table: every handler that takes the raw response is either on the
list of routes using the helper or on a short list with a reason.

Console components that preview or open stored content — the same explicit
list must decide in each:

- admin: `reins/components/knowledge/sources/PreviewSheet.vue` (A3);
  `bridle/components/bridle/Message.vue:161-171` and
  `bridle/stores/bridle.ts:2702` (A9);
  `bridle/utils/citedSourceFile.ts:71-75` `isInlineViewable` — today PDF, any
  `image/*` and any `text/*`, wider than the API's list; narrow it;
  `agent/file/stores/agentFile.ts:563-571` (opens the API's open link — safe
  by the API's headers).
- app: `bridle/components/bridle/chat/AttachmentList.vue` (A9);
  `bridle/stores/bridle.ts:228` `VIEWABLE_TYPES` and `openDocument` `:246-259`
  — any `image/*`; narrow to the four raster types.
- The list is a constant per console (a `bridle/utils` file with the same
  content in both, since consoles copy rather than share), with a test in each.

**One way to say which agent the work is for.**
`servingAgentId(agentId, fn)` (`api/src/slices/setting/domain/settingScope.ts:191-197`)
already exists and is unused; A4 is mostly calling it from the gateways that
read settings.

**One per-call read of the agent's standing.** A resolver token fetched through
`moduleRef`, in the style of `ACTING_PARTY_RESOLVER` and
`ASSISTANT_BUILD_RESOLVER`, noted on the per-call view in
`mcp-tools.handler.ts`. A13 needs it; A5's promotion re-check can use the same
read.

**One description of what an agent is built from.** `ingredients()` taking an
agent id serves A5 (the list shown before promotion) and keeps the existing
guard (`assertMayChange`) on the same definition.

**One id check.** `assertTemplateId` (A18). Other ids that become key segments
(agent id, knowledge id, attachment id) are generated UUIDs today; A9 adds the
UUID check for the attachment id. A general `assertKeySegment` is possible but
not required by FR-014.

## Suggested order

1. **A18** — one helper, no dependency, smallest diff, closes a path into the
   assistant's build that A5 relies on being closed.
2. **Shared content helper, then A3 and A9** — API first (it is the part that
   holds for every client), then the two consoles in one PR so the twin rule is
   visibly met.
3. **A13** — the per-call read. Do it before A5, because A5's "before the agent
   receives the Owner's standing" only means something once standing is read
   from the row.
4. **A5** — promotion method, read route and tool, admin dialog, narrowed token
   substitution.
5. **A4** — gateway signatures change in a file with 26 call sites; mechanical
   but wide, best alone in its PR with the census test.
6. **A14** — independent of the rest; needs the product answer on thinner
   results first.

## Risks

- **Nothing here was run.** Every "fails today" above is a reading of the
  code. The first task of each fix is to write the failing check and see it
  fail.
- **A9 proof of upload is metadata.** If the pod is in the threat model the
  metadata check is not enough, and the real fix is a stored record per
  attachment — a schema change the plan should size before committing to the
  small fix.
- **A9 and agent import.** Reserving the prefix turns "attachments survive an
  export and import by accident" into "they do not survive". Decide before
  shipping, not after a report.
- **A4 changes ordinary agents.** Declaring by agent id makes work for a
  non-assistant read live where it read approved by default. Correct by the
  requirement; a pending pin on an installation would make the difference
  visible on the day of the release.
- **A4 is wide.** `S3FileGateway.connect()` has 26 call sites; a missed one
  stays undeclared, which is the safe side (approved), but the census test must
  be what proves the list is complete.
- **A13 token version.** If chosen, every agent needs one redeploy after the
  release or a grace rule; without either, agents stop reaching the API.
- **A13 spec rewrite.** `effectiveCaller.spec.ts:226-246` pins the present
  behaviour. It must be rewritten to the new rule in the same commit; deleting
  it would lose the only place the claim-versus-row question is tested.
- **A14 residual.** File uploads already in the pool are identified by file
  name; two pooled bases holding files of the same name cannot be told apart
  without re-indexing. The fix narrows the defect to that case; it does not
  remove it until those bases migrate.
- **A14 pinned test.** `knowledge.tool.spec.ts` near `:370` asserts that an
  unattributed passage is shown. Changing it is the point; it should be changed
  with the reason written in the test.
- **A5 and the placeholder.** Narrowing the token substitution breaks any tool
  server an Owner configured with it. Needs a release note and a line in the
  admin form, which today advertises the placeholder.
- **Twin consoles.** A3 has no twin (`reins` is admin only); A9 and the
  viewable-type lists do. The app's strings go through `en.json` and
  `i18n:sync`; admin stays English.
- **Not re-read for this report**: `docs/agent-tools.md` for any statement
  about settings scope; the admin knowledge provider copy about isolation; the
  extension's handling of stored attachments. Each is named where it matters
  above.
