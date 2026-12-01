# Quickstart: validating RANCH-8

Validation only; no implementation here. Every check runs before the change
(it reproduces the audit finding) and after it (it no longer does) — SC-007.

## 1. Local stack

Same stack as specs/032 (its quickstart §2), with the app console moved to
3002 because 3000 is taken by another session:

```bash
docker start ranch-postgres                       # Postgres container
cd api && bun run build && PORT=3333 node dist/main   # API, built
node specs/032-agent-user-access/e2e/fakeRuntime.mjs  # fake runtime on :3397
cd admin && npx nuxt dev --port 3001              # admin console
cd app && npx nuxt dev --port 3002                # app console
export APP_URL=http://localhost:3002              # the e2e libs read it (026 lib.mjs:30)
node specs/032-agent-user-access/e2e/seed.mjs     # Owner, limited Admin (alpha+bravo), two Users
```

The seed's limited Admin reaches `access-alpha` and `access-bravo`; the second
User is open (reaches `access-charlie`); the first User is open with alpha
denied. `api/.env` holds `JWT_SECRET` and `DATABASE_URL` for the scripts; they
print no secret. Screenshots go to `E2E_OUT` (a temp dir), never the repo.

Regression suites:

```bash
node specs/032-agent-user-access/e2e/all.mjs --skip assistant   # SC-006: nothing that passed breaks
node specs/042-audit-access-holes/e2e/all.mjs                   # the new checks below
```

## 2. Jest specs (affected only, `--maxWorkers=2`)

```bash
cd api
NODE_OPTIONS=--experimental-vm-modules npx jest <path> --maxWorkers=2
```

| Story | Paths |
|---|---|
| 1 | `src/slices/user/user` `src/slices/user/agentAccess` |
| 2 | `src/slices/bridle` `src/slices/user/auth` `src/slices/browser` `src/slices/integration` `src/slices/agent/file/domain/openLink.service.spec.ts` `src/slices/agent/file/file.controller.raw.spec.ts` |
| 3 | `src/slices/agent/file` `src/slices/setup/writeOnly` `src/slices/mcp/tool-secrets.spec.ts` |
| 4 | `src/slices/user/assistantAccess` `src/slices/agent/agent/domain/agentPermission.service.spec.ts` `src/slices/mcp/assistantGrantReach.spec.ts` `src/slices/mcp/assistantGrantCaller.spec.ts` `src/slices/agent/peer/domain/peer.service.spec.ts` |
| 5 | `src/slices/mcpServer/oauth` `src/slices/mcp/narrowedLists.spec.ts` `src/slices/mcp/toolReach.spec.ts` |

The whole api suite runs once, before the PR (`npx jest` with no path), and in
CI. Consoles: `cd admin && bun test slices/user`, `npx nuxt typecheck`; root
`bun run test:scripts`, `bun run locale:check`.

## 3. Scenarios

Tokens below come from `POST /auth/login` (console) unless said otherwise.
`$LIM` = the limited Admin, `$OWN` = the Owner.

### Story 1 — accounts (audit §1, `user/user:limited-admin-creates-unlimited-account-…`)

1. `POST /users {"name":"Shadow Admin","email":"shadow@ranch.test","password":"shadow-pass-1","role":"Admin"}` as `$LIM`.
   Before: `agentAccess.kind: "all"`; logging in as shadow, `GET /agents/<charlie>` → 200.
   After: `kind: "only"`; as shadow, `GET /agents/<charlie>` → 404; `GET /agents` lists alpha and bravo only.
2. Same through `create_user` on the fake runtime as `$LIM`: same outcome, the answer's `note` says only the Owner can widen it.
3. Same as `$OWN`: `kind: "all"` (FR-002).
4. `PUT /users/<second User> {"password":"takeover-pass-1"}` as `$LIM`.
   Before: 200. After: 403 with the `reachesBeyond` sentence; logging in with the new password fails.
5. Create a User limited by `$LIM` (step 1 shape, role User), then `PUT` its password as `$LIM`: 200.
6. `PUT /users/<that User>/agent-access {"allowed":[],"denied":[],"confirmOpen":true,"version":…}` as `$LIM`: refused with `ACCESS_EXCEEDS_CEILING` ("This would open agents you do not have. Ask the Owner.").
7. Race (spec edge case): in two shells, `$OWN` narrows `$LIM` to alpha while `$LIM` creates an account; the account ends with `[alpha]` or `[alpha,bravo]` matching the order, never `all`.
8. Browser (`accounts.mjs`): `/users/create` as `$LIM` at 390 and 1440 px → the amber block `[data-user-ceiling-warning]` sits directly above "Create user" and stays above it at 390 px; absent as `$OWN` and as an Admin with no lists; console and network clean.

### Story 2 — chat credentials (audit §3, `chatIdentity.ts:clientIdFromJwtPayload:purpose-token-as-chat-identity`)

Mint, for the first User `P` (denied alpha):
- VNC: sign `{sub:P, sid:"bs-1", scope:"browser:vnc"}` with `JWT_SECRET`, 15m (the shape `buildVncUrl` signs), plus after the change the same with `typ:"vnc"`;
- browser extension: `POST /browser/extension/token` as P; integration extension: `POST /integrations/extension/token` as `$OWN`;
- open link: `POST /agents/<bravo>/files/open-link {"path":"notes.md"}` as `$OWN`.

1. `GET /api/agent/<alpha>/transcript?channel=<P>` with each token. Before: 200 with P's messages (alpha hidden from P). After: 401, no body content.
2. `DELETE …/transcript`, `POST …/transcript/archive`, `POST …/message`, `POST …/attachment`, `/ws/client` handshake with each: before accepted, after 401 / connect error.
3. P's console token: `GET /api/agent/<bravo>/transcript?channel=<P>` → 200; on alpha → 404 (unchanged).
4. Embed token from `POST /auth/embed/token` on its chat → works (unchanged).
5. Own jobs still work: VNC URL opens the browser view through the proxy; extension import-state with the extension token → 200; `GET /agents/<bravo>/files/raw?token=<open link>` → the file.
6. Disable P as `$OWN` while P has a chat socket open: the socket closes; P's still-valid console token on `GET …/transcript` → 404 before its expiry (before the change: 200 until expiry).

### Story 3 — secret stores (audit §2, `agent/file:workspace-read-bypasses-writeOnly:…`)

With `integrations.secret_provider` unset (file provider): set a Telegram bot
token `LEAK-BOT-<rnd>` on bravo through the channel form, an agent secret
`LEAK-SEC-<rnd>` and a per-person secret through the secret form, and put an
object `browser-state/p/default.json` containing `LEAK-COOKIE-<rnd>`.

1. `GET /agents/<bravo>/files/content?path=data/channels/telegram.json` as `$LIM`. Before: the token in `content`. After: 403 with the write-only sentence.
2. Repeat with `data/secrets/<bravo>.json`, `data/channels.json`, `./data//Secrets/<bravo>.json`, `data%2Fsecrets%2F<bravo>.json`, `data\secrets\<bravo>.json`: 403 each.
3. `GET /agents/<bravo>/files` and `list_agent_files`: no denied path listed.
4. `GET /agents/<bravo>/files/export` and `POST …/export {"paths":["data"]}`: unzip, grep the markers → none; `SECRET_STORES_NOT_EXPORTED.txt` present.
5. `read_agent_file`, `write_agent_file`, `delete_agent_file` on those paths through the fake runtime: `err` with the same sentence; `POST …/files/open-link` on them → 403.
6. As `$OWN` on the Ranch assistant: same refusals (FR-010 "Owner included").
7. Replace-mode import of the exported zip into bravo: the bot token and secrets are still set afterwards (channel route shows `botTokenSet: true`).
8. An ordinary file (`notes.md`): read, write, list, export as today.
9. `leak-sweep.mjs` with the new `files` canary class: 0 hits for 9 roles (SC-003).

### Story 4 — grants (C10, NEEDS-VALIDATION §2)

1. As `$LIM`: `PUT /users/<second User>/assistant-access {"enabled":true,"level":"custom","on":["set_agent_secret"]}` → 200 (unchanged).
2. Fake runtime, assistant token, acting for the second User: `set_agent_secret {"agentId":"<alpha>","key":"DUMMY","value":"x"}` → ok.
   `{"agentId":"<charlie>",…}` → before: ok (secret written on charlie). After: `reason: "not_covered"`, nothing written, text names no granter.
3. As `$OWN`, re-save the same pick for that User: the charlie call now works (FR-016).
4. Back to the `$LIM` pick; as `$OWN` narrow `$LIM` to bravo only: the alpha call now answers `not_covered` (FR-015 current ceiling).
5. As `$OWN` demote `$LIM` to User: every call answers `not_covered`.
6. Browser (`grants.mjs`): `/users/<second User>` as `$LIM` at 390 and 1440 px → `[data-grant-ceiling-note]` under the assistant row and in the custom sheet; absent as `$OWN`.

### Story 5 — tool-server sign-in (C11, NEEDS-VALIDATION §3)

Needs an `oauth` tool server on the assistant's template and on bravo (the
seed's tool-server fixtures; the provider is never contacted for refused
cases).

1. As an Admin whose assistant switch is on: `start_mcp_oauth {"serverId":…,"agentId":"<assistant>","subject":"admin"}`. Before: an authorize URL. After: `reason: "owner_only"`. Same with `subject` = own id and with no subject.
2. As `$LIM` on bravo: `subject` = the second User's id → `err` (before: URL); own id → URL; no subject → URL.
3. As `$OWN` on the assistant for anybody → URL.
4. REST `POST /mcp-servers/<srv>/oauth/start` with the bridle key, `agentId` = assistant, `subject` = a User id → 403 after (before: 200).
5. Start on bravo for self as `$LIM`, demote `$LIM` to User, then hit the callback with the returned `state` and a dummy `code` → refused page, no `mcpOauth:<srv>:<id>` secret on bravo, no provider call.
6. A state row inserted before the migration is gone after it (`SELECT count(*) FROM "McpOauthState"` → 0 right after migrate).
