# Research: Close the confirmed findings of the security audit

**Date**: 2026-12-19 | **Read against**: `main` at `790a023d` (157 commits after the audit's `8244101f`)

Six read-only passes re-located every finding in today's code. Nothing was built or run: every "fails today" below is a reading, and the first task of each fix is to write the failing check and see it fail (FR-056).

## Where the detail is

Each file holds, per finding: status on current main, every site, the smallest fix, the test that fails before and passes after, surfaces, data change, rollout, open questions. Line numbers are a snapshot: re-locate by symbol.

| File | Findings |
|---|---|
| [research/auth-tools-sessions.md](./research/auth-tools-sessions.md) | A1, K4, A2, A7, A27, A28, A29, A31 |
| [research/content-assistant.md](./research/content-assistant.md) | A3, A9, A4, A5, A13, A14, A18 |
| [research/ceiling-knowledge.md](./research/ceiling-knowledge.md) | A19, A20, A21, A26, A40, A41, A36, A37, A38 |
| [research/conversations-credentials.md](./research/conversations-credentials.md) | A6, A30, A33, A39, A8, A10, A11, A23, A34 |
| [research/outside-addresses.md](./research/outside-addresses.md) | A15, A17, A24, A35, K6, K7 |
| [research/secrets-extension.md](./research/secrets-extension.md) | K1, K2, K3, A16, A22, A25, A12, A32 |

## Status

46 of 47 items are open on current main. A13 is partly closed: the REST routes and the chat already treat an agent token as a plain agent; the tool layer still reads the standing from the token, and nothing checks for a deleted agent. Nothing that landed after the audit closed a finding.

## Decisions

Each decision resolves a question a research pass left open. Format: decision, why, what was set aside.

### Rollout: what an upgrade may and may not stop on

**R1. One predicate says "released build": the baked `RANCH_VERSION` is present.**
Why: `NODE_ENV` is `dev` on real installations; `api/Dockerfile` sets `RANCH_VERSION` in the final image (default `dev`), and a run from source has none. The two predicates that exist today disagree on the value `dev`; the new one treats any baked value as released, so it fails closed. Swagger generation and the console image builds boot the module graph without it and must keep working.
Set aside: gating on `NODE_ENV`; treating an image built without a version as a developer's run.

**R2. Signing secret: a released build refuses to start when it is missing, empty or a printed value.**
Why: this refusal is the fix of A1. It stops only an installation that runs on the printed secret today. The recipes that already supply their own (`terraform`, `k8s/deploy`) are unaffected; `make k8s-secrets` (the Argo CD path) supplies none and gains a generated one; terraform's validation refuses the placeholder of its example file.
Cost, to be said in the release note before the upgrade: setting a private secret ends every outstanding token, the 365-day agent service tokens included, so agents are restarted after the API.
Set aside: a warning instead of a refusal (leaves A1 open where it matters).

**R3. Encryption key: opt-in for an existing installation.**
Why: every API recipe replaces the pod on restart (`Recreate`, one replica), so a start that refused for a setting nobody has yet would be an outage on each upgrade and on each fork catch-up. Without a key the API starts, keeps values as they are and tells the Owner. With a key it seals everything at that start, records that it did, and from then on refuses to start without the key that opens them.
Set aside: mandatory from the first release (asked about by the requester on 2026-12-19 and turned down for the reason above). Making it mandatory is a later release.

**R4. There is a way back from encryption.**
Why: after the first sealed start an older image would read envelopes as values. A decrypt script ships with K3, and the release note says so.

**R5. Certificate checking: the console setting goes; the start-time switch is not honoured by a released build.**
Why: no recipe or doc sets it, and all three API recipes already supply a certificate authority through `NODE_EXTRA_CA_CERTS`. "Refused" in FR-035 means not honoured, with a warning that names the certificate setting; it does not mean the API stops, for the same reason as R3.

**R6. Outside addresses: the rule binds the API's own calls and what is saved from now on.**
Why: the API calls a registered tool server only to probe it and to run its sign-in; the agent's runtime makes the real calls. Leaving a refused row out of what a pod is handed would silently remove tools from running agents at upgrade. So: new and edited addresses pass the check at save; the API's own calls pass it at call time; rows that exist already keep being handed to pods as before and are listed for the Owner at start. Built-in rows are plain HTTP on a cluster name, so the internal host list is seeded (from the environment and built-in rows only, never from a setting an Admin can write) before the rule is switched on.
Set aside: refusing hand-over of existing rows (breaks agents on upgrade); seeding the list from every stored row (would bless whatever was typed before).

**R7. A8 lands as three steps, two of them here.**
Step A: the API accepts and prefers the agent's own token on every surface the hub key guards, and logs a warning that names each agent still arriving with the key alone. Runtime release: the runtime sends the token it already holds (`RANCH_API_TOKEN` is in every pod and is sent nowhere today). Step B: the API requires it. An older runtime notices nothing until step B, then loses its hub socket, usage reporting and browser and sign-in tools.
Step B is not merged until the warning has been silent on the team's installations; RANCH-79 stays open for it. The runtime source was read at its `origin/main` of 2026-12-02: re-check the calling files before writing the runtime tasks.
Set aside: a single cut-over (locks out every pinned or forked runtime image).

### Signing, tools, sessions (stories 1, 2, 9)

**D1. One shared options helper for the five token modules pins the secret and the algorithm (A1, K4).** A source-scan spec fails when a module registers its own.

**D2. The dispatcher parses arguments with the tool's own schema; undeclared keys are dropped, a wrong shape refuses (A2).** A missing `confirm` keeps today's "ask the person" sentence, said by the dispatcher, so that 42 schemas need no change and models see the wording they know. A walk spec covers all 195 tools. Seven handler-driven specs meet real schemas for the first time and are fixed, not weakened.

**D3. Ending sessions is immediate (A7).** `revokeAllForUser(userId, exceptSessionId?)` on password change, disable and delete. The API is one process, so the guard consults an in-process set of ended session ids that lives as long as an access token does; no per-request database read. Open sockets of an ended session close.
Set aside: accepting a tail of one access-token life.

**D4. Embed tokens: 7 days at most (A29).** The number is the cap admin embed tokens already have; one number for both. A plain token that asks for more gets 7 days; the admin kind keeps its existing refusal.

**D5. First setup: an advisory lock around "no Owner yet, create one" (A27); bodies are JSON only, and public routes that write check the origin against the same matcher as CORS (A28).** A28 edits the origin code in `main.ts` that RANCH-44 also changes: it lands after RANCH-44 or rebases onto it. Uploads and the tool protocol route are exercised in the same spec.

**D6. Sign-out reaches other tabs through a storage event, in both consoles (A31).**

### Content and the assistant (stories 3, 4)

**D7. One rule for bytes sent to a browser (A3, A9).** The safe-content rule that the cited-source route already has moves into one helper (safe type list, download otherwise, no type guessing, sandbox policy, no caching); a census spec lists every handler that writes a raw response. Console previews use blob addresses, which drop response headers, so each console keeps the same explicit list of viewable types (narrower than today's `image/*` and `text/*`) and the preview frame is sandboxed.
An attachment is served only when its id is a UUID and the object carries the upload's own metadata. The pod holds storage credentials (lead 2 of the audit), so metadata is proof against a console writer, not against a pod; a stored record per attachment is set aside as a larger change. Attachments do not travel with an agent export.

**D8. Standing is read from the agent's row on every tool call (A13).** No token version, no schema change, no redeploy. A deleted agent has none. `effectiveCaller.spec.ts` is rewritten to the new rule in the same commit.

**D9. Promotion is one service method used by the route and the tool (A5).** It returns what the agent is built from with a fingerprint; the promotion call must carry that fingerprint, and the flag, the ingredients becoming the Owner's, and the redeploy follow in that order. Creating an agent as the assistant goes through the same method. The `set_agent_admin` tool takes `confirm`.
Out of scope: narrowing the `${RANCH_API_TOKEN}` substitution for ordinary agents (lead 6).

**D10. A4 is the narrow fix.** The handlers that reach the assistant indirectly (sign-in completion, evaluation, a conversation by id) resolve the agent the work is for and enter the approved scope through the existing, unused `servingAgentId`. Undeclared work keeps reading approved values, which is the safe side; ordinary agents see no change.

**D11. Pooled search answers are filtered on the API side by the sources of the asked base (A14).** Thinner answers are accepted. Residual, documented: uploaded files in the shared pool are identified by file name, so two pooled bases holding a file of the same name cannot be told apart until they move to their own instance.

**D12. A template id is one segment: letters, digits, `-`, `_`, `.`, not starting with a dot, 64 characters at most (A18).** Checked where an id is accepted and where a storage key is built. Existing rows that fail it are listed at start; they are not rewritten.

### The ceiling and knowledge deletion (stories 5, 12)

**D13. API keys (A19).** The scopes whose tokens act as chat administrators are issued by the Owner only. A limited Admin does not issue keys; the refusal says who can. Existing keys are not revoked: no migration can tell a legitimate key from a wide one, so the start report lists keys with those scopes that the Owner did not issue. Keys recorded as issued by the assistant count as the Owner's.
Set aside: binding each key to its issuer's reach inside the hub (larger, and the hub would have to re-read lists per message).

**D14. Self-registration and the destination settings join the Owner-only set (A20, A16).** The set is one table with a reason per entry; the route and both settings tools already consult it. A16's keys: the workflow service address, the API's public address, the search service address, the storage endpoint, bucket, prefix and region, the namespace and the secret provider. Fixtures of `assistantSettings.spec.ts` that rely on an Admin writing four of them change with it.

**D15. A40 refuses the transition from limited to unlimited by a limited editor; A41 judges the resulting state (switch, abilities, reset).** The pinned test at `agentAccess.ceiling.spec.ts:119` stays as it is.

**D16. A21 sits beside the secret-store rule:** a transcript path is not listed or read for a person who manages only by a granted ability. Tools only; the REST file routes are already behind the manager guard.

**D17. Deleted agents are hidden from every account that has access lists on record (A26).** No data change. It flips the pinned expectation at `installationStats.service.spec.ts:1236`; the test is changed with the reason written in it. A deleted assistant is the Owner's alone.

**D18. Deletion of knowledge (A36–A38).** The index delete returns confirmed or not; unconfirmed keeps the row and tells the operator; the Owner has a forced delete for a pool that is gone for good, or the item would be undeletable. A deletion waits for, or cancels, an indexing run in flight, with a bound and a message. A nullable shared-pool handle on a source lets a deletion reach both pools during a move; it cannot be backfilled, so bases already mid-move at upgrade keep shared copies that are removed when the move completes.

### Conversations and credentials (stories 6, 7)

**D19. A6, A30, A33 are small and API-only:** a share conversation opens to its visitor or to a console session that manages the agent; connection counts go only to managers; a proposal's outcome goes to the channel recorded on it.

**D20. A39: a new table maps a visitor's proof to the conversation name; nothing is renamed.** The browser gets a proof it did not have before; the visible name stops being accepted as proof. A visitor from before the change presents the old id once and is issued a proof. That legacy door closes 30 days after the release: long enough for a returning visitor, and the number the release note carries; until a visitor returns or the door closes, their conversation is as exposed as today.

**D21. A10 ships as an interim and a ticket.** Interim, in this feature: one session holds the pool's display at a time, and the proxy honours a view link only while its session is the one on the display. That satisfies FR-029 and makes the pool a queue. One display per session is a redesign of the pool image and gets its own task.

**D22. A11: the pool's control address goes to the agent's own token only; people get the view.** The pool token is rotated with the release. The control port is also routed on the public host in one recipe: outside the nine findings, reported to the requester, not changed here.

**D23. A23, A34:** one rule about names that belong to a person on all six secret-writing sites; the shared lookup uses only connected rows of live operator accounts.

### Outside addresses (story 8)

**D24. One helper in `api/src/slices/setup/outsideAddress/`** merges the three checks that exist (none is complete): https only, no credentials in the address, every resolved answer public unless the host is on the Owner's list, a failed lookup refuses, redirects never followed by the client and re-checked where following is wanted. `A2A_ALLOW_PRIVATE_PEERS` goes: a run from source may call the developer's machine over plain HTTP, a released build may not.
To verify first, on the image's Bun: whether `node:https` honours a pinned lookup, and whether the tool protocol SDK's streamable transport accepts a custom fetch. If not, the check is "resolve, check, then call", as the peer guard does today.

**D25. Template repositories over `ssh` are refused by a released build** (it has no git binary anyway) and allowed in a run from source.

**D26. A17:** every manifest path is resolved and must stay inside the unpacked archive, links included. `TemplateInstallService` gets its first spec.

### Stored secrets and the extension (stories 10, 11)

**D27. K3 sits in one place: a Prisma client extension driven by one table of secret columns.** To prove before anything is built on it: that the extended client still works as the injected service with its lifecycle hooks, inside interactive transactions, with narrowed selects, and with the specs that fake the service. Fallback: the mapper layer, about twenty sites.
Envelope: a prefix that cannot be a legacy value, the key version, a fresh nonce, the ciphertext and tag. A one-row marker records that the database is sealed and drives the start refusal. `AgentPeer.token` is looked up by equality, so it gains a hash column for the lookup. The key is 32 random bytes from `RANCH_SECRETS_KEY`. The start pass assumes one process; `k8s/platform/api/deployment.yaml` names no strategy and gains `Recreate`.
Not a stored secret under FR-041: a share link's token, which the console shows on purpose.
"Decrypted only where it is handed over" is met as encrypted at rest and opened by the data layer on read; write-only presentation of secrets is already enforced by the census.

**D28. K2: argon2id with 19 MiB, 2 passes, 1 lane** (the published minimum recommendation for this algorithm). `@node-rs/argon2` (MIT, prebuilt) if it is proven on the Bun image and on Windows under jest; otherwise `hash-wasm` (MIT, no native code). An old hash is recognised by its `$2` prefix and re-saved at the next successful sign-in.

**D29. A22, A25:** template writes to secret-store paths are refused and the copy skips them; a template is always returned through the masking that the install preview already has, and stored manifests are rewritten once without the literal.

**D30. The extension has no tests.** Pure functions move out of `popup.js` into a module that `bun test` can load; A12 and A32 are fixed there. The API also filters Ranch's own cookies out of a hand-over, which is the only half that reaches people without reinstalling the extension.

## Where the two values come from (confirmed 2026-12-19)

Read from manifests and workflows; nothing was run against a cluster.

**This repository's production.** The requester confirmed that production is deployed from this repository. The cluster runs the `k8s/deploy` bootstrap manifests, Argo CD does not sync, and the release workflow only restarts deployments (`.github/workflows/ops-error-tracking.yaml`, header).

- Signing secret: `k8s/deploy/30-api.yaml` reads `JWT_SECRET` from the cluster secret `ranch-secrets` by a `secretKeyRef` that is not optional, so the API container cannot start without it today. Nothing in `k8s/deploy` creates that secret: `terraform` does, from the repository secret `TF_VAR_JWT_SECRET` (`terraform/modules/apps/main.tf`), applied by hand. PR 1 therefore needs no new repository secret and refuses nothing there, unless the stored value is the printed one.
- Encryption key: one new repository secret. Two ways to carry it into the cluster: a new optional variable in `terraform` (needs an apply, and one line in `terraform.yaml`), or an ops workflow in the shape of `ops-error-tracking.yaml` (repository secret into a cluster secret, an optional `secretKeyRef` patched onto the deployment, a restart). The second matches how the cluster is changed today and is the one PR 12 takes. Either touches `.github/workflows/`, which the team's push token cannot write.
- `k8s/platform` with `make k8s-secrets` is not what production runs. Its secret `ranch-api-env` carries no signing secret at all, so an installation made from that recipe runs on the printed one until PR 1, and is refused a start by PR 1 until the make target writes one. PR 1 changes the make target in the same commit.

**The Client-1 fork.** It deploys from its own gitops repository, read at its last fetched state (2026-11-04; a fetch from this session was refused).

- The API takes every key of one secret in the cloud secret store as its environment (`dataFrom.extract`); the browser pool takes the property `JWT_SECRET` from the same secret by name, and its secret cannot be built without that property. So the signing secret is supplied there, and PR 1 refuses nothing on a catch-up, with the same reservation about the value.
- The fork's images bake `RANCH_VERSION` in their build workflow, so they count as a released build (R1). The chart sets `NODE_ENV=production`.
- Encryption key: one new property in that same secret reaches the API with no chart change; the charts carry no restart-on-change annotation, so the API is restarted by hand. Until the property is added the API starts as before (R3).
- Strategy is `Recreate` with one replica, as here: a refused start is an outage, which is why R3 and R5 do not refuse.
- The search service and the workflow service are addressed over plain HTTP on cluster names. They are installation service settings, outside the outside-address rule (research/outside-addresses.md, Q4), so PR 10 changes nothing for them.
- `JWT_EXPIRES_IN` is 7 days there against 15 minutes here; PR 4 has to be read against that value before the fork takes it.
- Order for the hub key (R7) holds for the fork too: it takes step A, then a runtime image that sends the token, then step B.

## What stays open for the requester

1. Answered on 2026-12-19, see "Where the two values come from" above. The value on this repository's production was then checked without anyone reading it (2026-12-19): the terraform plan in CI refuses every printed value, it passed with the real secret, and the same plan left `ranch-secrets` unchanged, so the cluster holds that value. Left of it: the fork's installation, where the value sits in a cloud secret nobody here can test; its start will say so, since a printed value refuses the start.
2. The team's push token cannot change `.github/workflows/`; the one line in `terraform.yaml` that passes the new key needs a token with that scope or a push by a person.
3. The pool's control port on the public host (D22).
4. The 30 days of D20.
