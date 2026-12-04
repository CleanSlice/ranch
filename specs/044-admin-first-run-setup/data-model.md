# Data Model: Admin first-run setup on a local install

Phase 1 of [plan.md](./plan.md). Nothing here is a table: this feature stores nothing new. These are the shapes the code passes around and the rules that turn one into another.

## Setup status (server view)

What `GET /rancher/status` and the `get_rancher_status` tool answer. Existing fields are unchanged; three are added.

| Field | Type | Meaning |
|-------|------|---------|
| `hasLlm` | boolean | at least one active model credential (existing) |
| `hasS3` | boolean | a bucket is set and the key pair is whole or absent (existing) |
| `template` | template or null | the Rancher's template (existing) |
| `hasAdmin` | boolean | a Ranch admin agent exists (existing) |
| `admin` | agent view or null | the agent as this caller may read it (existing) |
| `settingsDrift` | list, Owner only | existing |
| `local` | boolean | **new**: the API runs from source (research R2) |
| `rancherLlm` | `{ id, provider, model, label }` or null | **new**: the model the Rancher uses; with no Rancher, the one it would get; null with no active chat model |
| `templateSeeded` | boolean | **new**: the template exists and has files |

`rancherLlm` carries no key and no usage: four display fields. An Admin gets it too; it names a credential they can already list.

In the admin the status lives once, in `useRancherStore().status`. The admin's type gains `hasAdmin` (it is in the response today and dropped by the mapper) and the three new fields.

## Setup step (derived, admin)

`setupSteps(status, role)` is pure and returns three steps in order.

| Id | Done when | Summary when done |
|----|-----------|-------------------|
| `model` | `hasLlm` | provider and model of `rancherLlm` |
| `storage` | `hasS3` | "Bundled local storage" when the stored values equal the bundled ones, else the bucket name |
| `rancher` | `template && templateSeeded && hasAdmin` | the agent's name |

Each step has a state:

- `done`
- `open`: the first step that is not done; exactly one step is open by default
- `blocked`: `rancher` while `model` or `storage` is not done; it names the missing steps
- `ownerOnly`: a step that is not done, seen by someone who is not the Owner

Derived from the list: `doneCount` (0 to 3), `finished` (`doneCount === 3`), `openStepId`.

A done step can be reopened by the person (`Change`); that is component state, not part of the derivation. Reopening `rancher` is not offered: once the Rancher exists the page is its chat.

## Creation stage (derived, admin)

`creationStages(facts)` is pure and returns three stages.

**Facts**: the status; whether the create call is in flight; the error of the last create call (`code`, `message`) or null; the admin agent's status and status reason; its pod facts from the status stream (`phase`, `ready`); whether its chat socket is connected; milliseconds since the button was pressed, or null if it was not pressed in this visit.

| Id | States | Rule |
|----|--------|------|
| `template` | waiting, running, done, failed | done: `template && templateSeeded`. failed: the last error's code is `template_seed_failed`. running: call in flight and not done. |
| `starting` | waiting, running, done, failed | done: admin exists and pod running and ready. failed: the agent's status is `failed`, with its reason as received. running: admin exists, or the call is in flight with `template` done. |
| `ready` | waiting, running, done | done: chat socket connected. running: `starting` done. |

Monotone: a done stage makes every earlier stage done.

`overdue` is true when `ready` is not done and the elapsed time is past `RANCHER_START_EXPECTED_MS`. With no elapsed time (the person came back later) `overdue` is false and the stage simply shows where things are.

**Retry** calls the same operation again. The server skips what exists, so "retry continues from the failed stage" needs no client bookkeeping.

## Storage fields (admin, `setting` slice)

One list, used by the storage settings page and the storage step.

| Setting | Bundled value | Secret |
|---------|---------------|--------|
| `integrations/s3_bucket` | `ranch-agent-data` | no |
| `integrations/s3_endpoint` | `http://localhost:9000` | no |
| `integrations/s3_endpoint_agent` | `http://cleanslice-ranch-minio-1:9000` | no |
| `integrations/aws_region` | `us-east-1` | no |
| `integrations/aws_access_key_id` | the bundled key | yes, write-only |
| `integrations/aws_secret_access_key` | the bundled key | yes, write-only |

The values are those of the MinIO service and the `minio-init` job in `api/docker-compose.yml`. A test reads that file and fails if the bucket or the root user there stops matching this list.

## Form changes (admin, `setting` slice)

`formChanges(fields, stored, typed)` is pure and returns the writes a save would make:

- a secret field: a write when something was typed, nothing when it is empty (empty keeps the stored secret);
- any other field: a write when the typed value differs from the stored one, an unset setting counting as the empty string.

`dirty` is "the list is not empty". The save control follows `dirty`; "Saved at" follows a non-empty list that the server accepted in full.

## Default model for a new agent (admin, `agent` slice)

`defaultLlm(credentials, rancherLlmId)` is pure and returns an id or null:

1. no active chat credential: null;
2. exactly one: that one;
3. several, and `rancherLlmId` is among the active ones: that one;
4. otherwise the earliest connected active one.

The form uses it only when it was given no initial value for the model.

## Menu item (admin, `common` slice)

`IMenuData` gains two optional fields a slice may set after registering its item: `badge` (short text, for this feature "1 of 3") and `titleOverride`. The sidebar draws the badge beside the title and in the collapsed rail as a dot. `common` does not know what the badge means.

## What is not stored

- No "setup finished" flag, no "setup dismissed" flag. Finished is a fact of the install.
- No record of a creation run. Stages are recomputed from facts.
- Nothing in `localStorage` or `sessionStorage`. A key typed and not saved is gone when the page is left (FR-015).

## As built (2026-12-04)

Where the implementation differs from the sections above, this is what the code does:

- **The last step is done when the Ranch admin agent exists** (`hasAdmin`), not when the template is also seeded. The template is a stage of creating the agent. Otherwise an install set up long ago, whose template files cannot be listed today, would be told it is not set up, and the one call that could fix it returns the existing agent untouched.
- **Step states** are `done`, `open`, `upcoming`, `blocked`, `ownerOnly`. `upcoming` is a step that is not done and not the first: closed, and the person may open it. `ownerOnly` applies to the last step only: an Admin may connect a model and save storage, and is offered both.
- **`rancherLlm` is null for a caller who may not manage an existing Rancher.** The reader view keeps the agent's credential back from an Admin, and this field must not bring it back. Before a Rancher exists, anybody allowed to read the status is told which model a new one would get.
- **A run is watched for one visit.** The stages are shown while a run the person started on this page is in progress. Somebody who leaves and comes back finds the chat, whose own launch steps say where the start has got to.
- **"Ready" is the agent's runtime being on the hub** (the status stream's `bridleConnected`), not this browser's chat socket: the setup page has no chat mounted yet.
- **`RANCHER_START_EXPECTED_MS` is `null`.** It was not measured (see `e2e/README.md`, "What this stack cannot show"), and nothing is ever overdue until it is.
