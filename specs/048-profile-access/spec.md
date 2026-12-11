# Feature Specification: A user's profile says which templates they get, and how many agents

**Feature Branch**: `feat/RANCH-62-profile-access`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "В том то и суть что нужна система по которой юзеры будут получать шаблоны, ведь мы планируем им разрешить создание собственных агентов, в ограниченном количестве. Для этого нам нужно расширение профилей админов и юзеров, вот прототип (Profile · overview). Сейчас мы делим - Agent Access; Templates; Knowledges." Follow-ups: "для MVP достаточно будет брать только готовые шаблоны; модель из шаблона"; "мы убираем шаблон у юзера, но агент на этом шаблоне у него может остаться — логичнее писать об этом при сохранении как алерт с кнопкой «Запретить этого агента?»"; "давай ограничимся квотой на число агентов и уберем лимиты в app чтобы их не показывать".

Task: RANCH-62. Depends on RANCH-61 (specs/047).

## Context

Users will be allowed to create a limited number of agents of their own, from
ready templates only, running on the template's model. Creation itself, in the
app console, is a later spec with its own prototype. This spec prepares what
it needs, on the user's profile in the admin console:

- **Which templates a User may build from.** specs/047 gives each template an
  audience; templates with the **Users** audience are what the User role gets
  by default. Here an Administrator adjusts that for one User: add a template
  the role does not give, or take away one it does.
- **How many agents a User may own.** A number: the User role's default, which
  one User's profile may override.

The prototype's profile page shows an **Access** section of cards: Agent
access (exists, specs/032), Templates, Knowledge bases. Each says whether the
account follows its role or has exceptions. Templates and the agent quota are
built here. Knowledge bases are not: see Assumptions.

The per-user exceptions work like the agent access lists of specs/032: one
list of templates added, one of templates taken away, never the same template
in both, and an Administrator hands out only what they themselves can see.

Separately, the app console stops showing cluster slots ("2 slots free"). That
number is the free room of the whole cluster, shared by every agent of every
account. It tells a person nothing about what they may do. From the app
console it reaches only Owner and Administrator accounts today, and a User's
own limit will be the quota.

## Clarifications

### Session 2026-12-11

- Q: Can per-user exceptions only add templates, or also take away what the
  role gives? → A: Both.
- Q: When a template is taken away from a User who has an agent built from it,
  what happens to the agent? → A: It stays. On saving, the Administrator is
  warned, with a button to deny that agent.
- Q: Is there a spending limit per User? → A: No. The MVP limits the number of
  agents only.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A User's templates follow the role, with exceptions (Priority: P1)

An Administrator opens a User's profile. The **Templates** card says "Follows
the User role" and how many templates that gives. The Administrator opens it,
sees the templates the role gives, and can add a template the role does not
give or take one away. The card then says how many exceptions there are.

**Why this priority**: This is the system the request asks for: how a User gets
templates, decided once for the role and adjusted per person.

**Independent Test**: Raise templates A and B to the Users audience. User U's
card says it follows the role, with 2 templates. Add C (audience
Administrators) and take away B. U's templates are now A and C, and the card
says 2 exceptions.

**Acceptance Scenarios**:

1. **Given** a User with no exceptions, **When** an Administrator opens the
   card, **Then** it says it follows the User role and lists the templates the
   role gives.
2. **Given** a template the role does not give, **When** the Administrator adds
   it for this User, **Then** the User gets it, and the card shows it as added.
3. **Given** a template the role gives, **When** the Administrator takes it away
   from this User, **Then** the User no longer gets it, and the card shows it
   as taken away.
4. **Given** a template in one list, **When** it is put in the other, **Then** it
   leaves the first. It is never in both.
5. **Given** an exception that matches the role again (the template was added
   for the User and has since been raised to Users), **When** the card is
   opened, **Then** it shows that the exception no longer changes anything,
   and the Administrator can clear it.

---

### User Story 2 - Taking a template away warns about the User's agents (Priority: P1)

An Administrator takes template T away from User U, who owns an agent built
from T. On saving, a warning names the agent and asks **Deny this agent?**.
The Administrator can save as is, and U keeps the agent but can build no new
one from T. Or they can deny it, and U no longer reaches it.

**Why this priority**: Taking a template away must neither break a User's
agent silently nor leave it running when the Administrator meant it gone.

**Independent Test**: U owns agent X built from T. Take T away from U. The
warning names X. Save as is: U still has X. Take T away again from a second
User with agent Y and choose deny: that User no longer reaches Y, and Y is not
deleted.

**Acceptance Scenarios**:

1. **Given** U owns no agent built from T, **When** T is taken away, **Then** it
   saves with no warning.
2. **Given** U owns agents built from T, **When** T is taken away, **Then** the
   warning lists each of them and offers to save as is or deny them.
3. **Given** the Administrator saves as is, **Then** U keeps the agents and
   cannot build new ones from T.
4. **Given** the Administrator denies them, **Then** U loses access to those
   agents through the agent access lists of specs/032, and the agents are not
   deleted.
5. **Given** a denied agent, **When** the Administrator allows it again in Agent
   access, **Then** U reaches it as before.

---

### User Story 3 - A User may own a set number of agents (Priority: P1)

The User role has a default number of agents a User may own. On a User's
profile, an **Agents** quota card shows that number, how many the User owns,
and lets an Administrator set a different number for this User or go back to
the role's.

**Why this priority**: The request is to let Users create agents "in a limited
quantity". The quota is that limit.

**Independent Test**: Set the User role's quota to 2. U's card says 2, from the
role, with how many U owns. Set U's quota to 5: the card says 5, set for this
User. Reset: it says 2 again.

**Acceptance Scenarios**:

1. **Given** the role's quota, **When** a User's card is opened, **Then** it
   shows that number, that it comes from the role, and how many agents the
   User owns.
2. **Given** an Administrator, **When** they set a number for one User, **Then**
   that number applies to that User only, and the card says so.
3. **Given** a User who owns more agents than a new, lower quota, **When** the
   quota is saved, **Then** the Administrator is told how many over the quota
   the User is. No agent is stopped or removed. The User cannot create
   another until they are under it.
4. **Given** the Owner, **When** they change the User role's default quota,
   **Then** every User without their own number follows it.
5. **Given** the Owner, **When** they open Settings → Agents, **Then** a card
   **What Users get** shows the User role's quota, which they can change, how
   many templates have the Users audience, with a link to that list, and
   under them every User whose quota or templates differ from the role, each
   linking to that User's profile. The card has the same shape as the
   assistant's role card in Settings → Rancher.
6. **Given** an Administrator, **When** they open Settings → Agents, **Then** the
   card is not shown: the role's quota is the Owner's to set.

---

### User Story 4 - The same through the Ranch assistant (Priority: P2)

An Administrator asks the Ranch assistant which templates a User gets, to add
or take one away, or to change a User's quota. The assistant does it with the
Administrator's own powers and gives the same warning before taking away a
template that the User's agents are built from.

**Why this priority**: Every console capability has an assistant tool
(constitution, principle V).

**Independent Test**: Ask the assistant to take T away from U, who owns agent
X built from T. The assistant names X and asks whether to deny it before
doing anything.

**Acceptance Scenarios**:

1. **Given** an Administrator, **When** they ask the assistant about a User's
   templates or quota, **Then** it answers what the profile would show.
2. **Given** a request to take a template away, **When** the User owns agents
   built from it, **Then** the assistant asks for confirmation, naming them,
   and offers to deny them.
3. **Given** an Administrator, **When** they ask for a template they cannot see,
   **Then** the assistant answers as if it does not exist.

---

### User Story 5 - The app console stops showing cluster slots (Priority: P2)

Nobody signed in to the app console sees "N slots free" or the slot scale any
more: not on the agents list, the agents rail, or the profile. Cluster
capacity stays in the admin console for those who run the installation.

**Why this priority**: The number is the cluster's, not the person's. It is
read as a personal limit, and a User's real limit is the quota.

**Independent Test**: Sign in to the app console as Owner, Administrator and
User in turn. No page shows free slots.

**Acceptance Scenarios**:

1. **Given** any account in the app console, **When** they open the agents list,
   the rail or their profile, **Then** no slot count or slot scale is shown.
2. **Given** the admin console, **When** an Owner or Administrator opens it,
   **Then** cluster capacity is shown as today.

---

### Edge Cases

- **An Administrator edits a User's templates.** They see and hand out only
  templates they can see (specs/047). Exceptions about templates they cannot
  see are kept as they are and are not shown to them.
- **A template is deleted.** It leaves every User's exception lists. Agents
  built from it follow the existing rule for agents of a deleted template.
- **A template is lowered from Users while added for one User.** The User keeps
  it through the exception.
- **A User becomes an Administrator.** Template exceptions and the quota stop
  applying. They are kept, and apply again if the account returns to User.
- **Agents count toward the quota by owner.** A User owns an agent they created.
  Agents an Administrator created and gave the User access to do not count.
- **A denied agent still exists** and still counts toward its owner's quota,
  until someone deletes it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The templates a User gets MUST be the templates with the Users
  audience, plus the templates added for that User, minus those taken away
  from that User.
- **FR-002**: A template MUST NOT be in both the added and the taken-away list
  of one User. Putting it in one MUST remove it from the other.
- **FR-003**: An Administrator MUST be able to view and change the template
  exceptions of User accounts, and only with templates they can see. The Owner
  MUST be able to do so for any User and any template.
- **FR-004**: Exceptions about templates the editing Administrator cannot see
  MUST be kept unchanged by their edit and MUST NOT be shown to them.
- **FR-005**: Taking a template away from a User who owns agents built from it
  MUST, before saving, name those agents and offer to deny them. Saving
  without denying MUST leave the agents and the User's access to them
  unchanged.
- **FR-006**: Denying MUST use the agent access lists of specs/032 and MUST NOT
  delete or stop the agent.
- **FR-007**: The User role MUST have a default quota of agents a User may own,
  set by the Owner only, on a **What Users get** card in Settings → Agents.
  The card MUST also show how many templates have the Users audience and list
  every User whose quota or templates differ from the role.
- **FR-008**: An Administrator MUST be able to set a quota for one User and to
  return that User to the role's quota. The Owner MUST be able to do the same.
- **FR-009**: A User's quota card MUST show the quota, whether it comes from the
  role or is set for this User, and how many agents the User owns.
- **FR-010**: Lowering a quota below what a User owns MUST NOT stop or remove
  any agent.
- **FR-011**: The profile MUST show Templates and Agents quota as cards in the
  Access section, next to Agent access, each saying whether the account
  follows its role or has its own setting.
- **FR-012**: A change MUST apply to the affected User's very next request.
- **FR-013**: The Ranch assistant MUST offer the same capabilities with the
  powers of the person asking, and MUST ask for confirmation before denying
  agents.
- **FR-014**: The app console MUST NOT show cluster slots or the slot scale to
  any account. The admin console MUST keep showing cluster capacity to the
  Owner and Administrators.

### Key Entities

- **Template exceptions of a User**: the templates added for one User and the
  templates taken away from them.
- **Agent quota**: a number for the User role, and optionally a number for one
  User that replaces it.
- **Owned agent**: an agent whose recorded creator is the User.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For any User, the profile card lists exactly the templates FR-001
  gives, checked against the role's templates and the User's exceptions.
- **SC-002**: Taking a template away never removes a User's agent unless the
  Administrator chose to deny it in the warning.
- **SC-003**: An Administrator sets a User's templates or quota from the profile
  in under a minute, without leaving the page.
- **SC-004**: No page of the app console shows cluster slots, for any of the
  three roles.
- **SC-005**: The new cards match the prototype's Access section at 390 px and
  1440 px.

## Assumptions

- **Knowledge bases are not in this spec.** In the MVP a User builds only from
  a ready template, and the template brings its knowledge bases. Users have
  no page that opens a knowledge base. The prototype's Knowledge bases card
  waits for a feature that lets a User open or attach one.
- **Skills, tool servers and models need no cards.** They come with the
  template, and a User cannot change them in the MVP.
- **Only Users get template exceptions and a quota.** Administrators' templates
  are decided by audience (specs/047). Their agents are not counted.
- The quota counts agents; pod size and model come from the template.
- The default quota of the User role, until the Owner sets one, is 0: no User
  can create agents until the installation decides they may. The card says so
  while it is 0 ("Users cannot create agents").
- Role-level settings live where the assistant's already do: an Owner-only
  card in Settings, one row per role, people who differ listed below. The
  role's templates need no second switch there: they are the templates with
  the Users audience (specs/047), and the card only counts and links them.
- Creating agents in the app console, and the quota check at creation, belong
  to the later spec for that feature.
