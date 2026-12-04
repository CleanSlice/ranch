# UI contract: admin pages changed by setup

Part of [plan.md](../plan.md). What each page shows in each state, and the `data-*` attributes the e2e scripts hold on to. Copy below is the working text from the prototype; it is settled during implementation and lives in the slice's `en.json` where the page uses `t()`.

Every page here is checked at 390 px and 1440 px, light and dark.

## Menu (`common` sidebar, item `rancher`)

| Setup | Title | Badge | Attribute |
|-------|-------|-------|-----------|
| unfinished | Finish setup | `N of 3` | `data-setup-progress="N/3"` on the item |
| finished | Rancher | none | attribute absent |
| status not read yet, or the request failed | Rancher | none | absent |

The badge appears for Owner and Admin alike. Collapsed rail: a dot on the icon, the count in the tooltip. The count changes when the store changes, with no reload.

## Sign-in

| Who | Setup | Asked-for page | Lands on |
|-----|-------|----------------|----------|
| Owner | unfinished | none | `/rancher` |
| Owner | unfinished | `/templates` | `/templates` |
| Owner | finished | none | `/agents` (which resolves as today) |
| Admin | any | none | `/agents` |
| anyone | any | `//evil.example`, `https://…` | `/agents` |

A signed-out visit to a page of the admin goes to `/login?redirect=<that page>`.

## `/rancher` while setup is unfinished

Root: `data-setup` with `data-setup-open="model|storage|rancher"`.

**Head**: "Set up Ranch"; one sentence on what the Rancher is ("The Rancher is an agent that sets up other agents for you. It needs a model to think with and a place to keep files."); "N of 3 done" with a bar.

**Each step** (`data-setup-step="<id>"`, `data-step-state="open|done|blocked|ownerOnly"`):

- **done**: one line: a check, the title, the summary, and `Change` (`data-action="change-step"`). Not offered on `rancher`.
- **open**: title, one or two sentences on what the step gives, the body, and a `Details` disclosure (`data-step-details`) holding the configuration names.
- **blocked** (only `rancher`): "Connect a model first" / "Choose storage first" / both, each a link that opens that step. No greyed button.
- **ownerOnly**: "The Owner finishes this step." No inputs, no buttons.

No control on this page carries the external-link icon.

### Step 1, model (`data-setup-step="model"`)

Title "Connect a model". Text "Agents need a model to answer. One key is enough to start." Body: the same form as LLMs › New credential, with the submit label "Connect". On success the step folds and step 2 opens. On failure the server's message is shown above the form and the fields keep their values. Details: where credentials are managed later (LLMs), with a plain link.

### Step 2, storage (`data-setup-step="storage"`)

Title "Choose where agent files live". Text "Agents keep their files here between restarts."

When `local`: two options (`data-storage-option="bundled|own"`), `bundled` selected.

- **bundled**: "Bundled local storage. Started with Ranch on this machine." A list of the four plain values as text (bucket, both endpoints, region) and "Access keys: bundled". One button, "Use bundled storage" (`data-action="save-storage"`).
- **own**: the six fields, empty, secrets as password inputs. Button "Save storage", disabled until something is typed.

When not `local`: only the `own` fields, no options.

On success the step folds; the summary is "Bundled local storage" or the bucket name. On failure the message is shown and the choice and the typed values stay. If some fields were saved and one failed, the message says which, and the step stays open.

Details: the six setting names, and that they can be changed later in Settings › Storage.

### Step 3, Rancher (`data-setup-step="rancher"`)

Title "Create the Rancher". Text "One click. Ranch makes its template and starts it." When several models are active, a line: "It will use <provider> · <model>." (`data-rancher-model`).

Button "Create the Rancher" (`data-action="create-rancher"`). After it is pressed, or whenever a run is visibly under way on arrival, the button gives way to three lines (`data-stage="template|starting|ready"`, `data-stage-state="waiting|running|done|failed"`):

- "Making the template"
- "Starting the Rancher"
- "Waiting for it to come online"

A failed line shows the reason under it, as received from the server, and `Try again` (`data-action="retry-rancher"`). Lines before it stay done.

Past the expected time with `ready` not done, a note appears under the lines (`data-stage-overdue`): "This is taking longer than usual. The first start downloads the runtime image, which can take a few minutes. If nothing changes, check that the local cluster is running." It is a note, not an error; the lines keep following facts.

When `ready` is done the page becomes the chat, with no navigation.

Details: the template's id, that the agent is the Ranch admin agent, and that only the Owner can create it.

## `/rancher` once setup is finished

The chat and the usage panel, as today. While the conversation has no messages, the chat's empty state is the welcome (`data-rancher-welcome`):

- "The Rancher is ready."
- three suggestions (`data-suggestion`), each a button that puts its text into the composer without sending;
- "Create an agent myself" → `/agents/create`.

With messages, nothing of this is shown.

## `/agents` with no agents

The first-agent form in place of "No agents yet" (`data-first-agent`).

- Heading "Create your first agent".
- Notices above the fields, each only when true:
  - storage not set (`data-notice="storage"`): "Storage is not set up yet, so this agent's files will not be kept between restarts." Link "Set up storage" → `/rancher`.
  - no model (`data-notice="model"`): "No model is connected. An agent without a model will not answer." Link → `/rancher` for an Owner with setup unfinished, else `/llms/create`.
  - no template (`data-notice="template"`): "There is no template to create an agent from." Link → `/templates`.
- Name (required).
- Template: cards with name and description (`data-template-card`), one selected. A `templateId` in the query selects that one, as today.
- Model: a select, preselected by the rule; "None" is in the list.
- Three folded rows (`data-fold="resources|knowledge|description"`), each showing its current value in the row ("500m CPU · 512Mi", "No knowledge attached", "No description"); opening one shows the fields the full form has.
- "Create agent". On failure the reason is shown above the button (`data-create-error`), the values stay, the button is enabled.

A list that failed to load still shows "Agents could not be loaded", not this form.

## `/agents/create`

The full form, as today, with three changes: the model is preselected by the same rule; the same notices appear above it; a failed create shows the reason and releases the button.

## Settings › Storage, and every page using the settings form

- A field with nothing stored is empty and its placeholder is "Not set". No placeholder repeats a default.
- "Use localhost values" stays as an explicit action when nothing is stored; it fills the fields, which makes the form dirty; nothing is saved until Save.
- Save is disabled while nothing would be sent (`data-action="save-settings"`, `disabled`).
- "Saved at HH:MM:SS" (`data-saved-at`) appears only after a save that sent something and was accepted. It is cleared when the form becomes dirty again.
- A refused save shows the reason; no "Saved at".
- The `group/name` line under each field is hidden; one toggle, "Show setting keys" (`data-action="toggle-setting-keys"`), shows them all.
- Storage only, while the storage step is not done: a banner above the form (`data-setup-banner`), "Step 2 of setup. Agents keep their files here.", and a second button "Save and continue setup" (`data-action="save-and-continue"`) that saves and goes to `/rancher`. Once the step is done, neither is shown.

## Templates

"Create Rancher template" stays where it is. After it runs, the menu count and the setup page reflect it, because both read the same store.

## As built (2026-12-04, after review of the first screens)

- **The model step asks for three things**: provider, model, API key. Fallback model, label, capabilities (chat / embedding) and status are not shown there: the model is saved as an active chat model, and the rest is managed on the LLMs page. Reopening a connected model with `Change` shows the same three fields and keeps the hidden ones as they are stored, except that it is saved active and for chat.
- **The progress bar is one segment per step**, with a gap between them (`data-setup-segment="done|todo"`), not one bar that fills.
