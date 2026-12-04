# Research: Admin first-run setup on a local install

Phase 0 of [plan.md](./plan.md). Each entry is a decision the plan needed, with what was read to make it. Code references are to `main` at `a78e4fc8` (v0.3.131).

## R1. Where setup lives

**Decision**: setup stays at `/rancher`, in the `rancher` slice. No new route.

**Rationale**: the page already switches between a checklist and the Rancher chat on the same status, and the menu already has one item for it. The item is named "Finish setup" with a count while setup is unfinished and "Rancher" after, so FR-005 (the chat stays reachable) costs nothing. `/setup` is taken: it is the first-Owner bootstrap page of the `setup/init` slice, guarded by its own global middleware.

**Alternatives considered**: a separate `/setup-ranch` page with its own menu item: two items for one state, and a redirect to maintain between them. The prototype's variant B (full screen, no menu): rejected in the spec.

## R2. What "local install" is

**Decision**: the API decides, and says so in the status as `local: boolean`. Local means the API is running from source, which is the case exactly when no version was baked into it (`RANCH_VERSION` unset). The rule is one pure function in the `rancher` slice with the reason beside it.

**Rationale**: `ranch dev` starts the API from the checkout and the bundled services from `api/docker-compose.yml`; a built image always carries `RANCH_VERSION`. `NODE_ENV` cannot be used: production runs with `NODE_ENV=dev`. The error-tracking config already tells "built image" from "local run" by the same variable, so this is the second use of an existing signal, not a new one. The browser must not decide (a deployed admin can be opened on `localhost` through a tunnel).

**Alternatives considered**: a new `RANCH_LOCAL` variable: one more thing for a newcomer's `.env` to get wrong. Probing whether `http://localhost:9000` answers: slow, and true on a server that happens to run MinIO. Deciding in the admin from `location.hostname`: wrong behind a port-forward.

**Open point for the reader**: an install started from built images on a laptop reports `local: false` and gets the storage step without the bundled option. The storage settings page keeps its "use localhost values" action when nothing is stored, as today, so that install loses nothing it has now.

## R3. The bundled storage values

**Decision**: the six storage fields and their bundled values move from `settings/storage.vue` into one module of the `setting` slice (`utils/storageFields.ts`). The storage page and the setup step both read it. The step saves through the existing settings store, one upsert per field, and then re-reads the status.

**Rationale**: the values are real, not placeholders: `api/docker-compose.yml` starts MinIO with `minioadmin` / `minioadmin`, attaches it to the k3d network as `cleanslice-ranch-minio-1`, and `minio-init` creates the bucket `ranch-agent-data`. They are already in the admin bundle today and are the public defaults of a local MinIO, so principle III is not touched. One module means the page and the step cannot drift.

**Alternatives considered**: a server route "apply local storage": it would put the values behind `api/`, but they are not secrets, and it would be a second way to write settings beside the audited one (the settings route records who changed what, which the assistant's approved-settings rule depends on).

**What "shown as values" means for the two keys**: the access key id and the secret are write-only settings. In the bundled option they are listed as "bundled key", never printed; the other four are printed.

## R4. Creating the Rancher: one server operation

**Decision**: a new route `POST /rancher/agent`, Owner only. It returns the Ranch admin agent if one exists; otherwise it ensures the template, picks the model, and creates the agent through `AgentDeployService.createAgent(..., { isAdmin: true })`, the same call the console makes today. It refuses with `409` and a `code` when a model or storage is missing. Calls that overlap share one run.

**Rationale**: today the browser does it in two steps and picks the model itself (`rancher/Provider.vue`, `onDeploy`): it lists the credentials and takes the first active one. Two browsers pressing the button both create an agent, and the second create demotes the first admin and redeploys it (`createAgent` handles "there is a previous admin" by replacing it). FR-019 cannot be met from the client. A server operation that looks first is idempotent by construction, and the model choice becomes one rule in one place (R5).

**Single-flight**: an in-process promise shared by overlapping calls, for `ensureAgent` and for `ensureTemplate`. Valid because the API is one process by design (the hub, chat and MCP state are in memory, and the API refuses to run as two replicas); the comment at the guard says so, so that whoever lifts that limit finds this.

**Alternatives considered**: a unique index "one admin agent": the schema has none, promotion deliberately passes through a moment with the old and the new, and a migration is more than this needs. Keeping two client calls and disabling the button: does nothing for two browsers.

## R5. Which model

**Decision**: one rule, stated in the spec (FR-028), implemented twice because it runs in two places:

- **For the Rancher being created** (`api`, `rancherLlm.ts`): the earliest connected active chat model.
- **For a new agent** (`admin`, `defaultLlm.ts`): the only active model; among several, the one the Rancher uses if it is active; otherwise the earliest connected active one. "None" stays selectable.

The status carries `rancherLlm` (`id`, `provider`, `model`, `label`): the model the Rancher uses, or would use if created now. The last step prints it (FR-021), the agent form reads its `id`.

**Rationale**: "first active in list order" is what the code does today, and list order is not a promise. Earliest connected is stable and is what a newcomer with one model gets anyway. Embedding-only credentials are skipped: the credential type already says `supportsChat`.

## R6. How long the first start takes (FR-024)

**Decision**: the number is measured, not chosen. It is the first task of US3: on a clean local install, start the Rancher three times from a state with no cached image and three times with it, record the time from the button to "ready", and set `RANCHER_START_EXPECTED_MS` in `rancher/utils/creationStages.ts` to the slowest warm start rounded up to a half minute, with the six readings in the comment. The first-ever start pulls the runtime image and is expected to exceed it: the wait message therefore says "still starting" and what to check (the image pull, the cluster), and does not call it a failure.

**Rationale**: the research behind the spec could not run this without changing the demo data, and no existing constant covers it: the launch steps (spec 037) follow reported facts only and deliberately have no timer. A threshold copied from a guess is exactly what the constitution's gate 4 forbids.

**What does not depend on the number**: the stages themselves. They follow facts (template exists and is seeded, agent exists, pod running and ready, hub connected), so they are built and tested before the measurement.

## R7. The stages of creation

**Decision**: three stages, each proven by a fact the page already has:

| Stage | Done when | Failed when |
|-------|-----------|-------------|
| Template | `status.template` exists and `status.templateSeeded` | `POST /rancher/agent` answers `template_seed_failed`, or the template exists unseeded after the call |
| Starting | the admin agent exists and its pod is running and ready | the agent's status is `failed` (the server's reason is shown as received) |
| Ready | the Rancher's chat socket is connected | never by itself: past the expected time it says so (R6) |

They are computed by a pure function from the status, the pod facts of the status stream and the chat connection, monotone like the launch steps: a later proven stage completes the earlier ones.

**The template's silent failure**: `ensureTemplate` seeds files best-effort and swallows the error, then returns the template as if all was well. A Rancher made from an empty template starts without its instructions. So: `templateSeeded` (the template has files) joins the status; `ensureTemplate` reseeds a template that exists with no files instead of returning it untouched; and the setup path throws `template_seed_failed` with the gateway's message when the files are still absent. The boot-time sync keeps its best-effort behaviour.

**Leaving and coming back**: nothing is stored about a run. On return the stages are recomputed from the same facts, which is what "shows the stage creation has reached" needs.

**Alternatives considered**: reusing the six launch steps for the middle stage: they describe a launch to someone watching an agent's chat, are more detail than a setup line needs, and their twin-file rule would pull `app` into this. The agent's own page still shows them.

## R8. The chat's first screen

**Decision**: `bridle/Provider.vue` in `admin` gets a named slot, `empty`, around its "Start a conversation with the agent" line, with that line as the fallback. The `rancher` page fills it with `chat/Welcome.vue`: a greeting, three suggested requests that put their text into the composer, and a link to the agent form.

**Twin**: `bridle` is a twin slice. `app`'s chat is a different component with its own empty state and has no Rancher page. The slot is added in `admin` only; the PR says so, and says why `app` needed nothing. If the twin check during implementation finds the same file in `app` after all, the slot is copied there unused.

**Suggested requests** are fixed strings in the `rancher` slice. Clicking one fills the composer and does not send: the person sees what they are about to ask.

## R9. Landing after sign-in, and the asked-for page

**Decision**: two small changes in two slices.

- `user/auth`: when the middleware sends a signed-out person to `/login`, it keeps where they were going as `?redirect=`. After sign-in the login page goes there if it is an internal path, else to `/agents` as today. A pure `safeRedirect` accepts a string that starts with one `/` and not `//` or `/\`, and nothing else.
- `rancher`: a global route middleware. When an Owner arrives at `/agents` straight from `/login` with no `redirect`, and the status says setup is unfinished, it sends them to `/rancher`. If the status request fails, it does nothing.

**Rationale**: the admin drops the asked-for page today, so FR-002 has nothing to give precedence to; `app` already does exactly this, and `admin` catches up with its twin. Keeping the setup rule in `rancher` means `user/auth` knows nothing about setup (principle I). "Straight from `/login`" is what keeps the rule from firing on every visit to `/agents`.

**Admins**: the middleware checks the role first, so an Admin's sign-in costs no extra request and lands as today (FR-040).

## R10. The settings form

**Decision**: `setting/Form.vue` computes, from the stored values and the fields, the list of writes a save would make (a pure function, `formChanges.ts`). The button is disabled when the list is empty; "Saved at" is set only after a non-empty list succeeded. Placeholders that repeat a default are removed: an unset field shows "Not set". The `group/name` line under each field goes behind one "Show setting keys" toggle. A new optional prop names the setup step the form belongs to; while that step is open the form shows a banner and a second button that saves and returns to `/rancher`. After any save of storage fields the form re-reads the setup status.

**Other forms with a "saved" mark**: `settings/auth.vue`, `settings/knowledge.vue`, `reins/.../knowledge/overview` and `skill/create` keep their own. FR-034 covers "every settings form of this kind"; each is read during implementation and gets the same rule only if it has the same fault. What was found is stated in the PR either way.

**Rationale**: the fault is in `onSave`: it builds a list of tasks, awaits it, and sets the time whether the list was empty or not. Fixing it where the list is built fixes every page that uses the form.
