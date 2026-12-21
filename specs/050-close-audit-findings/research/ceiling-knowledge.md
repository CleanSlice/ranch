# Research: the Admin ceiling (Story 5) and knowledge deletion (Story 12)

Fix planning for RANCH-79, spec `050-close-audit-findings`. Findings A19, A20,
A21, A26, A40, A41 (FR-015..FR-020) and A36, A37, A38 (FR-051..FR-053).

**How this was made.** By reading the source of the worktree with search and
file reads only. Nothing was built, run or tested, no network call was made,
and no code was changed. Line numbers are those of the worktree on the day of
reading (the audit's own numbers are 157 commits old and are not used here).
Every "fails before, passes after" check below is a proposal, not a run.

**Status in one line.** All nine findings are open on current main. None is
partly or already fixed.

Paths are relative to `api/src/slices/` unless they start with `admin/`, `app/`,
`docs/` or `specs/`.

---

## How the ceiling works today

- **One class, one service.** `AgentReach`
  (`user/agentAccess/domain/agentAccess.types.ts:183-326`) is the answer to
  "which agents does this account reach": an optional allowed set (`null`
  means not limited), a denied set, and the assistant's switch, which is asked
  before the lists. `AgentAccessService`
  (`user/agentAccess/domain/agentAccess.service.ts`) builds it from the stored
  rows: `UserAgentAccess` (one row per account, `limited`) and
  `UserAgentAccessEntry` (allowed or denied, with a foreign key to the agent
  that cascades on the agent's deletion).
- **Who has a ceiling.** The Owner and a trusted party hold `AgentReach.ALL`.
  An Admin's or a User's reach is whatever their lists say. "Limited Admin" in
  the spec is an Admin whose reach has an allowed set.
- **Where the ceiling is enforced on edits.** `change()` (`:324-450`), step 4
  at `:405-419`: an editor who is not the Owner may not add to another account
  an agent the editor does not reach. `replace` (`:271`, REST
  `user/agentAccess/agentAccess.controller.ts:162`) and `adjust` (`:286`, tool
  `set_user_agent_access`, `user/agentAccess/agentAccess.tool.ts:219`) both end
  in `change()`.
- **What spec 042 (RANCH-8) added, to reuse and not rebuild:**
  `seedCreated` (`:565-590`) with the gateway's `copyCeiling`
  (`user/agentAccess/data/agentAccess.gateway.ts:127-164`), so an account made
  by a limited Admin starts with the Admin's lists; `reachesBeyond`
  (`:603-620`), "does this account reach an agent the editor does not";
  `granterReaches` (`:531`); `liveAccount` (`:492`) and `accountDisabled`;
  `IAssistantAvailability.withholdFor`; and the `AssistantAccessWiring` seam
  (`user/assistantAccess/assistantAccess.wiring.ts`), which lets the lists and
  the assistant setting ask each other without either service injecting the
  other.
- **Records about agents.** Readers of figures take `reach.forRecords()`
  (`agentAccess.types.ts:267`), which removes the assistant, then filter rows
  with `filter()` or `where()`.

### The six doors, and whether REST and the tool need separate changes

| Door | Finding | Where the rule belongs | REST and tool |
| --- | --- | --- | --- |
| API keys | A19 | `ApiKeyService` (issue and verify) | Both call sites change: route and `create_api_key` pass who is asking. |
| Registration switch | A20 | `setting/domain/ownerOnlySettings.ts` | One rule, already asked by the route and both tools. No per-surface code. |
| Access lists | A40 | `AgentAccessService.change()` | Service only. Route and tool are covered together. |
| Assistant setting | A41 | `AssistantAccessService.setAccount` / `resetAccount` | Service only. Routes and both tools are covered together. |
| Files | A21 | `agent/file/file.tool.ts` | Tools only. The REST routes are behind `@ManagesAgent`, which a person who manages by grant alone does not pass. |
| Statistics | A26 | `AgentReach` + each reader | One helper, then one line per reader; each reader has a route and a tool that share the service or repeat the line. |

---

## A19 — An API key is wider than the account that issued it (FR-015)

- **Status on current main:** open.
  - `user/apiKey/apiKey.controller.ts:25,43-53`: `@Roles(Owner, Admin)`, any
    scope accepted, `createdBy: req.user.sub`.
  - `user/apiKey/apiKey.tool.ts:143-181` (`create_api_key`): `requireOperator`,
    any scope; `createdBy` is `httpRequest.user?.sub`, which for the assistant
    is the agent's own id (`agent:<id>`), so the person who asked is not kept.
  - `user/apiKey/domain/apiKey.service.ts:36-43` (`verify`) never looks at
    `createdBy`; `hasScope` (`:45-50`) treats `admin` as every scope.
- **Where:** the two issuing sites above; and the three places a key is used,
  none of which knows the issuer:
  - `user/auth/auth.controller.ts:219-243` (`POST auth/embed/token`) passes
    `allowAdminRoles: hasScope(key, EmbedMintAdmin)` to
    `user/auth/domain/auth.service.ts:260-311` (`mintEmbedToken`). The token
    carries `sub`, `email`, `roles`, `typ: 'embed'` and nothing about the key
    or an agent.
  - `agent/event/agentEvent.ingest.controller.ts:45-76` with
    `agent/event/domain/agentEvent.service.ts:121`: `events:write` for any
    agent id.
  - the hub: `bridle/domain/chatIdentity.ts:239-242` (an embed token is an
    administrator when its roles say so) and
    `bridle/domain/consoleReach.service.ts:85-94` (`admits` is true for
    anything that is not a console session, so lists do not apply to an embed
    visitor).
- **Fix.** Two options; the plan has to pick one.
  - **Option A, smallest (recommended).** No key is bound to agents; instead a
    key may exist only for an issuer whose reach is not limited.
    1. `admin` and `embed:mint-admin` are issued by the Owner only, on the
       route (role check in the controller) and on the tool (`callerIsOwner`,
       `mcp/tooling.ts:193`). This is the second half of FR-015.
    2. Issuing any key is refused for an account its lists limit. Use
       `AgentAccessService` to read the issuer's reach and refuse when it is
       not `unrestricted`. The refusal text names the Owner as the one to ask.
    3. `ApiKeyService.verify` (or a new `effectiveScopes(key)` used by
       `ScopesGuard`, `user/auth/guards/scopes.guard.ts:43`, and by the
       `allowAdminRoles` line) reads the issuer live through `liveAccount`
       (`agentAccess.service.ts:492`): a key whose issuer is gone, disabled or
       now limited verifies with no scopes; a key whose issuer is not the
       Owner loses `admin` and `embed:mint-admin`. Keys already issued are
       thereby corrected at use, with no migration.
    4. `create_api_key` records the person the call is made for
       (`callerPerson` in `mcp/tooling.ts`), not the agent's id.
    `ApiKeyModule` imports only `AuthModule` today
    (`user/apiKey/apiKey.module.ts`); it needs the agent-access module, or the
    same wiring seam spec 042 used, to avoid a cycle with `AuthModule`.
  - **Option B, literal reading of spec line 371 ("carries its issuer's
    ceiling").** Stamp the key id into the embed token (`kid`), and on every
    chat entry point for an embed token load the key's issuer and ask their
    reach for the agent: `bridle/bridle.controller.ts:300-304,388-413,520,1016`,
    `bridle/guards/bridleChatAuth.guard.ts:90`,
    `bridle/handlers/bridleClientWs.handler.ts:351,560`, plus the events
    ingest. A limited Admin can then issue keys that work inside their lists.
    Larger: six call sites in the hub, a token format change, and tokens minted
    before the change carry no `kid` and have to be refused or waited out.
  - Reuse: `liveAccount`, `reachOfEditor` (`agentAccess.service.ts:673`),
    `callerIsOwner`, `callerPerson`, `requireOperator`.
- **Tests:** extend `user/apiKey/apiKey.tool.spec.ts` and add
  `user/apiKey/apiKey.controller.spec.ts` if none exists (check before
  writing). The one check: a limited Admin asks for a key with `embed:mint`
  and is refused; before the fix the key is returned. Second check for the
  Owner-only half: an Admin with no lists asks for `embed:mint-admin` and is
  refused. For step 3: a stored key whose issuer is an Admin and whose scopes
  include `embed:mint-admin` mints a token with Owner and Admin roles
  stripped.
- **Surfaces:** REST `POST /api-keys`, `POST /auth/embed/token`, events
  ingest; tool `create_api_key`; admin console
  `admin/slices/user/apiKey/components/apiKey/CreateDialog.vue:67-90` (offers
  all four scopes: hide the two Owner-only scopes for a non-Owner). No key UI
  in the app console or the extension. `apiKey` is not a twin slice.
- **Data:** none for Option A. Option B changes the embed token payload, not
  the database.
- **Breaking / rollout:** an integration that runs on a key an Admin issued
  with `admin` or `embed:mint-admin` loses those scopes the moment the fix is
  live; its widget stops landing in the administrators' conversation. A key
  issued by an Admin who has lists stops working. Both need a release note
  telling the Owner to re-issue. Admin embed tokens minted before the fix stay
  valid until they expire, at most seven days (`ADMIN_EMBED_MAX_TTL`).
- **Open questions:**
  1. Option A or B.
  2. Existing keys whose `createdBy` is an agent id: treat as issued by the
     Owner (only an operator could ask the assistant), or as issuer unknown
     and therefore without the two Owner-only scopes. The second is the safe
     default and can break a working integration.

## A20 — An Admin can switch self-registration on (FR-016)

- **Status on current main:** open. The key `auth.registration_enabled` is not
  in `setting/domain/ownerOnlySettings.ts` (`OWNER_ONLY_SETTING_GROUPS =
  ['rancher']`, `OWNER_ONLY_SETTING_KEYS = ['agent_defaults.image']`).
- **Where:** the three writers that already ask `ownerOnlySettingRefusal` and
  therefore let this key through: `setting/setting.controller.ts:172-186`
  (`assertMayWrite`, used by PUT `:128-152` and DELETE `:154-164`),
  `rancher/rancher.tool.ts:1210` (`upsert_setting`), `setting/setting.tool.ts:133`
  (`delete_setting`). The switch is read at
  `user/auth/domain/auth.service.ts:313-321`.
- **Fix:** add the key to `OWNER_ONLY_SETTING_KEYS`. The file's refusal text
  and its route code (`OWNER_ONLY_SETTING_CODE = 'ASSISTANT_BUILT_FROM'`) speak
  of what the assistant is built from, which would be untrue for this key, so
  make the table carry a reason per entry: a short text and a code for each
  group or key, returned by `ownerOnlySettingRefusal`. The three writers do
  not change. In the admin console,
  `admin/slices/setting/pages/settings/auth.vue` shows the checkbox read-only
  with one sentence for a non-Owner, using the check the neighbours use
  (`authStore.user?.role === 'Owner'`,
  `admin/slices/setting/pages/settings/agents.vue:23`, `rancher.vue:16`).
  How a setting becomes Owner-only, for the record: one entry in
  `ownerOnlySettings.ts`; the census in `mcp/assistantBuiltFrom.spec.ts` and
  `agent/assistantBuild/guards/assistantBuildRoutes.spec.ts:288-291` pins that
  only these three writers exist.
- **Tests:** extend `setting/setting.tool.spec.ts` and
  `rancher/rancher.tool.spec.ts`; there is no `setting.controller.spec.ts`, so
  the route check is a new file. The one check: an Admin writes
  `auth.registration_enabled` and is refused on the route, on `upsert_setting`
  and on `delete_setting`; the Owner's write passes.
- **Surfaces:** REST `PUT` and `DELETE /settings/...`; tools `upsert_setting`,
  `delete_setting`; admin console page above. The app console only reads the
  key (`app/slices/user/auth/composables/useRegistrationEnabled.ts`): nothing
  to change, and `setting` is not a twin slice. The public read of the key
  (`setting.controller.ts:41,77-91`) stays.
- **Data:** none. The stored value stays as it is (spec line 398).
- **Breaking / rollout:** an Admin who used to flip the switch gets a refusal
  that says it is the Owner's.
- **Open questions:** none. Note for the planner: FR-047 (A16) adds
  destination settings to the same file; whoever lands first should make the
  per-entry reason, the other only adds rows.

## A21 — A granted file ability reads other people's transcripts (FR-019)

- **Status on current main:** open. `agent/file/file.tool.ts` never asks
  `managesByGrantOnly` or `operatorOnly`.
- **Where:** `list_agent_files` `:141-168`, `read_agent_file` `:189-219`,
  `write_agent_file` and `create_agent_file` through `proposeOrApply`
  `:306-348`, `import_agent_files` `:414-535` (`includeSessions` at `:493`),
  `delete_agent_file` `:817-859` (a folder delete is recursive),
  `export_agent_files` `:955-971`, `sync_agent_files`. The transcript folders
  are named in `agent/file/domain/importPath.ts:14-17`
  (`RUNTIME_OWNED_PREFIXES = ['sessions/', 'data/sessions/']`).
- **Who counts as "by a granted ability only".** `managesByGrantOnly`
  (`mcp/tooling.ts:537-545`): false for an operator (Owner, or an Admin who
  reaches the agent), false for the agent's creator
  (`createdById === person.userId`), true for everybody else who got here
  through the assistant setting. It mirrors the four lines of `canManage`
  (`agent/agent/domain/agentPermission.service.ts:134-171`); spec 049 set the
  rule that the fourth line is not an operator's power, and
  `operatorOnly` (`mcp/tooling.ts:552-563`) is the refusal that says so.
- **The rule to copy.** Secret stores:
  `agent/file/domain/secretStorePaths.ts` (`normaliseWorkspacePath` `:41-54`,
  `isSecretStorePath` `:60-68`), enforced in
  `agent/file/domain/workspaceFiles.ts` (`list` `:46-50`, `refuse`
  `:204-208`). Transcripts differ in one way: they are closed to some callers,
  not to all, so the check sits in the tool, where the caller is known, and
  not in `WorkspaceFiles`.
- **Fix:**
  1. New `isTranscriptPath(path)` beside `isSecretStorePath`, same
     normalisation, built from `RUNTIME_OWNED_PREFIXES` so the two lists cannot
     drift.
  2. In `FileTool`, when `managesByGrantOnly(httpRequest, agent)`:
     the listing leaves transcript nodes out and says that it did; read,
     write, create and delete of a transcript path answer `operatorOnly(...)`;
     a delete of a folder that contains transcripts is refused the same way;
     import with `includeSessions` is refused; export and sync leave
     transcripts out.
  3. Write and create are refused before a proposal is made: a proposal's
     diff would show the file's current text.
  4. `mcp/creatorOrOperatorTools.spec.ts` splits each tool file at `@Tool({`
     and requires the set of tools whose body contains `operatorOnly(` to
     equal `CREATOR_OR_OPERATOR_TOOLS` plus `REFUSES_A_PART`. So the call must
     be written in each tool's own method (not in the shared
     `proposeOrApply`, which that spec counts as part of `create_agent_file`),
     and each tool is added to `REFUSES_A_PART`.
  5. `docs/agent-tools.md:326-335` has the table of tools that refuse a part
     to a grant-only caller: add the file tools there.
- **Tests:** extend `mcp/assistantGrantReach.spec.ts` (the describe at `:879`,
  "a tool the setting gave is not an operator's power", has a harness with
  `pick(USER.id, [...])`) and `agent/file/file.tool.spec.ts`. The one check: a
  User holding only the granted ability lists the workspace and reads
  `data/sessions/<any>.jsonl`; before the fix both return the transcript,
  after it the listing has no such node and the read is refused. The agent's
  creator and an Admin who reaches the agent still get both (SC-005).
- **Surfaces:** assistant tools only. REST file routes
  (`agent/file/file.controller.ts:67-68`, `fileImport.controller.ts:87`,
  `fileProposal.controller.ts:51`) are behind `@ManagesAgent`, which admits
  only the first three lines of `canManage`. Consoles and extension: nothing.
- **Data:** none.
- **Breaking / rollout:** a User who was given the file ability by an Admin no
  longer sees the transcript folders through the assistant. Their own
  conversation is still theirs in the chat.
- **Open questions:** one worth confirming while implementing, not before:
  whether `sync_agent_files` and the proposal-apply path can reach a
  transcript path for a grant-only caller at all; if they can, they take the
  same refusal.

## A26 — A deleted agent's name and spend show to an account it was closed to (FR-020)

- **Status on current main:** open. Pinned as intended behaviour by
  `stats/domain/installationStats.service.spec.ts:1236` ("is still there for a
  caller who is not limited and has another agent denied").
- **Why it happens.** The denied entry is removed with the agent (foreign key
  cascade), while the records that name the agent stay: `Usage` has no foreign
  key and stores `agentName`; `AgentEvent` and `AgentIncident` set `agentId`
  to null and keep `agentName`; `AgentDelegation` keeps `peerAgentId` and
  `peerName`. `ChatSession`, `ChatActivityHour` and `AgentLoadDay` cascade and
  are not affected.
- **Where (every reader that names an agent from a record that outlives it):**
  - `stats/domain/installationStats.service.ts`: `forCaller` `:116-244`, usage
    read `:170` and filter `:187`, incidents `:172-177`, `agentsOf` `:380-419`
    (`removed: live === undefined`, name from the stored `agentName`). Route
    `stats/installationStats.controller.ts:58`, tool `get_installation_stats`
    (`stats/stats.tool.ts:173`).
  - `stats/domain/personalStats.service.ts:166-167,221-223`, `topPeerOf`
    `:825-833`. Route `stats/myStats.controller.ts:77`, tool `get_my_stats`
    (`stats/stats.tool.ts:78`).
  - `usage/usage.controller.ts:256-276` (`findForCredential`), `:283-301`
    (`findOverview`); tool `get_usage_overview` (`usage/usage.tool.ts:74-102`).
  - `llm/llm.tool.ts:195-229` (`llm_usage`); `rancher/rancher.tool.ts:1097-1128`
    (`agent_usage`).
  - incidents and events: `agent/event/agentEvent.controller.ts:80-82,98,119`,
    `agent/event/agentEvent.tool.ts:203,262,471`, gateway
    `agent/event/data/agentEvent.gateway.ts:107-109,314-316,352-356`. A
    deleted agent's incident has a null `agentId`: it matches neither `in` nor
    `notIn`, and it is shown when the scope is undefined, which is what a
    caller's scope becomes once the cascade removed their last denial.
  - adjacent, to look at with the same helper:
    `agent/peer/domain/peerAccess.ts:142,164`, `agent/peer/peerAdmin.tool.ts:234`
    (`list_agent_delegations`), `chat/chat.controller.ts:127`.
- **Which rule: hiding is cheaper and safer than keeping deny rows.**
  - Keeping the denial after the agent is gone needs a schema change (the
    entry's foreign key is what deletes it; a kept row needs a nullable key or
    a new table), then changes in the mapper, the access view, `summarize` and
    every count of entries, and it contradicts spec 032's rule that a list
    never names an agent that does not exist. It also only repairs deletions
    made after the change.
  - Hiding needs no stored change and repairs the past too.
  - **Rule:** an account that has a stored access row sees records only of
    agents that still exist. An account with no row, the Owner and a trusted
    party see removed agents as today. The row survives the cascade:
    `save` (`user/agentAccess/data/agentAccess.gateway.ts:174-208`) never
    deletes it while the account lives, and the mapper marks its absence as
    `updatedAt === null`. This keeps spec line 401 ("an Admin with no access
    lists ... keep everything").
- **Fix:**
  1. `AgentReach` gets a flag saying the account has lists on record
     (carried through `without()` and `forRecords()`), and
     `existingOnly(liveAgentIds)`, which returns a closed reach over the
     agents that exist and are reached.
  2. `AgentAccessService.recordsReach(caller)` returns
     `reach.forRecords()`, narrowed by `existingOnly` when the flag is set.
     It already knows the list of agents (the gateway's `agents`).
  3. Each reader above swaps its `forRecords()` line for `recordsReach`.
     Because the narrowed reach is closed, `where()` returns `{ in: [...] }`,
     and null-agent incidents drop out without a gateway change. `filter()`
     (`agentAccess.types.ts:305-311`) passes rows whose agent id is null;
     readers that filter in memory must use `has()` on the stored id, which
     for `Usage` is never null.
  4. Write the rule into `docs/statistics.md` (near line 114, which describes
     the stored agent name) and, since it outlives the pull request, one
     sentence in `CLAUDE.md`'s Statistics paragraph and the constitution if it
     states the opposite.
- **Tests:** `stats/domain/installationStats.service.spec.ts`: `:1236`
  changes its expectation (see open question 1), `:1213` (Owner sees it),
  `:1246` and `:1780` stay. New case with `callers()` (`:47-58`): an account
  that had agent X denied, X deleted, entries now empty but the row present:
  X's name and spend are absent from every block, and X's incident is absent.
  The same case once for `personalStats.service.spec.ts`,
  `usage/usage.tool.spec.ts`, `agent/event/agentEvent.tool.spec.ts`. One
  database-backed check that deleting an agent removes the entry and leaves
  the row, because that cascade is what the rule stands on and a fake gateway
  cannot show it.
- **Surfaces:** REST `GET /stats/installation`, `GET /me/stats`, usage
  routes, incident and event routes; tools `get_installation_stats`,
  `get_my_stats`, `get_usage_overview`, `llm_usage`, `agent_usage`,
  `list_agent_incidents`, `list_agent_events`, `list_agent_delegations`.
  Consoles render what the API sends: no change in `admin/` or `app/`.
- **Data:** none.
- **Breaking / rollout:** an Admin or User who has, or ever had, lists stops
  seeing removed agents in totals' breakdowns; their totals get smaller by
  those agents' spend. The Owner's view does not change.
- **Open questions:**
  1. Test `:1236` flips. SC-005 says no existing test is weakened; this one
     pins the defect itself, so it has to change. The spec's author should
     confirm.
  2. An Admin with no row still sees a deleted agent that only the Owner
     managed (a former assistant). The stricter rule, removed agents to the
     Owner only, closes that and takes something away from an unlimited
     Admin, against "existing rules stand". Pick one.
  3. An account whose row was created by a one-time edit and now has empty
     lists is treated as "has lists". That is the intent (no way to tell
     which denial the cascade removed), but it is a visible change for such
     accounts.

## A40 — The ceiling compares against the agents that exist today (FR-017)

- **Status on current main:** open.
  `user/agentAccess/domain/agentAccess.service.ts:405-419`: the check walks the
  ids of existing agents, so a result that is "not limited" passes when the
  editor happens to reach every agent that exists now, and stops holding when
  the next agent is created. `opens = state.limited && !limited` (`:422`) is
  gated only by `confirmOpen`.
- **Where:** that one block.
- **Fix:** add `get closed(): boolean` to `AgentReach` (true when it has an
  allowed set; `allowed` is private, `agentAccess.types.ts:184`). In step 4,
  when the editor is checked against a ceiling and their reach is closed,
  refuse with `ExceedsCeiling` if the change takes the account from limited to
  not limited (`state.limited && !limited`). An editor who is unlimited with
  some denials is already handled by the id check, because an agent they are
  denied exists.
  Only the transition is refused, not every edit of an account that is
  already open: `agentAccess.ceiling.spec.ts:119` ("lets the Admin deny and
  un-deny inside their own reach") has a limited Admin editing an open User
  and must keep passing.
- **Tests:** `user/agentAccess/domain/agentAccess.ceiling.spec.ts`, with
  `accessHarness(['A','B'])`: Admin allowed A and B (every agent there is),
  User limited to A; `replace(admin, USER, { allowed: [], denied: [] },
  { confirmOpen: true })` rejects with `ACCESS_EXCEEDS_CEILING`. Before the
  fix it succeeds, and after `gateway.agents.add('C')` the User reaches C
  while the Admin does not. Twin case in `agentAccess.created.spec.ts` through
  `seedCreated`, to show the seeded lists cannot be opened afterwards either.
- **Surfaces:** REST `PUT` on the account's access
  (`agentAccess.controller.ts:162`) and tool `set_user_agent_access`, both
  through `change()`. Consoles: the admin page already shows a refusal from
  this route; check its text reads well for this case.
- **Data:** none.
- **Breaking / rollout:** a limited Admin can no longer remove the limit from
  an account. The Owner still can.
- **Open questions:** FR-017 says "MUST NOT be able to leave another account
  unlimited". Read literally, a limited Admin could not save any edit to an
  account the Owner left open, which breaks the pinned test above. The
  transition-only rule is proposed; confirm it. Accounts that a limited Admin
  already opened before the fix stay open: a one-off report for the Owner is
  possible (accounts with a row, not limited, last edited by a limited
  Admin), a migration is not proposed.

## A41 — The assistant-setting ceiling checks names only (FR-018)

- **Status on current main:** open.
  `user/assistantAccess/domain/assistantAccess.service.ts`: `setAccount`
  `:525-570` compares ability names only, inside `if (limit && next.enabled)`
  (`:538-553`); `resetAccount` `:573-584` asks `requireEditable` and deletes
  the exception, whatever the role's default then gives; `editorCeiling`
  `:1030-1037` returns an empty list both for "the editor's assistant is off"
  and for "on, with no abilities".
- **Where:** those three functions.
- **Fix:**
  1. `editorCeiling` returns `{ enabled, names }`.
  2. `setAccount`: when the editor has a ceiling and their own assistant is
     off, a result with `next.enabled` is refused with `AboveYourOwn`.
  3. `resetAccount`: for an editor with a ceiling, compute
     `effectiveForRole(target.role)` (`:311-323`) and apply the same switch
     and names check to it before deleting the exception.
  4. When the state the account would end in carries abilities of the
     manage-agent audience that come from the role's own pick (no granter on
     record, `grantFor` `:273-294`), refuse if the target reaches an agent the
     editor does not. That needs the lists: add the reverse direction to
     `AssistantAccessWiring`, exposing `AgentAccessService.reachesBeyond`
     (`agentAccess.service.ts:603-620`) to the assistant service the same way
     `attachAssistant` exposes the other direction today.
  An Admin with no lists and the Owner are untouched: `refuseEdit`
  (`:1009-1027`) and the ceiling apply only to an editor who has one.
- **Tests:** `user/assistantAccess/domain/assistantAccess.service.spec.ts`
  and `user/user.ceiling.spec.ts`. The one check: an Admin whose own
  assistant is off sets a User's switch on, and separately resets a User whose
  role default is on with abilities the Admin does not hold; before the fix
  both succeed, after it both are refused and the stored exception is
  unchanged.
- **Surfaces:** REST `user/assistantAccess/assistantAccess.controller.ts:214`
  (set) and `:236` (reset); tools `set_user_assistant_access`
  (`assistantAccess.tool.ts:308`) and `reset_user_assistant_access` (`:339`).
  All four end in the two service functions. Admin console: the account page
  shows the refusal it gets; the `user` slice is a twin, but the app console
  has no editor for another account's assistant setting (confirm with a grep
  of `assistant-access` in `app/slices/user` during implementation and say so
  in the pull request).
- **Data:** none.
- **Breaking / rollout:** a limited Admin can no longer reset an account to a
  role default that gives more than the Admin has, nor switch the assistant on
  for somebody while their own is off.
- **Open questions:** point 4 is the least certain part. If the plan wants the
  smallest change, points 1 to 3 satisfy the wording of FR-018 ("the on/off
  switch and a reset included"); point 4 closes the case where the role's
  default carries manage abilities over agents outside the editor's lists.
  Decide whether it is in scope here or belongs with spec 049's follow-ups.

---

## Knowledge deletion: how it works today

- **Life of an indexing run.** `reins/knowledge/domain/knowledge.service.ts`:
  `startIndex` `:482-535` registers the run in `inflightIndexing` (a Map,
  `:176`) and starts `runIndex` `:894-949`, which reads the base's sources
  once (`:896`) and hands them to `SourceGateway.indexSources`
  (`reins/source/data/source.gateway.ts:572-711`). For each source the batch
  path uploads first (`ingestByType`, `:670`) and writes the source row after
  (`rememberHandle`, `:674`); a failure goes to `recordFailure` (`:694`).
  `checkExistingIndex` (`:1209-1272`) answers `stale` for a source whose row
  is missing (`:1221-1222`), so the run indexes it. The single-source path
  (`indexSource`, `:1012-1035`) writes the row first and is the safe sibling.
  Other starters: `reindexSource` (`reins/source/domain/source.service.ts:514-540`),
  the reconciler (`reins/knowledge/domain/indexReconcile.service.ts:135,187`),
  the pool move (`reins/migration/domain/migration.service.ts:98-161`), and
  text extraction (`reins/extraction/domain/textExtraction.service.ts:262`).
- **Deleting a source.** `source.service.ts`: `delete` `:261-274` calls the
  index, catches any error (`:264-269`), logs it, and deletes the row
  (`:273`).
- **Deleting a base.** `knowledge.service.ts:349-373`: removes all sources
  from the index (catch at `:353-359`), terminates the base's own instance
  (`:362-371`), deletes the row. It never looks at `inflightIndexing`.
  Terminating an instance removes the pod and the service only
  (`reins/instance/data/argoInstance.gateway.ts:137-149`); the indexed data
  stays in the database under the base's workspace.
- **Which pool.** `reins/lightrag/data/lightragRouting.ts`: no context or no
  base row gives the shared pool (`:30`); a base whose move is done uses its
  own instance only; while the move is not done, a write goes to the own
  instance when it is ready (`:44-46`) and a read goes to the shared pool
  (`:47`).
- **What the index is asked, and what it answers.**
  `reins/lightrag/data/lightragHttp.client.ts:418-452`
  (`deleteDocumentsByTrackIds`): one target, chosen with intent `write`
  (`:423`); every handle is resolved through the track-status call (`:426`);
  when nothing resolves the function returns without doing anything (`:429`);
  otherwise it sends the delete and checks the HTTP status only. The body of
  the delete answer is never read. A handle that is already a document id
  (`doc-...`) is passed through by the search path (`:309-336`) and not by the
  delete path. A disabled target throws 503 (`requireEnabled`, `:616-631`).
  **Not verified:** what the index service puts in the body of a delete
  answer, and whether its delete is synchronous. The repository does not say
  and no call was made. The image is pinned by digest for per-base instances
  (`reins/instance/domain/instance.manifest.ts:18-19`) and is `:latest` in
  `api/docker-compose.yml:161` and `k8s/platform/lightrag/deployment.yaml:54`,
  so the answer may differ between the two.

## A36 — Deletion does not stop an indexing run in flight (FR-051)

- **Status on current main:** open.
- **Where:** `reins/source/data/source.gateway.ts:572-711` (upload before the
  row is touched, `:670` then `:674`; a missing row is read as "stale",
  `:1221-1222`); `reins/knowledge/domain/knowledge.service.ts:349-373` (delete
  ignores the run) and `:894-949` (the run's catch writes to a base row that
  is gone, and the rejection is unhandled because the task is only
  `void`-ed); `reins/lightrag/data/lightragRouting.ts:30` (a base with no row
  routes to the shared pool, so a late upload for a deleted base lands
  there).
- **Fix:**
  1. `checkExistingIndex` returns a distinct `gone` for a missing row, and
     `indexSources` skips that source with no write.
  2. In the batch path, claim the row before the upload, as `indexSource`
     does. After the upload, if the row is no longer there, delete the
     document just uploaded.
  3. A registry of uploads in progress inside the gateway (the API is one
     process, by decision): both delete paths wait for the upload of the
     source they are deleting before they ask the index to delete it.
  4. `KnowledgeService.delete` aborts the base's run (an `AbortSignal` per
     run, checked between sources) and awaits it before
     `removeAllByKnowledge`. The run's catch tolerates a base that is gone.
  5. `routeLightragConfig` returns "disabled" for a context that names a base
     with no row, where it returns the shared pool today.
- **Tests:** `reins/knowledge/domain/indexRun.spec.ts` and
  `reins/source/data/source.gateway.spec.ts`. The one check: start a run with
  an upload that is held open, delete the source, release the upload; the
  fake index holds no document for that source afterwards. Before the fix it
  holds one. Routing pin for point 5 in
  `reins/knowledge/knowledge.isolation.spec.ts` (routing cases near
  `:408-464`).
- **Surfaces:** REST `DELETE` source (`reins/source/source.controller.ts:374-389`),
  `DELETE` base (`reins/knowledge/knowledge.controller.ts:204-210`), index
  (`:217`); tools `delete_knowledge_source`
  (`reins/source/source.tool.ts:444-510`), `delete_knowledge`
  (`reins/knowledge/knowledgeAdmin.tool.ts:450-501`), `index_knowledge`
  (`:413-439`). Admin console: a delete may now take as long as the upload in
  progress; `admin/slices/reins/components/knowledge/sources/Provider.vue:314`
  needs a busy state if it has none. Knowledge is not a twin slice.
- **Data:** none.
- **Breaking / rollout:** deleting during indexing waits instead of returning
  at once. Put a ceiling on the wait and report "still indexing, try again"
  past it (that outcome is A38's "not confirmed").
- **Open questions:** none that block. The wait's upper bound is a number to
  choose and to explain where it is defined.

## A37 — During a move between pools, deletion reaches one of them (FR-052)

- **Status on current main:** open.
- **Where:** `reins/lightrag/data/lightragHttp.client.ts:423` (one target,
  intent `write`); `reins/source/data/source.gateway.ts:1461-1470`
  (`removeFromIndex`), `:1497-1507` (`removeAllByKnowledge`), `:1472-1495`
  (`resetIndexClaim`); `reins/migration/domain/migration.service.ts:98-161`
  (`requeueSource` leaves the shared pool's handle in `lightragDocId` until
  `rememberHandle`, `source.gateway.ts:1189-1201`, overwrites it with the own
  instance's handle; from then on nothing knows the shared copy).
  `reins/source/source.prisma` has one handle column.
- **Fix:**
  1. A routing function that returns every pool that still answers for the
     base: the own instance when it is ready, and the shared pool while the
     move is not done. Deletion goes to each of them, tries all even when one
     fails, and is confirmed only when all confirmed.
  2. A second, nullable handle column on `Source` for the shared pool's
     handle, written before the re-ingest overwrites `lightragDocId`, cleared
     when the shared copy is confirmed deleted. Matching by file name on the
     shared pool is not a substitute: a file name is unique per base, not per
     pool.
  3. `resetIndexClaim` keeps the shared handle.
- **Tests:** `reins/knowledge/knowledge.isolation.spec.ts` and
  `reins/source/data/source.gateway.spec.ts`. The one check: a base in the
  middle of its move, one source indexed in both pools, delete the source;
  both fake pools are asked to delete their own handle. Before the fix only
  the own instance is asked.
- **Surfaces:** same routes and tools as A36. Deploy recipes: none, apart
  from the migration running on start as usual.
- **Data:** yes. One nullable column on `Source`, a Prisma migration, no
  backfill possible.
- **Breaking / rollout:** bases that are mid-move at the moment of the upgrade
  have already lost the shared handles of the sources re-indexed so far.
  Their shared copies cannot be addressed by handle. Either finish those moves
  before the upgrade, or accept that the shared copies of those sources remain
  until the shared pool's data for that base is cleared as a whole. Say which
  in the release note.
- **Open questions:**
  1. After a move is done, are the shared pool's copies removed by the move
     itself? If they are not, "every pool that still answers" is satisfied
     (the shared pool no longer answers for the base) but the text is still
     stored there. Out of FR-052's wording; worth a line in the plan.
  2. What to do for the bases already mid-move (above).

## A38 — A failed index deletion is logged and the row removed anyway (FR-053)

- **Status on current main:** open.
- **Where:** three catches that swallow:
  `reins/source/domain/source.service.ts:264-269` (source delete) and
  `:595-601` (`removeAllByKnowledge`),
  `reins/knowledge/domain/knowledge.service.ts:353-359` (base delete). And one
  silent success: `reins/lightrag/data/lightragHttp.client.ts:429` returns
  when no handle resolves, and the delete path does not pass a `doc-...`
  handle through, so a row holding such a handle deletes nothing and reports
  nothing. The tools then say the item and its index were deleted
  (`reins/source/source.tool.ts:444-510`,
  `reins/knowledge/knowledgeAdmin.tool.ts:450-501`).
- **Fix:**
  1. `deleteDocumentsByTrackIds` returns a result: confirmed, or not, with the
     handles it could not resolve. It passes `doc-...` handles through as the
     search path does. "Nothing resolved" is confirmed only when the index
     positively answers that it holds no such document; a failed status call
     is not that.
  2. The three catches go. On an unconfirmed deletion the row stays, the
     route answers 503 with a sentence, the tool answers with the same
     sentence and never says "deleted".
  3. A source with no handle at all (never indexed) is deleted without asking
     the index, as today.
  4. A second delete of the same item finishes the first (spec edge case,
     line 258): the delete is idempotent, and a handle the index no longer
     knows counts as confirmed.
  5. For a base: the row and its instance are removed only after every source
     is confirmed.
- **Tests:** new `reins/source/domain/source.service.spec.ts` (none exists);
  extend `reins/lightrag/data/lightragHttp.client.spec.ts`,
  `reins/source/source.tool.spec.ts`, `reins/knowledge/knowledgeAdmin.tool.spec.ts`.
  The one check: the fake index fails the delete; the source row is still
  there, the route answers 503 and the tool's text says it did not complete.
  Before the fix the row is gone and the answer is success. Second check: a
  row whose handle is a `doc-...` id reaches the index's delete.
- **Surfaces:** REST `DELETE` source and base (204 today, 503 on failure
  after); tools `delete_knowledge_source`, `delete_knowledge`; admin console
  `admin/slices/reins/data/knowledge.gateway.ts:136,336` and
  `Provider.vue:314` must show the failure and leave the item in the list
  (the SDK client does not throw: check `res.error`).
- **Data:** none.
- **Breaking / rollout:** a deletion that used to "succeed" while the index
  was down now fails visibly and has to be repeated. A base whose own
  instance is gone for good can no longer be deleted by the ordinary path
  (the target is disabled, 503): see the open question.
- **Open questions:**
  1. A base or source whose pool will never answer again needs a way out.
     Proposal: an explicit, Owner-only "delete anyway" (a flag on the route
     and a `confirm` on the tool) that says in its answer that the index was
     not cleaned. Without it such a base is undeletable.
  2. The body of the index's delete answer was not verified (see above). If
     the delete is accepted and done later, "confirmed" needs a follow-up
     status read, and the plan should budget for that.

---

## Shared helpers

- `setting/domain/ownerOnlySettings.ts`, with a reason and a code per entry.
  Used by A20 here and by FR-047 (A16) elsewhere in this feature: agree who
  makes the per-entry reason.
- `AgentReach.closed` (A40) and the "has lists on record" flag with
  `existingOnly` (A26), both in
  `user/agentAccess/domain/agentAccess.types.ts`; `AgentAccessService.recordsReach`
  (A26).
- Issuer check in `ApiKeyService` built on `liveAccount` and the issuer's
  reach (A19).
- The reverse direction in `AssistantAccessWiring`, giving the assistant
  service `reachesBeyond` (A41, point 4).
- `isTranscriptPath` beside `isSecretStorePath`, built from
  `RUNTIME_OWNED_PREFIXES` (A21).
- In `reins/lightrag`: a "pools that still answer" routing function (A37), a
  delete that returns confirmed or not (A38), and the gateway's registry of
  uploads in progress (A36). A36 and A37 both depend on A38's result type.
- Already there, reuse as is: `liveAccount`, `reachesBeyond`,
  `granterReaches`, `seedCreated`, `callerIsOwner`, `callerPerson`,
  `managesByGrantOnly`, `operatorOnly`, `normaliseWorkspacePath`,
  `accessHarness` and `lists.seed` in the test fixtures.

## Suggested order

1. A20. One table entry, three surfaces covered, no data.
2. A40. One block in `change()`, one getter.
3. A41, points 1 to 3. Point 4 after the wiring seam is agreed.
4. A21. Tools only; mind the census spec.
5. A26. Helper first, then the readers one by one, then the docs.
6. A19, after the option is chosen. Needs the release note.
7. A38, then A36, then A37. A38 defines what "confirmed" means; A36 and A37
   build on it; A37 carries the only migration.

Each step is its own commit with its own failing-then-passing check (FR-056).
Name the affected spec files in the task list, not the whole suite.

## Risks

- **A26 changes a pinned expectation** (`installationStats.service.spec.ts:1236`).
  It needs the spec author's word, because SC-005 forbids weakening tests.
- **A19 breaks working integrations** whose keys an Admin issued. No
  migration can tell a legitimate key from a wide one; the release note is the
  only mitigation.
- **A38 can leave items that cannot be deleted** when a pool is gone for
  good, unless the forced path is built in the same change.
- **A37's column cannot be backfilled.** Bases mid-move at upgrade keep
  shared copies nobody can address by handle.
- **A36's wait** turns a fast delete into one that can take as long as an
  upload. Without a bound and a clear message the console looks hung.
- **The index's delete answer is unverified.** If deletion there is
  asynchronous, A38's "confirmed" costs one more round trip per delete and the
  design of the result type changes.
- **Census specs.** `mcp/creatorOrOperatorTools.spec.ts` (A21) and
  `mcp/assistantBuiltFrom.spec.ts` (A20) count call sites by reading source
  text. A helper placed one function away from where they look fails them.
- **Cycles.** `ApiKeyModule` to the access service (A19) and the assistant
  service to the lists (A41) are both directions the code avoided so far; use
  the wiring seam, not a direct injection.
- **All line numbers are a snapshot.** Other planners' fixes in this feature
  touch `tooling.ts`, `ownerOnlySettings.ts` and `agentAccess.service.ts` too;
  re-locate by symbol, not by line.
