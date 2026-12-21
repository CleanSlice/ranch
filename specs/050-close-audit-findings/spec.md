# Feature Specification: Close the confirmed findings of the security audit

**Feature Branch**: `fix/RANCH-79-close-audit-findings`

**Created**: 2026-12-19

**Status**: Draft

**Ticket**: [RANCH-79](https://tasks.dreamvention.com/dreamvention/browse/RANCH-79/)

**Input**: User description: "Изучи весь список проблем и действуй по speckit чтобы имплементировать и закрыть уязвимости, используй субагентов"

## Context

The security audit of 7–8 December (RANCH-43, `main` at `8244101f`) read the API, both consoles, the browser extension and the browser pool image. It confirmed 41 defects: 3 high, 20 medium, 18 low. A separate check of seven cryptography and transport rules found five of them not met and one met but unlabelled.

This feature closes all of them. It adds no new capability: every rule below is either already promised by an earlier spec (the Admin ceiling of 032 and 042, the Ranch assistant as the Owner's alone, write-only stored secrets, per-person conversations) or is the plain meaning of something the product already says (a deleted source is deleted, signing out signs out).

Findings are named by their number in the audit table kept on RANCH-43: **A1–A41** for the confirmed defects, **K1–K7** for the cryptography and transport rules. The detailed records, with the path of each defect, are kept by the team outside this repository.

Since the audit, `main` gained templates with an audience (047), per-user template exceptions and an agent quota (048), and Users who create agents of their own (049). Every rule here that says "who manages an agent" includes a User who created it.

Terms:

- **Assistant** — the Ranch assistant: the one agent that acts with the Owner's standing.
- **Operator** — an Owner or an Admin.
- **Ceiling**, **limited Admin** — as in spec 042: the agents an Admin reaches, and an Admin whose access lists narrow that.
- **Released build** — the product as built for an installation (an image or a packaged build), as opposed to a run from source on a developer's machine.
- **Outside address** — an address the API calls because somebody supplied it: a knowledge source, a tool server and the sign-in endpoints it announces, a peer agent's card, a repository a template is installed from, a skill source, a sitemap.
- **Internal host** — an address inside the installation's own network that the Owner has named as allowed.
- **Secret store** — a place in an agent's workspace that holds credentials or a person's saved browser session.
- **Stored secret** — a credential the installation keeps in its database: a model key, a tool server's credential, a secret setting, a peer token, a messaging bot token.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An installation cannot run on a signing secret that anyone can read (Priority: P1)

Whoever installs Ranch gets an installation whose sign-in tokens only it can issue. If the private signing secret was never set, the released build says so and does not start, instead of quietly signing with a value printed in the repository. Every token is checked against the one signing method the installation uses. (A1, K4)

**Why this priority**: With the fallback, anybody who has read the public repository can sign an Owner token for an installation that forgot the setting, and one deployment recipe in the repository forgets it. Nothing else in this feature matters on such an installation.

**Independent Test**: Start a released build with the signing secret missing, empty, and set to each value that appears in the repository; then present tokens that name a different signing method on each door that accepts a token.

**Acceptance Scenarios**:

1. **Given** a released build whose signing secret is missing, empty, or equal to a value printed in the repository or its examples, **When** it starts, **Then** it stops with a message that names the missing setting, and it signs and accepts nothing.
2. **Given** a run from source on a developer's machine with no signing secret, **When** it starts, **Then** it starts as today and warns.
3. **Given** a token whose header names any signing method other than the installation's own, the "none" method included, **When** it is presented on any door that accepts a token (console routes, chat, sockets, file links, browser and integration tokens), **Then** it is refused.
4. **Given** each deployment recipe in the repository followed as written, **When** the installation starts, **Then** it has a private signing secret that the recipe generated or required.

---

### User Story 2 - A tool call carries only what the tool declares (Priority: P1)

When an operator, or the assistant acting for one, calls a tool, the tool receives exactly the arguments it declares, in the shape it declares. An extra field never travels through to the stored record. (A2)

**Why this priority**: Today an Admin can add fields to a tool call that the tool never declared, and they are written into records that only the Owner may change. It crosses the Admin-to-Owner boundary with one request.

**Independent Test**: For every registered tool, call it with one undeclared argument and with one declared argument of the wrong type, and compare the stored record before and after.

**Acceptance Scenarios**:

1. **Given** a tool and a call that carries an argument the tool does not declare, **When** the call runs, **Then** the undeclared argument never reaches the tool and nothing it named is written.
2. **Given** a call whose declared argument has the wrong type or shape, **When** it is sent, **Then** it is refused with a message the caller can act on, and nothing is changed.
3. **Given** a call that matches the tool's declaration, **When** it runs, **Then** the result is the same as today.
4. **Given** the full list of registered tools, **When** the check for scenarios 1 and 2 walks it, **Then** no tool is exempt.

---

### User Story 3 - Uploaded content never runs as a console page (Priority: P1)

An operator previews a knowledge source or opens an attachment and sees it. Whatever the file contains, it cannot act as the operator: it runs no script in the console, reads no session, and calls nothing in the operator's name. (A3, A9)

**Why this priority**: A knowledge source or a file that an Admin placed can today run script in the console of whoever opens it, the Owner included. That is an account takeover by upload.

**Independent Test**: Add an HTML and an SVG source that carry script, and place a file among an agent's attachments by writing it to the workspace instead of uploading it. Open each from the console as the Owner and observe that nothing runs and nothing is sent.

**Acceptance Scenarios**:

1. **Given** a knowledge source whose content is HTML or SVG with script, **When** an operator previews it in the console, **Then** no script runs, and the content cannot read the console's session or call the API as that operator.
2. **Given** a file that reached an agent's attachments by a workspace write and not by an upload, **When** the attachment route is asked for it, **Then** it is refused: only attachments created by an upload are served.
3. **Given** any stored content served to a browser, **When** its recorded type is outside the list of types that are safe to display, **Then** it is offered as a download, and the browser is told not to guess a type.
4. **Given** an image, a PDF or plain text source, **When** it is previewed, **Then** the preview works as today.

---

### User Story 4 - The assistant runs only on what the Owner approved (Priority: P2)

The assistant acts with the Owner's standing, so everything it is assembled from and everything it reads as instruction is the Owner's decision. No path lets an Admin's change reach it unapproved, and its standing ends the moment the Owner takes it away. (A4, A5, A13, A14, A18)

**Why this priority**: Each of these is a way for an Admin to make the Owner's standing work on the Admin's input. They need more steps than stories 1–3, which is why they are second.

**Independent Test**: As an Admin, change a live setting, a knowledge base the assistant is not attached to, and an agent's files; then, as the Owner, promote that agent and later demote it. At each step ask the assistant something that would show which values it runs on, and use the demoted agent's old credential.

**Acceptance Scenarios**:

1. **Given** a setting an Admin changed and the Owner has not approved for the assistant, **When** work reaches the assistant by any route (a direct turn, the completion of a tool server sign-in, an evaluation run, a conversation named by id), **Then** the assistant's work uses the approved value.
2. **Given** an agent that others built, **When** the Owner promotes it to assistant, **Then** the Owner is first shown what it is built from (template, skills, tool servers, model credential, knowledge, workspace files) and confirms, and only then does it run with the Owner's standing; from that moment those parts are the Owner's alone.
3. **Given** an agent that was the assistant and has been demoted, replaced or deleted, **When** its earlier credential is used on any route or tool, **Then** it has an ordinary agent's standing at most, and none if the agent is deleted, starting with the very next call.
4. **Given** an agent attached to some knowledge bases and not others, **When** it searches knowledge, **Then** every passage it receives comes from a base it is attached to, whichever search pool serves that base.
5. **Given** a template whose id is not one plain name (it contains a path separator or sits under another template's id), **When** it is created, imported or installed, **Then** it is refused, and no template can write into another template's files.

---

### User Story 5 - An Admin's ceiling holds on every door (Priority: P2)

The Owner limits an Admin to some agents. That limit holds whichever way the Admin goes: issuing API keys, opening registration, editing a User's lists or assistant setting, reading files they were granted, or reading statistics after an agent is deleted. (A19, A20, A21, A26, A40, A41)

**Why this priority**: Spec 042 closed the doors known on 1 December. These are six more doors to the same room.

**Independent Test**: As an Admin limited to agent A, try each door in turn and check what the resulting key, account or view reaches.

**Acceptance Scenarios**:

1. **Given** a limited Admin, **When** they issue an API key, **Then** the key and every token made with it reach no more than the Admin does; a key whose chat tokens count as administrators is issued by the Owner only.
2. **Given** any Admin, **When** they try to turn self-registration on or off through the console, the API or the assistant, **Then** it is refused: that switch is the Owner's.
3. **Given** a limited Admin editing a User's access lists, **When** the result would leave that User open to agents the Admin does not reach, agents created later included, **Then** it is refused and nothing changes.
4. **Given** a limited Admin editing a User's assistant setting, **When** the resulting state of that account (the switch, the abilities, or a reset to the role's default) would open more than the Admin's own, **Then** it is refused and nothing changes.
5. **Given** a User who reads an agent's files only because the ability was granted to them, **When** they list or read the workspace, **Then** other people's conversation transcripts are not listed and cannot be read.
6. **Given** an agent that was closed to an account and has since been deleted, **When** that account reads any statistic, **Then** the deleted agent's name and spend do not appear.

---

### User Story 6 - A conversation is read only by its own party (Priority: P2)

A visitor who talks to an agent through a share link, and a person who talks to the assistant, each own their conversation. Other credentials that the chat accepts do not open it, the name of a conversation is not the key to it, and events about one conversation are not sent to another. (A6, A30, A33, A39)

**Why this priority**: Visitor transcripts can hold whatever a stranger typed in confidence. Today any credential the chat accepts can read them.

**Independent Test**: Open a share conversation as a visitor. Then try to read it with another agent's service credential, with an embed token, and with only its visible id; and watch a second visitor's socket while the first conversation receives a file-change proposal.

**Acceptance Scenarios**:

1. **Given** a visitor's share conversation, **When** it is requested with another agent's service credential, an embed token, or any credential other than that visitor's own or a console session of somebody who manages the agent, **Then** it is refused.
2. **Given** the visible id of a visitor's conversation, as shown in the console, logs or an export, **When** somebody presents only that id, **Then** they can neither read nor continue the conversation.
3. **Given** a visitor who opened a share conversation before this change, **When** they return after the upgrade, **Then** they still have their conversation.
4. **Given** a file-change proposal made in one conversation, **When** it is accepted, refused or expires, **Then** only that conversation is told.
5. **Given** anybody who does not manage an agent, **When** they read the public list or status of agents, **Then** nothing tells them how many browsers are connected to it.

---

### User Story 7 - A credential works only for the party it was issued to (Priority: P2)

An agent's runtime acts for its own agent and nobody else's. A person's saved sign-in is theirs. The credential that drives the shared browser pool stays with the runtime, and a link to watch one browser session shows that session only. (A8, A10, A11, A23, A34)

**Why this priority**: These are credentials shared more widely than their purpose. Each needs a foothold first (a compromised runtime, an account), so they follow the stories about people's own doors.

**Independent Test**: With one agent's runtime credentials, call the service routes naming a second agent. As one person, write a tool server connection under another person's name. As a signed-in User, ask the tools for a browser session and inspect the answer. Open two browser sessions and follow the view link of the first.

**Acceptance Scenarios**:

1. **Given** an agent's runtime, **When** it calls a service route, **Then** the agent it acts for is taken from its own credential, and a request that names another agent is refused; the installation-wide key alone establishes neither an agent nor a person.
2. **Given** a person's own connection to a tool server, kept with an agent, **When** another person tries to write, replace or delete it through any secret route or tool, **Then** it is refused.
3. **Given** the shared lookup of saved sign-ins, **When** it picks one, **Then** it uses only a sign-in that is actually connected and belongs to an active operator account.
4. **Given** anybody other than the agent's runtime, **When** they ask for a browser session through a tool or a console route, **Then** the answer carries no credential for the browser pool.
5. **Given** two browser sessions in the pool, **When** a person opens the view link of one, **Then** they see and can control only that one.

---

### User Story 8 - The API calls only the addresses it is meant to call (Priority: P2)

When somebody gives Ranch an address to fetch, Ranch fetches a public web address over an encrypted connection and nothing else: not a file on its own disk, not its own network, not an unencrypted endpoint. Installing a template reads only the template's own archive. Certificate checking cannot be switched off from the console. (A15, A17, A24, A35, K6, K7)

**Why this priority**: An Admin can today make the API read a file of its own container or call its internal network. It needs the Admin role, hence P2.

**Independent Test**: Save and trigger each kind of outside address with a file address, an internal address, an unencrypted address and a public encrypted one; install a template whose manifest points outside its archive.

**Acceptance Scenarios**:

1. **Given** an outside address that is not an encrypted web address (a file address, another scheme, or plain unencrypted HTTP), **When** it is saved or about to be called, **Then** it is refused with a reason the person can read.
2. **Given** an outside address that resolves to the installation's own network, the local machine, or a cloud metadata address, redirects included, **When** it is about to be called, **Then** it is refused unless its host is an internal host the Owner has named.
3. **Given** a run from source on a developer's machine, **When** an outside address points at that machine over plain HTTP, **Then** it is allowed.
4. **Given** the sign-in endpoints a tool server announces (token, registration, revocation), **When** they are called, **Then** they pass the same check as the server's own address, and a failure shows the person no internal detail.
5. **Given** a template archive whose manifest names a path that is absolute or leaves the archive, links included, **When** it is installed, **Then** the installation is refused and nothing outside the archive is read.
6. **Given** any person in the console, **When** they look for a way to stop the API from checking the cluster's certificate, **Then** there is none; an installation with a private certificate authority supplies that authority instead, and the start-time switch that remains for local development is not honoured by a released build, which says so and keeps running.

---

### User Story 9 - Signing in, signing out and first setup mean what they say (Priority: P2)

Changing a password ends the sessions opened with the old one. Signing out in one tab signs out the console in every tab. A chat token for an embedded widget does not outlive a fixed limit. The first Owner is created once, by the person in front of the setup page. (A7, A27, A28, A29, A31)

**Why this priority**: These limit how long a stolen or forgotten session keeps working.

**Independent Test**: Sign in from two browsers, change the password in one, and use the other. Sign out in one of two tabs. Mint an embed token asking for the longest life. Send two first-setup requests at once, and one from a form on another site.

**Acceptance Scenarios**:

1. **Given** an account with sessions in several browsers, **When** its password is changed (by the person or by an operator), or the account is disabled or deleted, **Then** every session of that account ends, except the one in which the person changed their own password.
2. **Given** a console open in two tabs, **When** the person signs out in one, **Then** the other tab is signed out without a reload; this holds in both consoles.
3. **Given** a request to mint an embed token of any kind, **When** it asks for a longer life than the limit, **Then** it is never given one: a plain token gets the limit, and the administrator kind is refused as today.
4. **Given** an installation with no Owner, **When** two first-setup requests arrive together, **Then** exactly one Owner exists afterwards and the other request is told setup is finished.
5. **Given** a page on another site, **When** it submits a form to a public route that writes (first setup included), **Then** the request is refused.

---

### User Story 10 - Stored secrets are unreadable at rest and never echoed back (Priority: P2)

Somebody who obtains a copy of the database, or a backup of it, does not obtain the installation's model keys, tool server credentials, tokens, or anything that reveals a password. Secrets are not copied to places they do not belong, are not returned by a read, and the address they are sent to is the Owner's decision. (A16, A22, A25, K1, K2, K3)

**Why this priority**: A database copy is today a full set of working credentials for every model provider and tool server the installation uses.

**Independent Test**: Read the database directly after saving one secret of each kind and after signing in with an old account. Read a template that was installed with a credential in its manifest. Put a file on a secret-store path into a template and create an agent from it. As an Admin, try to change where the API sends agent manifests.

**Acceptance Scenarios**:

1. **Given** any stored secret, **When** the database is read directly, **Then** its value is not there in readable form; the installation itself still uses it as before.
2. **Given** an installation upgraded from before this change, **When** it starts for the first time with an encryption key set, **Then** no stored secret remains readable in the database, and nothing had to be re-entered.
3. **Given** an installation that has never had an encryption key, **When** a released build starts, **Then** it starts, keeps stored secrets as they were, and tells the Owner that they are not encrypted and which setting turns encryption on. **Given** an installation whose stored secrets are already encrypted, **When** it starts without its key, with a different key, or with a key printed in the repository, **Then** it stops and names the setting.
4. **Given** an account whose password was saved before this change, **When** the person signs in with it, **Then** they are signed in and the saved form is replaced by the stronger one; new and changed passwords are saved in the stronger form at once.
5. **Given** a template saved with a tool server credential inside its manifest, **When** anybody reads the template, **Then** the credential is not in the answer.
6. **Given** template files on a secret-store path, **When** they are written to the template, **Then** the write is refused; and when an agent is created from or resynchronised with a template, nothing is copied into the agent's secret stores.
7. **Given** a setting that decides where the API sends agent manifests, credentials or people (the workflow service's address, the public address of the API, and the like), **When** an Admin tries to change it, **Then** it is refused: these are the Owner's.
8. **Given** the places where a short fingerprint is used for change detection and not for protection, **When** a reader opens that code, **Then** it says so in its naming.

---

### User Story 11 - The browser extension sends only what the person meant to send (Priority: P3)

A person uses the extension to hand a site's sign-in to their agent. The extension never includes the person's own Ranch session in that hand-over, and it offers to connect only to a real Ranch console. (A12, A32)

**Why this priority**: It needs the person to use the extension on a particular kind of page; the damage, a Ranch session handed to an agent, is real but the path is narrow.

**Independent Test**: Use the extension on a page of the domain above the API's own, and on an unrelated page, and inspect what is sent and what is offered.

**Acceptance Scenarios**:

1. **Given** a tab on a domain that also covers the Ranch API's host, **When** the person sends that site's sign-in to an agent, **Then** no Ranch session cookie and no cookie of the API's host is counted or sent.
2. **Given** a tab that is not a console of the installation the extension is connected to, **When** the person opens the extension, **Then** it does not offer to save that page as a Ranch console.

---

### User Story 12 - Deleted knowledge is gone (Priority: P3)

When an operator deletes a source or a knowledge base, agents stop receiving its text. If the deletion could not be completed, the operator is told and the item stays visible so they can try again. (A36, A37, A38)

**Why this priority**: The text involved was put there by an operator in the first place; the harm is a deletion that silently did not happen.

**Independent Test**: Delete a source while it is still being indexed; delete a base during its move between search pools; delete a source while the search service is failing. Then search for its text.

**Acceptance Scenarios**:

1. **Given** a source that is still being indexed, **When** it is deleted, **Then** its text does not appear in the index afterwards.
2. **Given** a base that more than one search pool still answers for, **When** a source or the base is deleted, **Then** it is removed from each of them.
3. **Given** a deletion that the search index did not confirm, **When** the operator deletes, **Then** they are told it did not complete, and the item remains so it can be deleted again.

---

### Edge Cases

- An installation that today runs on the printed signing secret: after the upgrade it does not start until a private one is set, and every token signed with the old one is refused. The release notes say this before the upgrade, not after.
- The encryption key is lost or changed: stored secrets cannot be recovered. The installation refuses to start with a key that does not read them and says so; it never sends an unreadable value to a provider. Getting back in without the key means entering the secrets again, and the plan says how.
- A stored outside address that was valid before and is refused now (a tool server over plain HTTP inside the cluster): the Owner is told at start which ones, each can be allowed by naming its host as internal, and until then the API’s own calls to it are refused with that reason. What running agents were already handed is not taken away by the upgrade.
- A model that sends an extra argument out of habit: the call still succeeds without the extra argument.
- A person changes their own password: they stay signed in where they did it and are signed out everywhere else.
- A runtime of an earlier version that presents only the installation-wide key: the plan decides the order of the two releases so that a supported runtime is never locked out by an API upgrade; what is not allowed is a state in which the key alone still names any agent indefinitely.
- A promoted agent whose workspace holds files written by an Admin: the Owner sees that before confirming.
- A source deleted twice, or deleted while a previous deletion is still unconfirmed: the second request finishes the first.
- A share visitor whose browser kept only the old form of its conversation id.
- A limited Admin whose own lists change between opening a form and saving it: the ceiling is judged when the change is saved.
- A setup page opened by two people at the same moment.

## Requirements *(mandatory)*

### Functional Requirements

**Signing and tokens**

- **FR-001**: A released build MUST refuse to start when its signing secret is missing, empty, or equal to any value printed in the repository, and MUST name the setting. (A1)
- **FR-002**: Every place that issues or checks a token MUST take the signing secret from one shared rule, so that no door has a fallback of its own. (A1)
- **FR-003**: Every token check MUST accept only the installation's own signing method and refuse any other, "none" included. (K4)
- **FR-004**: Every deployment recipe in the repository MUST produce or require a private signing secret. (A1)

**Tool calls**

- **FR-005**: The tool dispatcher MUST pass a tool only the arguments it declares, checked against the tool's declared shape, before the tool runs. Undeclared arguments are dropped; a declared argument of the wrong shape refuses the call. (A2)
- **FR-006**: An automated check MUST cover every registered tool for FR-005, so that a new tool cannot be exempt. (A2)

**Served content**

- **FR-007**: Stored content MUST be served under its own type only when that type is on a list of types safe to display; anything else MUST be served as a download, with the browser told not to guess. (A3, A9)
- **FR-008**: A console preview of stored content MUST be isolated so that the content cannot run script with the console's standing. (A3)
- **FR-009**: The attachment route MUST serve only attachments created by an upload, with the type recorded at upload. (A9)

**The assistant**

- **FR-010**: Work done for the assistant MUST use the Owner-approved values of settings on every route that can reach it, decided by the agent the work is for, not by how the request arrived. (A4)
- **FR-011**: Promoting an agent to assistant MUST be an acceptance by the Owner of what the agent is built from, shown before the agent receives the Owner's standing; the same holds when the promotion is asked through the assistant's tools. (A5)
- **FR-012**: An agent's standing MUST be read from its current record on every call. A credential issued while it was the assistant MUST NOT keep that standing after demotion, replacement or deletion. (A13)
- **FR-013**: A knowledge search MUST return only passages from the bases the asking agent is attached to, on every search pool. (A14)
- **FR-014**: A template id MUST be a single plain name wherever one is accepted and wherever a storage location is built from it. (A18)

**The ceiling**

- **FR-015**: An API key MUST NOT reach more than the account that issued it, and the ability to issue keys whose tokens act as chat administrators MUST be the Owner's. (A19)
- **FR-016**: Turning self-registration on or off MUST be the Owner's, on every surface. (A20)
- **FR-017**: A limited Admin MUST NOT be able to leave another account unlimited or open to agents outside the Admin's ceiling; the check is on the resulting lists, not on the agents that exist at that moment. (A40)
- **FR-018**: A limited Admin's change to an account's assistant setting MUST be judged by the account's resulting state, the on/off switch and a reset included. (A41)
- **FR-019**: A person who manages an agent's files only by a granted ability MUST NOT be able to list or read other people's conversation transcripts in its workspace. (A21)
- **FR-020**: An account MUST NOT see, in any statistic, the name or spend of a deleted agent that was closed to it. (A26)

**Conversations**

- **FR-021**: A share visitor's conversation MUST be readable and writable only by that visitor and by a console session of a person who manages the agent. (A6)
- **FR-022**: What proves a share visitor MUST be distinct from the visible name of their conversation and MUST NOT be derivable from it; visitors from before the change keep their conversations. (A39)
- **FR-023**: The outcome of a file-change proposal MUST be delivered only to the conversation it was made in. (A33)
- **FR-024**: The number of browsers connected to an agent MUST be given only to people who manage that agent. (A30)

**Credentials**

- **FR-025**: A service request from a runtime MUST act for the agent its own credential names; the installation-wide key alone MUST NOT establish an agent or a person. (A8)
- **FR-026**: One rule about names that belong to a person MUST apply on every route and tool that writes agent secrets, so that a personal connection is written only by its person. (A23)
- **FR-027**: The shared lookup of saved sign-ins MUST use only connected sign-ins of active operator accounts. (A34)
- **FR-028**: The browser pool's connection credential MUST be returned to the agent's runtime only. (A11)
- **FR-029**: A browser session view link MUST show and control only the session it names. (A10)

**Outside addresses**

- **FR-030**: One shared check MUST decide whether an outside address may be saved or called: encrypted web addresses only, resolving to a public address, redirects re-checked; an internal host named by the Owner is the exception. It MUST apply to knowledge sources, sitemaps, tool servers and the sign-in endpoints they announce, peer agent cards, template repositories and skill sources. (A15, A24, A35, K7)
- **FR-031**: The list of internal hosts MUST be the Owner's to change, and MUST arrive holding the installation's own built-in services so that they keep working. (K7)
- **FR-032**: A run from source MAY call the developer's own machine over plain HTTP; a released build MUST NOT. (K7)
- **FR-033**: A failure to reach an outside address MUST NOT show an unauthenticated visitor the address's response or any internal detail. (A35)
- **FR-034**: Template installation MUST read only inside the unpacked archive: no absolute path, no parent path, no link that leaves it. (A17)
- **FR-035**: There MUST be no setting in the console that stops certificate checking; a private certificate authority is supplied instead, and a start-time switch kept for local development MUST NOT be honoured by a released build, which warns and names the certificate setting. (K6)

**Sessions and setup**

- **FR-036**: A password change, a disabling and a deletion of an account MUST end all of that account's sessions, except the session in which a person changed their own password. (A7)
- **FR-037**: Signing out in one tab MUST sign out the same console in the person's other tabs, in both consoles. (A31)
- **FR-038**: Every embed token MUST have a maximum life, whatever was asked for. (A29)
- **FR-039**: Creating the first Owner MUST be atomic: one Owner, whatever arrives at once. (A27)
- **FR-040**: Public routes that write MUST refuse a cross-site form submission. (A28)

**Stored secrets**

- **FR-041**: Every stored secret MUST be encrypted before it is written to the database (AES-256-GCM, a fresh nonce per value, the key version kept with the value) and decrypted only where it is handed to the runtime or the provider it is for. (K3)
- **FR-042**: The encryption key MUST come from the installation's private configuration. An installation that never had one MUST still start, keep its stored secrets as they are, and tell the Owner they are not encrypted. Once stored secrets are encrypted, a start without the key that reads them, or with a key printed in the repository, MUST be refused with the setting named. New installations made by the quick-install path MUST get a generated key. (K3)
- **FR-043**: Existing stored secrets MUST be encrypted by the upgrade itself, with no value re-entered, and the upgrade MUST be safe to run twice. (K3)
- **FR-044**: Passwords MUST be saved with argon2id. A password saved in the earlier form MUST keep working and MUST be re-saved in the new form at the next successful sign-in. (K2)
- **FR-045**: Reading a template MUST NOT return a credential saved in its manifest, on any route or tool. (A25)
- **FR-046**: Template files MUST NOT be written to secret-store paths, and creating or resynchronising an agent from a template MUST NOT copy anything into the agent's secret stores. (A22)
- **FR-047**: Settings that decide where the API sends manifests, credentials or people MUST be Owner-only. (A16)
- **FR-048**: Code that uses a weak digest as a fingerprint or checksum MUST say so in its naming. (K1)

**Extension**

- **FR-049**: The extension MUST drop cookies of the API's host and Ranch's own session cookies before counting or sending a site's sign-in. (A12)
- **FR-050**: The extension MUST offer to connect only on a console of the installation it derives from the API address. (A32)

**Knowledge deletion**

- **FR-051**: Deleting a source or a base MUST stop or outlast any indexing in progress, so that deleted text is not indexed afterwards. (A36)
- **FR-052**: A deletion MUST reach every search pool that still answers for the base. (A37)
- **FR-053**: A deletion the index did not confirm MUST be reported as failed, and the item MUST remain. (A38)

**Across all of the above**

- **FR-054**: Each rule MUST hold identically on the console routes and on the assistant's tools; where a console gains a control (the promotion acceptance, the internal host list), the assistant gets the matching tool or the spec of that story says why not.
- **FR-055**: Each refusal MUST say what was refused in words the person can act on, without revealing something they could not otherwise see.
- **FR-056**: Each finding MUST get at least one automated check that fails before its fix and passes after.
- **FR-057**: A change in a slice that exists in both consoles MUST be made, or shown unnecessary, in its twin.

### Key Entities

- **Signing secret**: the private value an installation signs its tokens with. Required by a released build.
- **Encryption key**: the private value stored secrets are encrypted with; carries a version so it can be replaced later.
- **Stored secret**: a credential kept in the database; after this feature, kept encrypted, with the key version.
- **Internal host list**: the Owner's list of hosts inside the installation that may be called despite the outside-address rule.
- **Session**: one sign-in of one account in one browser; ended by sign-out, by a password change, by disabling or deleting the account.
- **Share visitor conversation**: a conversation opened through a share link; has a visible name and a separate proof held by the visitor.
- **API key**: a long-lived credential issued by an operator; after this feature, carries its issuer's ceiling.
- **Template id**: the name a template's files are stored under; one plain name.
- **Agent standing**: what an agent's credential may do at most, read from the agent's current record.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All 41 confirmed findings and all five unmet rules are closed: 46 of 46 have an automated check that fails on the code before its fix and passes after.
- **SC-002**: An independent re-read of the 41 finding paths on the finished code finds none still open.
- **SC-003**: A released build without a private signing secret does not start, in 100% of attempts; every deployment recipe in the repository, followed as written, produces an installation that starts and has both a signing secret and an encryption key.
- **SC-004**: After the first start of an upgraded installation with an encryption key set, a direct read of the database finds zero stored secrets in readable form, and every person signs in with the password they already had.
- **SC-005**: Every flow that an acceptance scenario marks "as today" still works: no existing automated test is removed or weakened to make room for a fix.
- **SC-006**: Signing in still completes in under one second for the person.
- **SC-007**: An installation that already has a private signing secret upgrades and starts with no new setting. Turning encryption on takes one new setting, at a time the operator chooses; an installation that never set a signing secret needs that one first. Beyond these, an operator only names any internal hosts the start report lists.

## Assumptions

- **Scope.** The 41 confirmed findings and rules K1–K4, K6 and K7. Rule K5 does not apply (the product creates no key pairs). The 35 leads of the audit are out of scope: each waits for a fact from outside this repository. Where a fix here also closes a lead (a demoted assistant keeping its standing; a runtime registering as another agent), the plan says so and nothing more is done for it.
- **The agent runtime** lives in its own repository and belongs to the same team. FR-025 needs a change there; it is part of this work, and the plan sets the order of the two releases.
- **A released build that refuses to start** (FR-001) is a deliberate breaking change for one kind of installation only: one that never set a private signing secret and so runs on the printed one today. Every recipe that supplies its own signing secret is unaffected. It is announced in the release notes.
- **The encryption key is opt-in for existing installations** (FR-042), so that an upgrade, or a fork taking this change in, never stops on a setting it has not heard of. The API is replaced, not rolled, on restart, so a start that refused would be an outage. The cost is that an installation stays unencrypted until its operator sets the key; the Owner is told so at every start. Making the key mandatory is a later decision with its own release.
- **Secrets in an agent's workspace storage** are read by the runtime directly, so they are not encrypted by the application in this feature; they rely on the storage's own encryption. Only database-stored secrets fall under FR-041.
- **Credentials inside the workflow service's objects** (the second half of A16) are lead 3 of the audit and stay there. A16 is closed here by making the destination settings the Owner's.
- **Internal hosts** are named by the Owner. This keeps tool servers that run inside the installation working without opening the internal network to every address an Admin types.
- **No new screens** beyond what a rule needs: the promotion acceptance, the internal host list in settings, and the refusals. The admin console stays English-only; any text added to the app console goes through its translation source.
- **Sessions.** Ending all sessions on a password change is what gives an Owner the way to end a session elsewhere; a separate list of sessions is not part of this feature.
- **Share visitors from before the change** exchange their old id for a proof on their first return. That door stays open for 30 days after the release and then closes; the release note carries the date.
- **A browser session view** (FR-029) is met in this feature by letting one session hold the pool’s display at a time; a display per session is a redesign of the pool image and is a task of its own.
- **Self-registration** stays as it works today once the Owner has switched it on; this feature only moves the switch.
- **Deleted agents in statistics.** The minimum is FR-020. Whether an account that did reach the agent keeps seeing it after deletion is for the plan to settle with the simplest rule that satisfies FR-020.
- **Delivery.** The work lands as several pull requests, grouped by story, each carrying its fixes and their checks. This spec, the plan and the task list describe defects that are still open until the last of them merges, so they stay on the working branch and are pushed with the final pull request.
- **Existing rules stand.** An Admin with no access lists, the Owner, and a User on their own agent keep everything they can do today unless a requirement above says otherwise.
