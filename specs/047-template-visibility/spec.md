# Feature Specification: A template's audience, and who made it

**Feature Branch**: `feat/RANCH-61-template-visibility`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Касательно пользователей, им же не нужны чужие шаблоны, нужно разделять, как мы это делаем с агентами (created; Mine). Админ должен уметь указывать публичный или приватный, видеть кто какой создал, но для Owner видны все, а созданные ним - метку получать не должны"

Follow-up, same day: "В том то и суть что нужна система по которой юзеры будут получать шаблоны, ведь мы планируем им разрешить создание собственных агентов, в ограниченном количестве"

Task: RANCH-61.

## Context

A template is what an agent is built from: its image, model, pod size,
skills, tool servers and files. Today every Administrator sees every template,
whoever made it. Nothing records who that was, and nothing says whether a
template is meant for anybody else.

Two things are coming that need this answer:

- Administrators do not need each other's unfinished templates.
- Users will be allowed to create a limited number of agents of their own,
  from ready templates only (RANCH-62 hands templates out per user; a later
  spec covers creation in the app console). A User must get only the
  templates meant for Users.

So a template gets a creator and an **audience**, one of three levels:

| Audience | Who sees and uses it |
|---|---|
| **Private** | its creator and the Owner |
| **Administrators** | every Administrator and the Owner |
| **Users** | the above, and the User role by default |

"Users" is the starting point for every User account. RANCH-62 lets an
Administrator add a template to one User or take one away from them. This
spec decides only what the template itself says.

Agents already show who made them (CLEAN-259): a mark on the avatar says
"yours" or carries the creator's initials, the list offers **All / Mine**, and
the Owner, who sees everything, gets no mark on the agents they made.
Templates get the same mark and filter.

A broader draft for all five kinds of building block (CLEAN-276) exists but is
not built. This spec takes templates alone and does not depend on it.

**Owner** is the installation's Owner role, **Administrator** the Admin role,
**User** the User role. The **creator** of a template is the account that
created or installed it.

## Clarifications

### Session 2026-12-11

- Q: Can a User change what a template brings (skills, tool servers, knowledge
  bases)? → A: Not in the MVP. A User takes a ready template as it is.
- Q: Which model does a User's agent run on? → A: The template's.
- Q: When a template is taken away from Users while some of them have agents
  built from it, what happens to those agents? → A: They stay. On saving, the
  Administrator is warned, with a button to deny those agents.
- Q: Does a template the Owner created carry the Owner's mark for
  Administrators? → A: No. A template the Owner created carries no creator
  mark for anybody: it is the installation's own. Administrators' templates
  are marked as agents are.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An Administrator sees only what concerns them (Priority: P1)

An Administrator opens the templates list. They see the templates they made
and every template whose audience is Administrators or Users. Another
Administrator's private template does not appear: not in the list, not in the
count, not in the template picker when creating an agent, not in the
assistant's answers. Opening its address answers as if it does not exist.

**Why this priority**: This is the first half of the request: Administrators do
not need other people's templates.

**Independent Test**: Administrator A creates a private template. Signed in as
Administrator B, it appears nowhere, and its address answers "not found".
Signed in as A, it is there.

**Acceptance Scenarios**:

1. **Given** Administrator A's private template, **When** Administrator B opens
   the templates list, the agent-creation picker or the template's address,
   **Then** the template is absent everywhere and the address answers as an
   address of nothing.
2. **Given** Administrator A's template with the Administrators or Users
   audience, **When** Administrator B opens the list, **Then** it is there,
   marked with A's initials and the words "created by A".
3. **Given** templates that existed before this feature, **When** any
   Administrator opens the list, **Then** each is still there with the
   Administrators audience and says its creator is not recorded.
4. **Given** an Administrator, **When** they ask the Ranch assistant to list,
   change or delete templates, **Then** the assistant knows only the
   templates that Administrator can see.

---

### User Story 2 - The creator chooses the audience (Priority: P1)

An Administrator creating or installing a template chooses its audience:
Private, Administrators or Users. Private is selected first. They can change
it at any time on the template's page, which always says which it is.

**Why this priority**: Without the choice, nothing separates templates for
Administrators from templates for Users, and nothing can be handed to Users.

**Independent Test**: Create a template as Private; another Administrator does
not see it. Raise it to Administrators; they do. Raise it to Users; it is
listed as offered to Users. Lower it to Private; it disappears for the other
Administrator again.

**Acceptance Scenarios**:

1. **Given** an Administrator creating or installing a template, **When** the
   form opens, **Then** it offers the three audiences, Private selected.
2. **Given** a template's creator, **When** they change its audience, **Then**
   other accounts follow on their next load without the creator doing
   anything else.
3. **Given** another Administrator's template with the Administrators or Users
   audience, **When** an Administrator opens it, **Then** they can read it and
   build agents from it, but cannot change, delete or re-scope it. The page
   says whose it is.
4. **Given** the templates list, **When** any Administrator or the Owner looks
   at it, **Then** each row says its audience.

---

### User Story 3 - Taking a template away from Users warns about their agents (Priority: P1)

An Administrator lowers a template from Users to Administrators or Private.
Some Users already have agents built from it. Before saving, the Administrator
sees a warning that names how many such agents there are and whose they are.
They save either way. The agents stay where they are, unless the
Administrator also presses **Deny these agents**.

**Why this priority**: Users will own agents built from templates. Taking a
template away must not silently break those agents, nor silently leave them
running when the Administrator wanted them gone.

**Independent Test**: A User has an agent built from template T (audience
Users). Lower T to Administrators. The warning names the User and the agent.
Save without denying: the User keeps the agent. Repeat with **Deny these
agents**: the User no longer reaches it.

**Acceptance Scenarios**:

1. **Given** a template with the Users audience and no agents built from it by
   Users, **When** an Administrator lowers it, **Then** it saves with no
   warning.
2. **Given** a template with the Users audience and agents built from it by
   Users, **When** an Administrator lowers it, **Then** a warning lists those
   agents and their Users, and offers to save as is or to deny them.
3. **Given** the Administrator saves as is, **Then** the agents keep running
   and their Users keep them; the Users cannot build new agents from the
   template.
4. **Given** the Administrator chooses **Deny these agents**, **Then** each of
   those Users loses access to their agent built from the template, the way
   denying an agent works today (specs/032). The agents are not deleted.

---

### User Story 4 - The list reads like the agents list (Priority: P2)

Every template the viewer can see carries the creator mark that agents carry:
filled for the viewer's own, the creator's initials for someone else's. An
Administrator who has made at least one template gets the **All / Mine**
filter with counts, as in the agents rail.

**Why this priority**: Visibility makes the list shorter; the mark and the
filter make it readable, with nothing new to learn.

**Independent Test**: As an Administrator with two own templates and three
visible others, the filter says All 5 / Mine 2. "Mine" shows the two, each
with the filled mark.

**Acceptance Scenarios**:

1. **Given** an Administrator with templates of their own, **When** they open
   the list, **Then** the All / Mine filter is offered with both counts.
2. **Given** an Administrator with no templates of their own, **When** they open
   the list, **Then** no filter is offered and the list shows everything they
   can see.
3. **Given** any viewer, **When** a template's creator is not recorded or has
   been removed, **Then** the avatar carries no mark, and the template's page
   says so in words.

---

### User Story 5 - The Owner sees everything, and their own carry no mark (Priority: P2)

The Owner sees every template, private ones included. Each template made by
someone else carries that person's mark and its audience. The templates the
Owner made carry no mark, as the Owner's agents carry none. The Owner can
change the audience of any template.

**Why this priority**: The Owner answers for the whole installation and must
be able to find and clean up any template. The missing mark keeps the
installation's own templates from looking like somebody's personal ones.

**Independent Test**: As the Owner, the list contains Administrator A's
private template, marked with A's initials and "Private". The Owner's own
templates have no mark. The All / Mine filter is not offered.

**Acceptance Scenarios**:

1. **Given** the Owner, **When** they open the list, **Then** every template is
   there, including every Administrator's private ones.
2. **Given** a template the Owner created, **When** the Owner looks at it,
   **Then** it has no creator mark.
3. **Given** a template the Owner created, **When** an Administrator looks at it,
   **Then** it carries no creator mark either: it is the installation's own.
4. **Given** any template, **When** the Owner changes its audience, **Then** it
   takes effect, with the same warning as in Story 3, and the creator stays
   the creator.

---

### Edge Cases

- **An Administrator's agent is built from a template that later becomes
  private.** The agent keeps running and its Administrator keeps managing it.
  Its page still names the template, which they can no longer open.
- **The creator's account is removed.** The template stays with its audience.
  A private one is then seen by the Owner only. It reads "created by a
  removed account".
- **The Ranch assistant is built from a template.** That template stays the
  Owner's to change, as today (CLEAN-271), whatever its audience.
- **Two Administrators pick the same name.** Names stay unique across the
  installation. An Administrator who hits a name taken by a template they
  cannot see is told the name is taken, and nothing more about it.
- **Installing from a source** (a repository or the catalogue) is creating:
  the installer is the creator, and the audience choice applies.
- **A User's view.** Users never see the templates list of the admin console.
  What a User is offered is decided by this audience and by RANCH-62.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Every template MUST record its creator: the account that created
  or installed it. Templates that existed before this feature MUST have no
  recorded creator.
- **FR-002**: Every template MUST have one audience: Private, Administrators or
  Users. Templates that existed before this feature MUST get Administrators,
  so no Administrator loses a template and no User gains one.
- **FR-003**: Creating or installing a template MUST offer the three audiences,
  with Private selected first.
- **FR-004**: An Administrator MUST see exactly their own templates and those
  with the Administrators or Users audience: in the list, its counts, the
  agent-creation picker, a template's page, and every answer of the Ranch
  assistant.
- **FR-005**: Any request about a template the viewer cannot see MUST answer as
  if the template does not exist, and MUST NOT reveal that it does.
- **FR-006**: The Owner MUST see every template.
- **FR-007**: Only a template's creator and the Owner MUST be able to change it,
  change its audience, its skills, tool servers, tools and files, restart its
  agents, or delete it. Other Administrators MAY read a template they see and
  build agents from it.
- **FR-008**: The Users audience MUST be the default offering of the User role:
  the set of templates a User may build agents from, before any per-account
  exception (RANCH-62).
- **FR-009**: Lowering a template from Users MUST, before saving, name the
  agents built from it by Users and their owners, and MUST offer to deny those
  agents to their owners. Saving without that choice MUST leave the agents
  and their access unchanged.
- **FR-010**: Each template MUST carry the creator mark already used for agents:
  the viewer's own, someone else's by name, or none when the creator is not
  recorded or removed. A template the Owner created MUST carry no mark for
  anybody.
- **FR-011**: The list MUST offer All / Mine with counts to an Administrator who
  has at least one template of their own, and MUST NOT offer it to the Owner.
- **FR-012**: A template's page and its list row MUST state its audience.
- **FR-013**: The Ranch assistant's template tools MUST apply FR-004 to FR-009
  to the person the call is made for, never to the agent's own access, and
  MUST ask for confirmation before denying agents.
- **FR-014**: Agents already built from a template MUST keep working when its
  audience is lowered or its creator is removed, unless denied under FR-009.

### Key Entities

- **Template**: gains a creator (an account, or none) and an audience
  (Private, Administrators, Users).
- **Viewer**: the signed-in Administrator or Owner whose role and identity decide
  what is visible and which mark is shown.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Administrator finds no trace of another Administrator's private
  template on any of the five surfaces: the list, the counts, the picker, the
  page address and the assistant.
- **SC-002**: After the upgrade, every Administrator sees exactly the templates
  they saw before, and no User is offered any template until one is raised to
  Users.
- **SC-003**: An Administrator changes a template's audience in one action on its
  page, and other accounts reflect it on their next load.
- **SC-004**: Lowering a template from Users never removes a User's agent unless
  the Administrator chose to deny it in the warning.
- **SC-005**: Template marks and the filter read the same as the agents' in a
  side-by-side check at 390 px and 1440 px.

## Assumptions

- The surface is the admin console. The app console's `/templates` page is out
  of scope; the template list answers only Administrators and the Owner.
- Using another Administrator's template does not include changing it (FR-007).
- Private is the default for every new template, the Owner's included.
- Existing templates get Administrators, not Users: offering templates to Users
  is a deliberate step, never a side effect of the upgrade.
- "Deny" reuses the agent access lists of specs/032: the agent stays, its owner
  no longer reaches it, and an Administrator can allow it again.
- The words and the mark come from the agents' ownership rules (CLEAN-259).
- There is no transfer of a template to another creator in this feature.
