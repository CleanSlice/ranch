# Research: outside addresses (story 8, FR-030..FR-035)

Read-only fix planning for A15, A17, A24, A35, K6, K7 against the worktree at current `main`. Nothing was run. Paths are relative to the repository root; line numbers are today's.

Status in one line: all six are open. Two outbound paths already meet the rule and are the model for the rest: the archive link of `import_agent_files` (`api/src/slices/agent/file/file.tool.ts:748-779`) and the Slack webhook destination (`api/src/slices/agent/event/domain/notificationDestination.service.ts:153-170`).

## Inventory: every address the API calls because somebody supplied it

"Redirects" says what the request does today. "Check today" is what runs before the request.

| # | What | Request site | Who supplies the address | Redirects | Check today |
|---|---|---|---|---|---|
| 1 | Knowledge url source (page fetch at index and reindex) | `api/src/slices/reins/lightrag/data/lightragHttp.client.ts:224-243` (`fetchAsCleanText`), reached from `ingestUrl` `:191-222` and `source.gateway.ts:1526-1535` | Owner or Admin (`POST /knowledges/:id/sources`, `add_knowledge_source`); also every `<loc>` a sitemap listed (row 3) | followed (default) | none. `createSource.dto.ts:16-19` is `@IsString`; the tool is `z.string().url()` (`source.tool.ts:231-235`), any scheme |
| 2 | Sitemap document and nested sitemap indexes | `api/src/slices/reins/source/data/sitemap.fetcher.ts:87-102` (`fetchXml`), walked at `:44-81` | Owner or Admin (`POST …/sources/from-sitemap`, `add_knowledge_sources_from_sitemap`); nested addresses come from the remote document | followed | `@IsUrl({ require_protocol: true })` on the first address only (`addFromSitemap.dto.ts:6-7`); nested `<loc>` unchecked |
| 3 | Page addresses a sitemap lists | stored by `source.service.ts:550-591`, fetched later by row 1 | the remote sitemap | — | none; `urlPrefix` is a string prefix filter (`sitemap.fetcher.ts:76`) |
| 4 | Tool server registration (address is stored, handed to agent pods) | `mcpServer.controller.ts:90-95` and `:105-125`, `mcpServer.tool.ts:164-201` and `:234-302`, `templateInstall.service.ts:399-417` (from a manifest) | Owner or Admin; a template manifest | n/a (the API does not call it at save) | none: `createMcpServer.dto.ts:21-23` and `updateMcpServer.dto.ts:18` are `@IsString`; tools are `z.string()` |
| 5 | Tool server probe (handshake and tool list) | `mcpServer/data/mcpProbe.connector.ts:32-55` (MCP SDK transports; the SSE branch calls `fetch` at `:42`) | operator through `probe_mcp_server` (`mcpProbe.tool.ts:78-123`): a pasted url, or a stored row by id | SDK default (followed) | pasted url: http or https only (`mcpProbe.service.ts:210-223`), hostname and DNS check (`:60-73`). Stored row: `allowPrivate: true` skips the address check (`mcpProbe.tool.ts:99-104`) |
| 6 | Tool server sign-in discovery (metadata documents) | `mcpServer/oauth/data/oauthDiscovery.ts:131` (POST to the server address itself), `:200` (documents) | the tool server's address (row 4) and what its documents and its challenge header name | not followed (`redirect: 'manual'`, `:138`, `:202`) | `admitted()` `:218-228` on document addresses (`:107`, `:115`, `:171`): http or https, then same origin as the server **or** hostname+DNS public. The server address itself and the origin fallback (`:79-82`) are not checked |
| 7 | Sign-in endpoints the metadata announces: registration, token, revocation | `mcpServer/oauth/data/mcpOauth.client.ts:55`, `:104`, `:137` | the remote metadata document; revocation is read back from a stored bundle in the agent's secret store (`mcpOauth.service.ts:497-503`) | followed | none. `readAuthServerMetadata` (`oauthDiscovery.ts:178-196`) only checks two members are strings |
| 8 | Authorization endpoint (not called by the API: becomes the link sent to a person) | `mcpOauth.service.ts:311-325` | the remote metadata document | — | none (any scheme) |
| 9 | Peer card read: external | `agent/peer/domain/a2a.client.ts:62` from `peer.service.ts:572` and `:694` | Owner or Admin (`POST /agents/:id/peers…`, `import_external_agent`); a signed-in User from the chat (`import_my_peer_by_address`, `preview_agent_card_by_address`) | not followed (`:74`) | http or https (`peer.service.ts:851-872`), hostname (`a2a.client.ts:294-312`) and DNS (`:319-341`) at import and refresh |
| 10 | Peer card read: an agent of this Ranch | `a2a.client.ts:62` from `peer.service.ts:281` and `:694` | built from `infrastructure.api_public_url` → `PUBLIC_API_URL` → `integrations.ranch_api_url` → `http://localhost:3333` (`agentCard.service.ts:36-45`, `infraConfig.gateway.ts:156-174`): settings an Admin can write | not followed | none |
| 11 | Delegation to a peer (the interface address inside the stored card) | `a2a.client.ts:169` from `delegation.service.ts:239` | the remote card (external); the card read in row 10 (internal); a pasted card (`import_agent_from_card`, `connect_my_peer_from_card`) | not followed (`:184`) | external rows: hostname+DNS, no scheme test (`delegation.service.ts:225-238`, `peer.service.ts:636-638`). Internal rows: none |
| 12 | Template install from a repository | `agent/templateInstall/data/git.gateway.ts:23-57` (`git clone` child process) | Owner or Admin (`POST /templates/install/from-git[/preview]`, `install_template_from_git`, `preview_template_install_from_git`) | git's own default (follows on the first request) | string patterns only: `https://`, `http://`, `git@`, `ssh://` allowed; `file://` and shell characters refused (`:13-17`, `:59-79`). No address check |
| 13 | Template install from an uploaded archive | `templateInstall.controller.ts:114-177` | Owner or Admin | no network | entry names confined (`archive.gateway.ts:88-107`); manifest paths not (A17) |
| 14 | Agent files from an archive link | `agent/file/file.tool.ts:748-779`, `downloadPinned` `:979-1061` | whoever manages the agent, through `import_agent_files` | refused (`:1022-1027`) | **complete**: https only, no credentials in the address, every resolved address checked, the checked address pinned into the connection, size cap |
| 15 | Skill import | `skill/data/github.search.ts:248-279`, `:358-399` | operator (`POST /skills/import…`, `import_skill`, `import_skill_from_url`) | followed | the host is fixed in code (`api.github.com`, `raw.githubusercontent.com`); a pasted address is only parsed for owner/repo/path (`:494-530`). `repo` in `importSkill.dto.ts:15-16` is `@IsString` and is put into the path unvalidated |
| 16 | Failure notifications: Slack webhook | `agent/event/data/slackWebhook.notifier.ts:29` | Owner or Admin | followed | https, one fixed host, fixed path prefix at save (`notificationDestination.service.ts:153-170`) |
| 17 | Fixed outside hosts | `slackBot.notifier.ts:14,130`, `chatInsight.service.ts:1192`, `scenarioGenerator.gateway.ts:142`, `llmHealth.gateway.ts:64-127`, `githubTokenCheck.service.ts:61` | nobody: constants in code | followed | n/a |
| 18 | Page a pooled browser opens | `browser/data/browser-warmer.service.ts:92` (sent to the pool over CDP) | the person opening a browser session | n/a: the pool makes the request, not the API | none in the API. Out of scope here (audit lead 20, not confirmed) |

Not found: no webhook other than Slack, no image or avatar fetch by address, no file fetch by address other than row 14. Attachments, knowledge files and template files travel as uploads or through object storage.

## Addresses the API calls inside the installation

These are not outside addresses in the spec's terms (nobody types them into a form as a destination for content), but two of them are stored as outside-address rows and the rest are the candidates for the list FR-031 seeds.

| Service | Where the address comes from | A person can write it? | Scheme today |
|---|---|---|---|
| Search service, shared pool | `knowledge.url` setting, else `LIGHTRAG_URL` (`reins/config/data/knowledgeConfig.gateway.ts:21-44`); `infrastructure.lightrag_url` is a second, fallback key (`infraConfig.gateway.ts:51-56`) | yes, Admin (`knowledge` and `infrastructure` groups are not Owner-only, `setting/domain/ownerOnlySettings.ts:19-24`) | http |
| Search service, one instance per base | generated: `http://lightrag-kb-<id>.<namespace>.svc:9621` (`reins/instance/data/instance.manifest.ts:48-50`), stored on the knowledge row by the API | no | http |
| Workflow service | `infrastructure.argo_url` setting, else `ARGO_WORKFLOWS_URL`, else a cluster default (`infraConfig.gateway.ts:26-31`); called at `workflow/data/argo-workflow.gateway.ts:250-292` and `reins/instance/data/argoInstance.gateway.ts:80-81` | yes, Admin | http |
| Browser pool | env only: `BROWSER_POOL_INTERNAL_URL`, `BROWSER_POOL_WARM_URL` (`browser/data/browserless.client.ts:25-44`); WebSocket at `browser-warmer.service.ts:61` | no | ws |
| Built-in tool server (this API's own `/mcp/mcp`) | `RANCH_MCP_URL`, else `http://ranch-api.platform.svc.cluster.local/mcp/mcp` (`mcpServer/domain/mcpServer.seeder.ts:53-54`, `:85-86`); written into three built-in tool server rows; `ranch dev` passes `http://host.k3d.internal:3333/mcp/mcp` (`cli/src/utils/localEnv.ts:15`) | no through the product (PATCH drops `url` for a built-in, `mcpServer.controller.ts:108-119`); an operator may have edited the row in the database (`mcpServer.seeder.ts:100-105`) | http |
| Built-in documentation tool server | `CLEANSLICE_MCP_URL`, else a public https address (`mcpServer.seeder.ts:56`, `:91-93`) | no | https |
| Object storage | `integrations.s3_endpoint` setting (`aws/s3/s3.repository.ts:168-217`); blank means the cloud provider's own endpoint | yes, Admin | http for a bundled store, https for the cloud |
| Cluster API | kubeconfig or the in-cluster service account (`KubeConfig.loadFromDefault()`, three sites, see K6) | no | https |
| This API, as peers and pods reach it | `infrastructure.api_public_url` → `PUBLIC_API_URL` → `integrations.ranch_api_url` → `http://localhost:3333` (`infraConfig.gateway.ts:156-174`) | yes, Admin | https in the recipes (`k8s/deploy/30-api.yaml:71-72`); http in a local run and wherever the fallback is the in-cluster name |

What FR-031 must seed so nothing breaks: the host of the built-in tool server rows (they are stored tool server addresses over plain http on a cluster-internal name) and the host this API is reached on for peer cards when that host is private or plain http. The search, workflow, pool and storage addresses are not passed through the outside-address check at all, so they need no entry to keep working; seeding them is only useful if the finding about destination settings (the one that says an Admin-written setting decides where stored secrets are sent) is closed with the same list. That is another researcher's finding; the helper below is shaped so it can be reused there.

## A15 — knowledge url sources and sitemaps are fetched unchecked (FR-030)

- Status on current main: **open**. `fetchAsCleanText` passes the stored string to `fetch` with a timeout and a user agent, nothing else (`api/src/slices/reins/lightrag/data/lightragHttp.client.ts:224-233`); `fetchXml` does the same (`api/src/slices/reins/source/data/sitemap.fetcher.ts:87-102`). The image runs on Bun (`api/Dockerfile:31`, `:52`), whose `fetch` is not limited to web schemes.
- Where:
  - fetch: `lightragHttp.client.ts:224-243`; `sitemap.fetcher.ts:53` (first address), `:57-60` (nested), `:87-102`.
  - store: `source.service.ts:224-234` (`addUrl`), `:575-588` (`addFromSitemap` rows), `source.controller.ts:260-264`, `source.tool.ts:261-271`.
  - validation: `dtos/createSource.dto.ts:16-19`, `dtos/addFromSitemap.dto.ts:6-7`, `source.tool.ts:231-235` and `:302-305`.
- Fix:
  1. Give `LightragHttpClient` a second option beside `fetchImpl`: `outsideFetch` (`LightragHttpClientOptions`, `lightragHttp.client.ts:107-110`). `fetchAsCleanText` uses it; the search-service calls keep `fetchImpl`. Wire it in `lightrag.module.ts:20-38` from the shared helper (see Shared helpers). This covers rows that already exist and rows a sitemap supplied.
  2. `fetchSitemapUrls` already takes `fetchImpl` (`sitemap.fetcher.ts:31-40`): `SourceService.addFromSitemap` (`source.service.ts:557`) passes the shared helper's fetch. Each nested sitemap then passes the full check before it is requested. Page `<loc>` entries that fail the shape check (scheme, credentials, literal host) are skipped and counted, not stored: return `skipped` beside `added` and `discovered` so the person sees why fewer rows arrived.
  3. `SourceService.addUrl` runs the save-time check and throws `BadRequestException` with the helper's reason; `add_knowledge_source` returns it as `err(...)` the way the sitemap tool already does (`source.tool.ts:339-344`).
  4. Tighten `CreateSourceDto.url` to `@IsUrl({ protocols: ['https'], require_protocol: true })` for documentation only; the service check is the rule (the DTO cannot know the internal host list or the run mode).
  5. The refusal message stored in `indexError` must read as permanent: `classifyIndexFailure` treats `/fetch failed/i` and `/timed? ?out/i` as transient (`domain/indexFailure.ts:29-57`). Word the refusal without those phrases ("This address cannot be fetched: …") and add one case to `indexFailure.spec.ts`.
  6. Cap the body: `fetchAsCleanText` reads the whole answer with `res.text()`. The helper's `maxBytes` closes that while the function is open.
- Tests: extend `api/src/slices/reins/lightrag/data/lightragHttp.client.spec.ts` (it already builds the client with a recording `fetchImpl`, `:27-37`). The check that fails before and passes after: `ingestUrl` with a file address, a loopback address, the link-local metadata address and a public address answering 302 to a private one each reject, and the recording stub was never called for the refused target. New `api/src/slices/reins/source/data/sitemap.fetcher.spec.ts`: an index that lists a private or non-web nested address fails without a second request; a page list with one non-web entry returns the others and counts one skipped. `source.tool.spec.ts`: `add_knowledge_source` with a file address answers a tool error and stores nothing.
- Surfaces: REST `POST /knowledges/:knowledgeId/sources`, `POST …/sources/from-sitemap`, `POST …/sources/:sourceId/reindex`, the index routes; tools `add_knowledge_source`, `add_knowledge_sources_from_sitemap`, `reindex_knowledge_source`, `index_knowledge`; admin console Sources tab (shows the refusal text it receives; a `skipped` count is a new field in `AddFromSitemapResultDto`, so regenerate the SDK). App console: none. Deploy recipes: none.
- Data: no migration. Existing url rows stay; a refused row turns `failed` with the reason at its next index run. Its already indexed text stays in the index until the source is deleted.
- Breaking / rollout: plain-http pages and intranet pages can no longer be indexed or re-indexed. Sitemaps that list `http://` pages add fewer rows than before. Both belong in the release notes; an intranet host is allowed by naming it internal.
- Open questions: none beyond the shared ones.

## A24 — the address a peer card names is called whatever its scheme (FR-030)

- Status on current main: **open**. `A2aClient.sendMessage` and `fetchCard` hand the address to `fetch` (`api/src/slices/agent/peer/domain/a2a.client.ts:62`, `:169`). The only scheme test in the slice is on the pasted card address (`peer.service.ts:858-860`); the interface address inside a card is checked by hostname only, and `hostOf` returns an empty host for an address without one, which passes (`a2a.client.ts:297-311`, `:343-356`). Internal rows are dialled with no check (`delegation.service.ts:225`).
- Where: `a2a.client.ts:62`, `:169`, `:294-312`, `:319-341`; `delegation.service.ts:208`, `:225-239`; `peer.service.ts:264-290` (internal connect), `:563-568`, `:636-646`, `:680-694`.
- Fix:
  1. Put the rule where the request is made: `fetchCard` and `sendMessage` call the shared helper's fetch, for internal and external rows alike. The helper keeps `redirect: 'manual'`, so the existing "redirects are not followed" answers (`a2a.client.ts:83-91`, `:194-200`) stay as they are.
  2. `assertPublicPeerAddress` and `assertResolvesPublic` become thin wrappers over the helper (or are deleted and their six call sites moved: `delegation.service.ts:230-231`, `peer.service.ts:564-565`, `:637-638`, `:691-692`, `mcpProbe.service.ts:66-67`, `oauthDiscovery.ts:222-223`). The helper throws its own error type; the peer slice maps it to `PeerCardUnreachableError(…, 'invalid')` and `DelegationErrorCodes.AddressRefused` as today.
  3. Internal rows: do not dial an address a fetched document chose. In `DelegationService.run`, for `PeerOrigins.Internal` take the address from `AgentCardService.interfaceUrlFor(peer.peerAgentId)` (`agentCard.service.ts:36-39`) instead of the snapshot, then pass it through the same fetch. The hand-over token minted at `delegation.service.ts:212-224` then never leaves for an address a card named.
  4. Remove `A2A_ALLOW_PRIVATE_PEERS` (`a2a.client.ts:295`, `:320`, `docs/guides/a2a.md:35-37`). Today it lifts the whole address rule on any build. FR-032 replaces it: a run from source may call the developer's own machine; anything else private is an internal host the Owner names.
  5. The DNS refusal must stop naming the resolved address (`a2a.client.ts:334-337` puts it in the message a User can read through `import_my_peer_by_address`). The helper's message names the host and the reason, never what it resolved to.
- Tests: extend `api/src/slices/agent/peer/domain/a2a.client.spec.ts` (guard cases at `:545-600`). The check that fails before and passes after: `sendMessage` with a file address, and with a data address, throws before the stubbed global `fetch` is called. `peer.service.spec.ts`: an imported card whose interface is not a web address is refused at import and at refresh with `PeerErrorCodes.UrlInvalid`. `delegation.service.spec.ts`: an internal row whose snapshot names another address is dialled at the address built from this API's own base.
- Surfaces: REST `POST /agents/:agentId/peers`, `…/peers/preview`, `…/peers/:peerId/refresh` and the import routes of `peer.controller.ts`; tools `import_external_agent`, `import_agent_from_card`, `preview_agent_card`, `refresh_agent_peer`, `connect_agent_peer` (`peerAdmin.tool.ts`), `preview_agent_card_by_address`, `import_my_peer_by_address`, `connect_my_peer_from_card`, `connect_my_peer` (`peerSelf.tool.ts`), `ask_agent`; admin console A2A tab and the chat in both consoles show the refusal text as received. Twin slices: `agent` and `chat` exist in both consoles; nothing in either builds or checks a peer address, so no console change is expected (grep `peers` in both trees to confirm in the PR). Deploy recipes: none.
- Data: no migration. Stored external rows whose card or interface address is plain http, private or not a web address are refused at the next refresh or delegation with `AddressRefused`.
- Breaking / rollout: external peers over plain http stop working. Local development: internal peers are dialled at `http://localhost:3333` or `http://host.k3d.internal:3333` (`cli/src/utils/localEnv.ts:56-71`); both resolve to the developer's machine and stay allowed in a run from source. A released build whose public address is plain http or private (the fallback to `integrations.ranch_api_url`) loses internal delegation until its host is on the internal list: seed it (FR-031).
- Open questions: Q3 below (who vouches for this API's own public address).

## A35 — announced sign-in endpoints are called unchecked, and a failed answer reaches a public page (FR-030, FR-033)

- Status on current main: **open**. `admitted()` is still applied to document locations only (`api/src/slices/mcpServer/oauth/data/oauthDiscovery.ts:107`, `:115`, `:171`); the three request sites have no check and follow redirects (`oauth/data/mcpOauth.client.ts:55`, `:104`, `:137`); the public callback shows the message of any `HttpException` (`oauth/mcpOauth.controller.ts:115-118`), and the client's failures are `BadGatewayException`s that carry 300 characters of the answer (`mcpOauth.client.ts:70-75`, `:112-117`).
- Where: the lines above, plus `oauthDiscovery.ts:79-82` and `:129-149` (the server address itself is requested unchecked; `admitted()` waves the server's own origin through at `:220`), `mcpOauth.service.ts:270`, `:280-284`, `:311`, `:372-380`, `:387-389`, `:497-503`, and `mcpOauth.client.ts:35-37` (the discovery failure names the tool server address in an `HttpException`).
- Fix:
  1. `admitted()` becomes the shared check. Drop the same-origin exception: the server address must itself pass (public https, or an internal host the Owner named), and then its own origin passes for the same reason. Check `server` once at the top of `discoverOauthServer` and return `null` when it is refused.
  2. `readAuthServerMetadata` drops a document whose `token_endpoint`, `registration_endpoint` or `revocation_endpoint` fails the check, and one whose `authorization_endpoint` is not an https address (http for the developer's machine in a run from source). That last one is never called by the API, but it becomes a link a person opens.
  3. `McpOauthClient.register`, `exchangeCode` and `revoke` call the helper's fetch (check again right before the request: the discovery answer is cached for ten minutes at `mcpOauth.client.ts:6`, `:30-44`, and the revocation address comes back from a stored bundle weeks later), with `redirect: 'manual'` and a timeout. A 3xx is a failure, not a hop.
  4. FR-033: the client logs status and body and throws a fixed sentence with neither. The controller relays only what the service itself worded: introduce one exception class in the slice (for example `McpOauthRefusal`, extending `BadRequestException`) for the service's own 400 and 403 texts (`mcpOauth.service.ts:347`, `:354`, `:365`, `:369`) and show `err.message` only for that class; everything else, the address refusal included, gets the generic line already at `mcpOauth.controller.ts:118`.
  5. `sweepEphemeral`: a refused revocation address skips the revoke and still deletes the bundle (the `.catch` at `mcpOauth.service.ts:504-508` already gives that shape).
  6. `McpProbeService`: remove `allowPrivate` (`mcpProbe.service.ts:31-36`, `:60`; `mcpProbe.tool.ts:103`) and tighten `normalizeUrl` (`:210-223`) to the shared save-time check. A stored row on a cluster host passes because the Owner's list holds it, not because it is stored.
- Tests: extend `api/src/slices/mcpServer/oauth/data/oauthDiscovery.spec.ts` ("addresses another document hands us", `:172-204`). The check that fails before and passes after: a metadata document on a public origin that names a loopback token endpoint yields no discovery result. New `api/src/slices/mcpServer/oauth/data/mcpOauth.client.spec.ts`: each of the three methods with a refused address makes no request; a 500 with a marker body rejects with a message that does not contain the marker; a 302 rejects without a second request. New `api/src/slices/mcpServer/oauth/mcpOauth.controller.spec.ts`: a service that rejects with a `BadGatewayException` carrying a marker renders a page without the marker; the service's own "handshake expired" text is still shown. `mcpOauth.service.spec.ts`: the sweep deletes a bundle whose revocation address is refused, with no request. `mcpProbe.service.spec.ts`, `mcpProbe.tool.spec.ts`: a stored row on a private host is refused unless its host is on the list.
- Surfaces: REST `POST /mcp-servers/:serverId/oauth/start` (runtime key), `GET …/oauth/callback` (public), `GET …/oauth/status`; tools `start_mcp_oauth`, `probe_mcp_server`; admin console: none (the callback page is served by the API); app console: none; deploy recipes: none.
- Data: no migration. Stored bundles keep their endpoint fields; a refused one is not called.
- Breaking / rollout: a tool server whose authorization server is on plain http or a private address can no longer be connected. The callback page stops showing provider error text; the API log keeps it.
- Open questions: none.

## A17 — template install reads outside the unpacked archive (FR-034)

- Status on current main: **open**. `parseFromArchive` resolves both manifest paths with `path.resolve` and only asks whether the agent directory exists (`api/src/slices/agent/templateInstall/domain/templateInstall.service.ts:444-455`). `ManifestGateway.validate` still accepts any non-empty string for `files.agent` and does not look at `files.paddock` (`data/manifest.gateway.ts:141-148`).
- Where:
  - path handling: `templateInstall.service.ts:445` (`files.agent`), `:446-448` (`files.paddock` + `scenarios`), `:450`.
  - reads that follow: `:493-507` (every file under the agent directory, uploaded to the template store), `:518-525` (`config.json` beside `scenarios`), `:172-175` (preview counts), `paddock/scenario/domain/scenario.service.ts:52-93` (scenario files).
  - links: `fileExists` and `dirExists` use `fs.stat`, which follows a link (`templateInstall.service.ts:619-635`, `scenario.service.ts:173-179`), so the manifest file, the agent directory, the paddock directory and `scenarios` may each be a link. The two walkers skip linked entries below the root, because a `Dirent` for a link is neither file nor directory (`templateInstall.service.ts:599-612`, `scenario.service.ts:158-170`): the root itself is the hole.
  - unpacking: `data/archive.gateway.ts:37-38` writes only entries of type `File` with `fs.writeFile` (`:78`), so a zip cannot plant a link; names are confined at `:45-56` and `:88-107`. A cloned repository can carry real links (`data/git.gateway.ts:35-44` removes only `.git`).
- Fix (three small pieces, all in the slice):
  1. `ManifestGateway.validate`: `files.agent` and, when present, `files.paddock` must be a relative path with no `..` segment, no leading slash or backslash and no drive prefix. Reuse the wording of `ArchiveGateway.sanitizeEntryPath` (`archive.gateway.ts:88-107`).
  2. One private helper in `TemplateInstallService`, `confine(rootDir, candidate)`: `fs.realpath` of both, refuse with `BadRequestException` unless the real candidate equals the real root or starts with it plus `path.sep`. Call it for the manifest file found by `locateManifest`, for `agentDir`, for the paddock directory and for `scenariosDir`. A paddock directory the archive does not carry stays "no scenarios", not an error: an exported template names it even when it packs nothing there (`realpath` throws `ENOENT`; treat that one as absent).
  3. `fileExists` uses `fs.lstat`, so a linked manifest or a linked `config.json` is not a file. For the git path, also refuse any link in the clone before parsing: one `lstat` walk in `GitGateway.clone` after `.git` is removed, or `-c core.symlinks=false` on the clone so links arrive as plain text files. The second is one argument and leaves nothing to walk.
- Tests: new `api/src/slices/agent/templateInstall/domain/templateInstall.service.spec.ts` (there is none today; only `templateInstall.tool.spec.ts` exists). Real `ArchiveGateway` and `ManifestGateway`, a zip built in memory with `jszip` (already a dev dependency), fakes for the other gateways. The check that fails before and passes after: an archive whose manifest sets `files.agent` to an absolute directory outside the staging area, and one that sets it to a parent path, each reject with 400 on `preview` and on `install`, and the fake `uploadMany` is never called. Also: the same two for `files.paddock`; a staging tree where the agent directory is a link to an outside directory is refused (create the link in the test, skip on a platform where the test process may not create links); a manifest naming a paddock directory the archive lacks still installs with no scenarios.
- Surfaces: REST `POST /templates/install/preview`, `POST /templates/install`, `POST /templates/install/from-git/preview`, `POST /templates/install/from-git`; tools `preview_template_install_from_git`, `install_template_from_git` (there is no archive-upload tool: uploads are console-only); admin console install dialog (`admin/slices/agent/templateInstall/`) shows the 400 text; app console: none; deploy recipes: none.
- Data: no.
- Breaking / rollout: a template whose manifest names an absolute or parent path stops installing; exported templates use relative paths and are unaffected.
- Open questions: none.

## K6 — certificate checking for the cluster API can be switched off by a setting (FR-035)

- Status on current main: **open**, unchanged since the audit.
- Where (every place checking is switched off): three identical blocks that set `skipTLSVerify: true` on the current cluster of the loaded kubeconfig:
  - `api/src/slices/agent/pod/data/pod.gateway.ts:75-90`
  - `api/src/slices/log/domain/log.service.ts:44-64`
  - `api/src/slices/reins/instance/data/argoInstance.gateway.ts:54-68`
  Nothing else in the tree disables checking: no `rejectUnauthorized: false`, no `NODE_TLS_REJECT_UNAUTHORIZED`, no insecure flag in a recipe.
- What sets it: `IInfraConfigGateway.getKubeSkipTlsVerify()` (`setting/domain/infraConfig.gateway.ts:19`, `setting/data/infraConfig.gateway.ts:128-130`), key spec at `:45-50`: the stored setting `infrastructure.kube_skip_tls_verify` wins, then env `KUBE_INSECURE`, default false (`:194-215`). Three things follow from that order:
  - the `infrastructure` group is an Admin's to write (`setting/domain/ownerOnlySettings.ts:19-24`), through `PUT /settings/infrastructure/kube_skip_tls_verify` (`setting.controller.ts:128-152`) and `upsert_setting` (`rancher/rancher.tool.ts:1170-1238`);
  - at first start the env value is copied into the settings table (`seedDefaults`, `infraConfig.gateway.ts:226-246`), so a developer's env switch becomes a stored row;
  - the catalogue advertises the key to the assistant (`setting/domain/settingCatalog.ts:335-344`).
- Does a recipe or doc tell an operator to set it: **no**. Neither name appears in `k8s/`, `terraform/`, `docs/`, `api/.env.example`, the CLI or either console. The only mentions outside the API are a code comment in `log.service.ts:52-56` and an error text quoted in `cli/src/utils/localEnv.ts:22-26`. There is no console page for the `infrastructure` group, so "no setting in the console" is true of the screens today and false of the settings route and the tool.
- How a private authority is supplied instead: every API recipe in the tree already does it. `NODE_EXTRA_CA_CERTS` points at the service account's `ca.crt` in `k8s/deploy/30-api.yaml:53-54`, `k8s/platform/api/deployment.yaml:37-38` and `terraform/modules/apps/templates/ranch-api-deployment.yaml.tftpl:48-49`. In a cluster `loadFromDefault()` also loads that file as the cluster's authority. Outside a cluster the authority comes from the kubeconfig (`certificate-authority-data`), which is what `ranch dev` uses (`cli/src/utils/localEnv.ts:22-37`). An installation with its own authority mounts the certificate and sets `NODE_EXTRA_CA_CERTS` to it: no code is needed, one paragraph in `docs/guides/deploy.md`.
- Fix:
  1. Remove the key from `KEYS` (`infraConfig.gateway.ts:45-50`), which also stops the seeding, and from the catalogue (`settingCatalog.ts:335-344`). Replace `getKubeSkipTlsVerify()` with a pure function of the environment, for example `kubeInsecureForLocalRun(env)`: true only when `KUBE_INSECURE=true` **and** the run is from source (see FR-032 below). The three call sites keep their shape.
  2. A released build with `KUBE_INSECURE=true` does not start: add the refusal to the start check story 1 introduces for the signing secret, so there is one place that stops a released build and one message format. Do not put it in `PodGateway.onModuleInit` alone: the other two sites are lazy and the pod gateway is not built in every mode.
  3. Fold the three blocks into one function in the pod slice (`kubeConfigFor(env)`), used by all three, so the next change is made once.
  4. The stored row: delete it in the same release (a one-line data migration on the settings table, and the same key in the assistant's approved copy if that store keeps one: `assistantSettings.spec.ts:352` sets it in its fixture). If it was `true`, the start report says so in words (see K7), because that installation is about to fail its cluster calls until it supplies its authority.
  5. Update the comment at `log.service.ts:52-56`, which still recommends the setting.
- Tests: extend `api/src/slices/setting/data/infraConfig.gateway.spec.ts` and `setting/domain/settingCatalog.spec.ts`. The check that fails before and passes after: with the stored setting `infrastructure.kube_skip_tls_verify = 'true'` and a released build's environment, the function answers false. Also: `KUBE_INSECURE=true` with no baked version answers true; with a baked version the start check throws naming the variable. `assistantSettings.spec.ts:352` loses its line.
- Surfaces: REST `PUT`/`DELETE /settings/infrastructure/kube_skip_tls_verify` (the write is still accepted as an unknown key and read by nothing; refusing writes to a retired key is optional); tools `upsert_setting`, `delete_setting`, `list_settings` (the key leaves the catalogue text); admin console: none; app console: none; deploy recipes: no change needed, one doc paragraph.
- Data: yes, small: delete the settings row `infrastructure.kube_skip_tls_verify`.
- Breaking / rollout: an installation that relied on the setting (a cluster API whose certificate the API does not trust) loses pod status, logs and per-base search instances after the upgrade until `NODE_EXTRA_CA_CERTS` or the kubeconfig carries the authority. Name it in the release notes before the upgrade. The team's own deployments follow the recipes and are unaffected.
- Open questions: none.

## K7 — tool servers and other outside services are not limited to https (FR-030, FR-031, FR-032)

- Status on current main: **open**. Per kind:
  - tool server address: stored as any string (`mcpServer/dtos/createMcpServer.dto.ts:21-23`, `dtos/updateMcpServer.dto.ts:18`, `mcpServer.tool.ts:145`, `:222`, `templateInstall.service.ts:403-415`); the probe accepts http (`mcpProbe.service.ts:217-221`);
  - template repository: `http://`, `git@` and `ssh://` accepted (`templateInstall/data/git.gateway.ts:13`, `:69-73`, `dtos/installFromGit.dto.ts:11-18`);
  - knowledge sources, sitemaps, peer cards and interfaces, sign-in endpoints: see A15, A24, A35;
  - skill sources: already https to fixed hosts (`skill/data/github.search.ts:248-279`), whatever scheme the pasted address had (`:494-530` ignores it);
  - archive link and webhook: already https only (`file.tool.ts:755`, `notificationDestination.service.ts:160-168`).
- Where: the sites above; the save-time gap for tool servers is that four writers call `IMcpServerGateway.create`/`update` directly and there is no service between them.
- Fix:
  1. The shared check (below) with https as the only scheme, the internal host list as the exception to both the scheme and the public-address rule, and the developer's own machine over http in a run from source.
  2. Tool servers: one function in the slice's domain, `assertToolServerAddress(url)`, called by `McpServerController.create` and `update` (`mcpServer.controller.ts:90-95`, `:120-125`), `register_mcp_server` and `update_mcp_server` (`mcpServer.tool.ts:187`, `:280`) and `TemplateInstallService.bootstrapMcpServer` (`templateInstall.service.ts:399-417`; a refusal there already becomes an install warning through the `catch` at `:342-347`). The seeder is not a caller; its hosts are seeded into the list instead.
  3. Template repository: `GitGateway.validate` accepts `https://` only, then runs the helper's resolve-and-check on the host before the clone. Add `-c http.followRedirects=false` and `-c protocol.allow=never -c protocol.https.allow=always` to the clone arguments (`git.gateway.ts:35-43`) so a redirect or another transport cannot leave the checked host. Update the DTO description and the tool descriptions (`templateInstall.tool.ts:33`, `:89-147`). Note for scoping: the released image has no `git` binary (`api/Dockerfile:31-52` installs none), so on a released build this route answers "git binary not found" today (`git.gateway.ts:109-115`); the change matters for runs from source and custom images.
  4. Skills: validate `repo` as `owner/name` (`^[\w.-]+/[\w.-]+$`) in `ImportSkillDto` and `import_skill` (`skill.tool.ts:354`), and require https on the pasted address in `parseGithubUrl`. No address check is needed: the host is a constant.
  5. FR-031, the internal host list: one stored setting, Owner-only, for example `security.internal_hosts` (a JSON array of lower-case host names, optionally `host:port`; no schemes, no wildcards, no address ranges). Add the key to `OWNER_ONLY_SETTING_KEYS` (`setting/domain/ownerOnlySettings.ts:27-29`) with its own refusal sentence (the existing key text speaks about the assistant, `:45-47`) and to the catalogue. Because it is an ordinary setting, the three places that already apply the Owner rule cover it: `setting.controller.ts:172-186`, `setting.tool.ts:133-135`, `rancher.tool.ts:1210-1213`. Seed it once, at start, when the row does not exist, from: the hosts of the tool server rows with `builtIn: true` whose address is not public https, the host of `RANCH_MCP_URL`, and the host of `PUBLIC_API_URL` when that is not public https. Seed from the environment and from API-owned rows only, never from a setting an Admin can write, or the seed would bless whatever is there.
  6. FR-032: one predicate for "run from source", shared with story 1 and K6. See the section below.
  7. The start report: see "Stored addresses refused after the change".
- Tests: the helper's own spec (below) carries the rule. Per call site, the check that fails before and passes after: `POST /mcp-servers` and `register_mcp_server` with an `http://` address on a public host are refused with the reason and store nothing (`mcpServer.tool.spec.ts`; a controller spec for the route); the same address is accepted when its host is on the list; `GitGateway` refuses `http://`, `git@` and `ssh://` before spawning (new `data/git.gateway.spec.ts`, with `child_process.spawn` mocked and asserted not called); the seed puts the built-in tool server host on the list on a fresh database and does not touch an existing row (new spec beside the seeder).
- Surfaces: REST `POST`/`PATCH /mcp-servers`, `POST /templates/install/from-git[/preview]`, `POST /skills/import…`, `PUT /settings/security/internal_hosts`; tools `register_mcp_server`, `update_mcp_server`, `probe_mcp_server`, `install_template_from_git`, `preview_template_install_from_git`, `import_skill`, `import_skill_from_url`, and for the list `get_setting`, `list_settings`, `upsert_setting`, `delete_setting`; admin console: a new settings page for the list beside the existing ones (`admin/slices/setting/pages/settings/`, menu in `components/setting/nav/Menu.vue`), shown to the Owner, and the tool server form (`admin/slices/mcpServer/components/mcpServer/item/Form.vue`) shows the refusal; visual check at 390 and 1440 px applies to the new page; app console: none (no i18n keys); deploy recipes: none required, release notes name the list.
- Data: one new settings row, written by the seed. No schema change.
- Breaking / rollout: see the next section.
- Open questions: Q1, Q2, Q4 below.

### Stored addresses of an existing installation that would be refused (kinds, not values)

1. Tool server rows over plain http or on a private host: the three built-in rows that point at this API's own tool endpoint (seeded onto the list, so they keep working), and any row an operator registered for a server inside the cluster or on a private network (refused until the Owner names its host).
2. Knowledge url sources over plain http or on a private host, including rows a sitemap added. These can be hundreds per base.
3. External peer rows whose card address or stored interface address is plain http, private, or not a web address.
4. Internal peer rows on an installation whose own public address is plain http or private (seeded, see A24).
5. Stored sign-in bundles whose revocation address is refused (only skipped at sweep; they live in each agent's secret store, not in the database).
6. The settings row `infrastructure.kube_skip_tls_verify` when it is `true` (K6): not an address, but the same report is where the Owner learns of it.

Template `sourceUrl` values (`agent/template/template.prisma:25`) are provenance only and are never fetched again, so old `http://` or `ssh://` values break nothing.

### How the start report could list them

- One service in the shared helper's module, run once after the seeders (`OnApplicationBootstrap` order across modules is not guaranteed: run it from the same bootstrap method that seeds the list, or lazily on first read).
- It reads tool server rows, url sources and peer rows and applies the **shape** check only (scheme, credentials, literal host, list membership). No DNS at start: resolving a thousand source hosts would slow the start and fail on a network blip; resolution is judged when the address is called, and the refusal text says so.
- Output, twice: a `warn` line per kind in the API log with counts and the distinct hosts, and the same summary kept in memory for an Owner-only read (`GET /settings/security/internal-hosts/report` or a field on the settings page), so the new console page can show "3 tool servers and 412 sources on 2 hosts are refused; name the host to allow them". Group sources by knowledge base and host; do not list a thousand rows.
- The assistant gets the same read as a tool (`list_refused_addresses`, read effect, Owner audience) or the report rides on `get_setting` for the list key. FR-054 asks for one of the two.

## FR-032: telling a run from source from a released build

Verified. `api/Dockerfile:48-49` declares `ARG RANCH_VERSION=dev` and `ENV RANCH_VERSION=${RANCH_VERSION}`; the image workflow passes the real version (`.github/workflows/build-images.yaml:132`). `bun run start:dev` has no such variable. `NODE_ENV` cannot be used: the deployed API runs with `NODE_ENV=dev` (`k8s/deploy/30-api.yaml:46-47`, `terraform/…/ranch-api-deployment.yaml.tftpl:50-51`).

Two predicates already exist and disagree on one case:

- `isLocalInstall(env)` (`api/src/slices/rancher/domain/localInstall.ts:15-19`): local means the variable is absent or blank. An image built without the build argument carries `dev` and counts as **not local**.
- `readReportingConfig` (`api/src/slices/setup/sentry/sentry.config.ts:25`, `:35`): production means the variable is set and is not `dev`. The same image counts as **not production**.

For the security rules of this feature use the first: anything with a baked version, `dev` included, is a released build. An image somebody built by hand then fails closed. Move `isLocalInstall` to the setup slice (or re-export it there) as the one predicate story 1, K6 and K7 share, and keep taking `env` as a parameter so specs can state the mode. Jest has no `RANCH_VERSION`, so every spec that expects the strict rule must pass a released environment explicitly.

"The developer's own machine" for FR-032 is loopback: `localhost`, `*.localhost`, `127.0.0.0/8`, `::1`, and any name that **resolves** to loopback. The last clause is what keeps `host.k3d.internal` working (`ranch dev` asks the developer to map it to `127.0.0.1`, `cli/src/utils/localEnv.ts:48-54`). Other private ranges are not the developer's machine; they go on the internal host list in a run from source too.

## Does each rule hold on the assistant's tools

| Rule | Tools that reach it | Holds today through the same code as the route? | After the fix |
|---|---|---|---|
| Knowledge sources, sitemaps (A15) | `add_knowledge_source`, `add_knowledge_sources_from_sitemap`, `reindex_knowledge_source`, `index_knowledge` | yes: both call `SourceService` | the check lives in the service and the client; the tool only maps the refusal to `err(...)` |
| Tool servers (K7, A35) | `register_mcp_server`, `update_mcp_server`, `probe_mcp_server`, `start_mcp_oauth` | **no shared point**: route and tool each call the gateway (`mcpServer.controller.ts:91`, `mcpServer.tool.ts:187`) | both call `assertToolServerAddress`; add the case to both specs so a third writer cannot skip it |
| Peers (A24) | `import_external_agent`, `import_agent_from_card`, `refresh_agent_peer`, `connect_agent_peer`, `import_my_peer_by_address`, `connect_my_peer_from_card`, `ask_agent` | yes: all go through `PeerService` and `DelegationService` | the check is in `A2aClient`, below every caller |
| Templates (A17, K7) | `install_template_from_git`, `preview_template_install_from_git` | yes: both call `TemplateInstallService` | unchanged shape |
| Skills | `import_skill`, `import_skill_from_url` | yes | `repo` validation in the DTO **and** in the tool's zod schema (two declarations of one rule) |
| Internal host list (FR-031) | `upsert_setting`, `delete_setting`, `get_setting`, `list_settings` | n/a (new) | covered by the Owner-only key rule at all three sites; add the key to the tool-side spec |
| Certificate switch (K6) | `upsert_setting` | the tool can write it today | nothing reads it; the catalogue no longer names it |

`docs/agent-tools.md` asks for a spec per tool change and a `confirm` on destructive tools. Removing a host from the list is not destructive in that sense (nothing is deleted), so no `confirm` is needed; say so in the PR.

## Shared helpers

### The existing checks, and why none is the shared one yet

| | `assertPublicPeerAddress` + `assertResolvesPublic` (`agent/peer/domain/a2a.client.ts:294-341`) | `admitted()` (`mcpServer/oauth/data/oauthDiscovery.ts:218-228`) | `fetchArchive` + `downloadPinned` + `isPrivateAddress` (`agent/file/file.tool.ts:748-779`, `:979-1061`, `:1064-1093`) |
|---|---|---|---|
| Scheme | **not checked** | http or https | https only |
| Credentials in the address | not checked | not checked | refused |
| Literal host | `localhost`, `.localhost`, `.local`, `.internal`, address literals, numeric shorthand | via the first column | not checked by name (resolution covers it) |
| Private ranges, v4 | 0/8, 10/8, 127/8, 100.64/10, 169.254/16, 172.16/12, 192.168/16 | same | same |
| Private ranges, v6 | only 2000::/3 passes (so loopback, link-local, unique-local, mapped v4, multicast are refused) | same | `::1`, `::`, `fe80:`, `fc`, `fd` by string prefix; mapped v4 only in dotted form |
| DNS | all answers checked; a failed lookup **passes** | same | all answers checked; a failed or empty lookup refuses |
| Checked address is the one connected to | no (documented as accepted, `a2a.client.ts:289-291`) | no | **yes**: pinned through the request's `lookup`, certificate still checked against the name |
| Redirects | caller sets `redirect: 'manual'` and reports | caller sets it | refused in `downloadPinned` |
| Development switch | `A2A_ALLOW_PRIVATE_PEERS=true` lifts everything, on any build | inherits it | none |
| Error type | `PeerCardUnreachableError` (a peer-slice type that two other slices catch) | boolean | plain `Error` |

So: the check used for tool server metadata documents is `admitted()`, which is the peer guard plus a scheme test plus a same-origin exception. It covers scheme, literal private names, private ranges and DNS answers for **document** addresses, and nothing for the endpoints inside the documents. It can become the shared helper only after four changes: the scheme test moves inside it and becomes https, the development switch is replaced by the run-mode rule, the error type leaves the peer slice, and the internal host list is consulted. The archive import already has the stricter mechanics (credentials, failed lookup, pin). The shared helper is the union of the two, and both existing implementations then delegate to it.

Hostname versus resolved address: a literal check sees only what was typed. It catches `localhost`, a `.internal` name and an address literal; it cannot know that a public-looking name answers with a private address, and it cannot see a single-label cluster name at all. Only the resolved addresses say where the request goes, so every answer of the lookup must be public (or the host must be on the list). And a check on one resolution is only as good as the next one: the request resolves again unless the checked address is pinned into the connection. Three ranges both existing lists miss and the merged one should refuse: IPv4 multicast and reserved space (224/4, 240/4), the benchmark and protocol-assignment blocks (198.18/15, 192.0.0/24), and IPv6 forms that embed an IPv4 address inside 2000::/3 (6to4 `2002::/16`, Teredo `2001::/32`) or under the NAT64 prefix.

Redirects: never let the client follow one. Request with `redirect: 'manual'`; on a 3xx either report it (today's behaviour for cards, documents and archives, and the right default) or, where following is wanted (a knowledge page that moved from one public host to another), take `Location`, resolve it against the current address, run the **whole** check on it, and repeat up to a small limit. Drop credentials and the `Authorization` header when the origin changes. An internal-list host reached by redirect from a public one should be refused: the list vouches for an address a person typed, not for one a remote server pointed at.

### Proposed helper

Location: `api/src/slices/setup/outsideAddress/` (the setup slice already holds the cross-cutting pieces: `writeOnly`, `proxy`, `sentry`). Nothing in it imports from a feature slice.

```ts
// outsideAddress.ts — pure, no DI
export type OutsideAddressRefusalTypes =
  | 'not_a_url' | 'scheme' | 'credentials' | 'private_host' | 'private_address'
  | 'unresolved' | 'redirect';

export class OutsideAddressRefused extends Error {
  constructor(readonly reason: OutsideAddressRefusalTypes, message: string);
}

export interface IOutsideAddressPolicy {
  internalHosts: readonly string[]; // the Owner's list, lower-case, optional :port
  runFromSource: boolean;           // FR-032
}

/** Save time: scheme, credentials, literal host. Synchronous, no network. */
export function checkOutsideAddressShape(
  raw: string, policy: IOutsideAddressPolicy,
): { url: URL; internal: boolean };          // throws OutsideAddressRefused

/** Call time: the shape check, then every resolved address. */
export async function resolveOutsideAddress(
  raw: string, policy: IOutsideAddressPolicy, lookup?: LookupFn,
): Promise<{ url: URL; internal: boolean; addresses: { address: string; family: 4 | 6 }[] }>;

export function isPublicAddress(address: string): boolean; // the merged range list
```

```ts
// outsideAddress.service.ts — Injectable, exported from a global module
export class OutsideAddressService {
  assertSaveable(raw: string): URL;                       // shape, with the current policy
  assertCallable(raw: string): Promise<URL>;              // shape + resolution
  fetch(raw: string | URL, init?: RequestInit & {
    maxRedirects?: number;   // default 0: a 3xx is returned to the caller unfollowed
    timeoutMs?: number;
    maxBytes?: number;
  }): Promise<Response>;                                  // typeof fetch compatible for the first two arguments
  policy(): Promise<IOutsideAddressPolicy>;               // list from settings (short cache), run mode from env
  report(): Promise<IRefusedAddressSummary>;              // the start report
}
```

`fetch` being call-compatible with the global one is what keeps the call-site changes small: `fetchSitemapUrls` and `discoverOauthServer` already take a fetch function as a parameter, `LightragHttpClient` takes one as an option.

Refusal messages name the host and the rule ("https only", "this host is inside the installation's network; the Owner can allow it under Settings → Internal hosts") and never the address the host resolved to.

### Every call site

| Call site | Call | Replaces |
|---|---|---|
| `reins/source/domain/source.service.ts:224` (`addUrl`) | `assertSaveable` | nothing |
| `reins/source/domain/source.service.ts:557` (`addFromSitemap`) | pass `fetch` as `fetchImpl`; `checkOutsideAddressShape` per page entry | nothing |
| `reins/lightrag/data/lightragHttp.client.ts:224-243` | `fetch` with `maxRedirects` 3 and `maxBytes` | bare `fetchImpl` |
| `reins/lightrag/lightrag.module.ts:20-38` | inject the service, pass `outsideFetch` | — |
| `mcpServer/mcpServer.controller.ts:90`, `:120`; `mcpServer/mcpServer.tool.ts:187`, `:280`; `agent/templateInstall/domain/templateInstall.service.ts:403` | `assertSaveable` through `assertToolServerAddress` | nothing |
| `mcpServer/domain/mcpProbe.service.ts:59-73` | `assertCallable` | `normalizeUrl`'s scheme test, the peer guard, `allowPrivate` |
| `mcpServer/data/mcpProbe.connector.ts:32-50` | hand the SDK transports the service's `fetch` (the SSE branch already takes one at `:40-46`) | the SDK's own fetch |
| `mcpServer/oauth/data/oauthDiscovery.ts:52-84`, `:218-228` | `assertCallable` for the server and for each document and endpoint; `fetch` as `fetchFn` | `admitted()`, the same-origin exception |
| `mcpServer/oauth/data/mcpOauth.client.ts:55`, `:104`, `:137` | `fetch` | bare `fetch` |
| `mcpServer/oauth/domain/mcpOauth.service.ts:311` | `checkOutsideAddressShape` on the authorization endpoint | nothing |
| `agent/peer/domain/a2a.client.ts:62`, `:169` | `fetch` | bare `fetch` |
| `agent/peer/domain/peer.service.ts:564-565`, `:637-638`, `:691-692`; `agent/peer/domain/delegation.service.ts:230-231` | `assertCallable` (early, readable refusal before the request) | `assertPublicPeerAddress`, `assertResolvesPublic` |
| `agent/templateInstall/data/git.gateway.ts:59-79` | `assertCallable` | `URL_PATTERN`, `URL_BLOCKLIST` |
| `agent/file/file.tool.ts:748-779`, `:1064-1093` | `resolveOutsideAddress`, `isPublicAddress`; keep `downloadPinned` | its own scheme, credential and range code |
| `agent/event/data/slackWebhook.notifier.ts:29` | add `redirect: 'manual'` only; the host is fixed at save | — |

Not call sites: the search, workflow, pool, storage and cluster clients (installation services, addresses from the environment or from the API itself) and the constant-host requests of inventory row 17.

## Suggested order

1. The run-mode predicate in the setup slice (shared with story 1; coordinate so it is written once).
2. `setup/outsideAddress`: pure functions and their spec (ranges, names, schemes, list, run mode, redirect loop with a stub fetch and a stub lookup). No call site changes yet.
3. The internal host list: setting key, Owner-only rule, seed, policy read. Spec for the seed.
4. A24 and A35 together: both already use the peer guard, so this is where the old functions are retired and `A2A_ALLOW_PRIVATE_PEERS` goes. FR-033 lands with A35.
5. A15: knowledge client option, sitemap, save-time check.
6. K7 remainder: tool server save-time check, probe, git, skills.
7. A17: independent of everything above; can go first or in parallel.
8. K6: independent; lands with the start check of story 1.
9. Start report, the console page for the list, docs (`docs/guides/a2a.md`, `docs/guides/deploy.md`, `docs/agent-tools.md`), release notes.

Run only the touched specs while working (`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/setup/outsideAddress`, and per slice), the whole suite once before the PR.

## Risks

- **Bun and the pin.** `downloadPinned` relies on `https.request` honouring a custom `lookup` (`file.tool.ts:999-1018`). The image runs the API on Bun; whether Bun's `node:https` uses that option was not verified here. If it does not, the existing archive import is not pinned on the image either, and the shared `fetch` cannot pin that way. Verify on the image's Bun version before choosing between "pinned request" and "resolve, check, then fetch" (the second is what the peer guard does today and leaves the re-resolution gap open).
- **The MCP SDK transports.** The probe hands the address to SDK 1.10.0 transports. The SSE one already accepts a fetch function; whether the streamable HTTP one does in this version was not verified (the package is not installed in the worktree). If it does not, the probe can only check before the handshake and cannot stop a redirect inside it.
- **Volume of refused knowledge sources.** Plain-http pages are common in sitemaps. An installation may see hundreds of rows turn `failed` at the next index run. The report must aggregate, and the release notes must say it before the upgrade.
- **The seed blessing the wrong host.** If the seed read Admin-writable settings it would put whatever an Admin typed on the Owner's list. Seed from the environment and API-owned rows only. The cost: an installation that set its own public address only as a setting gets no seed for it and must name it.
- **Built-in rows edited by hand.** Operators corrected some built-in tool server addresses in the database (`mcpServer.seeder.ts:100-105`). Seeding from the rows as they are (not from the default) keeps those working; it also means a hand-edited built-in row is trusted as found. Acceptable: `builtIn` rows cannot be changed through the product.
- **Resolution at call time in a cluster.** Pods resolve short names through search domains; `dns.lookup` uses the same resolver as the request, so the check and the call agree, but a lookup failure now refuses where it used to pass. A flaky resolver turns into refused calls rather than failed ones; word the message so the two are distinguishable in a log.
- **Three slices catch the peer slice's error type today** (`mcpProbe.service.ts:65-72`, `oauthDiscovery.ts:221-227`, `delegation.service.ts:229-237`). Retiring it touches each `catch`; a missed one turns a refusal into a 500.
- **Twin files and generated types.** New DTO fields (`skipped` on the sitemap result, the report) need the SDK regenerated in `admin` (and `app` if it imports the type). Do not hand-write them.

## Open questions

- **Q1. Does "calls to it are refused" include handing a refused tool server to an agent pod?** The API itself calls a registered tool server only to probe it and to run its sign-in; the agent's runtime makes the real calls from the agents namespace, with the address the API hands it (`mcpServer/domain/agentMcpResolver.service.ts`). Refusing in the API's own calls is the small change. Leaving refused rows out of what a pod is handed is what actually stops traffic, and it silently removes tools from running agents at their next restart. The spec's edge case reads like the second; it needs a decision, and the runtime repository may need the same rule.
- **Q2. Is `ssh://` / `git@` for template repositories really to be refused?** FR-030 says encrypted web addresses only, which excludes them, and with them private repositories reached by key. The released image has no `git` at all, so nobody on a released build loses anything; a developer running from source does.
- **Q3. Who vouches for this API's own public address?** Internal peer cards and delegations go to `infrastructure.api_public_url`, which an Admin can write. Building the address at call time (A24, step 3) removes the stored card from the picture but not the setting. Either the key becomes Owner-only (it also feeds the sign-in callback address), or internal delegation stops going out through the public address at all. This overlaps the destination-settings finding owned elsewhere; decide it once.
- **Q4. Does the internal host list also govern installation service settings** (`knowledge.url`, `infrastructure.argo_url`, `integrations.s3_endpoint`)? By the spec's definition of an outside address, no, and the audit table says to keep cluster services out of the https rule. If the destination-settings finding is closed by requiring those hosts to be on the list, the seed must also take the hosts from `LIGHTRAG_URL`, `ARGO_WORKFLOWS_URL` and the storage endpoint, and the helper's `assertSaveable` is the hook.
