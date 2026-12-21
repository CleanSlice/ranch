# Research: stored secrets and the extension (Stories 10 and 11)

Scope: K3, K2, K1, A16, A22, A25 (FR-041..FR-048) and A12, A32 (FR-049, FR-050).
Method: read-only survey of the working tree with Grep, Glob and Read. Nothing
was built, run or tested, so every statement below is a reading of the code,
not a measured result. Line numbers are those of the tree at the time of the
survey. Paths are relative to the repository root.

Status in one line: all eight findings are open on the current tree. Seven are
defects still in place; K1 is correct in behaviour and needs only the naming
change the requirement asks for.

---

## K3 — Stored secrets are readable in the database (FR-041, FR-042, FR-043)

- **Status on current main:** open. No column is encrypted; `PrismaService`
  (`api/src/slices/setup/prisma/prisma.service.ts`) is a bare `PrismaClient`
  with no `$extends` and no middleware anywhere in `api/`. `api/src/main.ts:163-169`
  only warns when the signing secret is unset; nothing refuses to start.

- **Where (inventory of every stored secret in the database):**

  | Model.column | Defined | Writes | Reads | Leaves the API to |
  |---|---|---|---|---|
  | `LlmCredential.apiKey` | `api/src/slices/llm/llm.prisma:11` | `llm/data/llm.gateway.ts:43` (create), `:53` (update, data passed through); `llm.mapper.ts:29` | `llm.gateway.ts:21,28,36`; `llm.mapper.ts:14` | Argo manifest env `LLM_API_KEY` (`workflow/data/argo-workflow.gateway.ts:220`, `agent-workflow.manifest.ts:168`); provider calls in `llm/data/llmHealth.gateway.ts:23-27`, `chat/domain/chatInsight.service.ts:724-778`, `paddock/evaluation/data/paddockSandbox.ts:141-164`, `paddock/evaluation/domain/evaluation.service.ts:387-406`, `paddock/scenario/data/scenarioGenerator.gateway.ts:92` |
  | `McpServer.authValue` | `mcpServer/mcpServer.prisma:20` | `mcpServer/data/mcpServer.gateway.ts:46`, `:57-67`; `mcpServer.mapper.ts:40`; seeder `mcpServer/domain/mcpServer.seeder.ts:82` | `mcpServer.gateway.ts:21,29,38`; `mcpServer.mapper.ts:22` | runtime (`MCP_SERVERS_B64` at `argo-workflow.gateway.ts:102`; `agent/agent/agent.controller.ts:557`); the MCP server itself (`mcpServer/domain/mcpProbe.service.ts:75`, `mcpProbe.tool.ts:102`) |
  | `McpOauthState.codeVerifier` | `mcpServer/mcpServer.prisma:49` | `mcpServer/oauth/domain/mcpOauth.service.ts:297` | `:345`, used `:376` | the OAuth token endpoint; lives about ten minutes |
  | `Setting.value` (secret keys) | `setting/setting.prisma:6` | `setting/data/setting.gateway.ts:113` (upsert), `:132-164` (writeBy); platform writes through `upsert` at `setting/data/infraConfig.gateway.ts:235`, `rancher/domain/rancher.service.ts:356`, `knowledge/data/knowledgeConfig.gateway.ts:81` | `setting.gateway.ts:65-81,83,93,104` | S3 clients (`agent/templateFile/data/templateFile.gateway.ts:233-267`, `agent/file/data/file.gateway.ts:1277`, `aws/s3/s3.repository.ts:169`, `textract.repository.ts:161`), manifest env (`BRIDLE_API_KEY`, the AWS pair), `githubTokenCheck.service.ts:39`, `knowledgeConfig.gateway.ts:24-27`, `reins/lightrag/*` |
  | `AssistantSettingPin.value` | `agent/assistantBuild/assistantSetting.prisma:23` | `agent/assistantBuild/domain/assistantSetting.service.ts:220-274` (`onWrite`), `:287` (`applyExact`) | `:184-190`, `:196`, `:93` | same destinations as the setting it copies |
  | `AgentPeer.token`, `AgentPeer.outboundToken` | `agent/peer/peer.prisma:35,37` | `agent/peer/data/peer.gateway.ts:88-101`, `:126-137` | `:26,54,62,73`, **`:80` `findByToken` (equality lookup, `@unique`)**; `peer.mapper.ts:18-19` | the peer installation (`agent/peer/domain/delegation.service.ts:242-243`, `peer.service.ts:684-685`) |
  | `AgentEventDestination.webhookUrl`, `.botToken` | `agent/event/agentEvent.prisma:158-159` | `agent/event/data/agentEvent.gateway.ts:533-556` | `:526`; `agentEvent.mapper.ts:104-107` | the notification channel (`agent/event/domain/agentNotification.worker.ts:226-239`, `notificationDestination.service.ts:117,129-134`) |
  | `AgentShareLink.token` | `agent/shareLink/shareLink.prisma:14` | `agent/shareLink/data/shareLink.gateway.ts:40,53` | `:20`, **`:27` `findByToken` (equality lookup, `@unique`)** | the link's owner, by design (see open questions) |
  | `Template.manifestJson`, `Template.sourceUrl` | `agent/template/template.prisma:27` | `templateInstall.service.ts:280,293` | `template.mapper.ts:26-31` | handled by A25 (strip, not encrypt) |

  Secret setting keys today: `integrations.github_pat`, `integrations.bridle_api_key`,
  `integrations.aws_access_key_id`, `integrations.aws_secret_access_key`,
  `knowledge.api_key`, `infrastructure.lightrag_api_key`, and every key the
  catalogue does not know (`settingIsShown` is default-deny).

  Already hashed, no change: `ApiKey.keyHash` (`user/apiKey/apiKey.prisma:4`),
  `Session.secretHash` (`user/session/session.prisma:7`), `User.password` (K2).
  Not in the database: channel bot tokens and OAuth token bundles live in the
  agent's secret store in workspace storage, which the spec leaves out of this
  feature. No credential in `IntegrationAccount`, `BrowserSession`, `Agent.config`,
  `Source`, `Knowledge`, `AgentDelegation`, `AgentNotification.payload`.

  No raw SQL touches these tables and no query includes a secret-bearing
  relation with its columns. Two scripts build their own client and bypass
  `PrismaService`: `api/src/scripts/purgeRussianChats.ts`,
  `api/src/slices/chat/calibration/main.ts` (neither reads the tables above).

- **Fix:**

  1. **One place for encryption: a Prisma client extension**, in a new folder
     `api/src/slices/setup/prisma/secretColumns/`, driven by one table of
     `model.column` entries. It is the only choice that is a single place and
     also covers transaction clients (`tx.` in `setting.gateway.ts:132-164`),
     the cast client in `assistantSetting.service.ts` (`IPinClient`), the
     seeders and the platform `upsert` calls. It also keeps the comparison in
     `assistantSetting.service.ts` `onWrite` (`same(approved, change.after)`)
     working on plain values with no change. The alternative, encrypting in
     mappers and gateways, is about twenty sites in twelve files and has to
     thread decrypted values into the pin hook.
     - Files: `secretColumns.ts` (the table), `secretEnvelope.ts` (seal, open,
       `isSealed`), `secretColumns.extension.ts` (query component: seal `data`
       on create/update/upsert/createMany, open results), wired in
       `prisma.service.ts`.
     - `Setting.value` and `AssistantSettingPin.value`: seal every value, not
       only secret keys. `SettingMapper.toUpdate` carries no group or name, so
       the extension cannot tell a secret key from a plain one on update, and
       a key's classification can change later. Nothing filters on `value`.
  2. **Envelope:** `enc:v<keyVersion>:<base64url(nonce12 | ciphertext | tag16)>`,
     AES-256-GCM from `node:crypto`, a fresh 12-byte nonce per value,
     `model.column` as additional authenticated data so a value cannot be moved
     between columns. Read: open only when the prefix is there, otherwise
     return the value as legacy plain text. Write: seal when a key is
     configured. The upgrade pass skips values that already carry the prefix,
     which is what makes a second run a no-op (FR-043). The version number is
     there so a later key change does not need a format change.
  3. **Equality lookups need a digest column.** A random nonce makes
     `findUnique({ where: { token } })` impossible. Add `tokenHash String? @unique`
     (SHA-256) to `AgentPeer` and, if it is in scope, `AgentShareLink`; move
     `@unique` from `token` to `tokenHash`; `findByToken` hashes its argument.
     `AgentPeer.token` cannot become hash-only: it is sent out again at
     `delegation.service.ts:243`.
  4. **State of the installation:** a one-row model in the `setup/prisma`
     slice, for example `SecretEncryptionState { keyVersion, check, encryptedAt }`,
     where `check` is a sealed constant. It answers two questions at start
     without touching business tables: "was this database encrypted" and "is
     this the right key". A marker is safer than "any sealed value exists": an
     installation with no secrets yet would otherwise never start refusing.
  5. **Start-up check and the one-time pass**, one boot service in
     `api/src/slices/setup/` called before `app.listen` in `main.ts`, beside
     the signing-secret check that another part of this feature adds:

     | State row | Key in env | Result |
     |---|---|---|
     | present | absent | refuse to start, with the name of the setting to supply |
     | present | present, `check` does not open | refuse to start: wrong key |
     | present | present, opens | start; seal any plain value found (covers rows written by an older pod) |
     | absent | present | seal every listed column, backfill `tokenHash`, write the row, start |
     | absent | absent | start; on a released build warn the Owner; from source, say nothing |

     "Released build" is read from the baked `RANCH_VERSION`
     (`Dockerfile`: `ARG RANCH_VERSION=dev`), never from `NODE_ENV`, which is
     `dev` in the shipped manifest (`k8s/deploy/30-api.yaml`). The check must
     skip when there is no `DATABASE_URL`: swagger generation in the image
     build runs the Nest lifecycle with no database
     (`setting/data/infraConfig.gateway.ts:105` already tolerates this).
     The pass runs in the API process, not in the migration init container,
     which receives only `DATABASE_URL` (`k8s/deploy/30-api.yaml:21-37`,
     `terraform/modules/apps/templates/ranch-api-deployment.yaml.tftpl:30`).
     Precedent for a data pass at start: `reins/migration/domain/migration.service.ts:43`.
  6. **Where the key is supplied**, mirroring the signing secret in each
     recipe (suggested name `RANCH_ENCRYPTION_KEY`, 32 random bytes, base64):
     - Terraform: `terraform/modules/apps/main.tf:39-42` (variable), `:115-128`
       (`ranch-secrets`), `templates/ranch-api-deployment.yaml.tftpl:65-75`
       (secretKeyRef), `terraform/environments/*/variables.tf`, `main.tf`,
       `terraform.tfvars.example`, `.github/workflows/terraform.yaml:12,73`,
       `terraform/README.md:62,72,150,260,290`.
     - Plain manifests: `k8s/deploy/30-api.yaml:62-66`, `optional: true` so an
       installation without the key still starts.
     - `k8s/platform/api/deployment.yaml`: this recipe passes no secret of that
       kind at all today (no signing secret either); it needs the same entry.
     - Source run: `api/.env.example`, commented out. `api/docker-compose.yml`
       holds only infrastructure services, the API is not one of them.
     - `docs/operations/secret-rotation.md`: a section for this key.

- **Tests:**
  - New `api/src/slices/setup/prisma/secretColumns/secretEnvelope.spec.ts`:
    round trip, legacy plain text read back unchanged, wrong key refused,
    a sealed value is not sealed twice.
  - New `secretColumns.census.spec.ts`: reads every `*.prisma` file and fails
    on a column whose name looks like a secret (`key`, `token`, `secret`,
    `password`, `authValue`, `webhookUrl`, `value` on the two setting models)
    that is not filed as sealed, hashed or not-a-secret. This is the check
    that fails before the fix and passes after, and it keeps new columns honest.
  - New spec for the boot service: the five rows of the table above, and the
    pass run twice leaves the same bytes.
  - Extend `api/src/slices/agent/peer` gateway spec: `findByToken` finds a row
    by digest.
  - The one check for FR-041: with a key set, a created `LlmCredential` row
    read through an unextended client holds no trace of the value.

- **Surfaces:** no route, tool or console screen changes shape. Deploy recipes
  change (all three, plus the Terraform workflow and both READMEs). The Owner
  warning needs a surface (see open questions).

- **Data:** yes. A schema migration (`SecretEncryptionState`, `tokenHash`
  columns, moved unique index) and a data pass at first start with a key.

- **Breaking / rollout:** an installation that never sets the key notices only
  the warning. One that sets it cannot go back to an older image afterwards:
  the old code would hand sealed strings to providers. Ship a decrypt script
  under `api/src/scripts/` and say so in the release note. The plain manifest
  and the Terraform template use `strategy: Recreate` with one replica, so no
  old pod reads while the pass runs; `k8s/platform/api/deployment.yaml` names
  no strategy and would roll.

- **Open questions:**
  1. Is `AgentShareLink.token` a stored secret under FR-041? It is plain on
     purpose (the owner re-reads the link; the write-only census exempts
     `ShareLinkDto.token`). Sealing it costs one digest column.
  2. FR-041 says a value is decrypted "only where it is handed to the runtime
     or the provider". The extension opens values on read, so they are plain
     in process memory as today. A literal reading needs a sealed type carried
     through every use site listed in the inventory. Recommended reading:
     encrypted at rest, with the write-only census as the guard on answers.
  3. Where does the Owner see the warning? A log line alone reaches nobody.
     The signing-secret check needs the same surface; decide once for both.
  4. Key rotation: the envelope carries a version, but a re-encrypt command is
     not planned here. In or out of this release?
  5. Which path is the "quick-install" the spec says generates both values?
     `scripts/ensure-env.mjs` copies `.env.example` once and generates
     nothing; `scripts/init.sh:92` does the same; `cli/` generates no secret.

---

## K2 — Passwords are hashed with bcrypt at cost 10 (FR-044)

- **Status on current main:** open.

- **Where:**
  - `api/src/slices/user/auth/domain/auth.service.ts:11` (import), `:26`
    (`BCRYPT_ROUNDS = 10`), `:81` (`bcrypt.compare`, the only compare site),
    `:124` (hash at registration).
  - `api/src/slices/user/user/data/user.gateway.ts:12`, `:39` (create), `:59` (update).
  - `api/src/slices/setup/init/domain/init.service.ts:10`, `:43` (first Owner).

- **Fix:** one helper, `api/src/slices/user/auth/domain/passwordHash.ts`,
  with `hash(plain)`, `verify(plain, stored)` and `needsRehash(stored)`; the
  five sites above call it and the three `BCRYPT_ROUNDS` constants go.
  - Form recognition by prefix: `$argon2id$` is the new form, `$2a$`, `$2b$`,
    `$2y$` the old one. `verify` picks the algorithm from the prefix.
  - `needsRehash` is true for a bcrypt hash and for an argon2id hash whose
    parameters are below the current ones.
  - In `login()` (`auth.service.ts:69-102`), after a successful match and the
    disabled check, re-save when `needsRehash` says so. A failed re-save is
    logged and does not fail the sign-in.
  - Parameters: argon2id, memory 19456 KiB, 2 passes, 1 lane (the OWASP
    minimum). The API pod limit is 768Mi (`k8s/deploy/30-api.yaml:146`), so
    19 MiB per sign-in is safe; SC-006 asks for a sign-in under one second.
  - Library: `@node-rs/argon2` (MIT). It ships prebuilt binaries as optional
    per-platform packages and has no install script, which matters because
    the image installs with `--ignore-scripts`. It runs on Node (jest) and on
    Bun (the image). Fallback if it fails on the Bun image or on Windows:
    `hash-wasm` (MIT, WebAssembly, no native code). Not `Bun.password`: jest
    runs under Node. Not Node's built-in argon2: it needs a newer Node than
    the types this project pins, and is unverified on Bun.
  - `bcrypt` stays as a dependency, for verifying old hashes only.

- **Tests:** extend `api/src/slices/user/auth/domain/auth.service.spec.ts`
  (it already builds a bcrypt fixture at `:122`). The check: an account stored
  with a bcrypt hash signs in, and the value passed to the user update starts
  with `$argon2id$`. Second case: a wrong password re-saves nothing. New
  `passwordHash.spec.ts` for the three functions.

- **Surfaces:** `POST /auth/login`, registration, user create and update
  routes and tools, first-run setup. No console change.

- **Data:** no migration; `User.password` keeps its type. Rows change one at
  a time as people sign in.

- **Breaking / rollout:** nothing visible. An account that never signs in
  keeps its bcrypt hash; a rollback to an older image would lock out accounts
  already converted.

- **Open questions:** the library has to be proven on the Bun image and on a
  Windows development machine before it is fixed in the plan; neither was run
  here.

---

## K1 — Weak digests used as checksums carry no name that says so (FR-045)

- **Status on current main:** open in naming only. No weak digest protects
  anything.

- **Where:**
  - MD5: `api/src/slices/agent/file/domain/selectedFiles.ts:201`,
    `api/src/slices/agent/file/domain/workspaceArchive.service.ts:182`; the
    field `md5` in `import.types.ts:19`; compared with the storage ETag at
    `workspaceArchive.service.ts:254,403`. MD5 is dictated by the storage
    ETag of a single-part object.
  - SHA-1: `api/src/slices/skill/domain/skillOrder.service.ts:33-39`, an
    order version over `id:sortOrder` lines. Nothing is persisted.
  - Every other digest in `api/` is SHA-256.

- **Fix:** one helper per purpose, named for it.
  `etagChecksum(buffer)` in `agent/file/domain/` with a comment that MD5 is
  the storage's choice and detects change, not tampering; rename the field
  `md5` to `etagChecksum`. `skillOrder.service.ts` moves to SHA-256 under the
  name `orderFingerprint` (nothing stored, nothing to migrate).

- **Tests:** new `api/src/slices/setup/` census spec that walks `api/src` and
  fails on `createHash('md5')` or `createHash('sha1')` outside a function
  whose name contains `checksum` or `fingerprint`. Fails before, passes
  after. Existing specs to update for the rename: `selectedFiles.spec.ts:195-210`,
  `workspaceArchive.service.spec.ts`, `file.tool.spec.ts:131`,
  `file.tool.proposals.spec.ts:94`, `skillOrder.service.spec.ts`.

- **Surfaces:** none. `md5` is internal, in no DTO.

- **Data:** no.

- **Breaking / rollout:** none. The order version string changes once; a
  console holding an old one reorders after a reload.

- **Open questions:** none.

---

## A16 — Destination settings can be changed by an Admin (FR-046)

- **Status on current main:** open.

- **Where:** `api/src/slices/setting/domain/ownerOnlySettings.ts`:
  `OWNER_ONLY_SETTING_GROUPS = ['rancher']`, `OWNER_ONLY_SETTING_KEYS = ['agent_defaults.image']`,
  and a header comment saying `integrations` and `infrastructure` are left
  out on purpose. The predicate `ownerOnlySettingRefusal(group, name)` is
  already asked at all four write surfaces: `setting.controller.ts:172-186`
  (`assertMayWrite`, used by PUT `:128` and DELETE `:154`),
  `rancher/rancher.tool.ts:1210-1213` (`upsert_setting`),
  `setting/setting.tool.ts:133-136` (`delete_setting`). So the list is the
  change; routes and tools already agree (FR-054).

- **Fix:**
  - Add a second list, `DESTINATION_SETTING_KEYS`, with its own refusal text
    and code (the existing text speaks of what the assistant is built from):
    `infrastructure.argo_url`, `infrastructure.api_public_url`,
    `infrastructure.lightrag_url`, `integrations.bridle_url`,
    `integrations.ranch_api_url`, `integrations.s3_endpoint`,
    `integrations.s3_endpoint_agent`, `integrations.s3_bucket`, `knowledge.url`.
  - `ownerOnlySettingRefusal` returns the destination refusal for those keys.
    No call site changes. Platform writes (`settings.upsert`) are untouched.
  - Admin console: the fields for these keys are read-only with one line of
    explanation for an Admin who is not the Owner:
    `admin/slices/setting/pages/settings/bridle.vue:13`, `knowledge.vue:33,44`,
    `rancher.vue:5`, the storage fields under `admin/slices/setting/utils/`,
    and first-run setup `admin/slices/rancher/components/rancher/setup/Provider.vue:55`.
  - Docs in the same change: `docs/agent-tools.md:709` and `:847-854`, the
    header comment of `ownerOnlySettings.ts`, `.specify/memory/constitution.md`.

- **Tests:** new cases in the spec beside `ownerOnlySettings.ts` (or
  `setting.controller.spec.ts`): walk the destination list and expect a 403
  for an Admin through the route and a refusal through both tools, and a
  success for the Owner. Fixtures to move: `agent/assistantBuild/domain/assistantSettings.spec.ts`
  uses an Admin writing `integrations.s3_bucket`, `integrations.ranch_api_url`,
  `integrations.bridle_url` and `infrastructure.argo_url` in many cases
  (around `:457`, `:490`, `:699`, `:1058`, `:1292`, `:1453-1551`); they need
  a key that stays Admin-writable, or an Owner caller.

- **Surfaces:** REST (PUT and DELETE settings), assistant tools
  (`upsert_setting`, `delete_setting`), admin console. The app console has no
  page for these keys (checked: no match in `app/`).

- **Data:** no.

- **Breaking / rollout:** an Admin who is not the Owner can no longer change
  these nine settings, in the console or through the assistant. The refusal
  must say who can.

- **Open questions:** are these six also destinations? `infrastructure.agents_namespace`,
  `infrastructure.reins_bucket`, `knowledge.s3_bucket`, `integrations.secret_provider`,
  `integrations.aws_secret_prefix`, `integrations.aws_region`. Each decides
  where data or secrets go; the audit named only the nine above.

---

## A22 — Template files reach an agent's secret store (FR-047)

- **Status on current main:** open, on both sides: a template accepts files
  under secret-store paths, and both copy loops carry them into an agent.

- **Where:**
  - Rule that exists but is not asked here:
    `api/src/slices/agent/file/domain/secretStorePaths.ts`
    (`SECRET_STORE_PATHS`, `isSecretStorePath`, `SECRET_STORE_REFUSAL`).
  - Copy: `api/src/slices/agent/file/data/file.gateway.ts` `seedFromTemplate`
    `:568-614` (skips only `.agent/`) and `resyncFromTemplate` `:620-684`
    (skips `AGENT_OWNED_PREFIXES` at `:132`, which does not include
    `browser-state/`). Callers: `agent/agent/domain/agentDeploy.service.ts:72,114`.
  - Write: `api/src/slices/agent/templateFile/data/templateFile.gateway.ts`
    `save` `:100-132`, `uploadMany` `:134-160`, `assertSafePath` `:196-205`.
    Callers: `templateFile.controller.ts:56-72` (PUT content), `:74-129`
    (upload, which **wipes at `:124` before writing at `:125`**),
    `rancher/rancher.tool.ts:820-868` (`write_template_file`),
    `agent/templateInstall/domain/templateInstall.service.ts:482-513`,
    `rancher/domain/rancher.service.ts:422`.

- **Fix:**
  - `assertSafePath` in `templateFile.gateway.ts` refuses `isSecretStorePath(rel)`
    with `SECRET_STORE_REFUSAL`. That covers `save` and `uploadMany` and so
    every caller.
  - The upload route validates all paths before the wipe.
  - `templateInstall.service.ts` `uploadAgentFiles` skips such an entry and
    adds a warning to the install result, so one bad file does not fail an
    install.
  - `seedFromTemplate` and `resyncFromTemplate` skip `isSecretStorePath(rel)`;
    seed also skips `isRuntimeOwned` (`agent/file/domain/importPath.ts`).
    This is the half that protects installations whose templates already
    hold such files.
  - One-time sweep at start: delete keys under the secret-store paths in
    every template prefix, logged by count, never by content.

- **Tests:** extend `api/src/slices/agent/file/data/file.gateway.resync.spec.ts`
  with seed and resync cases for `browser-state/`, `data/secrets/`,
  `data/channels/`, `data/channels.json`. The check: a template listing that
  holds such a key produces no copy to the agent. New
  `api/src/slices/agent/templateFile/data/templateFile.gateway.spec.ts`:
  `save` and `uploadMany` refuse; a controller case that a refused upload
  wipes nothing. Add the template file surfaces to section 6 of
  `api/src/slices/setup/writeOnly/writeOnly.census.spec.ts`.

- **Surfaces:** REST (template file content and upload), assistant tools
  (`write_template_file`, template install), deploy and redeploy of an agent.
  No console change beyond showing the refusal.

- **Data:** yes, the sweep of template storage. No database change.

- **Breaking / rollout:** a template that relied on shipping a file under
  those paths stops doing so. None should; the install warning says which
  file was left out.

- **Open questions:** none.

---

## A25 — A template read returns the stored manifest whole (FR-048)

- **Status on current main:** open for reads. Export is already safe:
  `templateExport.service.ts:199-215, 325-373` rebuilds the server list with
  `$secret:` references.

- **Where:**
  - Stored whole: `api/src/slices/agent/templateInstall/domain/templateInstall.service.ts:266`,
    persisted at `:280` and `:293`.
  - Returned whole: `api/src/slices/agent/template/data/template.mapper.ts:26-31`
    copies `manifestJson` and `sourceUrl` into the entity, and every answer
    is built from that entity: routes in `agent/template/template.controller.ts`
    (`:82`, `:94`, `:108`, `:130`, `:155`, `:189`, `:207`, `:225`, all through
    `show()` `:264` and `templateVisibility.service.ts:98-129`); tools in
    `rancher/rancher.tool.ts` (`list_templates` `:592-614`, `get_template`
    `:616-646`, `:687`, `:766`) and `agent/template/templateAdmin.tool.ts`
    (`:175-181`, `:294-295`, `:348-353`, `:421`, `:458`, `:544`, `:554`).
  - The presenter exists and is used only for previews:
    `agent/templateInstall/domain/manifestAsRead.ts`.

- **Fix:**
  - Store `manifestAsRead(manifest)` at `templateInstall.service.ts:266`.
    `bootstrapMcpServer` (`:399-417`) keeps reading the parsed manifest, so a
    literal credential still reaches `McpServer.authValue`, where K3 seals it.
  - Apply the same function in `TemplateMapper.toEntity`, the one place every
    answer passes, so an old row is safe even before the rewrite. Move
    `manifestAsRead.ts` to `agent/template/domain/` and re-export it from the
    install slice, so `template` does not import from `templateInstall`.
  - Strip user-info from `sourceUrl` in the same mapper and at install.
  - One-time rewrite of existing rows in the start pass K3 adds.

- **Tests:** `api/src/slices/agent/templateInstall/templateInstall.tool.spec.ts`
  already has a literal-credential fixture (`:34`, `:167`): assert the row
  handed to the gateway holds no literal. Add `list_templates` and
  `get_template` to `api/src/slices/mcp/tool-secrets.spec.ts` with the
  sentinel inside `manifestJson`; that is the check that fails before and
  passes after. Add `ITemplateGateway` to `SECRET_BEARING` and its presenter
  to `PRESENTERS` in `writeOnly.census.spec.ts`. New `template.mapper.spec.ts`.

- **Surfaces:** every template route and tool listed above. No console reads
  `manifestJson` (only the generated SDK mentions it).

- **Data:** yes, a rewrite of `Template.manifestJson` and `sourceUrl`. No
  schema change.

- **Breaking / rollout:** none expected. A reinstall of a template whose
  stored manifest carried a literal now needs the credential supplied again;
  export already behaved that way.

- **Open questions:** none.

---

## A12 — A hand-over includes cookies of the API host and Ranch's own sessions (FR-049)

- **Status on current main:** open. The extension leaves Ranch out only by
  the tab's host name.

- **Where:**
  - Collection: `extension/popup.js` `readSite(tab)` `:361-384` (cookie read
    at `:376`, kept at `:381`).
  - Count and the only exclusion: `renderMain` `:691-776` (`:698-708`, and
    `ranchHosts` / `isRanch` at `:716-719`).
  - Sent: `sendToIntegrations` `:902-906`, `sendToAgents` `:950-962`.
  - API accepts what it is given:
    `api/src/slices/browser/browser.extension.controller.ts:157-167`,
    `api/src/slices/integration/integration.extension.controller.ts:96-135`,
    `api/src/slices/integration/integration.controller.ts:127-135`,
    `api/src/slices/integration/domain/integration.service.ts:160-190`.
  - Session cookie names: `api/src/slices/user/session/domain/session.types.ts:24-28`.

- **Fix:**
  - Extension: one pure function `withoutRanchCookies(cookies, apiUrl)` that
    drops every cookie whose domain is the API host and every cookie named
    like a Ranch session, applied inside `readSite` so the count, the hover
    list and both send paths see the same set.
  - API, as the second line: one helper in the `user/session` domain,
    `isRanchSessionCookie(name)`, asked in all three import paths before
    anything is stored; the answer reports how many were left out.
  - `extension/README.md:109-118` ("What's not sent") says the new rule;
    bump `extension/manifest.json`.

- **Tests:** the extension has no tests, no `package.json` and no CI job
  today. Move the pure functions (`consolesOf`, `siteOf`, `trustedApiFor`,
  `withoutRanchCookies`, the connect rule of A32) into `extension/lib/ranch.js`
  (the popup is already loaded as a module, `popup.html:130`) and test it
  with `bun test`: either `extension/lib/ranch.test.ts` with a root script, or
  under `scripts/`, which `test:scripts` already runs. The check: a cookie
  list holding a session cookie and an API-host cookie comes back without
  them. API side: extend the specs of the two extension controllers with a
  body that carries a session cookie name and assert it is not stored.

- **Surfaces:** extension; REST import routes (browser and integration).
  No console change.

- **Data:** no. Profiles already imported are not rewritten (see risks).

- **Breaking / rollout:** none for a normal hand-over. Users get the fix
  only after reinstalling the extension, which is why the API-side filter
  matters: it protects everyone at the API release.

- **Open questions:** should profiles imported before the fix be swept for
  session cookie names? They live in workspace storage, outside this
  feature's database scope.

---

## A32 — The extension offers to save any open page as a Ranch console (FR-050)

- **Status on current main:** open.

- **Where:** `extension/popup.js` `detectRanchTab` `:565-588` (reads the
  page's own meta tags; passes on `trustedApiFor` `:164-173`, which compares
  only the last two labels of the host, `siteOf` `:154-156`); `goSetup`
  `:590-627` with the Connect handler `:611-625`, which saves the tab's
  address under a console name taken from the page (`:612`, `:616`).
  The meta tags are set by `admin/slices/setup/api/plugins/apiBaseUrl.ts:38-39`
  and `app/slices/setup/api/plugins/api.ts:65-66`.

- **Fix:**
  - For an API that is not local, offer the Connect card only when the tab's
    origin is exactly one of the two addresses `consolesOf(apiUrl)` derives
    (`:115-129`). Save only the derived addresses. Take the console slot
    (app or admin) from which of the two the tab is, never from page meta.
  - The local rule (`:518-531`) stays as it is.
  - When a saved API fails, show the error with a retry and keep the saved
    Ranch, so a failure never leads back to the card on an arbitrary page.
  - Text: `extension/README.md:25-27` and `:52-54`.
    `admin/slices/sessions/components/session/InstallPanel.vue:163-166` says
    "it detects Ranch automatically, just click Use this site"; the button
    is called Connect now, so the sentence is already stale and should be
    corrected in the same change. `:264-266` needs no change.

- **Tests:** in the module described under A12, a function
  `connectOffer(tabUrl, metaApiUrl)`. The check: a page on a sibling host of
  the same parent domain that carries the meta tags gets no offer; the two
  derived console addresses do.

- **Surfaces:** extension, one sentence in the admin console. The app
  console has no install panel (checked: no match in `app/`).

- **Data:** no. Addresses already saved in a browser stay; consider clearing
  a saved console address that is not one of the derived two at popup start.

- **Breaking / rollout:** an installation whose API host is not named
  `api.<domain>` loses the one-click card and uses the typed form
  (`consolesOf` returns nothing for it). Is that acceptable? If not, the API
  needs a public route that names its own console addresses, which is new
  surface.

- **Open questions:** the one above.

---

## Shared helpers

| Helper | Where | Used by |
|---|---|---|
| `secretEnvelope` (seal, open, `isSealed`) | new, `api/src/slices/setup/prisma/secretColumns/` | K3 extension, K3 start pass, decrypt script |
| `secretColumns` table | same folder | K3 extension, start pass, census spec |
| Start-up check and data pass service | new, `api/src/slices/setup/` | K3 (refusal, sealing, `tokenHash` backfill), A25 (manifest rewrite), A22 (template sweep); the signing-secret refusal of FR-001 belongs in the same service |
| `passwordHash` | new, `api/src/slices/user/auth/domain/passwordHash.ts` | K2, five sites |
| `ownerOnlySettingRefusal` | exists, `api/src/slices/setting/domain/ownerOnlySettings.ts` | A16, no new call site |
| `isSecretStorePath`, `SECRET_STORE_REFUSAL` | exist, `api/src/slices/agent/file/domain/secretStorePaths.ts` | A22, three new call sites |
| `manifestAsRead` | exists, moves to `api/src/slices/agent/template/domain/` | A25, install and mapper |
| `isRanchSessionCookie` | new, beside `session.types.ts` | A12, three import paths |
| `extension/lib/ranch.js` | new, pure functions out of `popup.js` | A12, A32 and their tests |
| Write-only census | exists, `api/src/slices/setup/writeOnly/writeOnly.census.spec.ts` | A22 (section 6), A25 (`SECRET_BEARING`, `PRESENTERS`) |

## Suggested order

1. **A25, A22, A16** first: small, independent, no new dependency, and each
   closes a readable or writable path today. A25 before K3, so the manifest
   holds no literal by the time columns are sealed.
2. **A12 API-side filter**, then **the extension module with A12 and A32**
   together: one extraction, one version bump, one reinstall for users.
3. **K1**: a rename and a census spec; any time.
4. **K2**: after the library is proven on the Bun image and on Windows.
5. **K3** last and on its own: schema migration, extension, start pass,
   three deploy recipes and the rotation doc. It shares the start-up service
   with the signing-secret refusal, so the two should be planned together
   even though they are separate findings.

## Risks

- **The Prisma extension is unproven here.** To verify at implementation,
  before anything else is built on it: that `$extends` keeps `PrismaService`
  usable as the injected class with its lifecycle hooks; that interactive
  transaction clients are extended; that results narrowed by `select` are
  handled; that specs which fake `PrismaService` still pass. If it fails, the
  fallback is the mapper layer, at about twenty sites, and the pin hook must
  then be given plain values.
- **No way back without a tool.** After the first start with a key, an older
  image reads sealed strings as values. The decrypt script and the release
  note are part of the fix, not an extra.
- **A lost key is lost secrets.** The refusal text and the deploy docs must
  say that the key is to be backed up where the database backup is not.
- **A second API process during the pass.** The pass assumes one process.
  Two recipes guarantee it (`Recreate`, one replica); `k8s/platform/api/deployment.yaml`
  does not name a strategy.
- **The start-up check and the build.** Swagger generation runs the Nest
  lifecycle with no database; a check that does not skip there breaks the
  image build.
- **Fixtures.** A16 changes who may write four keys that
  `assistantSettings.spec.ts` uses throughout; expect a wide but mechanical
  diff there.
- **The extension reaches users slowly.** It is installed by hand from a
  zip the API serves (`integration.extension.controller.ts:143-160`); old
  copies stay in browsers. Only the API-side half of A12 is immediate, and
  A32 has no API-side half.
- **UI changes need a visual check.** A16 touches admin settings pages and
  A32 one sentence in the install panel; the team's rule asks for a browser
  check of both at implementation.
- **Not run.** Nothing in this report was executed. The argon2 timing, the
  extension behaviour of Prisma and the library's fit with the image are
  expectations to be confirmed, not results.
