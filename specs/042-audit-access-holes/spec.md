# Feature Specification: Close the access-control holes found by the security audit

**Feature Branch**: `fix/RANCH-8-audit-access-holes`

**Created**: 2026-12-01

**Status**: Draft

**Ticket**: [RANCH-8](https://tasks.dreamvention.com/dreamvention/browse/RANCH-8/)

**Input**: User description: "бери в работу найденные уязвимости. С10 — нужно придерживаться флоу что админ не может выдавать больше своего потолка. С11 — нельзя разрешать подобное."

## Clarifications

### Session 2026-12-01

- Q: Should a limited Admin keep creating accounts, with the new account limited to the Admin's ceiling, or should creating an Admin become Owner-only? → A: Keep creating, with the ceiling copied. The form shows a warning block about it above the Create button.
- Q: Are people's browser cookies (`browser-state/` in the workspace) secret stores under story 3? → A: Yes. They are denied on every file surface like the other secret stores, so Admins can no longer download or export them.
- Q: When a person has both a role-level and an account-level assistant setting, should they be merged? → A: No. Keep the one-setting model: the account setting replaces the role setting, and FR-014 bounds what a limited Admin's setting opens.

## Context

A scoped security audit of the access-control model (run 1, `main` at `59c1df86`) confirmed three defects and raised two leads that needed an owner decision. The owner has decided both:

- **C10:** an Admin never hands out more than their own ceiling, through the assistant included.
- **C11:** nobody but the Owner may act for another person on the Ranch assistant.

The rules this feature restores are already promised elsewhere:

- the Admin ceiling: an Admin limited by access lists never gives anybody access to an agent the Admin does not reach (spec 032, FR-016, SC-004; spec 034);
- per-person chat isolation (spec 032);
- the Ranch assistant as the Owner's alone (CLEAN-263, 267, 268, 271);
- write-only stored secrets (CLEAN-275).

This feature restores those promises where other doors bypassed them. It adds no new capability.

Terms:

- **Ceiling** — the agents an Admin reaches. An Admin with no access lists has no ceiling (all agents except the Ranch assistant, which only the Owner reaches without a switch).
- **Limited Admin** — an Admin whose access lists narrow what they reach.
- **Chat identity** — the person a conversation with an agent belongs to; it decides whose transcript is read, written, reset and streamed.
- **Purpose token** — a credential issued for one narrow job (opening a browser session view, a browser or integration extension, opening a single file link), not for signing a person in.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A limited Admin cannot create or take over an account wider than themselves (Priority: P1)

The Owner limits an Admin to agent A. That Admin creates accounts and edits Users as before, but every account they create or take over stays within agent A. They cannot get a second account that reaches every agent, and they cannot set the password of a User who reaches agents they do not.

**Why this priority**: Today this fully defeats the per-Admin limit: the Admin creates a new Admin account with empty lists, which reaches every ordinary agent, and manages them all. It is the only high-severity finding.

**Independent Test**: As an Admin limited to agent A, create a User and an Admin and change the password of a User who reaches agent B. Check what the new accounts reach and whether the password change was refused.

**Acceptance Scenarios**:

1. **Given** an Admin limited to agent A, **When** they create a User or an Admin, **Then** the new account reaches only agents within the creator's ceiling (agent A), and the response says so.
2. **Given** an Admin with no access lists, **When** they create an account, **Then** the result is the same as today: the account has no lists and reaches every agent except the Ranch assistant.
3. **Given** an Admin limited to agent A and a User who reaches agents A and B, **When** the Admin changes that User's password or sign-in email, **Then** the change is refused, the refusal says the account reaches agents outside the Admin's view, and nothing is changed.
4. **Given** the same Admin and a User who reaches only agent A, **When** the Admin changes that User's password, **Then** it succeeds as today.
5. **Given** the same limits, **When** the Admin tries scenarios 1 and 3 through the chat with the assistant instead of the console, **Then** the outcome is identical.
6. **Given** a limited Admin, **When** they try to remove the lists of an account they created (make it unrestricted), **Then** it is refused, as any widening beyond their ceiling already is.
7. **Given** a limited Admin opens the form for a new account, **When** the form is shown, **Then** a warning block sits directly above the Create button. It says that the new account will reach only the agents the Admin can see, and that only the Owner can give it more. An Admin with no lists and the Owner do not see the block.

---

### User Story 2 - Only a real sign-in can speak as a person in chat (Priority: P1)

A person's conversations with agents can be read, continued, reset or streamed only with a credential that signs that person in: their console session, an embed credential issued for that chat, or the agent's own credential for its own side. A link that opens a browser session view, an extension credential or a single-file link cannot be used to read or write anybody's conversations.

**Why this priority**: Today any of these purpose tokens opens the person's transcripts on every agent, past their access lists and past a disabled account. Extension credentials live for a year. The browser-view link is handed to the agent itself and forwarded over chat, so the agent, or anyone who received the link, gets that person's conversations.

**Independent Test**: Issue each kind of purpose token for a test person and use it against the transcript, reset, live stream and send paths of an agent. Every attempt is refused; the person's console session still works on the agents they reach.

**Acceptance Scenarios**:

1. **Given** a browser-view link issued for person P, **When** it is used to read P's transcript with any agent, **Then** it is refused as unauthenticated, and no part of the transcript is returned.
2. **Given** a browser or integration extension credential for P, **When** it is used to open the live chat stream, send a message, reset or archive a conversation, **Then** each is refused.
3. **Given** a single-file open link, **When** it is presented to any chat path, **Then** it is refused.
4. **Given** P's console session, **When** P opens a chat with an agent they reach, **Then** it works as today; **When** with an agent they do not reach, **Then** it is refused as today.
5. **Given** an embed credential issued for a website chat, **When** it is used for that chat, **Then** it works as today.
6. **Given** P's account is disabled or deleted, **When** any credential P held is used on a chat path, **Then** it is refused.
7. **Given** each purpose token, **When** it is used for its own job (opening the browser view, the extension calling its own endpoints, opening the file), **Then** that job still works.

---

### User Story 3 - Stored secrets stay write-only through the workspace files (Priority: P2)

An Admin who manages an agent browses, downloads and exports its workspace files. Files that hold the agent's stored secrets (its messaging bot token, its secrets and per-person secrets kept in the workspace) never come back, whatever the path: reading, listing, downloading, exporting, or asking the assistant to read a file. Writing those files directly is refused as well; secrets are changed only through the secret and channel forms, which never echo a value.

**Why this priority**: Write-only secrets shipped in CLEAN-275, but the generic workspace file reader still serves the files they are kept in. The reach is limited to agents the caller manages, so this is medium severity.

**Independent Test**: Plant marker values as an agent's bot token, an agent secret and a per-person secret. As the managing Admin, and as the Owner on the Ranch assistant, read, list, download and export the workspace through the console, the API and the assistant's tools; no marker appears anywhere.

**Acceptance Scenarios**:

1. **Given** an agent with a messaging bot connected, **When** the managing Admin reads the file that stores the bot's settings through the console, the API or the assistant, **Then** it is refused and no value is returned.
2. **Given** an agent whose secrets are kept in the workspace, **When** anyone lists or exports the workspace, **Then** the secret files are left out, and the export says that secret stores are not exported.
3. **Given** the same files, **When** someone tries to write, rename or delete them through the file tools, **Then** it is refused, and the refusal points to the secret and channel settings.
4. **Given** the Owner and the Ranch assistant, **When** the Owner reads those files, **Then** the same refusal applies: write-only is for everybody.
5. **Given** an ordinary workspace file, **When** it is read, written, listed or exported, **Then** it works as today.

---

### User Story 4 - An ability an Admin ticks for a User stays within the Admin's ceiling (Priority: P2)

An Admin limited to agent A gives a User a custom set of assistant abilities, including managing agents (writing files, setting secrets, restarting, deleting). Through the assistant, the User can use those abilities only on agents that both the User reaches and the Admin who granted them reaches. The Owner's grants keep working on every agent the User reaches.

**Why this priority**: Today a ticked ability works on every agent the User reaches, so a limited Admin hands out management of agents they cannot see. The owner decided the Admin ceiling applies (C10).

**Independent Test**: As an Admin limited to agent A, tick "set agent secret" for a User who reaches agents A and B. Through the assistant, the User sets a secret on A (works) and on B (refused). The Owner grants the same ability; the User can then set it on B.

**Acceptance Scenarios**:

1. **Given** a grant made by an Admin limited to agent A, **When** the User uses a ticked ability through the assistant on agent A, **Then** it works.
2. **Given** the same grant, **When** the User uses it on agent B, which the User reaches but the granting Admin does not, **Then** it is refused, and the refusal says only that this ability does not cover that agent. It does not say who granted it, or what the Admin reaches.
3. **Given** a grant made by the Owner or by an Admin with no lists, **When** the User uses it on any agent they reach, **Then** it works as today.
4. **Given** a limited Admin, **When** they open a User's assistant access, **Then** the editor says that abilities they tick apply only to agents they can see.
5. **Given** the granting Admin's ceiling later narrows, **When** the User uses the ability, **Then** it follows the Admin's current ceiling, not the one at the time of granting.
6. **Given** the granting Admin's account is removed or demoted to User, **When** the User uses the ability, **Then** it no longer opens any agent until the Owner or another Admin grants it again.

---

### User Story 5 - Nobody but the Owner connects a tool-server account for someone else on the Ranch assistant (Priority: P2)

On the Ranch assistant, a tool-server sign-in (an account the assistant uses at an outside service) can be started only by the Owner. On every other agent, a person may connect their own account, and anybody who manages that agent may connect the agent-wide one, as today. Nobody but the Owner may start a sign-in on behalf of another person anywhere.

**Why this priority**: Today an Admin can start a sign-in on the Ranch assistant for the Owner, completing it with an outside account the Admin controls. The assistant would then use the Admin's account in the Owner's conversations, and anything the Owner sends there ends up with the Admin. The owner decided this must not be allowed (C11).

**Independent Test**: As an Admin who reaches the Ranch assistant, try to start a tool-server sign-in on it for the Owner, for another person and for themselves. All three are refused. As the Owner, connect it; that works.

**Acceptance Scenarios**:

1. **Given** an Admin, **When** they start a tool-server sign-in on the Ranch assistant for any person, the Owner and themselves included, **Then** it is refused with the Owner-only refusal used elsewhere for the assistant.
2. **Given** an Admin who manages an ordinary agent, **When** they start a sign-in on it for another person, **Then** it is refused; **When** for themselves or for the agent as a whole, **Then** it works as today.
3. **Given** the Owner, **When** they start a sign-in on any agent for anybody, **Then** it works.
4. **Given** a sign-in started before this change for someone else, **When** it is completed after the change, **Then** the completion is refused and nothing is stored.

---

### Edge Cases

- A limited Admin creates an account while the Owner narrows that Admin's ceiling at the same moment: the account gets the ceiling that holds when it is written, never a wider one.
- A limited Admin's ceiling has no agents at all: they can still create accounts, which reach no agent, and the response says so.
- The Ranch assistant is never added through the copied lists, and a new account does not get it when its limited creator does not have it.
- A User reaches exactly the Admin's ceiling and nothing more: the Admin may change their password.
- A person's console session is valid but their account was disabled after it was issued: chat is refused, as today.
- An older client still sends a purpose token to a chat path: it gets the same answer as with no credential, with no hint that the token was valid for something else.
- A file that holds secrets is requested by a different spelling of its path (case, a trailing slash, `./`, an encoded separator): refused the same way.
- An export of an agent whose workspace holds nothing but secret stores: the export is empty, not an error.
- An ability granted by an Admin who is limited to agents that have since been deleted: it opens nothing.
- A User has an account-level assistant setting made by a limited Admin and a role-level one made by the Owner: the account setting replaces the role setting, as today, and it is bounded by FR-014.
- The Owner revokes the Ranch assistant switch of an Admin who started a sign-in on it before this change: covered by scenario 4 of story 5.

## Requirements *(mandatory)*

### Functional Requirements

**Accounts and the Admin ceiling (story 1)**

- **FR-001**: An account created by a limited Admin MUST be given access lists in the same step that creates it, so that it reaches exactly the agents the creator's ceiling allows. Never more, at any moment.
- **FR-002**: An account created by the Owner or by an Admin with no lists MUST be created as today.
- **FR-003**: A limited Admin MUST NOT be able to change the password or sign-in email of an account that reaches any agent outside the Admin's ceiling. The refusal says so without naming those agents.
- **FR-004**: FR-001 and FR-003 MUST hold identically through the console, the API and the assistant's tools.
- **FR-005**: A limited Admin MUST NOT be able to remove or widen the lists of any account beyond their own ceiling, including accounts they created.
- **FR-005a**: The new-account form MUST show a limited Admin a warning block directly above the Create button, before anything is submitted. The block says the account will reach only the agents the Admin can see, and that only the Owner can widen it. It names no hidden agent and no count. The assistant's create-account answer says the same.

  The block sits above the button because a warning read before the action prevents the surprise; one read after the click only explains it. Placed there, it also stays in view while the form is filled at 390 px.

**Chat identity (story 2)**

- **FR-006**: Every path that reads, writes, resets, archives or streams a conversation MUST accept only a person's sign-in session, a chat embed credential, or the agent's own credential for its own side.
- **FR-007**: Each kind of purpose token MUST be marked with what it is for, and MUST be accepted only by the paths of that purpose. A chat path MUST refuse it the same way as a missing credential.
- **FR-008**: Purpose tokens issued before this change MUST be refused on chat paths as well. They keep working for their own purpose until they expire.
- **FR-009**: A chat path MUST refuse every credential of a disabled or deleted account.

**Secrets in workspace files (story 3)**

- **FR-010**: The workspace file surfaces MUST NOT return any stored secret. These surfaces are read, list, download, raw view, export, search and the assistant's file tools. Stored secrets include the messaging channel settings that hold a bot token, and the agent and per-person secret stores. The rule applies to every caller, the Owner included.
- **FR-011**: The same surfaces MUST refuse writing, renaming, moving or deleting those files. Secret values change only through the secret and channel settings.
- **FR-012**: The rule MUST match a protected file however its path is spelled.
- **FR-013**: The write-only census (CLEAN-275) MUST include the workspace file surfaces. A new surface that could return a secret file fails the census until it is filed.

**Assistant abilities (story 4)**

- **FR-014**: An ability granted through the assistant by a limited Admin MUST act only on agents that are inside both the User's reach and the granting Admin's current ceiling.
- **FR-015**: The ceiling used MUST be the granting Admin's ceiling at the time of use. A grant whose Admin no longer exists or is no longer an Admin opens no agent.
- **FR-016**: Grants by the Owner or by an Admin with no lists MUST keep working on every agent the User reaches, except the Ranch assistant, as today.
- **FR-017**: A refusal under FR-014 MUST NOT reveal who granted the ability or which agents that Admin reaches.
- **FR-018**: The assistant-access editor MUST tell a limited Admin that abilities they tick apply only to agents they can see.

**Tool-server sign-in (story 5)**

- **FR-019**: Only the Owner MUST be able to start a tool-server sign-in on the Ranch assistant, for anybody.
- **FR-020**: On any agent, only the Owner MUST be able to start a sign-in on behalf of another person. Everybody else connects only for themselves, or agent-wide where they manage the agent.
- **FR-021**: Completing a sign-in MUST re-check FR-019 and FR-020 at completion time, and store nothing if they no longer hold.

**Across all stories**

- **FR-022**: Every refusal added here MUST use the refusal shapes that already exist: owner-only for the Ranch assistant, not available for agents outside view, unauthenticated for chat. Hidden agents MUST NOT be named or counted.
- **FR-023**: Each rule MUST be pinned by a regression check that fails when it is broken. Each story MUST also be exercised end to end in the browser as the roles it concerns.
- **FR-024**: Both consoles MUST be checked: the management console shows the changed refusals and the editor note; the people's console keeps its chat working with real sign-ins.

### Key Entities

- **Account**: a person with a role (Owner, Admin, User) and optional access lists (allowed, denied) that decide which agents they reach.
- **Ceiling**: the set of agents an Admin reaches, derived from their lists; empty lists mean no ceiling.
- **Assistant ability grant**: a set of abilities given to a User for use through the Ranch assistant, and the Admin or Owner who gave it.
- **Credential kind**: what a signed credential is for — person sign-in, chat embed, agent, or one of the purpose kinds (browser view, browser extension, integration extension, file link).
- **Secret store file**: a workspace file that holds an agent's channel credentials or its secrets.
- **Tool-server sign-in**: a connection to an outside service for an agent, either agent-wide or for one person (the subject).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: For a limited Admin, 0 of the accounts they create reach any agent outside their ceiling. Tested on every creation and edit path: console, API and assistant.
- **SC-002**: 0 purpose tokens of any kind read, write, reset or stream any conversation. Each purpose token still does its own job in 100% of the checked cases.
- **SC-003**: Planted secret markers appear in 0 responses across every workspace file surface. Checked for 9 roles: Owner, unrestricted Admin, limited Admin, User, guest, and the agent and assistant tokens.
- **SC-004**: An ability ticked by a limited Admin acts on 0 agents outside that Admin's ceiling. Owner grants keep working on 100% of the agents the User reaches.
- **SC-005**: 0 tool-server sign-ins on the Ranch assistant are started or completed by anyone other than the Owner.
- **SC-006**: Everyday use is unchanged. Account creation by the Owner, chat in both consoles, file editing, secret forms and tool-server sign-in for oneself all pass their existing end-to-end checks with no new failures.
- **SC-007**: The audit's three confirmed findings and leads C10 and C11 each reproduce before the change and fail to reproduce after it, using the reproduction recorded in the audit.

## Assumptions

- **Ceiling at creation.** A limited Admin's new account gets a copy of the creator's ceiling. It does not stay linked to it: if the Owner later widens or narrows the Admin, accounts already created keep their own lists, as all accounts do today.
- **What is not changed.** Unrestricted Admins keep every current power over accounts. The Owner's is unchanged.
- **Extension and file-link tokens.** Today's extensions and file links use their tokens only for their own endpoints. The audit found no legitimate chat use, so refusing them on chat paths breaks no supported flow.
- **Which files are secret stores.** The secret store files are those the audit named: the channel settings file(s) holding a bot token, and the secret store directory. If more are found during planning, they are added under the same rule.
- **Out of scope**, handled separately:
  - the paddock evaluation leads (log scrubbing, agent configuration keys), which go to the paddock hardening branch;
  - the audit's needs-validation leads that depend on the runtime repository or the deployment;
  - the deferred audit units: Admin-set addresses that redirect stored keys, and hub-key routes that take an id from the caller.
- **Existing grants.** Grants made by limited Admins before this change start following FR-014 at release without re-granting. The release note says so.
