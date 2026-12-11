# Feature Specification: Templates are private or public, and say who made them

**Feature Branch**: `feat/RANCH-61-template-visibility`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Касательно пользователей, им же не нужны чужие шаблоны, нужно разделять, как мы это делаем с агентами (created; Mine). Админ должен уметь указывать публичный или приватный, видеть кто какой создал, но для Owner видны все, а созданные ним - метку получать не должны"

Task: RANCH-61.

## Context

A template is what an agent is built from: its image, defaults, skills, tool
servers and files. Templates live in the admin console, which Administrators
and the Owner use. Today every Administrator sees every template, whoever
made it, and nothing records who that was. An Administrator's list fills up
with other people's work-in-progress, and nobody can keep a template to
themselves while it is unfinished.

Agents already solved the same problem (CLEAN-259). Each agent records its
creator. A small mark on its avatar says "yours" or carries the creator's
initials, the list offers **All / Mine**, and the Owner, who sees everything,
gets no mark on the agents they made. Templates get the same treatment, plus
one thing agents do not have: a template is **private** (its creator and the
Owner see it) or **public** (every Administrator sees it and can build agents
from it).

A broader draft for all five kinds of building block (model keys, tool
servers, knowledge bases, templates, skills; CLEAN-276) exists but is not
built. This feature takes templates alone, uses the same words, and does not
depend on it.

**Owner** is the installation's Owner role, **Administrator** the Admin role.
The **creator** of a template is the account that created or installed it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An Administrator sees only what concerns them (Priority: P1)

An Administrator opens the templates list. They see the templates they made
and the public ones. Another Administrator's private template does not
appear: not in the list, not in the count, not in the template picker when
creating an agent, not in the assistant's answers. Opening its address
answers as if it does not exist.

**Why this priority**: This is the request itself: Administrators do not need
other people's templates.

**Independent Test**: Administrator A creates a private template. Signed in
as Administrator B, it appears nowhere, and its address answers "not found".
Signed in as A, it is there.

**Acceptance Scenarios**:

1. **Given** Administrator A's private template, **When** Administrator B
   opens the templates list, the agent-creation picker or the template's
   address, **Then** the template is absent everywhere and the address
   answers as an address of nothing.
2. **Given** Administrator A's public template, **When** Administrator B opens
   the list, **Then** it is there, marked with A's initials and the words
   "created by A".
3. **Given** templates that existed before this feature, **When** any
   Administrator opens the list, **Then** each is still there, public, and
   says its creator is not recorded.
4. **Given** an Administrator, **When** they ask the Ranch assistant to list,
   change or delete templates, **Then** the assistant knows only the
   templates that Administrator can see.

---

### User Story 2 - The creator chooses private or public (Priority: P1)

An Administrator creating a template chooses its visibility, private or public.
Private is offered first. They can change it at any time on the template's
page. The page always says which it is.

**Why this priority**: Without the choice, the split in Story 1 has nothing to
split by.

**Independent Test**: Create a template as private and check that another
Administrator does not see it. Switch it to public and check that they now
do. Switch it back and check that it disappears again.

**Acceptance Scenarios**:

1. **Given** an Administrator creating or installing a template, **When** the
   form opens, **Then** it offers private and public, private selected.
2. **Given** a template's creator, **When** they switch its visibility, **Then**
   other Administrators' lists follow without the creator doing anything else.
3. **Given** another Administrator's public template, **When** an Administrator
   opens it, **Then** they can read it and build agents from it, but cannot
   change, delete or re-scope it. The page says it belongs to its creator.
4. **Given** a template whose visibility was just changed, **When** the
   creator looks at its page, **Then** it states the new visibility.

---

### User Story 3 - The list reads like the agents list (Priority: P2)

Every template the viewer can see carries the creator mark that agents carry:
filled for the viewer's own, the creator's initials for someone else's. An
Administrator who has made at least one template gets the **All / Mine** filter
with counts, as in the agents rail.

**Why this priority**: Visibility alone makes the list shorter; the mark and
the filter make it readable. It reuses the agents' look, so there is nothing
new to learn.

**Independent Test**: As an Administrator with two own templates and three
visible public ones, the filter says All 5 / Mine 2. "Mine" shows the two, each
with the filled mark.

**Acceptance Scenarios**:

1. **Given** an Administrator with templates of their own, **When** they open
   the list, **Then** the All / Mine filter is offered with both counts.
2. **Given** an Administrator with no templates of their own, **When** they
   open the list, **Then** no filter is offered and the list shows everything
   they can see.
3. **Given** any viewer, **When** a template's creator is not recorded or has
   been removed, **Then** the avatar carries no mark, and the template's page
   says so in words.

---

### User Story 4 - The Owner sees everything, and their own carry no mark (Priority: P2)

The Owner sees every template, private ones included. Each template made by
someone else carries that person's mark and whether it is private. The
templates the Owner made carry no mark at all, as the Owner's agents carry
none. The Owner can change the visibility of any template.

**Why this priority**: The Owner answers for the whole installation and must
be able to find and clean up any template. The missing mark keeps the
installation's own templates from looking like somebody's personal ones.

**Independent Test**: As the Owner, the list contains Administrator A's
private template, marked with A's initials and "private". The Owner's own
templates have no mark. The All / Mine filter is not offered.

**Acceptance Scenarios**:

1. **Given** the Owner, **When** they open the list, **Then** every template is
   there, including every Administrator's private ones.
2. **Given** a template the Owner created, **When** the Owner looks at it,
   **Then** it has no creator mark.
3. **Given** a template the Owner created, **When** an Administrator looks at it
   (it being public), **Then** it carries the Owner's mark, as any other
   creator's would.
4. **Given** any template, **When** the Owner switches its visibility, **Then**
   it takes effect as if the creator had done it, and the creator stays the
   creator.

---

### Edge Cases

- **An agent is built from a template that later becomes private.** The agent
  keeps running and its Administrator keeps managing it. The agent's page
  still names its template, but the template cannot be opened by them.
  Nothing about the agent changes.
- **The creator's account is removed.** The template stays. A private one
  stays private, so only the Owner sees it. It reads "created by a removed
  account".
- **The Ranch assistant is built from a template.** That template stays the
  Owner's to change, as today (CLEAN-271), whatever its visibility.
- **Two Administrators pick the same name.** Names stay unique across the
  installation, as today. An Administrator who hits a name taken by a private
  template they cannot see is told the name is taken, and nothing more about
  it.
- **Installing from a source** (a repository or the catalogue) is creating:
  the installer is the creator, and the visibility choice applies.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Every template MUST record its creator: the account that created
  or installed it. Templates that existed before this feature MUST have no
  recorded creator.
- **FR-002**: Every template MUST be private or public. Templates that existed
  before this feature MUST be public, so nothing an Administrator sees today
  disappears.
- **FR-003**: Creating or installing a template MUST offer the choice of private
  or public, with private selected first.
- **FR-004**: An Administrator MUST see exactly their own templates and the
  public ones: in the list, its counts, the agent-creation picker, a
  template's page, and every answer of the Ranch assistant.
- **FR-005**: Any request about a template the viewer cannot see MUST answer as
  if the template does not exist, and MUST NOT reveal that it does.
- **FR-006**: The Owner MUST see every template.
- **FR-007**: Only a template's creator and the Owner MUST be able to change it,
  change its visibility, its skills, tool servers, tools and files, restart
  its agents, or delete it. Other Administrators MAY read a public template and
  build agents from it.
- **FR-008**: Each template MUST carry the creator mark already used for agents:
  the viewer's own, someone else's by name, or none when the creator is not
  recorded or removed. A template the Owner created MUST carry no mark when
  the Owner views it.
- **FR-009**: The list MUST offer All / Mine with counts to an Administrator who
  has at least one template of their own, and MUST NOT offer it to the Owner.
- **FR-010**: A template's page and its list row MUST say whether it is private
  or public.
- **FR-011**: The Ranch assistant's template tools MUST apply FR-004 to FR-007 to
  the person the call is made for, never to the agent's own access.
- **FR-012**: Agents already built from a template MUST keep working and remain
  manageable by their Administrators when the template becomes private or its
  creator is removed.

### Key Entities

- **Template**: gains a creator (an account, or none) and a visibility
  (private or public).
- **Viewer**: the signed-in Administrator or Owner whose role and identity
  decide what is visible and what carries which mark.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An Administrator finds no trace of another Administrator's private
  template on any of the five surfaces: the list, the counts, the picker, the
  page address and the assistant. Each is checked in the acceptance sweep.
- **SC-002**: Every template visible before the release is still visible to the
  same people after it: zero templates disappear on upgrade.
- **SC-003**: An Administrator switches a template between private and public in
  one action on its page, and another Administrator's list reflects it on
  their next load.
- **SC-004**: Template marks and the filter read the same as the agents' in a
  side-by-side check at 390 px and 1440 px: same mark, same words, same
  filter behaviour.

## Assumptions

- The surface is the admin console. The app console's `/templates` page is
  out of scope: the template list already answers only Administrators and the
  Owner, so a User sees no templates there today.
- Editing someone else's public template is not allowed (FR-007). "Public" means
  others may use it, not take it over. This matches the CLEAN-276 draft.
- Private is the default for every new template, the Owner's included. The
  Owner publishes the installation's shared templates deliberately.
- The words and the mark come from the agents' ownership rules (CLEAN-259),
  reused rather than re-designed.
- There is no transfer of a template to another creator in this feature.
