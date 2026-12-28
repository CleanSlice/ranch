# Feature Specification: First impression — landing buttons, connection scheme, closing call to action, template catalogue, CLI banner

**Feature Branch**: `feat/RANCH-117-first-impression` (spec directory `052-first-impression`)

**Created**: 2026-12-28

**Status**: Draft

**Ticket**: [RANCH-117](https://tasks.dreamvention.com/dreamvention/browse/RANCH-117/) `[ADMIN][APP]`

**Input**: User description, translated from Russian: "I need to improve the UI/UX in some places of our project. 1. CLI: at start I want to see something like the reference, with our RANCH. 2. Swap the buttons on the landing and change the icons: they look bad now, and the icons should be simpler; the reference has beautiful button backgrounds. 3. Make a block like the reference that shows how Ranch and its agents work. 4. Improve the call to action at the end: add copying of the agent prompt, with a preview of the prompt on hover. Our 'Open console' button has a terrible hover effect and is white in some places and orange in others. 5. 'Built on': make every technology a link. 6. Our templates look terrible and almost nothing is known about them, while the reference has official ones available, with beautiful generated pictures; I want to be able to have the same. Do we have a free bucket for that?"

**References**: agentops.ai (hero buttons, "One SDK. Many integrations." scheme), mastra.ai (command line banner, closing call to action, template list and template page). They set the direction for structure and quality. Their logos, pictures, fonts, wording and colours are not copied.

## Background

Six places decide what a newcomer thinks of Ranch in the first minutes: the first screen of the landing, the explanation of what an agent is connected to, the last call to action, the row of technologies, the choice of a template, and the first run of the command line. What they show today:

- **Buttons.** "Open console" is white in the header and the hero and orange in the closing section, in four different sizes. Under the pointer an orange spot chases the cursor inside the button.
- **How it works.** The landing explains how an agent is deployed several times. Nothing shows what an agent is connected to: where people talk to it, what it uses, and what the owner sees.
- **Closing section.** It has no install prompt. A signed-in visitor gets two buttons that lead to the same page.
- **"Built on".** Five technology names scroll past, and none of them is a link.
- **Templates.** A card shows a name, one short line, the size of the pod and three zeroes: "no skills, no tool servers, no knowledge bases". A new installation has no template an ordinary agent can be made from, and the page called Templates is always empty.
- **Command line.** It starts with plain text, and the local start does not say which version of Ranch is running.

**The question about a bucket.** Yes, there is one, and it costs nothing extra: an installation keeps the files of its agents and templates in its own private storage, once that storage is set up, and small pictures add next to nothing to it. Pictures that operators upload for their templates go there (FR-025). A template without an uploaded picture gets a drawn one and needs no storage.

## Scope

**In scope:**

- The landing's hero, closing section and "Built on" row, one new section with the connection scheme, and the look of the main and second actions on the landing and in its header (FR-002).
- Template cards and template details wherever a person chooses or manages templates, in both consoles.
- A catalogue of official templates with a page for each. An official template is a template of the installation that its operators offer to Users.
- The first four official templates of the public site: three new ones and its present template Default (FR-029).
- The banner of the command line.
- The way into the console for a signed-in person: the logo, "Open console" and the "Agents" link open it without a jump (FR-044, FR-045).
- English and Russian text for everything a person sees in the app; English only in the operator's console and the command line.

**Out of scope:**

- Partner or community templates, ratings of templates, and submitting a template to the catalogue.
- Generating pictures inside the product with an image model.
- Demo videos on template pages, and a start command for one particular template.
- A set of templates delivered with every new installation. A new installation starts with an empty catalogue, and its operators fill it.
- Pictures inside exported template files.
- Turning the command line into a full-screen program with keyboard shortcuts.
- The deployment story already told by "How it works", "Platform" and "Infrastructure": those sections keep their content.
- Buttons inside the signed-in consoles, and the sign-in and registration forms.

**Replaces earlier decisions:**

- `specs/032-landing-live` FR-003 (a warm spot that follows the pointer inside buttons) is withdrawn by FR-005.
- `specs/026-app-console-redesign` FR-028 (a light that runs along the rim of the main button) is withdrawn by FR-005.
- `specs/026-app-console-redesign` FR-005 (the order of the landing's sections): the connection scheme is added after "How it works". The header gets no new link for it.
- `specs/049-user-create-agent`, story 1: the template card now leads with what the template does. The size of the pod and the counts move to the details (FR-018, FR-019).
- `specs/026-app-console-redesign`, the technology row: names stay monochrome and gain links (FR-016).

## Clarifications

### Session 2026-12-28

- Q: May operators upload a picture of their own for a template? → A: Yes. A template without one gets a drawn picture.
- Q: Which templates are official? → A: Those that operators offer to Users. There is no separate set delivered with Ranch.
- Q: Who sees the catalogue? → A: Everyone, unregistered visitors included. Narrowed while writing: on an installation with closed registration only signed-in people, because there a visitor cannot become a User by themselves.
- Q: Which official templates come first? → A: Three, made through the operator's console: answers from documents, website support, web research.
- Q: The public site already has a general template, Default, closed to Users. Does it become official? → A: Yes, together with the three new ones and with proper texts, not earlier.
- Q: May the marks of Claude Code, Codex and Cursor be shown on the button? → A: Yes.
- Q: Is the look of the drawn pictures right (one colour pair and line icon per use case, light and pattern different for every template)? → A: Yes, approved on an example.

### Changes made while planning, 2026-12-28

The research for the plan found requirements that could not hold as written or left a case open. Reasons are in [research.md](./research.md).

- FR-041: the menu button replaces the header's row of links up to 1280 px, because at 1024 px the row does not fit already today.
- Story 4, FR-011: the text link stands under the button, not beside it, so that a changed word cannot move the button.
- FR-012: the published number of copied prompts drops at this release, and the release notes say so.
- FR-013: "limits" are request limits; other systems reach an agent over HTTP.
- FR-016: the row repeats its names to look endless; the repeats open the site by mouse and do not exist for the keyboard or a screen reader.
- FR-018: the operator's list card follows the same rule; the table and the template's own page keep the figures.
- FR-020, FR-025: while a template is being created its picture is a preview, and a picture can be uploaded once the template exists.
- FR-025: a limit of 4096 pixels a side; what happens to moving pictures and to colour profiles.
- FR-031: how a signed-in person's address of a picture behaves; the list of public agents stops naming their templates.
- Story 3 scenario 5, FR-033: three reasons instead of four, because "taken back" and "deleted" may not be told apart.
- FR-032: the consequence is visible before the choice is made, because one of the places saves on the click.
- FR-044, FR-045: what happens when the list of agents cannot be read; the catalogue has the landing's header.
- Story 2 scenario 2: limited to cards and to the details a person reads while choosing, as FR-018 already said; the operator's page of a template keeps its hints.
- FR-029: the first templates are offered to Users before the catalogue is released, not after, and Default is one of them.
- FR-033: a limit of no agents counts as a reached limit, and the reason is given also where the form is not shown.
- FR-036: the picture in the install guide is part of the requirement.
- FR-037, FR-039: the banner comes before the message about PATH, and that message stops repeating.

## User Scenarios & Testing *(mandatory)*

Every story can be built, checked and released without the others, except that Story 3 shows its templates on the card of Story 2.

### User Story 1 - The first screen has one clear order and one button style (Priority: P1)

A visitor opens the landing. Under the headline comes the install prompt with its copy control, and under it two buttons side by side. A guest sees "Star on GitHub" (filled) and the account button (dark); a signed-in visitor sees "Open console" (filled) and "Star on GitHub" (dark). The buttons look like a pair: one filled with the brand's orange, one dark, both with a finely grained surface, a light upper rim and a soft glow in their own colour. Each has at most one simple icon. Under the pointer a button gets slightly lighter and stays where it is; pressed, it sinks a little. The same two looks are used for every main and second action of the landing.

**Why this priority**: Everyone who comes to Ranch sees this first, and the owner named the inconsistent button as a defect. It is also the smallest of the six changes.

**Independent Test**: Open the landing signed out and signed in, in both languages, at 390 and 1440 px. Compare the order in the hero, then compare the main and second actions of the page and the header side by side at rest, under the pointer, on keyboard focus and pressed.

**Acceptance Scenarios**:

1. **Given** any visitor, **When** the hero is displayed, **Then** the install prompt stands above the two buttons, and the demo panel stays below them.
2. **Given** a signed-in visitor, **When** they compare "Open console" in the header, the mobile menu and the hero, **Then** its fill, text colour, icon and hover are the same everywhere.
3. **Given** a button of the landing, **When** the pointer moves across it, **Then** its fill gets lighter, nothing inside it follows the pointer, and neither the button nor its neighbours move.
4. **Given** the button that leads to the repository, **When** it is displayed, **Then** it has the GitHub mark as its only icon and the number of stars as plain text, with no second badge inside the button.
5. **Given** a signed-in visitor, **When** the page finishes loading and the buttons for guests are replaced by the buttons for signed-in people, **Then** the content below them does not move.
6. **Given** an installation where registration is closed, **When** a guest presses the account button in the hero, **Then** they come to the sign-in page, and the words on the button said so before they pressed it.

---

### User Story 2 - A person choosing a template understands what they will get (Priority: P1)

A person creates an agent and comes to the choice of a template. Each card has a picture, the name, one sentence about what the agent does, and what it is for. Opening the details of a template shows a longer description, what is inside, what must be prepared before it works, and examples of what to ask. The size of the pod is in the details, not on the card. A template whose author filled in nothing but a name still gets a proper card, with a picture drawn for it.

**Why this priority**: The template decides everything about the new agent, and today a person chooses it blind. It helps every installation at once, including those with templates of their own.

**Independent Test**: On an installation with three templates, one filled in completely, one with a name and one line, and one with a name only, open the choice of a template as a User and as an administrator. All three cards are understandable and none shows a row of zeroes.

**Acceptance Scenarios**:

1. **Given** a template with every text filled in, **When** a person sees its card, **Then** the card shows the picture, the name, the one-sentence description and the use case, and does not show processor or memory figures.
2. **Given** a template without skills, tool servers or knowledge bases, **When** its card is shown anywhere, or its details are shown to a person choosing a template, **Then** nothing says "no skills", "no tool servers" or "no knowledge bases". The page where an operator manages the template keeps its hints on where to add them (FR-018).
3. **Given** a template made before this change, **When** its card is shown, **Then** it has a drawn picture, and that picture is the same every time and in both consoles.
4. **Given** a card, **When** a person opens the details, **Then** they can read the full description, what is inside, what is needed and the example questions, and can choose the template from there or go back without losing what they had filled in.
5. **Given** an administrator editing a template, **When** they fill in the use case, the longer description and what is needed, **Then** people who are offered the template see these texts.
6. **Given** an administrator's list of templates and the operator's form for a new agent, **When** templates are shown there, **Then** they use the same picture and the same description as the app.
7. **Given** a template with all new fields filled in, **When** it is duplicated, or exported and imported into another installation, **Then** the result has the same texts and example questions; **and When** a file exported before this change is imported, **Then** it is accepted with these fields empty.
8. **Given** a person who may change a template, **When** they ask the Ranch assistant to change its use case, **Then** the card shows the new value; a person without that right is refused.
9. **Given** a person who may change a template, **When** they upload a picture for it, **Then** the picture replaces the drawn one on every card and page; **and When** they remove it, **Then** the drawn one is back.
10. **Given** a file that is not a picture of an allowed kind or is too large, **When** it is uploaded, **Then** it is refused with the reason and the present picture stays.
11. **Given** a share page or the public card of an agent, **When** an outsider opens it, **Then** neither the longer description nor the list of needs is on it.

---

### User Story 3 - Official templates form a catalogue open to everyone (Priority: P2)

An operator makes a template and offers it to Users. From that moment it is official: it appears in the catalogue with its picture, name, one line, use case and an "Official" mark. A visitor who has not signed in opens the catalogue from the landing, narrows it by use case or finds a template by a word, and opens its page. The page says what the agent does, what it needs and what to ask it. The main action is to create an agent from it. A guest signs up on the way and comes back with this template already chosen.

**Why this priority**: It shows a newcomer what can be done with Ranch before they sign up, and it gives operators one place to present their work. It comes after Story 2 because it shows the same cards.

**Independent Test**: On an installation with open registration where a new User may own at least one agent: as an operator, offer one of two templates to Users. Open the catalogue in a private window without signing in: exactly one template is there. Open its page, sign up from it, and create an agent without choosing the template again.

**Acceptance Scenarios**:

1. **Given** an installation where anyone may register, **When** a guest opens the catalogue, **Then** they see every template offered to Users and no other.
2. **Given** an installation where registration is closed, **When** a guest opens the catalogue or the page of a template, **Then** they are asked to sign in and learn nothing about the templates.
3. **Given** an operator changes who sees a template, **When** a guest loads the catalogue again, **Then** a template newly offered to Users is there, and one no longer offered is gone. The address of its page and of its picture answers as one that never existed, with a way to the catalogue.
4. **Given** the catalogue, **When** a person picks a use case or types a word, **Then** only matching templates remain, and an empty result says so and offers to clear the filter.
5. **Given** a guest on the page of a template, **When** they press the main action and sign up or sign in, **Then** they come to the creation of an agent with this template already chosen; **and if** they may not create an agent from it (their limit is reached, the template is not available for their account, or it is no longer offered), **Then** they read which of these three is the reason, no other template is chosen for them, and a link leads back to the catalogue.
6. **Given** a signed-in person who may create an agent from this template, **When** they press the main action, **Then** they come to the same place directly.
7. **Given** a signed-in person who may not create an agent now (no agents allowed, the limit reached, or this template taken away from them), **When** they open the page, **Then** they read the reason and see no button that would fail.
8. **Given** a template that needs a key or a tool server, **When** its page is shown, **Then** this is listed before the main action.
9. **Given** no template is offered to Users, **When** a person who may open the catalogue opens it, **Then** they read that there are no official templates yet, and an operator also gets a way to create one. Where registration is closed, a guest is asked to sign in, as in scenario 2, whether or not templates exist.
10. **Given** open registration on an installation where new Users may own no agents, as every installation starts, **When** a guest opens the page of a template, **Then** the page says that an administrator has to allow creating agents, and no button promises an agent.

---

### User Story 4 - The last section hands over the install prompt (Priority: P2)

A visitor has scrolled to the end of the landing. The main button says "Copy agent prompt" and carries the marks of Claude Code, Codex and Cursor. Resting the pointer on it, or reaching it with the keyboard, opens a small panel with the beginning of the prompt and a line on where to paste it. One click copies the whole prompt and the button says so. Under it is one quiet text link: to the console for signed-in people, to registration or sign-in for guests.

**Why this priority**: This visitor has read the page and is ready to act. Today they have to scroll back to the top to find the prompt.

**Independent Test**: Go to the end of the landing with a mouse, with the keyboard only, and on a phone. In each case copy the prompt and compare it with the one copied in the hero.

**Acceptance Scenarios**:

1. **Given** a visitor with a mouse, **When** the pointer rests on the button, **Then** a panel with the beginning of the prompt opens next to it, stays open while the pointer is inside it, and closes when the pointer leaves.
2. **Given** a visitor using the keyboard, **When** the button gets focus, **Then** the same panel opens, **and When** Escape is pressed, **Then** it closes and focus stays on the button.
3. **Given** any visitor, **When** they press the button, **Then** the whole prompt is copied, the button confirms it without changing its width, and a screen reader announces it.
4. **Given** a visitor on a touch screen, **When** they reach the section, **Then** a line next to the button says what will be copied and where to paste it, and one tap copies.
5. **Given** the browser refuses access to the clipboard, **When** the button is pressed, **Then** the visitor is not told that the prompt was copied, and gets the whole text in a form they can select.
6. **Given** the panel is open at any supported width, **When** the visitor looks at it, **Then** it is not cut off by the section and does not cover the button.

---

### User Story 5 - A visitor sees what an agent is connected to (Priority: P2)

After "How it works" the visitor sees a scheme. In the centre is a raised tile with the Ranch mark and several agents on it. On one side, as raised cards, are the places people and other systems reach an agent from. On the other side is what an agent works with. Below, as three round icons with captions, is what the owner gets. Thin lines join them, and short pulses of light run along the lines.

**Why this priority**: It answers a question the landing leaves open today. The page works without it, so it follows the changes to things that already exist.

**Independent Test**: Show the section to a person who has not seen Ranch and ask where one can talk to an agent and what it can use. Then compare every name in the scheme with the product's documentation.

**Acceptance Scenarios**:

1. **Given** a wide screen, **When** the section is displayed, **Then** the centre, both sides and the three owner's benefits are visible together and joined by lines.
2. **Given** a phone, **When** the section is displayed, **Then** the same groups stand one under another with text of normal size, and the page does not scroll sideways.
3. **Given** a visitor who asked their system for less motion, **When** the section is displayed, **Then** the lines are visible and nothing moves.
4. **Given** the section is on screen, **When** the visitor presses its small pause control, by mouse, touch or keyboard, **Then** the pulses stop until it is pressed again.
5. **Given** a screen reader, **When** it reads the section, **Then** each group and each name in it is read as text, once.

---

### User Story 6 - Starting the command line looks like starting a product (Priority: P3)

A developer types `ranch` or starts Ranch locally. The terminal shows the word RANCH in large block letters in the brand's colours. Under it are the version of the command line, the version of Ranch, the project folder and, at a local start, the addresses that this start will open, and a last line with the most useful commands.

**Why this priority**: It is seen by fewer people than the landing and changes no function.

**Independent Test**: Run `ranch` and the local start in a wide terminal, in a narrow one, with colours switched off, with the output sent to a file, and in a build server.

**Acceptance Scenarios**:

1. **Given** an interactive terminal of normal width, **When** a developer runs `ranch` without a command or starts Ranch locally, **Then** the banner comes first and shows only facts that are true on this machine.
2. **Given** the output goes to a file, another program or a build server, **When** any command runs, **Then** the output is the same as before this change.
3. **Given** any other command, including the one that prints the version, **When** it runs, **Then** there is no banner.
4. **Given** a terminal too narrow for the large letters, **When** the banner is due, **Then** a one-line form with the name and the version appears and nothing wraps.
5. **Given** colours are switched off by the user, **When** the banner is shown, **Then** it has no colour.
6. **Given** no project folder is known yet, **When** the banner is shown, **Then** the lines that depend on it are left out, not filled with a guess.
7. **Given** the developer agrees to update Ranch during the start, **When** the update ends, **Then** the new version is printed on a line of its own.

---

### User Story 7 - Every technology in "Built on" is one click away (Priority: P3)

A visitor sees a technology name in the "Built on" row, clicks it, and the project's official site opens in a new tab.

**Why this priority**: It is the smallest change and helps a few curious visitors.

**Independent Test**: Go through the row with the mouse and with the keyboard and open every link.

**Acceptance Scenarios**:

1. **Given** the row, **When** a visitor clicks a name, **Then** the official site of that technology opens in a new tab.
2. **Given** the row is moving, **When** the pointer is over it or a link in it has keyboard focus, **Then** it stands still.
3. **Given** the keyboard or a screen reader, **When** a visitor goes through the row, **Then** each technology is met exactly once.
4. **Given** a visitor who asked their system for less motion, at 390 or 1440 px, **When** the row is displayed, **Then** all five names are visible at once and each opens its site.

---

### User Story 8 - The way into the console does not jump (Priority: P2)

A signed-in person clicks the logo, the "Agents" link or "Open console". The page of their agent opens at once. Today another page in a different layout flashes in between: for a moment the header moves 80 px to the side and back, the footer appears and disappears, and the whole page seems to jerk.

**Why this priority**: Everyone who uses the console meets it many times a day, and it makes the product look unfinished right after the first screen promised care. The owner named it as a defect.

**Independent Test**: Sign in as a person with at least one agent. From an agent's page, the profile and the landing, open the console by the logo, the "Agents" link and "Open console", and record the position of the header's logo and the presence of the footer in every frame.

**Acceptance Scenarios**:

1. **Given** a signed-in person on the page of their agent, **When** they click the logo, **Then** nothing on the page moves, appears or disappears. If they had the agent's history open, its chat takes the history's place, as today.
2. **Given** a signed-in person on another page of the console, **When** they click the logo or "Agents", **Then** the next thing they see is the page of their agent, with the logo and the links of the header where they were.
3. **Given** a signed-in visitor of the landing, **When** they press "Open console", **Then** the landing is followed by the page of their agent and by no page in between.
4. **Given** a signed-in person without agents, **When** they click the logo, **Then** they see the page that says so, as today.

---

### Edge Cases

- **The Ranch assistant's own template.** It is not a choice for a new agent in either console and never appears in the catalogue, whatever its audience is. An installation that has only this template is treated as having none. An ordinary template that the assistant happens to be made from follows the general rule.
- **Installation without file storage.** Uploading a picture is not offered, and the page says that storage must be set up first. Drawn pictures work as usual.
- **Closed network.** The catalogue, the cards and the pictures make no request to an outside address.
- **Private installation.** Where registration is closed, nothing about templates is open to guests. The Owner, when opening registration, is told that the templates offered to Users become visible to everyone.
- **A person with exceptions.** A template added for one User only is not official and is not in the catalogue. A template taken away from one User stays in the catalogue, and Story 3, scenario 7 applies to them.
- **Upgrade of an existing installation.** No template changes its name, description, audience or content. Agents made from templates are not affected. Templates already offered to Users become visible to guests only where anyone may register. Their authors wrote for signed-in people, so the release notes and the operator's list of templates say which templates guests now see.
- **Very long texts in a template.** The card keeps its height; the whole text is in the details.
- **Languages of a template.** Its texts are shown as the operator wrote them, in both languages of the app. Everything around them follows the language of the app.
- **Picture fails to load.** The card shows the drawn picture and stays usable.
- **Buttons over a bright background.** The light beam of the hero passes behind the buttons; the text of both stays readable.
- **Other floating elements.** The prompt panel does not end up under the demo chat, the cookie notice or the video player.
- **Slow connection on the way into the console.** While the list of agents is loading, the previous page or one calm loading state in the final layout is shown, never the layout of another page. When the address is opened directly there is no previous page, and the screen stays plain dark until the list answers.
- **The list of agents cannot be read.** The page says so and offers to try again. It does not say that the person has no agents.
- **Another person signs in on the same open page.** The console loads anew, and nothing of the previous person stays on the screen.
- **Russian labels.** They are longer than English ones and do not wrap or overflow buttons, cards or the scheme.

## Requirements *(mandatory)*

### Functional Requirements

**Buttons and hero (Story 1)**

- **FR-001**: The landing's hero MUST show the install prompt above its two buttons, for guests and for signed-in visitors.
- **FR-002**: The main and second actions of the landing, its header, its mobile menu and the install guide page MUST use exactly two looks: a filled one in the brand's orange with dark text for the main action, and a dark one for the second action. Both MUST have a finely grained surface, a light upper rim and a glow in their own colour, and MUST look the same to guests and to signed-in visitors. Small controls are not actions in this sense and keep a quiet look without a fill: the copy control and the switches of the prompt bar, sign in, sign out, language and menu in the header, and the controls of the demo chat, the embed form and the video.
- **FR-003**: "Open console", wherever it is a button, MUST have the filled look, the same label and the same icon. Actions come in at most two sizes: one for the header and one for the page.
- **FR-004**: No section, and not the header, may show more than one filled button at a time. The copy control inside the hero's prompt bar, which is orange today, MUST become a quiet one.
- **FR-005**: Under the pointer a button MUST only change its brightness; when pressed it MUST visibly sink. Nothing inside a button may follow the pointer, and at rest a button MUST NOT move or shimmer. Keyboard focus MUST be clearly visible on both looks.
- **FR-006**: Today's icons in the buttons MUST be replaced by simpler ones: the GitHub mark on every repository button instead of the star, one thin arrow no taller than the letters on "Open console" and on the account button. A button MUST have no other icon and no badge inside it. The three marks of the closing section's button (FR-008) are the only exception.
- **FR-007**: The account button of the hero MUST lead to registration when registration is open and to sign-in when it is closed, and its words MUST say which of the two opens. When the answer arrives after the page is shown, the change MUST NOT move the buttons or the content below. Until the answer arrives, and when it does not, the button leads to sign-in, which exists on every installation. The same rule applies to the link of the closing section (FR-011).

**Closing section (Story 4)**

- **FR-008**: The closing section MUST have one filled button, "Copy agent prompt", with the marks of Claude Code, Codex and Cursor in one colour.
- **FR-009**: The copied text MUST be the same prompt as in the hero and in the install guide, in the language of the page.
- **FR-010**: The button MUST offer a preview of the prompt under the pointer and on keyboard focus, as described in Story 4. On touch screens a visible line MUST replace the preview.
- **FR-011**: The only other action of the section MUST be one text link under the button: the console for signed-in visitors, registration or sign-in for guests. The "Browse agents" button is removed. The section keeps its headline and one-sentence text. Its background becomes calm, one grainy glow in the brand's orange, in place of the falling meteors and the large faded mark, so that the open panel is easy to read.
- **FR-012**: Each recorded copy of the prompt MUST say where it was made: the hero, the closing section or the install guide. A copied shell command MUST NOT be recorded as a copied prompt. The Growth page of the operator's console keeps its one total in this version. The total drops at this release, because copied shell commands were part of it, and the release notes and the page's documentation say so.

**Connection scheme (Story 5)**

- **FR-013**: The landing MUST have a section after "How it works" that shows how Ranch and its agents work. In the centre is a raised tile with the Ranch mark and several agents, with a line saying that each agent runs separately on the owner's own servers. Around it are three groups, each item with a simple icon and a name:
  - ways to reach an agent: the console chat, the website widget, a share link, Telegram, other agents and systems;
  - what an agent works with: a language model (naming the providers an operator can choose), knowledge bases, skills, tool servers;
  - what the owner gets: logs, usage and cost, request limits.
- **FR-014**: The scheme MUST name only what the current version of Ranch can do. It MUST NOT present Slack as a place to talk to an agent, and MUST NOT name model providers that an operator cannot choose in the console.
- **FR-015**: The pulses MUST run while the section is on screen and MUST NOT run when it is off screen, when the tab is hidden, or when less motion is requested. The section MUST have one small control that pauses and resumes them.

**"Built on" (Story 7)**

- **FR-016**: Each of the five technologies in the row (Kubernetes, Argo Workflows, Docker, Socket.IO, Bridle) MUST link to its official site in a new tab, be reachable by keyboard exactly once, and stand still while it is pointed at or focused. Repeated names that make the row look endless open the same sites by mouse and MUST NOT be met by the keyboard or a screen reader. When less motion is requested, the row MUST NOT move and MUST show all five names at once, on several lines if needed.

**Template cards and details (Story 2)**

- **FR-017**: A template MUST be able to hold, besides its name and short description: a use case from the fixed list under Key Entities, a longer description, and what is needed before it works. All three are optional. Its example questions, which exist today, are shown in the details.
- **FR-018**: A template's card MUST show a picture and the name, and the short description and the use case when they are filled in. What is not filled in is left out without a placeholder. The card MUST NOT show processor or memory figures or counts equal to zero. This includes the cards of the operator's list; its table view and the template's own page keep these figures, and that page keeps its hints on where to add skills and tool servers.
- **FR-019**: A template's details MUST show the longer description, what is needed, the example questions, what is inside, and the size of the pod. What is inside is shown as counts, as today; the names of an installation's knowledge bases, skills and tool servers MUST NOT become visible to people who could not see them before.
- **FR-020**: Every template MUST have a picture without anyone adding one: a picture drawn from the template's use case and identity in the brand's style, used until someone uploads another. It MUST be the same on every visit and readable on the app's dark background and the operator console's light one. While a template is being created, the form shows a preview with the right icon and colours; the final light and pattern appear once the template exists.
- **FR-021**: The card and the details MUST be used where a person chooses a template for a new agent: the app's New agent page and both New agent forms of the operator's console. The operator's list of templates MUST show the picture and the short description. Other lists that only name templates stay as they are.
- **FR-022**: Whoever may change a template today MUST be able to fill in and change the new fields in the operator's console, and the Ranch assistant MUST be able to do the same in chat for that person.
- **FR-023**: The longer description and the list of needs MUST NOT appear in places that show a template's short description to outsiders today, such as share pages and the public card of an agent.
- **FR-024**: Copying, exporting and importing a template MUST keep the use case, the longer description, the list of needs and the example questions, with the values the template has at that moment. A template file made before this change MUST still be accepted.
- **FR-025**: Whoever may change a template MUST be able to upload a picture for it, replace it and remove it. PNG, JPEG and WebP up to 1 MB are accepted; the content is checked, not only the name of the file, and hidden data inside it (place, device, author) is removed before it is stored. The form shows how the picture will look on a card before it is saved. The picture MUST survive any change to the template's files, MUST be kept when the template is duplicated, MUST be deleted together with the template, and MUST NOT be passed to agents. A picture may be at most 4096 pixels on a side. A moving WebP is refused, and a moving PNG keeps its first image. The colour profile is removed with the hidden data, and a photo keeps the way up it was taken. A picture can be uploaded once the template exists; the form for a new template says so.

**Official catalogue (Story 3)**

- **FR-026**: The app MUST have a catalogue of official templates at the address of today's Templates page, which is always empty, with a picture, name, one-line description, use case and an "Official" mark for each, a filter by use case and a search by word.
- **FR-027**: The catalogue and the page of each template MUST be open to everyone, guests included, when anyone may register on the installation, and only to signed-in people when registration is closed.
- **FR-028**: Every official template MUST have its own page. It opens with the picture in a large size, the name, the one-line description, the "Official" mark, the use case and a way back to all templates. Below are what the agent does, what it needs, examples to ask and what is inside as counts. The page has one main action, as described in Story 3.
- **FR-029**: The public site MUST start with four official templates. Three are new, made through the operator's console like any other: an assistant that answers from documents, a support assistant for a website, and an assistant that researches a question on the web. The fourth is its present template Default, a blank assistant that a person shapes themselves; its texts are filled in first. All four are offered to Users before the catalogue is released there, so that nobody meets it empty.
- **FR-030**: A template MUST be official exactly while its operators offer it to Users. The one exception is the Ranch assistant's own template: it is never official, whatever its audience is, MUST NOT be a choice for a new agent in either console (today it is one for operators), and MUST NOT be shown to guests. The mark MUST appear on official templates in the catalogue, in the app's New agent page and in the operator's console.
- **FR-031**: A guest MUST receive nothing about a template beyond its picture, name, texts, use case, example questions, counts and pod size, and only while the template is in the catalogue open to them. In particular a guest MUST NOT receive who made it, its model, its container image, its files, the names of its skills, tool servers and knowledge bases, or any sign that other templates exist. The address of a template or of a picture that is not in the open catalogue (never offered, taken back or deleted) MUST answer exactly as an address that never existed. The list of public agents that the landing reads MUST NOT name their templates to a guest. An address of a picture given to a signed-in person may work for whoever holds it for up to two hours, because a browser cannot prove who is asking for a picture; it MUST stop at once when the picture is replaced or removed or the template is deleted. Whether a new User may own an agent is a fact about the installation, and a guest may learn it.
- **FR-032**: Wherever an operator chooses who sees a template (creating, installing or changing it, in the console or through the Ranch assistant), the choice "Users" MUST say before it is made whether guests will see the template too, according to the present state of registration. The Ranch assistant MUST ask for confirmation when a template becomes visible to Users. Wherever the Owner opens registration, in the console or through the assistant, the same consequence MUST be stated.
- **FR-033**: The way from a template's page through sign-up or sign-in to the creation of an agent MUST keep the chosen template. When that template cannot be used, the person MUST be told which of three reasons it is, instead of meeting an empty choice: their limit is reached (a limit of no agents at all included), the template is not available for their account, or it is no longer offered. The reason and the way back to the catalogue are given also where the form itself is not shown, because the person may create nothing now. A template that was taken back and one that was deleted MUST read the same.
- **FR-034**: Each of the first four templates MUST work as described on its page for an agent that a User makes on the public site. What a User cannot set up today (a knowledge base, a key, a tool server, permission for a website to show the agent) MUST either be set up on the template by its operator or be named on the page as something an administrator does. The templates MUST contain no name of a real client, partner or product made for one.
- **FR-035**: The landing and the footers MUST lead to the catalogue. When the catalogue is open to everyone, search engines MUST be able to read it and the pages of its templates under the same conditions as the landing. A template that is taken back leaves the site map, and while registration is closed no page of the catalogue is in it. Visitor statistics MAY count a visit to "a template page" but MUST NOT receive a template's name, its address, its page title or the words typed in the search.
- **FR-036**: The install guide and the project's documentation MUST describe the first template the way a new installation really behaves: it has to be made first. The guide's picture of the form for a new agent shows the form as it is now.

**Command line (Story 6)**

- **FR-037**: The command line MUST show the banner when it is started without a command and at the beginning of `ranch dev` and `ranch up`, only in an interactive terminal, and in no other case. Nothing is printed above it: the message about PATH that some first starts show comes after it.
- **FR-038**: The banner MUST contain the name RANCH in large letters, the version of the command line, and, when known, the version of Ranch and the project folder. At a local start it lists the addresses that this start will open, and only those. One line with the most useful commands follows. The version of the command line is shown once, so the header of the command list under the banner leaves it out. The banner MUST NOT contain a user name; the home part of a path is shortened.
- **FR-039**: The banner MUST NOT wait for the network or for another program, and MUST NOT change the list of commands or the exit result of any command. Outside an interactive terminal the output of every command MUST stay as it was, with one exception: the message about PATH, which on macOS and Linux repeats at every start today, appears once.

**Way into the console (Story 8)**

- **FR-044**: For a signed-in person who has an agent, the logo, the "Agents" link and "Open console" MUST lead straight to the page of the agent. No page or layout may be painted between the page they leave and the page they come to. When the list of their agents cannot be read, they come to the page that says so.
- **FR-045**: The logo and the links of the console's header MUST stand in the same place on every page of the console at the same window width, whether or not the page has a scrollbar. The catalogue and the page of a template are public pages with the landing's header and are not meant here.

**Across all parts**

- **FR-040**: Every new text in the app MUST exist in English and Russian.
- **FR-041**: Nothing on the landing or in the catalogue may cause sideways scrolling, cut-off text or overlapping at 1440, 1024, 768 and 390 px in either language. The header shows its row of links from 1280 px and the menu button below that.
- **FR-042**: Text on both button looks, on template cards and in the scheme MUST have a contrast of at least 4.5 to 1 against what is behind it, including the grain and the glow.
- **FR-043**: Pictures added to the project MUST be allowed for redistribution in an open-source repository.

### Key Entities

- **Template**: what an agent is made from. Gains a use case, a longer description and a list of what is needed. May have an uploaded picture. Keeps its audience rules, versions and links to skills, tool servers and knowledge bases.
- **Official template**: a template that its operators offer to Users. Not a separate kind of record: it becomes official and stops being official together with that choice.
- **Use case**: one value from this fixed list: Support, Research, Documents, Data, Marketing, Development, General. Used by the card, the filter and the drawn picture. A template without one shows no use case and gets the General picture; in the catalogue it is found under General.
- **Template picture**: uploaded by an operator, or drawn when there is none. Belongs to the template's presentation and is not part of the files an agent receives.
- **Install prompt**: one text used by the hero, the closing section and the install guide.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Across the landing and its header, for guests and signed-in visitors, a side-by-side comparison of the main and second actions finds two looks and two sizes. Today "Open console" alone has two looks and four sizes.
- **SC-002**: The one-sentence description on the card of each of the first four templates says what the agent does and for whom, without the words processor, memory, image or pod. The owner reads all the cards before the release and confirms it.
- **SC-003**: On a test installation set up like the public site (registration open, a User may own one agent, the first four templates offered to Users), a new visitor gets from the page of a template to a created agent in under 3 minutes of their own actions, sign-up included, and never chooses the template a second time.
- **SC-004**: Every name in the scheme is described in the product's documentation, and the owner confirms on screenshots at 1440 and 390 px that it shows where to talk to an agent and what an agent can use.
- **SC-005**: A visitor at the end of the landing copies the whole install prompt with one action, by mouse, keyboard or touch, and it is identical to the hero's prompt in both languages.
- **SC-006**: All five technologies open the right site, and going through the row by keyboard takes exactly five stops.
- **SC-007**: With no template edited after the upgrade, every existing template has a picture on every card, and no card shows a zero count.
- **SC-008**: For each of the three audiences a template can have, and for open and closed registration, a guest sees a template in exactly one of the six cases: offered to Users with registration open. In that case the guest receives none of the facts FR-031 forbids. The Ranch assistant's own template is seen by a guest in none of the six cases.
- **SC-009**: The output of every command sent to a file is identical before and after the change, and in an interactive terminal the banner delays the start by less than a tenth of a second.
- **SC-010**: In at least five page loads before and as many after the change, on the same device and connection at 390 and 1440 px, the median time at which the largest element of the first screen appears grows by no more than 5%, and unplanned movement of the page while it loads is not higher than before.
- **SC-011**: With less motion requested, nothing in the new section, the closing section's background, the row of technologies or the buttons moves by itself.
- **SC-012**: For a prompt copied in the hero, in the closing section and in the install guide, the three recorded copies name three different places.

- **SC-013**: In a frame-by-frame recording at 390 and 1440 px, the way from an agent's page to the console by the logo has one position of the logo and no change of the footer. On the way from the profile and from the landing the recording holds two pages, the one left and the one opened. Today it holds a third one for 25 to 50 thousandths of a second.

## Assumptions

- "Swap the buttons" means the order of the prompt bar and the two buttons, as in the reference where the command stands above the buttons. The order inside the pair stays: the main action first.
- For guests the main action of the hero stays "Star on GitHub" and the second one is the account, as decided earlier for the launch campaign. This is the opposite of the reference, where the repository is the dark button.
- The buttons keep their fully rounded shape. The reference gives the surface, the rim and the glow, not the square corners.
- The filled look is orange because it is the brand's accent and stands out on the dark page; white is dropped.
- The scheme is a new section and replaces none of the existing ones. Section numbers on the page shift accordingly.
- Technology and coding-tool marks are shown in one colour, only to say what works with Ranch or what it is built on. The owner of the project decided to use the marks of Claude Code, Codex and Cursor.
- The "User" and "Resource ID" lines of the command line reference have no counterpart in Ranch and are left out.
- The command line has its own version and reaches people only when that version is released, so its part of the work includes a release.
- "Official" follows the project owner's decision of 2026-12-28: templates open to Users are the official ones, and unregistered visitors see them too. Tying this to open registration is how that decision stays safe for private installations: there a guest cannot become a User by themselves.
- A guest's main action is sign-up, not copying the install prompt: the templates belong to this installation, and a fresh one would not have them.
- Uploading a picture is done in the operator's console only, because it takes a file from the person's device. The Ranch assistant can say whether a template has a picture and remove it.
- The pictures of the three new templates are made by the team in one style, a simple glowing line icon on a grainy background in Ranch's colours, and uploaded like any other. Default keeps the drawn picture, which has the same style. The texts of all four are in English.
- On the public site a new User may own one agent today, so the way from the catalogue to an agent is open.
- Rights stay as they are: the Owner and administrators create and install templates; a template is changed by its creator or the Owner, and the assistant's own only by the Owner; Users choose from what is offered to them.

## Dependencies

- [RANCH-118](https://tasks.dreamvention.com/dreamvention/browse/RANCH-118/): starting Ranch on a new machine must work, because the prompt, the closing section and the banner lead people there. Two of the images it needs could no longer be downloaded. Finished on 2026-12-28 in v0.3.209.
- Making the three new templates on the public site and opening Default (FR-029) needs an account there that may create templates and offer them to Users.
