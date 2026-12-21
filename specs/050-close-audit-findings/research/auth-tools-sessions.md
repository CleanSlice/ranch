# Research: signing secret, tool arguments, sessions and first setup

Scope: findings A1, K4 (Story 1, FR-001..FR-004), A2 (Story 2, FR-005, FR-006),
A7, A27, A28, A29, A31 (Story 9, FR-036..FR-040). Read-only planning against the
tree as it is today. Nothing was run; every statement below comes from reading
files, and where it rests on memory of a library's internals it says so.

Status: **8 items, all open.** A7 is partly mitigated (renewal for a disabled or
deleted account is already refused), K4 is unmet as a rule but the library
already refuses the unsigned case.

Paths are relative to the repository root. Line numbers are today's.

---

## Inventories the plan needs

### Token signing: every registration

Five `JwtModule.registerAsync` blocks, and no other place that signs or checks a
token in `api/src` (no `jsonwebtoken` or `jose` import, no `createHmac`).

| Module | Lines | Secret | Sign options | Verify options |
|---|---|---|---|---|
| `api/src/slices/user/auth/auth.module.ts` | 22-32 | `JWT_SECRET ?? <published literal>` | `expiresIn: JWT_EXPIRES_IN ?? '15m'` | none |
| `api/src/slices/agent/file/file.module.ts` | 33-40 | `config.get('JWT_SECRET', <literal>)` | `expiresIn: '24h'` | none |
| `api/src/slices/bridle/bridle.module.ts` | 85-92 | same | `expiresIn: '24h'` | none |
| `api/src/slices/browser/browser.module.ts` | 41-47 | same | none | none |
| `api/src/slices/integration/integration.module.ts` | 24-30 | same | none | none |

`AuthModule` is `@Global` and exports its `JwtModule` (line 58); the peer slice
uses that one (`agent/peer/peer.module.ts:43`). The other four slices each use
their own local registration.

### Token checks: every verify, decode and sign site

None passes options of its own, so the module options decide everything. That
is what makes one shared options function enough.

- **verify (11 in the API):**
  `user/auth/guards/jwtAuth.guard.ts:72`,
  `user/auth/domain/actingParty.service.ts:120`,
  `agent/file/domain/openLink.service.ts:52`,
  `agent/peer/domain/handover.ts:125`,
  `agent/peer/guards/a2a.guards.ts:102`,
  `bridle/activity/activityWs.handler.ts:80`,
  `bridle/bridle.controller.ts:448`,
  `bridle/guards/bridleChatAuth.guard.ts:139`,
  `bridle/handlers/bridleClientWs.handler.ts:291`,
  `browser/browser.extension.controller.ts:188`,
  `integration/integration.extension.controller.ts:191`
  (all under `api/src/slices/`).
- **decode (4, none of them a check):** `jwtAuth.guard.ts:114` reads the subject
  for a log line after a failed verify; `auth.service.ts:308`,
  `browser.extension.controller.ts:124` and
  `integration.extension.controller.ts:91` read `exp` of a token signed one line
  earlier.
- **sign:** `openLink.service.ts:42`, `handover.ts:105`,
  `browser.extension.controller.ts:114`, `browser/data/browserless.client.ts:146`,
  `integration.extension.controller.ts:83`, `actingParty.service.ts:70`,
  `auth.service.ts:225, 241, 307`.
- **outside the API:** `k8s/browser-pool-image/auth-proxy.mjs` exits without
  `JWT_SECRET` (25-30) and refuses any header whose `alg` is not `HS256` (45)
  before computing the HMAC (46). `k8s/browser-pool-image/verify-vnc.mjs:81`
  signs HS256 for a check script.

Libraries: `@nestjs/jwt` 11.0.2 over `jsonwebtoken` 9.0.3. With a string secret
that library already refuses an unsigned token and accepts HS256, HS384 and
HS512 (from memory of the library's defaults, not re-read in `node_modules`).

### Released build or run from source

- `api/Dockerfile:48-49`: `ARG RANCH_VERSION=dev`, `ENV RANCH_VERSION=${RANCH_VERSION}`.
  `.github/workflows/build-images.yaml:132, 185, 234` pass the real version.
- `api/src/slices/rancher/domain/localInstall.ts:15-19`:
  `isLocalInstall(env)` is "no `RANCH_VERSION`, or blank". An image built by hand
  without a version carries `dev` and so counts as a built image. Used at
  `rancher/domain/rancher.service.ts:95`; covered by
  `rancher/rancherSetup.spec.ts:160-170`.
- `api/src/slices/setup/sentry/sentry.config.ts:25-35` uses a narrower rule:
  `production` is a version that is neither empty nor `dev`.
- `NODE_ENV` is `dev` in the shipped manifests (`k8s/deploy/30-api.yaml:46-47`),
  so it cannot carry this decision.
- `api/src/generate-swagger.ts` is the second `NestFactory.create(AppModule)`.
  It runs in CI (`.github/workflows/ci.yaml:33`) and inside the console image
  builds (`admin/Dockerfile:16`, `app/Dockerfile:17`), in both cases before any
  `RANCH_VERSION` is set and with no `JWT_SECRET`. A refusal keyed on
  `RANCH_VERSION` leaves it working, as a run from source.

### Deployment recipes and `JWT_SECRET`

| Recipe | Where | Supplies the secret? |
|---|---|---|
| Plain manifests | `k8s/deploy/30-api.yaml:62-66`, `k8s/deploy/50-browser-pool.yaml:65-69` | Required `secretKeyRef` on `ranch-secrets/JWT_SECRET`: the pod does not start without the key. No manifest in `k8s/deploy` creates the Secret; terraform or a person does. |
| Argo CD app-of-apps | `k8s/platform/api/deployment.yaml:31-33` (`envFrom` `ranch-api-env`), created by `Makefile:226-237` (`k8s-secrets`) | **No.** The target writes `NODE_ENV`, `PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `ARGO_WORKFLOWS_URL` and nothing else. `docs/guides/deploy.md:154-158` and `docs/operations/postgres-restore.md:139` send people to this target. This is the one recipe that leaves the API on the published literal. |
| Terraform | `terraform/modules/apps/main.tf:39-42` (`variable "jwt_secret"`, sensitive, no validation), Secret at 115-128, `templates/ranch-api-deployment.yaml.tftpl:65-69` | Required, but anything passes. The one environment under `terraform/environments/` that instantiates `modules/apps` ships `terraform.tfvars.example:6` with a placeholder sentence as the value, which applies as-is. `terraform/README.md:62, 72, 150` show `openssl rand`. `.github/workflows/terraform.yaml:73` feeds `TF_VAR_jwt_secret` from a repository secret. |
| Compose | `api/docker-compose.yml` | Dependencies only (database, object store, browser pool, retrieval). The API runs from source. The browser pool service hardcodes the literal (line 80) to match `api/.env.example:14`. |
| Quick install | `api/package.json:32` (`predev` runs `scripts/ensure-env.mjs`), `scripts/init.sh:92`, `cli/src/commands/dev.ts:117` | Copies `.env.example` once, so the secret is the published literal. Never deploys an API image. |

Values printed in the repository that a released build must refuse: the
fallback literal in the five modules, `api/.env.example`, compose and the
browser pool README; the two older fallbacks printed in
`specs/012-jwt-token-refresh`; the placeholder sentence in the tfvars example;
the marker string used as a fixture in a bridle spec.

### Assistant tools

- 195 tools in 41 `*.tool.ts` files under `api/src/slices/`.
- 191 declare `parameters`; 4 declare none and get `z.object({})` from the
  decorator (`api/src/slices/mcp/decorators/tool.decorator.ts:63-68`):
  `get_notification_destination`, `send_test_notification`, `list_api_keys`,
  `list_users`. All 24 tools with an empty schema ignore their first argument.
- The schema is read in three places and only to publish a JSON schema:
  `mcp/services/mcp-registry.service.ts:52-53`,
  `agent/toolCatalog` via `tool-catalog.service.ts:97-98, 171-173`. Nothing
  applies it to a call.
- No tool schema uses `.strict()`, `.passthrough()`, a transform or a refine.
  One `.default()` exists (`rancher/rancher.tool.ts:1189`). Free-form record
  fields: `agent/template/templateAdmin.tool.ts:118, 125`,
  `rancher/rancher.tool.ts:708, 715`, `agent/scenario/scenario.tool.ts:72-73`,
  `agent/templateInstall/templateInstall.tool.ts:47`.
- **No tool reads an argument it does not declare.** Checked by a scan of every
  handler body against its schema keys; the five hits were read by hand and are
  all declared (a key ending in a digit, a shorthand `parameters,`, and three
  schemas declared as a named constant). The scan is a heuristic; the walk spec
  under A2 is the check that holds.
- Tools that pass the whole argument object onward, which is where an
  undeclared key travels today: `agent/file/file.tool.ts:263, 300, 449, 472`;
  `agent/template/templateAdmin.tool.ts:176`; `bridle/chat.tool.ts:397`;
  `llm/llm.tool.ts:278` and the rest-spread at `:326-369`;
  `agent/scenario/scenario.tool.ts:411`; `rancher/rancher.tool.ts:726, 945`;
  `skill/skill.tool.ts:172, 442`; `evaluation/evaluation.tool.ts:150, 183`;
  `user/assistantAccess/assistantAccess.tool.ts:208, 302`.
- `confirm`: 42 declarations in 27 files, mostly a required `z.boolean()`.

---

## A1 — Signing secret falls back to a published value (FR-001, FR-002, FR-004)

- **Status on current main:** open. All five registrations carry the fallback
  (table above). `api/src/main.ts:163-169` only logs a warning, and only when
  the variable is unset: a secret equal to the published literal starts
  silently.
- **Where:** `auth.module.ts:22-32`, `file.module.ts:33-40`,
  `bridle.module.ts:85-92`, `browser.module.ts:41-47`,
  `integration.module.ts:24-30`; `main.ts:163-169`; recipes:
  `Makefile:226-237`, `terraform/modules/apps/main.tf:39-42`,
  `terraform.tfvars.example:6` of the environment that uses `modules/apps`.
- **Fix:**
  1. One pure function in the `setup` slice, `isReleasedBuild(env)`: true when
     `RANCH_VERSION` is set and not blank. `isLocalInstall`
     (`rancher/domain/localInstall.ts:15-19`) becomes its inverse and keeps its
     spec.
  2. One pure function, `resolveSigningSecret(env)`: in a released build it
     throws when `JWT_SECRET` is missing, blank, shorter than a floor (32
     characters suggested) or on the list of printed values, and the message
     names the setting and says how to make one. From source it returns the
     value, or the development value with one warning. The list of printed
     values lives next to it, with the reason.
  3. One function, `ranchJwtOptions(config, signOptions?)`, used by all five
     modules. It returns the resolved secret plus the algorithm options from
     K4. Each module keeps its own expiry (15m from `JWT_EXPIRES_IN`, 24h, 24h,
     none, none).
  4. Call `resolveSigningSecret(process.env)` as the first line of `bootstrap()`
     in `main.ts:44`, before `NestFactory.create`, and exit non-zero with the
     message. A throw inside a module factory would also stop the start, but as
     a stack trace from the DI container; the early call gives the operator one
     readable line. Remove the warning at `main.ts:163-169`, which the resolver
     replaces.
  5. Recipes (FR-004):
     - `Makefile` `k8s-secrets`: add `JWT_SECRET`, generated when the Secret
       does not hold one and kept when it does, so a second run does not sign
       everyone out. The same target also omits the agent-channel key; say so in
       the task rather than fix it here unless FR-042 owns it.
     - `terraform/modules/apps/main.tf`: a `validation` block on `jwt_secret`
       (minimum length, not the placeholder sentence). Replace the placeholder
       in the tfvars example with an empty value and a comment.
     - `k8s/deploy`: already requires the key. Add the one command that creates
       `ranch-secrets` with a generated value to `docs/guides/deploy.md`.
     - Quick install: `scripts/ensure-env.mjs` writes a generated secret when it
       creates the env file, and `api/docker-compose.yml:80` reads
       `${JWT_SECRET:-<development value>}` so the browser pool follows it. The
       spec's assumptions say the quick-install path generates the value; see
       the open question on how far that goes.
- **Tests:**
  - New `api/src/slices/setup/release/signingSecret.spec.ts` (path to match
    wherever the helper lands): table of environments. The check that fails
    before and passes after: released build with the published literal throws
    and the message contains `JWT_SECRET`.
  - New source-scan spec beside it, modelled on
    `api/src/slices/user/auth/guards/publicRoutes.spec.ts`: every
    `JwtModule.register*` in `api/src` goes through `ranchJwtOptions`, and the
    literal appears in exactly one file. This is what keeps a sixth module from
    bringing the fallback back.
  - 21 spec files build a `JwtService` by hand (48 occurrences). They pass
    their own secret and need no change; the helper must stay a plain function
    so they can adopt it later.
- **Surfaces:** API start-up; deploy recipes (Makefile, terraform, docs, quick
  install). No REST route, tool or console change.
- **Data:** no.
- **Breaking / rollout:** an installation that runs a released image on the
  published literal, or with no secret, stops at start and says why. Setting a
  private secret invalidates every token signed with the old one: console
  sessions renew through the cookie, but agent service tokens (365 days,
  `auth.service.ts:241`), extension tokens, open links and embed tokens stop
  working until re-issued. The release note has to say this, and name the
  order: set the secret, restart the API, restart agents.
- **Open questions:**
  1. Does "released build" include an image built without a version
     (`RANCH_VERSION=dev`)? Recommended yes, matching `isLocalInstall`; the
     Sentry rule says no.
  2. Should the browser pool proxy refuse the printed literal too? It cannot
     tell a released build from a local one; a flag set by the manifest
     (`k8s/deploy/50-browser-pool.yaml`) would be the way.

## K4 — Token checks name no algorithm (FR-003)

- **Status on current main:** open as a rule, low real exposure. No
  registration sets `verifyOptions.algorithms` or `signOptions.algorithm`; no
  verify site passes its own. The browser pool proxy already checks
  (`auth-proxy.mjs:45`).
- **Where:** the five registrations; the 11 verify sites inherit from them.
- **Fix:** inside `ranchJwtOptions` set `signOptions.algorithm: 'HS256'` and
  `verifyOptions.algorithms: ['HS256']`. No verify site changes.
- **Tests:** new `api/src/slices/setup/release/jwtOptions.spec.ts`: a
  `JwtService` built from `ranchJwtOptions` refuses a token signed HS384 with
  the same secret (fails before: accepted) and a hand-built unsigned token. The
  source-scan spec from A1 covers "every door": every registration uses the
  helper and no `verify(` call passes an `algorithms` option of its own.
- **Surfaces:** every token-checked route and socket, through module options.
- **Data:** no.
- **Breaking / rollout:** none expected. Every token the API has ever issued is
  HS256, the library default.
- **Open questions:** none.

---

## A2 — The tool dispatcher does not apply the tool's schema (FR-005, FR-006)

- **Status on current main:** open.
- **Where:** `api/src/slices/mcp/services/handlers/mcp-tools.handler.ts:537-542`.
  The raw `request.params.arguments` goes to the tool method. The `catch` at
  546-555 turns any thrown error into an `isError` result.
- **Fix:** in that handler, after the listing checks at 521-535 and before the
  call:
  - parse `request.params.arguments ?? {}` with `toolInfo.metadata.parameters`
    using `safeParse`;
  - on failure return an `isError` result that names the tool and each bad
    argument with its message (reuse the wording of
    `agent/peer/askAgent.tool.ts:199-205`, and `err` from
    `mcp/tooling.ts:37`);
  - on success call the method with `parsed.data`. A zod object drops unknown
    keys by default, which is exactly FR-005; no schema needs `.strict()`.
  - `ask_agent` keeps its own parse; it becomes redundant and can go in the same
    change or stay.
  - Optional, not required by the spec: `llm/data/llm.gateway.ts:49-58` and
    `skill/data/skill.gateway.ts:74-88` still hand a caller's object to a
    database update. Picking fields there is a second line that does not depend
    on the dispatcher.
- **Tests:**
  - Extend `api/src/slices/mcp/services/handlers/mcp-tools.handler.spec.ts`: a
    fake tool with a real schema, called with one declared and one undeclared
    argument, receives only the declared one (fails before); a wrong type is
    answered with `isError` and the method is not called (fails before).
  - New `api/src/slices/mcp/tool-arguments.spec.ts`, modelled on
    `mcp/tool-metadata.spec.ts`, which already loads every `*.tool.ts` and reads
    real metadata. For each of the 195 tools: the schema is a zod object, it
    drops an extra key, and it is not `passthrough`. This is the FR-006 walk and
    it also stops a future tool from opting out.
  - Specs that drive real tools through the handler and will now meet real
    schemas; name them in the task, do not send the checkpoint to the whole
    suite: `mcp/assistantBuiltFrom.spec.ts`, `mcp/assistantConversations.spec.ts`,
    `mcp/assistantGrantReach.spec.ts`, `mcp/narrowedLists.spec.ts`,
    `mcp/assistantBuild.di.spec.ts`, `mcp/assistantGrant.di.spec.ts`,
    `agent/toolCatalog/toolListingRecorder.di.spec.ts`.
- **Surfaces:** every assistant tool, for every caller kind (person, agent,
  assistant). No REST route or console change.
- **Data:** no.
- **Breaking / rollout:**
  - A call with a missing required argument or a wrong type is refused before
    the tool runs, where today the tool ran and failed later or coerced. A
    model that sends a number as a string now gets told.
  - `confirmed()` (`mcp/tooling.ts:1245-1253`) answers a missing `confirm` with
    "This will ... Ask the person to confirm, then call again with confirm:
    true". With a required boolean in the schema the dispatcher refuses first
    and that sentence is never reached. See the open question.
  - The single `.default()` (`rancher.tool.ts:1189`) starts to apply.
  - `docs/agent-tools.md` gains one line: the dispatcher applies the schema, so
    a tool reads only what it declares.
- **Open questions:**
  1. Missing `confirm`: keep the schemas and accept the generic refusal, or
     make `confirm` optional in the 42 declarations so the tool's own sentence
     still answers? The second keeps today's behaviour for the person and is
     the larger diff. A third way: the dispatcher's refusal for a missing
     `confirm` on a destructive tool says the same sentence, in one place.

---

## A7 — A password change, a disable or a delete does not end sessions (FR-036)

- **Status on current main:** open. Partly mitigated: `AuthService.refresh`
  refuses renewal for an account that is disabled or gone
  (`api/src/slices/user/auth/domain/auth.service.ts:164-169`). The session rows
  stay live, and a password change ends nothing.
- **Where:**
  - `api/src/slices/user/session/domain/session.service.ts:121-127`: `revoke`
    takes one session secret; its only caller is `AuthService.logout`
    (`auth.service.ts:181-183`).
  - `api/src/slices/user/session/domain/session.gateway.ts` and
    `data/session.gateway.ts:46-51`: no method ends every session of a user.
  - Password written without touching sessions:
    `api/src/slices/user/user/user.controller.ts:168` (route `update`, 134-173)
    and `api/src/slices/user/user/user.tool.ts:296` (`update_user`, 204-303).
  - Delete: `user.controller.ts:188-201`, `user.tool.ts:368-418`. The tool's
    description already says the person's sessions stop working.
- **Fix:**
  1. `ISessionGateway.revokeAllForUser(userId, exceptSessionId?)` and its Prisma
     implementation: one `updateMany` setting `revokedAt` where `userId` matches,
     `revokedAt` is null and the id is not the kept one. `SessionService` gets
     the matching method. `@@index([userId])` already exists
     (`session/session.prisma`).
  2. Disable and delete: a small wiring provider in the session slice that
     subscribes to `AgentAccessService.onDisabled` and `onRemoved`
     (`user/agentAccess/domain/agentAccess.service.ts:479-485, 628-640`). Both
     the route and the tool already announce through that service, so neither
     caller changes and the two paths cannot drift. Models to copy:
     `bridle/domain/consoleReach.service.ts:110-112`,
     `user/assistantAccess/assistantAccess.wiring.ts:52`.
  3. Password change: an explicit call after the update at the two sites. When
     the person edits their own account, keep the session they are in:
     `req.user.sid` on the route. On the tool path the caller party carries no
     session id today (`user/auth/domain/auth.types.ts:134-147`,
     `callerPerson` in `mcp/tooling.ts:202-209`); add an optional `sid` to the
     person party, filled from the bearer's `sid` or from the acting token's
     `sid` (`actingParty.service.ts:84-166` already carries and checks it).
     When someone else sets the password, end all of them.
  4. Recommended with it: `JwtAuthGuard` is stateless on purpose
     (`jwtAuth.guard.ts:28`), so an access token issued before the change keeps
     working until it expires, 15 minutes by default. See the open question.
- **Tests:**
  - `session/data/session.gateway.spec.ts` and
    `session/domain/session.service.spec.ts`: `revokeAllForUser` ends every live
    session of one user, keeps the named one, leaves other users alone.
  - `user/user.controller.spec.ts`: after a password update, the user's other
    sessions are not live (fails before).
  - `user/user.tool.spec.ts`: the same through `update_user`, and through
    `delete_user` (FR-054: same rule on both doors).
  - New wiring spec in the session slice: disabling and removing an account end
    its sessions.
  - `auth/domain/actingToken.spec.ts`: an acting token of an ended session is
    refused (already true through `isLive`; pin it).
- **Surfaces:** REST `PATCH /users/:id`, `DELETE /users/:id`; tools
  `update_user`, `delete_user`; both consoles notice only as a sign-out. No
  password-change screen exists in `app/`; `admin/` edits through the users
  pages and needs no change.
- **Data:** no migration. Rows are updated, not removed.
- **Breaking / rollout:** a person whose password is changed by someone else is
  signed out everywhere at the next renewal. Open chat sockets of an ended
  session stay open until they next authenticate.
- **Open questions:**
  1. Is the tail of an already-issued access token (up to `JWT_EXPIRES_IN`)
     acceptable after a password change? Spec 012 accepted it for sign-out.
     Story 9's independent test ("use the other browser") passes only after the
     next renewal under the smallest fix. Refusing at once means a cut-off the
     guard checks: an in-memory map of user id to "not before" time is enough
     because the API is one process, and it is rebuilt empty on restart, when
     the tail is at most 15 minutes old anyway.

## A27 — Two first-setup requests can both create an Owner (FR-039)

- **Status on current main:** open.
- **Where:** `api/src/slices/setup/init/domain/init.service.ts:27-55`: the count
  (34) and the create (39) are separate statements with no transaction or lock,
  and the password hash runs between them (43), which widens the gap.
- **Fix:** in `createOwner`: hash first; then one `prisma.$transaction` that
  takes a transaction-scoped advisory lock, counts Owners again, throws the
  existing `ConflictException` when one exists, and creates otherwise;
  `issueSession` stays after the transaction. Reuse the idiom at
  `api/src/slices/user/agentAccess/data/agentAccess.gateway.ts:219-221`
  (`pg_advisory_xact_lock(hashtext(...))`) with a fixed key for first setup. The
  loser gets today's 409 "System already initialized", which is what the story
  asks for. Do not add a partial unique index in this change: a database that
  already holds two Owner rows would fail to migrate.
- **Tests:** new `api/src/slices/setup/init/domain/init.service.spec.ts` (the
  slice has no spec today). With a Prisma double whose `$transaction` serialises
  callers and whose count reflects earlier creates: two concurrent `createOwner`
  calls yield one result and one `ConflictException` (fails before: two
  creates). Also pin that the lock statement runs before the count.
- **Surfaces:** REST `POST /setup/init`; the admin first-run page
  (`admin/slices/setup/init/stores/init.ts:33`) already shows the 409.
- **Data:** no.
- **Breaking / rollout:** none.
- **Open questions:** none. A double proves the order of statements, not the
  lock itself; if the plan wants the lock proven, that is one test against a
  real database (see Risks).

## A28 — A form on another site can drive a public route that writes (FR-040)

- **Status on current main:** open.
- **Where:**
  - `api/src/main.ts:55`: a form-body parser is registered for every route.
  - `api/src/main.ts:93-140`: the CORS callback reflects or allows origins but
    never refuses a request; a form post is not subject to it anyway.
  - `api/src/slices/setup/init/init.controller.ts:42-78`: `@Public()
    @Post('init')` reads its body with no check on where the request came from.
  - Nothing in `api/src` reads `Sec-Fetch-Site` or the content type.
- **Fix:** two layers, both global, so the rule is one place for every public
  writer listed in `api/src/slices/user/auth/guards/publicRoutes.spec.ts:20-68`.
  1. Stop parsing form bodies. No inbound route reads one: the only form posts
     in the tree are outbound (`mcpServer/oauth/data/mcpOauth.client.ts:107,
     139`), and uploads use per-route multipart interceptors. Remove
     `main.ts:55` and pass `bodyParser: false` to `NestFactory.create`, keeping
     the explicit `json({ limit: '2mb' })`. From memory of the Nest express
     adapter, it registers both parsers itself when they are not already
     present, so removing the line alone would not be enough; the test below
     settles it.
  2. A small global middleware in the `setup` slice: a request with an unsafe
     method that the browser marks as cross-site (`Sec-Fetch-Site: cross-site`)
     is refused with 403 unless its `Origin` is on the allowed list that CORS
     already computes (`staticOrigins`, `main.ts:93-140`; share the matcher, do
     not copy it). A request without the header (an agent runtime, a script,
     an older browser) passes, and is covered by layer 1. The embed widget and
     the extension send JSON from allowed origins, or are exempt by path if the
     plan finds one that is not.
- **Tests:** new `api/src/slices/setup/origin/crossSiteWrite.spec.ts` with
  supertest, on the model of `api/src/slices/setup/proxy/trust-proxy.spec.ts`:
  a form-encoded `POST /setup/init` reaches the controller with an empty body
  and is answered 400 (fails before: the Owner is created); a JSON post marked
  cross-site from an origin off the list is 403; the same post from an allowed
  origin, and one with no fetch metadata, pass.
- **Surfaces:** every REST route that writes; in practice the public ones.
  Admin and app consoles send JSON from allowed origins and notice nothing. The
  extension and the widget need a look during the task (allowed origin or no
  fetch metadata).
- **Data:** no.
- **Breaking / rollout:** an integration that posts form-encoded bodies to the
  API stops working. None exists in this tree; a fork may have one. With
  `CORS_ORIGIN` empty the API reflects any origin today, and layer 2 then has
  no list to check against: it should refuse cross-site writes only when a list
  is configured, and layer 1 carries the empty case.
- **Open questions:**
  1. One global rule for all routes (recommended, and what this section
     describes) or a check on the public writers only?

## A29 — An embed token has no maximum life (FR-038)

- **Status on current main:** open.
- **Where:** `api/src/slices/user/auth/domain/auth.service.ts:30`
  (`ADMIN_EMBED_MAX_TTL = '7d'`), `:275-283` (the limit applies only to a token
  carrying Owner or Admin, and as a 400 refusal), `:307` (signs with whatever
  life the caller asked for). DTO:
  `api/src/slices/user/auth/dtos/embedToken.dto.ts:61-68`, a shape check with no
  ceiling. Route: `auth.controller.ts:219-243`. `mintEmbedToken` has one caller.
- **Fix:** rename the constant to `EMBED_MAX_TTL` and apply it to every kind as
  a clamp: `expiresIn = min(requested, EMBED_MAX_TTL)`, using `durationToMs`
  already imported there. The response already returns `expiresAt`, so the
  caller sees what it got. Update the DTO description, the route summary
  (`auth.controller.ts:227`), `README.md:66-89`, and the admin texts at
  `admin/slices/setting/pages/settings/bridle.vue:74` and
  `admin/slices/user/apiKey/components/apiKey/CreateDialog.vue:72, 78`.
- **Tests:** `api/src/slices/user/auth/domain/auth.service.spec.ts:281-360`
  holds the mint cases (`1h`, `7d`). Add: a visitor token asked for 365 days
  expires at the limit (fails before); an admin token asked for 30 days gets
  the limit instead of a 400. No existing test asserts the 400, so none is
  weakened.
- **Surfaces:** REST `POST /auth/embed`; admin console copy; README. No
  assistant tool mints embed tokens.
- **Data:** no. Tokens already issued keep the life they were signed with.
- **Breaking / rollout:** an integration that asks for a longer life gets a
  shorter token without an error and must read `expiresAt`. The admin kind stops
  answering 400 for a long request. Say both in the release note.
- **Open questions:**
  1. The value of the limit. 7 days is the existing admin cap; the README
     advises short lives. Whether any installation mints longer tokens is not
     visible from this tree.
  2. Clamp for the admin kind as well (what scenario 3 of the story says), or
     keep the refusal there?

## A31 — Signing out in one tab leaves the others signed in (FR-037)

- **Status on current main:** open in both consoles.
- **Where:**
  - `admin/slices/user/auth/stores/auth.ts:201-214` (`logout`), `:105-112`
    (`clearToken`, which removes the `ranch.session` marker, key at `:24`).
    `admin/slices/user/auth/plugins/auth.ts` listens to `visibilitychange`
    only.
  - `app/slices/user/auth/stores/auth.ts:223-235` (`logout`), `:117-124`
    (`dropToken`). `app/slices/user/auth/plugins/auth.ts` listens to
    `visibilitychange` only, client side, and skips `init()` on the share page.
  - Nothing listens for a sign-out made elsewhere. The only `storage` listeners
    are the queue mirrors in `admin/slices/bridle/stores/bridle.ts:1846` and
    `app/slices/bridle/stores/bridle.ts:2755`.
- **Fix:** the same change in both stores and both plugins.
  1. `logout()` writes a dedicated key, `ranch.signedOut`, with a timestamp,
     after clearing its own state.
  2. The auth plugin registers a `storage` listener for that key. In the tab
     that hears it, run the local half only: drop the token, set `user` to
     null, make no API call and leave `ranch.session` alone (the tab that
     signed out already removed it), then go to the console's sign-in route the
     way the existing callers do (`admin/slices/common/components/layout/Sidebar.vue:57-60`,
     `app/slices/common/components/layout/Provider.vue:226-229`).
  3. Setting `user` to null is enough to empty the page: the account-scope
     plugins (`admin|app/slices/user/auth/plugins/accountScope.client.ts`) watch
     the signed-in id synchronously, reset every account store and close the
     live channels.
  4. Put the "local half" in one store action (`signedOutElsewhere()`), so the
     listener and the test call the same thing.
  5. Add the new key to the kept-keys list checked by `storageKeys.test.ts` in
     both consoles, if the sweep there would otherwise remove it.
- **Tests:** no auth store test exists in either console. New
  `admin/slices/user/auth/stores/auth.signOut.test.ts` and its twin in `app/`,
  on the model of `admin|app/slices/bridle/stores/bridle.queue.test.ts` (bun
  test, a `window` stand-in that keeps listeners): `logout()` writes the key
  (fails before); a `storage` event for the key clears token and user and makes
  no request (fails before).
- **Surfaces:** admin console and app console, slice `user` (a twin slice: both
  change in one commit, and the PR says so). No API change. The extension keeps
  its own token and is out of scope.
- **Data:** no. One new `localStorage` key.
- **Breaking / rollout:** none. `storage` events do not fire in the tab that
  wrote the key, and do not cross origins, so the two consoles on separate
  origins do not sign each other out. If an installation serves both consoles
  from one origin they would; the existing `ranch.session` marker already has
  that property.
- **Open questions:** none. The team's rule asks for a browser check on any UI
  change: two tabs, at both widths, in both consoles, even though no component
  file changes.

---

## Shared helpers

| Helper | Where it goes | Used by |
|---|---|---|
| `isReleasedBuild(env)` | `setup` slice; `isLocalInstall` becomes its inverse | A1, and any other finding that must tell a released build (FR-042's key, FR-001's wording "released build") |
| `resolveSigningSecret(env)` with the list of printed values | `setup` slice, beside the above | A1; the same shape serves other secrets with a published default (agent-channel key at `agent/data/argo-workflow.gateway.ts:22`, retrieval key at `setup/infraConfig/.../infraConfig.gateway.ts:60`) if their findings want it |
| `ranchJwtOptions(config, signOptions?)` | `user/auth`, exported for the four other modules | A1, K4 |
| Source-scan spec for registrations | beside the helper, model `user/auth/guards/publicRoutes.spec.ts` | A1, K4 |
| Dispatcher parse | `mcp/services/handlers/mcp-tools.handler.ts` | A2; every later finding that relies on "a tool receives only declared arguments" |
| Walk spec over every tool | `mcp/tool-arguments.spec.ts`, model `mcp/tool-metadata.spec.ts` | A2, FR-006 |
| `SessionService.revokeAllForUser(userId, exceptSessionId?)` | `user/session` | A7; any finding that needs "end this person's sessions" |
| Session wiring on `onDisabled` / `onRemoved` | `user/session` | A7 |
| Optional `sid` on the person party | `user/auth/domain/auth.types.ts`, `mcp/tooling.ts` (`callerPerson`) | A7 on the tool path |
| Allowed-origin matcher shared by CORS and the cross-site check | `setup` slice, lifted from `main.ts:93-140` | A28; note the branch `feat/RANCH-44-wildcard-origins` changes the same lines |
| Advisory-lock idiom | already at `user/agentAccess/data/agentAccess.gateway.ts:219-221` | A27 |

## Suggested order

1. **A1 + K4 together**, with the recipes and the release note. One PR: helper,
   five modules, `main.ts`, Makefile, terraform validation, docs. It is the one
   change an operator must act on, so it should not hide inside a larger one.
2. **A2**: dispatcher parse and the walk spec. Independent of everything else
   and the widest in effect; land it early so later tool work is tested against
   it.
3. **A7**: sessions. Needs nothing from 1 or 2.
4. **A27 + A28**: same slice and the same route; A28 also touches `main.ts`, so
   it goes after 1 to avoid two PRs editing `bootstrap()` at once.
5. **A29**: one function and copy.
6. **A31**: twin consoles, last, with the browser check.

Items 3, 5 and 6 can run in parallel with 2; only 1 and 4 share a file.

## Risks

- **Rotation is the real cost of A1.** Installations on the published literal
  stop starting on upgrade, and setting a private secret ends every outstanding
  token, including the 365-day agent service tokens. Agents must be restarted
  after the API. The Argo CD recipe has no secret at all today, so every
  installation made with it is affected.
- **`generate-swagger` and console image builds boot the module graph with no
  secret.** The refusal must stay keyed on `RANCH_VERSION`, which those steps
  do not set. A later change that sets the version earlier in a Dockerfile
  would break the build; the source-scan spec cannot see that.
- **A2 changes what models experience.** Missing required arguments and wrong
  types are refused where they were tolerated. Seven handler-driven specs meet
  real schemas for the first time. The `confirm` wording is a decision, not a
  detail.
- **The undeclared-argument scan is a heuristic.** It found no tool that reads
  an undeclared key, and the five hits were checked by hand, but a key read
  through a helper two calls deep would not show. The walk spec plus the seven
  specs above are the safety net.
- **A7 leaves a tail** of up to one access-token life unless the guard gains a
  cut-off, and leaves open sockets of ended sessions connected until they next
  authenticate.
- **A27's lock is proven by statement order, not by contention,** unless one
  test runs against a real database.
- **A28 layer 1 rests on Nest adapter behaviour recalled from memory**
  (`bodyParser: false` needed so the adapter does not add the form parser
  back). The supertest spec is the proof; multipart uploads and the MCP
  JSON-RPC route must be exercised in the same spec or by hand, and the 2mb
  JSON limit must survive.
- **A28 layer 2 and RANCH-44 edit the same origin code.** Whichever lands
  second rebases onto the other's matcher.
- **A29 turns an error into a silent shortening.** Callers that ignore
  `expiresAt` find out when the token expires.
- **Same pattern, other secrets.** The agent-channel key, the retrieval key and
  the browser pool token also have published defaults. They are outside these
  findings; if another section of this feature covers them, it should reuse
  `resolveSigningSecret`'s shape rather than grow a second one.
