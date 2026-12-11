# Feature Specification: A User creates an agent of their own

**Feature Branch**: `feat/RANCH-64-user-create-agent`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Вот прототип для app создания, только поправь под наши требования и условия если макет что-то не учел, а так же можешь установить запрет при достижении лимитов, чтобы юзер зря не заполнял форму. И для орбиты добавишь анимацию легкого движения орбит, а по центру наше лого." Prototype: the design canvas for creating an agent (two artboards: choosing a template, and the launch).

Task: RANCH-64. Depends on RANCH-61 (specs/047) and RANCH-62 (specs/048).

## Context

Users will create a limited number of agents of their own. specs/047 decides
which templates are meant for Users, specs/048 which templates one User gets
and how many agents they may own. This spec is the part a User sees: the New
agent page of the app console, which today is a placeholder that sends Users
away (`app/slices/agent/pages/agents/create.vue`).

The prototype has three steps on one page: template, name, access (always
private), with a preview of where the agent will stand on the orbit. Then it
shows the launch, step by step, until the agent is online.

### What changes against the prototype

| The prototype | This spec | Why |
|---|---|---|
| Lists four sample templates | Lists exactly the templates the User gets (specs/048, FR-001); none: a message instead of the form | Users get only the templates meant for them |
| Nothing about a limit | The page says "N of M agents"; at the limit the form is closed before anything is filled | Asked for: nobody fills in a form in vain |
| "Closer to the centre the more CPU and memory" | The preview places the new agent with the same layout as the real orbit, among the User's own agents | The orbit's rings mean active and heavy, light, or idle among the agents shown, not a fixed size scale; the preview must not promise a place the map will not give |
| "RANCH" text in the centre | Our logo, the hub the orbit map already draws | Asked for |
| Static rings | Rings drift gently; nothing moves under reduced motion | Asked for |
| Sample agents on the preview and a client's name as the name placeholder | The User's own agents, and a neutral placeholder | The repository is public; no client names in it |
| Its own palette and fonts (Geist, Unbounded, DotGothic16) | The app console's theme, components and type | One look across the console |
| Russian copy | English source, Russian generated (docs/i18n.md) | The app's i18n rule |
| The launch screen: the orbit with the new agent lighting up, "Step N of 5", the steps, the summary, Open chat | The same screen, as drawn, driven by the launch the app already tracks (specs/037: the same five steps, each ticked by a reported fact, never by a timer). It adds what the prototype leaves out: a failed or stalled launch and the way forward from it | The prototype's steps are those of specs/037; one source of launch state, not a second one that could disagree |
| Room on the cluster not considered | "No room right now" when the cluster is full, decided on submit, no number shown | The app no longer shows cluster slots (specs/048) |

## Clarifications

### Session 2026-12-11

- Q: What may a User choose? → A: A ready template and a name. Model, pod
  size, skills, tool servers and knowledge bases come from the template.
- Q: What is the limit? → A: The number of agents the User owns (specs/048).
  The form is closed in advance when it is reached.
- Q: Public or private? → A: Always private in the MVP.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A User creates an agent from an offered template (Priority: P1)

A User with room in their quota opens **New agent**. They see the templates
offered to them, each with its description, pod size and what it brings
(skills, tool servers, knowledge bases). They pick one, type a name, and see
the agent appear on the orbit preview where it will stand. They press **Put
on the orbit**. The agent's own page opens and shows the launch steps until
it is online, then the chat.

**Why this priority**: This is the feature.

**Independent Test**: With a quota of 2, no agents and two offered templates,
a User creates an agent from one. It appears in their list, owned by them,
private, with the template's model and size, and the launch steps run on its
page.

**Acceptance Scenarios**:

1. **Given** a User with room in their quota, **When** they open New agent,
   **Then** they see exactly the templates they get, and how many agents they
   have of how many they may.
2. **Given** a picked template and a name, **When** they submit, **Then** the
   agent is created as theirs, private, with everything from the template,
   and its page shows the launch.
3. **Given** the form, **When** no template is picked or the name is empty,
   **Then** the submit button says what is missing and does nothing.
4. **Given** a name already used by one of their agents, **When** they submit,
   **Then** they are told and nothing is created.
5. **Given** the launch, **When** the User leaves the page, **Then** the launch
   continues and the agent lights up on the orbit when it is online.

---

### User Story 2 - The form is closed at the limit (Priority: P1)

A User who owns as many agents as they may opens New agent. Instead of the
form they see that they have reached their limit, how many agents they have,
and that an administrator can raise it. The New agent button in the agents
list says the same before they even open the page.

**Why this priority**: Asked for explicitly: no form filled in vain.

**Independent Test**: With a quota of 1 and one owned agent, the New agent
button is shown as unavailable with the reason, and the page, opened by its
address, shows the limit message and no form.

**Acceptance Scenarios**:

1. **Given** a User at their quota, **When** they look at the agents list,
   **Then** New agent is unavailable and says why.
2. **Given** a User at their quota, **When** they open New agent by address,
   **Then** they see the limit and no form.
3. **Given** a User with a quota of 0, **When** they look at the agents list,
   **Then** New agent is not offered at all.
4. **Given** a User who reached the limit in another tab meanwhile, **When**
   they submit, **Then** nothing is created and the page turns into the limit
   message.

---

### User Story 3 - No template, or no room on the cluster (Priority: P2)

A User with room in their quota but no offered template sees that there is
nothing to create from yet and that an administrator offers templates. A User
who submits while the cluster has no room for another pod is told that there
is no room right now, the agent is not created, and what they filled in stays.

**Why this priority**: Without these, the form fails in ways the User cannot
understand.

**Independent Test**: Take every template away from a User: the page says
there is nothing to create from. Fill the cluster: submitting says there is
no room and keeps the form.

**Acceptance Scenarios**:

1. **Given** no offered template, **When** the User opens New agent, **Then**
   they see that there is nothing to create from yet, and no form.
2. **Given** a full cluster, **When** the User submits, **Then** nothing is
   created, they read "no room right now, try later", and their choice and
   name stay.
3. **Given** a template taken away between opening and submitting, **When** they
   submit, **Then** nothing is created and the list of templates refreshes.

---

### User Story 4 - The orbit moves gently, our logo in the centre (Priority: P3)

On the orbit preview of New agent, and on the orbit map of the agents page,
the rings drift slowly, so the map reads as alive without drawing the eye.
The centre of the preview is our logo, as on the map. Under reduced motion
nothing drifts.

**Why this priority**: Asked for; it changes no behaviour.

**Independent Test**: Open the agents page and New agent: the rings move
slowly and continuously, nodes stay where they can be clicked. With reduced
motion on, nothing moves.

**Acceptance Scenarios**:

1. **Given** the orbit map or the preview, **When** it is shown, **Then** the
   rings drift slowly and the nodes stay clickable where they are drawn.
2. **Given** reduced motion, **When** the map or the preview is shown, **Then**
   nothing moves.
3. **Given** the preview, **When** it is shown, **Then** its centre is our logo.

---

### User Story 5 - Administrators keep creating as before (Priority: P3)

An Administrator or the Owner opening New agent in the app console gets the
same page, with the templates they can see (specs/047) and no quota.

**Why this priority**: The page replaces the placeholder for everybody.

**Acceptance Scenarios**:

1. **Given** an Administrator, **When** they open New agent, **Then** they see
   the templates they can see and no limit line.

---

### Edge Cases

- **Two submits at once** (a double click, two tabs) cannot go past the quota:
  the check and the creation happen together.
- **The quota is lowered below what the User owns.** Their agents stay; New
  agent is closed until they are under it (specs/048).
- **A denied agent** still counts toward the quota (specs/048), and the limit
  message says how many agents count.
- **A template with no description** shows its name and what it brings.
- **The name** is trimmed; empty after trimming is empty; the length limit is
  the one agents already have.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A User MUST be able to create an agent from a template they get
  (specs/048, FR-001), giving only its name.
- **FR-002**: The agent MUST be recorded as created by the User, MUST be
  private, and MUST take its model, pod size, skills, tool servers, tools and
  knowledge bases from the template, whatever the request carries.
- **FR-003**: Creation MUST be refused when the User owns as many agents as
  their quota allows, and the check MUST hold against concurrent requests.
- **FR-004**: Creation MUST be refused for a template the User does not get,
  answered as a template that does not exist.
- **FR-005**: The New agent page MUST show, before any input, whether the User
  can create: the limit reached, no template offered, or the form.
- **FR-006**: The agents list MUST show New agent as unavailable, with the
  reason, when the User is at their quota, and not at all when it is 0.
- **FR-007**: The page MUST show "N of M agents" for a User.
- **FR-008**: When the cluster has no room, creation MUST be refused with a
  message that names no number, and the form MUST keep its input.
- **FR-009**: The orbit preview MUST place the new agent with the same layout
  rules as the orbit map, among the User's own agents.
- **FR-010**: After creation, the agent's page MUST show the launch screen of
  the prototype (the orbit with the new agent lighting up as it comes online,
  "Step N of 5", the steps, the summary of template, resources and access,
  Open chat once ready, Back to agents) until the first launch ends. Its steps
  and their state MUST come from the launch tracking of specs/037. A failed
  or stalled launch MUST say so on the same screen, with the way forward
  specs/037 gives. Later restarts keep the overlay on the chat.
- **FR-011**: The orbit map and the preview MUST drift gently and MUST stand
  still under reduced motion; nodes MUST stay clickable where drawn.
- **FR-012**: The preview's centre MUST be the logo the orbit map's hub uses.
- **FR-013**: The Ranch assistant's `create_agent` tool MUST apply FR-001 to
  FR-004 when called for a User.
- **FR-014**: Administrators and the Owner MUST keep creating agents with
  their current powers; the quota does not apply to them.

### Key Entities

- **What a User may create now**: the templates they get, their quota, how
  many agents they own, and whether they can create one.
- **Owned agent**: an agent whose recorded creator is the User (specs/048).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A User with an offered template creates an agent in under a
  minute from opening New agent.
- **SC-002**: No User ever owns more agents than their quota through this
  page, the API or the assistant, including under simultaneous submits.
- **SC-003**: A User at their limit never sees the form.
- **SC-004**: The page matches the prototype's structure (template cards, name,
  access, orbit preview, summary, submit) at 390 px and 1440 px, in the app's
  own theme.
- **SC-005**: With reduced motion on, no element of the map or the preview
  moves.

## Assumptions

- The page lives at the existing address `/agents/create` (and `/ru/agents/create`).
- Agent names are unique per owner for Users; the rule Administrators have
  today does not change.
- "No room right now" is decided by the deploy step that already refuses when
  the cluster is full; no number reaches the app.
- The launch screen reuses the launch tracking of specs/037 and adds no new
  steps; only its look is new, and only for an agent's first launch.
- The page may be closed during the launch: the launch goes on, and the agent
  lights up on the orbit map when it is online.
- Users cannot delete their own agents in this feature; that, and a page to
  manage them, come later.
