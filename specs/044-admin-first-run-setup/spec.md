# Feature Specification: Admin first-run setup on a local install

**Feature Branch**: `feat/RANCH-31-admin-first-run-setup`

**Created**: 2026-12-04

**Status**: Draft

**Input**: User description: "Take into work the simplification of the interface and the UX improvement for new users in the admin, when working locally" — with the research and prototype in `rancher-onboarding` (an expert walk-through of admin v0.3.131 on localhost, 4 Dec 2026: findings, fifteen screenshots, a clickable prototype with two variants).

## Background

A person who has just started Ranch on their own machine signs in to the admin as Owner. Before any agent can answer, three things have to exist: a connected model, a place where agent files are kept, and the Rancher (the admin agent, with the template it is made from). Today the admin does not lead to them:

- Sign-in always lands on an empty Agents page that says "No agents yet". The setup checklist sits behind a menu item that looks like the other thirteen, with no sign that anything is unfinished.
- Each setup step sends the person to another section and leaves them there after saving.
- The storage form shows default values as grey placeholder text, so empty fields read as filled. Pressing Save on that form shows "Saved at …" although nothing was sent, and the step stays open.
- The last two steps ask nothing of the person, yet they are two separate cards, greyed out with "Complete steps 1 and 2 first".
- Step descriptions are written in configuration keys.
- The form for a new agent shows five cards, defaults the model to "None" although one model is active, says nothing about missing storage, and keeps its button locked if creation fails.

The walk-through had no participants: every finding rests on a screenshot, a browser check or the code, and each was re-checked against `main` on the day this spec was written.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign-in leads to setup, and what is left is always visible (Priority: P1)

An Owner signs in to a freshly started local Ranch. Instead of an empty Agents page they land on setup, which says what Ranch needs before the first agent and how much of it is done. If they wander off to look around, the menu keeps a setup item with its progress, visible from every section, until setup is finished.

**Why this priority**: It is the first screen a newcomer sees. Today it tells them they have nothing, and the way forward is found only by opening the right menu item by chance. Everything else in this feature is reached through this entry.

**Independent Test**: On an install with nothing set up, sign in as Owner and note the landing page; open any other section and look at the menu. Delivers value alone: the newcomer is pointed at setup even if the steps themselves still work as today.

**Acceptance Scenarios**:

1. **Given** an install where setup is unfinished, **When** the Owner signs in without having asked for a particular page, **Then** they land on setup.
2. **Given** setup is unfinished, **When** the Owner opens any section of the admin, **Then** the menu shows a setup item with the number of steps done out of the total.
3. **Given** the Owner completes a step, **When** they look at the menu or at the setup page, **Then** the count has changed without a page reload.
4. **Given** setup is finished, **When** the Owner signs in, **Then** they land where they land today, and the menu no longer shows the setup progress item.
5. **Given** setup is unfinished and the Owner opened a link to a specific page before signing in, **When** they sign in, **Then** they land on that page, with the setup item visible in the menu.
6. **Given** setup is unfinished, **When** the Owner leaves setup for another section, **Then** nothing blocks them and nothing they entered in an unfinished step is reported as saved.

---

### User Story 2 - The model and storage steps are completed on the setup page (Priority: P1)

On the setup page the steps open one at a time. The Owner connects a model right there: provider, key, model. Then storage: on a local install the bundled storage is offered as the chosen option, its values are shown as real values, and one button saves them. A finished step folds into one line that says what was chosen, with a way to change it. The Owner never leaves the page and never looks for the way back.

**Why this priority**: These two steps are the only ones where the newcomer has to enter anything, and they are where the path breaks today: each one leads away and does not return. Without them the Rancher cannot be created at all.

**Independent Test**: On an install with nothing set up, complete the model step and the storage step without leaving the setup page; confirm both are counted as done, and that a new agent can pick the model.

**Acceptance Scenarios**:

1. **Given** no model is connected, **When** the Owner fills in the model step and confirms, **Then** the model is connected, the step folds into a line naming the provider and model, and the next step opens.
2. **Given** a local install with no storage set up, **When** the storage step opens, **Then** the bundled local storage is the selected option and its values are shown as values, not as placeholder text.
3. **Given** the bundled option is selected, **When** the Owner confirms the step, **Then** storage is saved in one action and the step is counted as done.
4. **Given** the Owner wants their own storage, **When** they choose the other option, **Then** they can enter their own values, and the step is counted as done only after those values were saved.
5. **Given** a step fails to save (a rejected key, the server unreachable), **When** the Owner confirms it, **Then** the step stays open, says what went wrong in plain words, and keeps what was entered.
6. **Given** a finished step, **When** the Owner chooses to change it, **Then** the step reopens with its current values and can be saved again.
7. **Given** a model or storage was already set up before the Owner first opens setup, **When** the setup page loads, **Then** that step is shown as done with what is set, and the first unfinished step is the open one.

---

### User Story 3 - The Rancher is created by one action and greets the Owner (Priority: P2)

With a model and storage in place, the last step is a single button. The Owner presses it and sees the work line by line: the template is being made, the Rancher is starting, the Rancher is ready. If a line fails, the error is shown at that line with a way to retry. When the Rancher is ready the Owner lands in a chat with it, which opens with a greeting and a few suggested first requests, plus a way to create an agent by hand instead.

**Why this priority**: The two existing steps ask the person nothing, so splitting them only adds a click and a second place to fail. It ranks below stories 1 and 2 because the current two buttons do work once the person has reached them.

**Independent Test**: With a model and storage set up, press the single button on the last step, watch the lines, and confirm the Owner ends in a chat that offers a first action.

**Acceptance Scenarios**:

1. **Given** the model and storage steps are done, **When** the Owner presses the button on the last step, **Then** the template and the Rancher are created without any further input.
2. **Given** creation is running, **When** the Owner watches the step, **Then** each stage is shown as waiting, running or done, and a stage that takes long does not look frozen.
3. **Given** a stage fails, **When** the failure happens, **Then** the error is shown at that stage, the stages already finished stay finished, and retrying continues from the failed stage.
4. **Given** the model or storage step is not done, **When** the Owner looks at the last step, **Then** it says which step is missing and leads to it, instead of a greyed button with a general instruction.
5. **Given** the Rancher is ready, **When** creation finishes, **Then** the Owner is taken to the chat with the Rancher, which shows a greeting, suggested first requests and a way to create an agent by hand.
6. **Given** more than one model is active, **When** the last step is shown, **Then** it says which model the Rancher will use.
7. **Given** the template for the Rancher already exists, **When** the Owner presses the button, **Then** that stage is shown as done and creation continues with the Rancher.

---

### User Story 4 - An empty Agents page offers a short form for the first agent (Priority: P2)

An Owner or Admin opens Agents on an install that has none. Instead of "No agents yet" with one button, the page shows a short form for the first agent: a name, a template picked from cards with descriptions, and the model, already set to the active one. Resources, knowledge and access are folded, each showing its default in one line. If storage is not set up, the form says so above its fields and leads to setup. If creation fails, the form says why and can be submitted again.

**Why this priority**: This is the second route to a first agent, and the one a person takes when they skip setup. Today it lets them create an agent that cannot answer (no model) on an install that may not be able to keep its files.

**Independent Test**: On an install with a model and a template but no agents, open Agents, enter only a name, create the agent and confirm it answers.

**Acceptance Scenarios**:

1. **Given** the install has no agents, **When** the person opens Agents, **Then** they see the first-agent form with a heading that says what to do.
2. **Given** exactly one model is active, **When** the form opens, **Then** that model is preselected and can be changed.
3. **Given** several models are active, **When** the form opens, **Then** a model is preselected by a stated rule and the person can change it; "no model" is never the silent default while a model is available.
4. **Given** templates exist, **When** the form opens, **Then** each template is a card with its name and description, and one is selected.
5. **Given** the form is open, **When** the person looks below the required fields, **Then** resources, knowledge and access are folded, each line showing its default value, and each can be opened and changed.
6. **Given** storage is not set up, **When** the form opens, **Then** a notice above the fields says so and leads to the storage step of setup.
7. **Given** creation fails, **When** the server refuses or does not answer, **Then** the form shows the reason, keeps what was entered, and the create button works again.
8. **Given** the install already has agents, **When** the person opens the page for a new agent, **Then** the model is preselected in the same way and a failed creation releases the button in the same way.

---

### User Story 5 - Storage settings say the truth and lead back to setup (Priority: P2)

A person opens the storage settings directly, not through setup. The fields show what is actually stored: a value where there is one, an empty field where there is none, with the default offered as something to apply, not as text that looks typed in. The save button is active only when there is something to save, and "Saved" appears only after the values were accepted. While setup is unfinished, the page says this is step 2 of setup and offers to save and go back to it.

**Why this priority**: The false "Saved at …" is a defect on its own: a person believes storage is configured when nothing was sent. It is listed after the stories above only because, once storage is set up on the setup page, fewer newcomers reach this form.

**Independent Test**: Open storage settings on an install with no storage set, press save without typing anything, and confirm that nothing claims to have been saved; then apply the local values, save, and confirm the setup step is counted as done.

**Acceptance Scenarios**:

1. **Given** no storage values are stored, **When** the page opens, **Then** the fields are visibly empty and the local defaults are offered as one action that fills them.
2. **Given** nothing was changed, **When** the person looks at the save button, **Then** it is inactive and the page does not say anything was saved.
3. **Given** the person changed a value and saves, **When** the values are accepted, **Then** the page says they were saved; **When** they are refused, **Then** it says they were not, and why.
4. **Given** setup is unfinished, **When** the person opens storage settings, **Then** the page says it is a step of setup and offers "save and continue setup", which saves and returns to the setup page with the step counted as done.
5. **Given** setup is finished, **When** the person opens storage settings, **Then** there is no mention of setup and saving leaves them on the page.
6. **Given** the page shows the name of the setting behind each field, **When** the page opens, **Then** those names are hidden until the person asks to see them.

---

### User Story 6 - Setup is written in the words of what the person gets (Priority: P3)

Every step on the setup page says what it gives the person: agents need a model to answer; agents keep their files here between restarts; the Rancher is an agent that sets up other agents for you. Names of configuration keys, deployment roles and environment flags are not in the main text. A person who wants them opens "Details" on the step.

**Why this priority**: The wording does not block anyone who already reached the step, but it decides whether a person without access to the code understands why the step is there.

**Independent Test**: Read the setup page from top to bottom without opening any "Details": no configuration key appears, and each step answers "why do I need this".

**Acceptance Scenarios**:

1. **Given** the setup page, **When** a person reads the title and description of each step, **Then** each says what the step is for in one or two sentences, without configuration keys, role names or environment flags.
2. **Given** a step with technical background, **When** the person opens its details, **Then** the configuration names appear there.
3. **Given** a control on the setup page opens another page in the same tab, **When** the person looks at it, **Then** it does not carry the mark of an external link.
4. **Given** the setup page, **When** the person reads the top of it, **Then** it says in one sentence what the Rancher is and why setup ends with it.

---

### Edge Cases

- **Not the Owner.** An Admin signs in while setup is unfinished. Creating the Rancher is not available to them. They land where they land today; the setup page, if they open it, shows the progress and says that the remaining steps need the Owner.
- **Not a local install.** On a deployed install the bundled storage does not exist, so the storage step does not offer it and opens with empty fields for the person's own storage. Nothing else on such an install changes in a way that would break setup that works there today.
- **Setup becomes unfinished again.** The only model is removed, or storage is cleared, after setup was finished. The progress item returns to the menu with the new count; a signed-in person is not thrown out of the page they are on.
- **Setup is finished by another route** (through the settings pages, or by the Rancher itself in chat). The setup page and the menu item reflect it the next time they are shown, without a step having to be re-entered.
- **Two people set up at once.** A step completed by one shows as done to the other when their page refreshes; pressing the create button twice, or from two browsers, does not create two Rancher agents or two templates.
- **The Owner leaves during creation of the Rancher.** Closing the page or signing out does not cancel what has started. On return, the step shows the stage creation has reached.
- **The Rancher takes long to start.** How long the first start takes on a local machine has not been measured. The step must stay readable for as long as it takes and must say when waiting has gone on past what is expected, with what to check.
- **No template exists** when the first-agent form opens. The form says so and leads to the action that creates one, instead of showing an empty choice.
- **No model exists** when the first-agent form opens. The form says an agent without a model will not answer and leads to connecting one.
- **Narrow screen.** The setup page, the first-agent form and the storage settings are usable at phone width: no step is cut off, and the menu progress item is reachable.
- **A key typed into a step and not saved.** Leaving the page loses it; it is never kept in the browser between visits.

## Requirements *(mandatory)*

### Functional Requirements

**Entry and progress**

- **FR-001**: While setup is unfinished, the admin MUST take an Owner who signs in without a requested destination to the setup page.
- **FR-002**: A destination the person asked for before signing in MUST take precedence over the setup page.
- **FR-003**: While setup is unfinished, the admin menu MUST show a setup item with the count of finished steps out of the total, on every page of the admin.
- **FR-004**: The setup item's count MUST follow the real state of the install: a step counts as done only when what it sets up exists, however it came to exist.
- **FR-005**: When setup is finished, the progress item MUST disappear from the menu, sign-in MUST lead where it leads today, and the Rancher chat MUST remain reachable from the menu.
- **FR-006**: Setup MUST never block access to the rest of the admin.
- **FR-007**: Setup MUST be presented as three steps: connect a model, choose where agent files live, create the Rancher.

**Steps completed in place**

- **FR-008**: The model step MUST be completable on the setup page, with the same information the admin asks for when a model is connected elsewhere.
- **FR-009**: The storage step MUST be completable on the setup page.
- **FR-010**: On a local install the storage step MUST offer the bundled local storage as the selected option, show its values as values, and save them in one action.
- **FR-011**: The storage step MUST also let the person enter their own storage instead of the bundled one.
- **FR-012**: On an install that is not local, the storage step MUST NOT offer the bundled local storage.
- **FR-013**: The setup page MUST show one step open at a time, the first unfinished one by default; a finished step MUST fold into one line that names what was chosen and offers to change it.
- **FR-014**: A step MUST be shown as done only after the server accepted it; a failed save MUST leave the step open, state the reason in plain words, and keep what was entered.
- **FR-015**: A secret entered in a step (a model key, a storage key) MUST NOT be shown back in full after saving and MUST NOT be kept in the browser between visits.

**Creating the Rancher**

- **FR-016**: The last step MUST create the Rancher's template and the Rancher by one action, with no further input from the person.
- **FR-017**: During creation the step MUST show each stage with its state (waiting, running, done, failed).
- **FR-018**: A failed stage MUST show its error at that stage and MUST be retryable without repeating the stages that finished.
- **FR-019**: Repeating the action, from one browser or several, MUST NOT produce a second template or a second Rancher.
- **FR-020**: While an earlier step is unfinished, the last step MUST name that step and lead to it.
- **FR-021**: When more than one model is active, the last step MUST say which model the Rancher will use.
- **FR-022**: When the Rancher is ready, the Owner MUST be taken to the chat with it; that chat, while it has no messages, MUST show a greeting, suggested first requests, and a way to create an agent by hand.
- **FR-023**: The action that creates the Rancher's template MUST stay available where it is today; used there, it MUST be counted by setup in the same way.
- **FR-024**: If the Rancher has not become ready within the expected time, the step MUST say so and say what to check, instead of showing an endless wait. The expected time MUST be set from a measurement of a first start on a local install, and the reason for the value recorded where it is defined.

**First agent**

- **FR-025**: When the install has no agents, the Agents page MUST show a form for the first agent in place of the empty-state message.
- **FR-026**: The first-agent form MUST ask only for a name and a template as required input; resources, knowledge and access MUST be folded, each showing its default value in one line, and each MUST be changeable.
- **FR-027**: Templates in the first-agent form MUST be shown as a choice of cards with name and description.
- **FR-028**: Wherever a new agent is created, the model MUST be preselected when at least one model is active: the only active one, or, among several, the one the Rancher uses, otherwise the earliest connected. The person MUST be able to change it, including to none.
- **FR-029**: When storage is not set up, the form for a new agent MUST say so above its fields and lead to the storage step.
- **FR-030**: When no template or no model exists, the form for a new agent MUST say what is missing and lead to where it is created.
- **FR-031**: When creating an agent fails, the form MUST show the reason, keep what was entered, and allow another attempt.

**Storage settings**

- **FR-032**: The storage settings MUST show stored values as values and missing values as empty fields; a default MUST NOT be presented in a way that reads as an entered value.
- **FR-033**: The storage settings MUST offer the local defaults as one explicit action on a local install.
- **FR-034**: Every settings form of this kind MUST report "saved" only after the server accepted a change, and MUST NOT report it when there was nothing to save; the save control MUST be inactive while nothing has changed.
- **FR-035**: While setup is unfinished, the storage settings MUST say that this is a step of setup and offer to save and return to the setup page.
- **FR-036**: The names of the settings behind the fields MUST be hidden until asked for.

**Wording**

- **FR-037**: The title and description of every setup step MUST say what the step gives the person, and MUST NOT contain configuration keys, deployment role names or environment flags; those MUST be available under a "Details" control on the step.
- **FR-038**: The setup page MUST say, in one sentence, what the Rancher is.
- **FR-039**: A control that opens a page of the admin in the same tab MUST NOT be marked as an external link.

**Boundaries**

- **FR-040**: A person who is not the Owner MUST land after sign-in where they land today; the setup page MUST show them the progress and state that the remaining steps need the Owner, without offering actions they cannot perform.
- **FR-041**: Everything the setup page can do MUST remain possible through the sections where it is done today (models, settings, templates), so that an install already set up, and a person who prefers those pages, lose nothing.
- **FR-042**: The pages changed by this feature MUST be usable at 390 px and at 1440 px width.

### Key Entities

- **Setup state**: What the install still needs before a first agent can answer: whether a model is connected, whether storage is set up, whether the Rancher's template exists, whether the Rancher is running. It is read from the install, never stored as a separate "setup finished" mark, and it is the single source for the menu count, the sign-in destination and the notices on other pages.
- **Setup step**: One of the three things the person completes. Has a state (open, done, cannot start yet), a one-line summary of what was chosen once done, and optional technical details.
- **Model connection**: A provider, a key and a model that agents answer with. Can be active or not; the first agent and the Rancher each use one.
- **Storage**: Where agent files and template files are kept between restarts. On a local install a bundled storage with known values is available.
- **Rancher**: The admin agent created at the end of setup from its own template. The Owner talks to it to set up other agents.
- **Creation run**: The stages of creating the Rancher (template, start, ready), each with a state and, when failed, an error.
- **Agent**: Created from a template, answers with a model, has resources, knowledge and access that default to sensible values.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On a freshly started local install, an Owner who has never seen Ranch goes from the sign-in page to a first reply from the Rancher in under 5 minutes, not counting the time the Rancher itself takes to start.
- **SC-002**: That path takes no visit to the menu and no use of the browser's back button: every step ends on the next thing to do.
- **SC-003**: Setting up local storage takes one confirmation and no typing.
- **SC-004**: In 100% of attempts, a save that sent nothing shows no "saved" message, and a step shown as done is done on the server.
- **SC-005**: From any page of the admin, a person can tell whether setup is finished and how many steps remain without opening anything.
- **SC-006**: On an install with a model and a template, a first agent can be created by typing a name and pressing one button, and that agent answers.
- **SC-007**: Every failure on the path (a refused key, a failed stage, a failed agent creation) leaves the person on the same screen with the reason shown and the action available again; no control stays locked.
- **SC-008**: Two out of two people who have not seen Ranch before complete setup on a local install without help and without reading the code. This is a check with people, run once the feature is built.
- **SC-009**: An install that was already set up before this feature shows no setup item, no changed sign-in destination and no lost capability.

## Assumptions

- **Variant A of the prototype is the one specified**: a checklist inside the admin, with the menu in place. The research recommends it because it changes the current navigation least and suits an Owner who wants to look around first. Variant B (a full-screen wizard with "Set up later") is not built; the menu progress item would serve either.
- **The target is a local install.** "Local" means the admin is being used on the machine that runs Ranch with its bundled services. Deployed installs keep working as today; the only changes they see are the ones that are plain corrections (truthful saving, the preselected model, the released button, the wording) and the same setup page without the bundled-storage option.
- **Three steps, not four.** Today's "generate template" and "deploy admin agent" become one step with stages. The setup count is therefore out of three.
- **No new admin capability is introduced.** Connecting a model, saving storage, creating the template and creating the Rancher all exist today, in the admin and for the Rancher in chat; this feature changes where and how the admin presents them.
- **The admin stays English-only**, as it is today.
- **The sign-in destination changes for the Owner only.** What an Admin should see first on an unfinished install is left as it is and can be decided separately.
- **Among several active models, "the one the Rancher uses, otherwise the earliest connected"** is taken as the preselection rule so that the choice is predictable; it can be replaced by an explicit default model if the product gets one.
- **What happens to an agent created without storage was not verified** in the research, so the form warns and leads to setup but does not forbid creation.
- **A known mismatch is out of scope**: the setup check counts storage as done when only the bucket is named (enough on a cloud install with role-based access), while seeding template files needs a key pair. On a local install both are set by the bundled option, so this feature is not affected. It should be looked at separately on the server side.
- **The first start time of the Rancher is unknown.** It is measured during planning; the waiting behaviour in FR-024 depends on that number.
- **The copy in the prototype is a starting point**, not final wording.
- The research prototype and screenshots stay outside the repository; this spec carries what is needed from them.
