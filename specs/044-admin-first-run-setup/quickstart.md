# Quickstart: proving first-run setup on a local install

Part of [plan.md](./plan.md). How to see the feature work end to end, and which commands back each claim. Shapes are in [data-model.md](./data-model.md), routes in [contracts/api.md](./contracts/api.md), page states in [contracts/ui.md](./contracts/ui.md).

## Prerequisites

- A checkout with dependencies installed, Docker running, the local cluster created (`ranch dev` does all of it).
- An **empty** install: a database with an Owner and nothing else (no model credential, no `integrations/*` settings, no template, no agent). Use a scratch database so the demo data stays as it is; point the API at it on a side port.
- One real model key for step 1.

The first start of the Rancher pulls the runtime image. Do the run once to warm it before timing anything.

## While working: the checks that are cheap

```bash
# admin, pure logic only
cd admin && bun test slices/rancher slices/setting slices/agent slices/user

# api, the specs this feature owns (never `bun run test` beside a running dev API)
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest \
  src/slices/rancher/rancherSetup.spec.ts \
  src/slices/rancher/rancher.controller.spec.ts \
  src/slices/rancher/rancherTemplate.spec.ts \
  src/slices/rancher/rancher.tool.spec.ts

# types, after the API change
cd api && bun run build && bun run generate:swagger
cd admin && bun run build:api && npx nuxt typecheck
cd app && bun run build:api && npx nuxt typecheck
```

Once, before the PR: the whole api suite (the jest command with no path), `bun run test:scripts`, `bun run locale:check`.

## Scenario 1: the newcomer's path (US1, US2, US3; SC-001, SC-002, SC-003)

1. Open the admin signed out. Sign in as Owner.
   **Expect**: `/rancher`, "Set up Ranch", "0 of 3 done", step 1 open; the menu item reads "Finish setup · 0 of 3".
2. Fill provider, model and key. Connect.
   **Expect**: step 1 folds to one line with the provider and model; step 2 opens; the menu reads "1 of 3". No navigation happened.
3. Step 2 shows "Bundled local storage" selected with the bucket, two endpoints and region as text. Press "Use bundled storage".
   **Expect**: step 2 folds to "Bundled local storage"; "2 of 3"; nothing was typed.
4. Press "Create the Rancher".
   **Expect**: three lines; "Making the template" completes, then "Starting the Rancher", then "Waiting for it to come online". No further input.
5. **Expect**: the page becomes the chat with "The Rancher is ready." and three suggestions. The menu item reads "Rancher" with no count.
6. Click a suggestion, send it.
   **Expect**: a reply.

Time steps 1 to 5 by hand, leaving out the wait in step 4: under five minutes. Count menu visits and Back presses: none.

## Scenario 2: the count is visible everywhere (US1; SC-005)

On the empty install, after step 1 of scenario 1: open Agents, Templates, LLMs, Settings.
**Expect**: "Finish setup · 1 of 3" on each. Collapse the sidebar: a dot on the icon.

## Scenario 3: an asked-for page wins (US1-5)

Signed out, open `/templates`. **Expect**: `/login?redirect=/templates`. Sign in as Owner on the empty install. **Expect**: `/templates`, with the count in the menu.
Then open `/login?redirect=//example.com` signed out and sign in. **Expect**: the admin, never another site.

## Scenario 4: the settings form tells the truth (US5; SC-004)

1. Empty install, Settings › Storage.
   **Expect**: six empty fields reading "Not set"; Save disabled; the banner "Step 2 of setup"; no setting keys under the fields.
2. Watch the network. Press nothing: Save cannot be pressed.
3. "Use localhost values". **Expect**: fields filled, Save enabled, still no "Saved at".
4. "Save and continue setup". **Expect**: six setting requests, then `/rancher` with step 2 done.
5. Back in Settings › Storage. **Expect**: the four plain values shown, the two keys as "set", Save disabled, no banner.
6. Stop the API, change the region, Save. **Expect**: the reason shown, no "Saved at". Start the API again.

## Scenario 5: failures leave a way on (US2-5, US3-3; SC-007)

- **A refused key**: in step 1 enter a provider the server rejects, or stop the API. **Expect**: the message above the form, the fields as typed, step 1 still open.
- **A failed seed**: stop MinIO (`docker compose -f api/docker-compose.yml stop minio`) after step 2 is done. Press "Create the Rancher". **Expect**: "Making the template" failed with the storage error as received, "Try again" under it, no agent in the Agents list. Start MinIO, press "Try again". **Expect**: the run completes.
- **Two browsers**: with steps 1 and 2 done, press "Create the Rancher" in two windows as close together as you can. **Expect**: one agent named Rancher, one template, both windows ending in the chat.
- **Leaving mid-run**: press the button, close the tab, open the admin again. **Expect**: step 3 open showing the stage the run has reached, or the chat if it finished.

## Scenario 6: the first agent (US4; SC-006)

1. An install with a model, storage and a template but no agents (delete the Rancher on the scratch install, or seed that state). Open Agents.
   **Expect**: "Create your first agent"; templates as cards with one selected; the model preselected; three folded rows with their defaults; no notices.
2. Type a name. Create.
   **Expect**: the agent's page; once it is running, it answers.
3. Clear the storage settings. Open `/agents/create`.
   **Expect**: the storage notice above the form with the link to setup. Creation is not blocked.
4. Stop the API, press Create.
   **Expect**: the reason shown, the name still there, the button enabled again.
5. Connect a second model. Open `/agents/create`.
   **Expect**: the model is the Rancher's when a Rancher exists, else the earlier of the two.

## Scenario 7: nothing changes for an install that was set up (SC-009)

Point the admin at the demo data. Sign in as Owner.
**Expect**: the usual landing, "Rancher" in the menu with no count, the chat as before with its history, Settings forms working, `/agents/create` creating as before with the model now preselected.

## Scenario 8: not the Owner, not local (FR-040, FR-012)

- Sign in as an Admin on the empty install. **Expect**: lands on Agents; the menu shows the count; `/rancher` shows the steps with "The Owner finishes this step." and no inputs.
- Start the API with a baked version (`RANCH_VERSION=0.0.0-test`) on the empty install. **Expect**: step 2 shows only the six empty fields, no "Bundled local storage".

## Measuring the first start (research R6)

Before the wait message is written: on the scratch install, with steps 1 and 2 done, press "Create the Rancher" and time from the click to the chat. Delete the Rancher and repeat: three times cold (the runtime image removed from the cluster first) and three times warm. Put the six readings in the comment at `RANCHER_START_EXPECTED_MS` and set the constant to the slowest warm reading, rounded up to a half minute.

## Visual check

Playwright scripts in `specs/044-admin-first-run-setup/e2e/` walk scenarios 1, 4 and 6 at 390 px and 1440 px, in light and dark, read the console for errors and the network for failed requests, and write a contact sheet to the scratchpad, not to the repository. The result goes on the ticket in one line.
