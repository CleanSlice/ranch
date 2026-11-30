# Feature Specification: Agent Turn Indicators and a Draft That Stays

**Feature Branch**: `feat/CLEAN-285-agent-turn-indicators`

**Created**: 2026-11-30

**Status**: Draft

**Ticket**: [CLEAN-285](https://dreamvention.atlassian.net/browse/CLEAN-285)

**Input**: User description: "Add agent indicators and keep the draft between chats. The draft is simple: when you switch chats, whatever was typed into the input disappears. The indicators are for the app console first, because that is where the visual side matters. Prototypes: the research note 'Индикация работы агента RANCH' and `agent-activity-prototype.html`. We want as much interaction with the person as possible. When a message is lost or an action has to be confirmed, show an alert block above the input. The prototype's new look for the thinking steps is good too, but it would make app differ from admin, so leave it out." Follow-up, same day: "The indicators must also bring our orbit view to life: you can see agents writing and analysing something for you. All of it has to stay scalable and flexible. Their conversations with each other over A2A must be visible too."

## Background

A person sends a message to an agent and then waits. Today the app console says very little about that wait. The feed shows one shimmering line and, when the agent reports them, a list of steps. The agent header says nothing. The list of agents shows only whether an agent is deployed, and every running agent pulses for ever, whether it is answering somebody or doing nothing. A person who looks away cannot tell at a glance whether the agent is still working, has finished, is stuck, or is waiting for them. A request for a decision sits in the feed and can be scrolled out of sight, and so can a message that never arrived.

A second, smaller loss happens in the same place. Text typed into the message box disappears as soon as the person opens another chat.

The prototype tried four ways of showing a turn: a text board in the header (A, "turn board"), a ring around the agent's tile (B, "turn orbit"), a tape drawn by the traffic itself (C, "seismograph"), and a console where nothing is lit until something needs a look (D, "dark cockpit"). The research note behind it sets one rule over all of them: an indicator shows only what the agent has really reported, and it calms down when the agent goes quiet.

The orbit view is where this matters most. It draws every agent as a node around the hub and joins agents that can ask one another with a line, but today it is a still picture: a node's colour is its deployment status, and a line says only that two agents are allowed to talk. Nothing on the map shows that an agent is working for the person right now, or that one agent has just asked another. The map should be the place where the fleet is seen at work.

## Clarifications

### Session 2026-11-30

- Q: Which of the four prototype variants ships? → A: The combination the research note recommends. The text board (A) is the base and the only carrier that always works. The agent list follows the dark-cockpit rules (D): a normal agent is not lit, and the bar at the edge of a row is the lamp. The orbit around the agent's tile (B) is the one moving element of the header. The seismograph (C) is left out.
- Q: Does the agent list show the state of agents whose chat is not open? → A: Yes, the whole list at once. The server starts telling the console, for every agent, whether it is working on the person's message, waiting for the person, or has answered while the person was elsewhere.
- Q: Does the prototype's new look for the thinking steps inside the feed ship? → A: No. The step list in the feed stays as it is in both consoles, so that app and admin do not drift apart.
- Q: Is the orbit view just one more place that repeats the list state? → A: No. It is the showcase. Every node shows what its agent is doing (analysing, writing, waiting for the person, answered), and the map as a whole reads as a fleet at work.
- Q: Are conversations between agents (A2A) part of this? → A: Yes. When one agent asks another, the exchange is visible: on the line between the two nodes in the orbit view, and in words wherever the asking agent's state is shown.
- Q: How far ahead should the design look? → A: It must scale and stay flexible. The kinds of activity are defined once and every surface reads them from there, a new kind can be added later without redrawing the surfaces, and the map stays readable and smooth however many agents are active.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See what the open agent is doing with my message (Priority: P1)

A person sends a message and glances at the agent header. The line under the agent's name, which normally shows what kind of agent this is, has become a status line. It names the phase in plain words and counts the time: sending, waiting for a reply, the step the agent is on, writing the answer. When the answer is complete, the line says so and keeps a short receipt, the number of steps and how long the turn took, until the next message is sent. Around the agent's tile a ring appears for the length of the turn. It is dashed while the agent has not yet taken the message, carries a mark for each step the agent has finished, and is the only thing in the header that moves. The row of this agent in the list says the same phase in one or two words.

**Why this priority**: This is the feature. Everything else here builds on the phases defined in this story, and with only this story a person can already tell working from finished from stuck without reading the feed.

**Independent Test**: Open an agent, send a message that makes it use tools, and watch the header and the agent's row: every phase appears in order with a running time, the finished turn leaves a receipt, and nothing is shown that the agent did not report.

**Acceptance Scenarios**:

1. **Given** an open agent with no turn in progress, **When** the person looks at the header and the list, **Then** the header shows the agent's usual description, no ring and no status line, and the agent's row shows no light.
2. **Given** the person has just pressed Send, **When** the message has not yet been confirmed as delivered, **Then** the status line says the message is being sent, and after 5 seconds without confirmation it says it is still being sent.
3. **Given** the message was delivered and the agent has reported nothing yet, **When** the person looks at the header, **Then** the status line says the console is waiting for a reply and shows the time since the message was sent, and the ring is dashed.
4. **Given** the agent reports a step, **When** the step is active, **Then** the status line shows that step's text exactly as the agent sent it, with the elapsed time, and when the next step starts it replaces the previous one instead of adding a line.
5. **Given** the agent has finished two steps and starts writing, **When** the person looks at the header, **Then** the status line says the agent is writing, the ring carries two marks, and the time keeps counting from the moment the message was sent.
6. **Given** the agent has ended its turn, **When** the person looks at the header, **Then** the status line says the turn is done and shows the number of steps and the total time, the ring stops moving, and this receipt stays until the person sends the next message or leaves the agent.
7. **Given** a turn in progress, **When** the person compares the header, the agent's row and the feed, **Then** all three name the same phase at the same moment.
8. **Given** a turn with more than twelve finished steps, **When** the person looks at the ring, **Then** the marks are replaced by the number of steps.

---

### User Story 2 - A lost message or a request for a decision cannot be missed (Priority: P1)

The agent asks the person to confirm an action, or the person's message did not arrive. In both cases a block appears directly above the message box and stays there, whatever the person scrolls to. For a decision it repeats the agent's question and offers Confirm and Decline. For a lost message it says in one sentence what happened and offers Retry. While the agent waits for a decision, the header and the agent's row say that it is the person's move, and the message box itself is outlined to show where the move is.

**Why this priority**: These are the two moments where the conversation stops until the person acts. A request that scrolled away or a message that silently failed costs a person minutes of waiting for an answer that will never come.

**Independent Test**: Ask an agent to do something it must confirm first and scroll the feed up: the block with the question and both buttons is still above the message box. Then cut the connection, send a message, and check that a block with Retry appears and that Retry delivers the same message.

**Acceptance Scenarios**:

1. **Given** the agent has asked for a decision, **When** the person looks at the bottom of the chat, **Then** a block above the message box shows the agent's question with Confirm and Decline, wherever the feed is scrolled.
2. **Given** the block with a decision, **When** the person presses Confirm or Decline, **Then** the answer goes to the agent, the block disappears, and the request shown in the feed records the same answer.
3. **Given** the agent waits for a decision, **When** the person looks at the header and the list, **Then** the status line and the agent's row say the agent is waiting for the person's decision, in the colour reserved for "your move", and without any pulsing alarm.
4. **Given** a message that was not delivered, **When** the console gives up on it, **Then** a block above the message box says the message did not reach the agent and offers Retry; Retry sends the same text and attachments again without retyping.
5. **Given** the agent went silent in the middle of a turn, **When** the console decides the turn will not finish, **Then** the block says the turn was not finished and for how long the agent has been silent, offers Retry, and the header and the agent's row show a steady, non-blinking failure state.
6. **Given** a block of either kind, **When** the person types in the message box, **Then** typing and sending still work; the block never locks the box.
7. **Given** two requests for a decision are open at once, **When** the person looks at the block, **Then** the oldest is shown first with a note of how many more wait, and answering it brings the next one.
8. **Given** a decision was made in another tab or on another device, **When** the console learns of it, **Then** the block disappears here as well.

---

### User Story 3 - The message box keeps what I typed (Priority: P1)

A person starts writing a message to one agent, needs to check something in another chat, opens it, and comes back. The text they started is still in the message box. Each chat keeps its own unfinished text, so a draft written for one agent never appears in the box of another. This holds in both consoles.

**Why this priority**: It is a plain loss of the person's work, it happens every time they look something up, and it is independent of everything else in this specification.

**Independent Test**: Type text into the message box of agent A without sending it, open agent B, type a different text, return to A and then to B: each box holds its own text.

**Acceptance Scenarios**:

1. **Given** unsent text in the message box of a chat, **When** the person opens another agent and returns, **Then** the text is in the box as they left it, with the cursor ready to continue.
2. **Given** drafts in two different chats, **When** the person moves between them, **Then** each chat shows its own draft and never the other's.
3. **Given** unsent text in the message box, **When** the person looks at the chat's history or opens a closed conversation and then returns to the chat, **Then** the text is still there.
4. **Given** unsent text in the message box, **When** the person reloads the page, **Then** the text is still there.
5. **Given** a draft, **When** the person sends it, **Then** the box is empty and stays empty on the next return to this chat.
6. **Given** a draft, **When** the person starts a new chat with the same agent, **Then** the box of the new conversation is empty.
7. **Given** a draft, **When** the person signs out and a different person signs in on the same browser, **Then** that person is offered no draft; the first person finds their drafts again when they sign back in.
8. **Given** a message the console could not send and returned to the box, **When** the person had already started typing another one, **Then** both texts are in the box, as today.
9. **Given** the admin console, **When** an administrator types into an agent's message box, opens another agent and returns, **Then** the text is still there, by the same rules.

---

### User Story 4 - The list shows which agents work, which wait for me and which have answered (Priority: P2)

A person talks to several agents. They send a long task to one, switch to another, and keep working. The list of agents now tells them, without opening anything, what happens in their conversations: one agent is working, another has answered while they were away, a third waits for their decision, a fourth did not finish. An agent with nothing to report shows nothing at all, so anything lit in the list is worth a look. The same state is visible whichever view of the fleet is chosen.

**Why this priority**: It is what makes several agents usable at once. It depends on the phases from Story 1 and on the server reporting a state for every agent, so it comes after the open agent works.

**Independent Test**: Send a long task to agent A and open agent B. Without returning to A, watch its row say that it is working and then that there is a new reply; open A and the mark is gone.

**Acceptance Scenarios**:

1. **Given** an agent that is running and has no turn in progress, **When** the person looks at the list, **Then** its row shows the name and the lifecycle word without any pulse or light; the permanent pulse that every running agent has today is gone.
2. **Given** the person sent a message to agent A and opened agent B, **When** A is still working, **Then** A's row says it is working and its edge bar breathes slowly, within 5 seconds of the turn starting.
3. **Given** agent A finished its turn while its chat was not on screen, **When** the person looks at the list, **Then** A's row says there is a new reply and when it arrived, and the mark stays until the person opens that chat.
4. **Given** agent A asks for a decision while its chat is not on screen, **When** the person looks at the list, **Then** A's row says it waits for the person's decision in the "your move" colour, and this mark is easier to notice than "working".
5. **Given** agent A's turn was not finished, **When** the person looks at the list, **Then** A's row shows a steady failure mark with a word, not a blinking one.
6. **Given** several agents with something to report, **When** the person reloads the page or opens the console on another device, **Then** the same rows show the same states.
7. **Given** another person is talking to the same agent, **When** this person looks at the list, **Then** nothing about that other conversation is shown: a row reflects only the viewer's own conversation with the agent.
8. **Given** an agent that is being deployed, has stopped or has failed, **When** the person looks at its row, **Then** the lifecycle state is shown as today and takes precedence over any turn state.
9. **Given** the person switches between the list and orbit views of the fleet, **When** an agent is working, waiting for them or has a new reply, **Then** each view shows that state for that agent, and no two views disagree.

---

### User Story 5 - The orbit view shows the fleet at work (Priority: P2)

A person opens the orbit view and sees at once which agents are doing something for them. A node whose agent is analysing breathes slowly inside a ring; a node whose agent is writing the answer has a solid ring; a node that waits for the person's decision is lit in the "your move" colour; a node with an unseen reply carries a steady mark. Agents with nothing to report stay as they are today, so the working ones stand out against a calm map. The node of the open agent shows more: the steps of its turn sit around it as small moons, one per finished step. Choosing a lit node opens that agent's chat, where the header continues the same story. With five agents or with two hundred, the map stays readable.

**Why this priority**: The orbit view is the face of the app console and today it is a still picture. It rests on the per-agent state of Story 4 and adds the form that makes the fleet's work visible at a glance.

**Independent Test**: Give tasks to three agents, open the orbit view and name, from the map alone, which agent is analysing, which is writing and which has answered; then open one of them and check the header agrees.

**Acceptance Scenarios**:

1. **Given** the orbit view with no agent working, **When** the person looks at the map, **Then** it looks as it does today: no node moves and no turn mark is lit.
2. **Given** an agent that is working through steps on the person's message, **When** the person looks at its node, **Then** the node has a ring that breathes slowly in place, and a word for the state is available on hover, on focus and to a screen reader.
3. **Given** an agent that is writing its answer, **When** the person looks at its node, **Then** the ring is solid and visibly different from the analysing one by form, not only by colour.
4. **Given** an agent that waits for the person's decision, has an unseen reply, or did not finish, **When** the person looks at its node, **Then** each of the three has its own mark, and "waits for the person" is the most noticeable thing on the map.
5. **Given** the open agent during a turn, **When** the person looks at its node, **Then** one small moon per finished step sits on the node's ring, the active step's moon breathes, and beyond twelve steps a number replaces the moons.
6. **Given** a node with any turn state, **When** the person selects it, **Then** the agent's chat opens and its header shows the same state.
7. **Given** a search or the "Mine" filter that dims some nodes, **When** a dimmed agent waits for the person, **Then** its mark is still visible.
8. **Given** a fleet of 200 agents of which 30 are working, **When** the person looks at and moves around the map, **Then** the map responds as smoothly as when none are working, and the number of elements moving at once stays within a fixed bound; agents beyond that bound show their state with a steady mark.
9. **Given** the list view and the orbit view side by side in two tabs, **When** an agent has a turn state, **Then** its row and its node carry the same state.

---

### User Story 6 - Conversations between agents are visible (Priority: P2)

A person asks an agent for something it cannot answer alone, and the agent asks another agent. Today this is invisible: the first agent just seems slow. Now the person sees it. The asking agent's state says it is asking another agent, by name. On the orbit map the line between the two nodes lights up for as long as the question is open, and its form shows which way the question goes. The agent being asked shows that it is answering another agent. When the answer comes back, the line returns to rest and the first agent carries on; if the other agent refuses or fails, the line shows that briefly and the asking agent's state says so in words.

**Why this priority**: Agents working together is one of the product's main abilities and the one a person can least see. It needs the orbit of Story 5 and the phases of Story 1 to be in place first.

**Independent Test**: Ask an agent a question that it hands to a peer, and watch the orbit view: the line between the two lights up in the right direction while the question is open and rests when the answer arrives; the header of the asking agent names the peer meanwhile.

**Acceptance Scenarios**:

1. **Given** an agent that has asked another agent during the person's turn, **When** the person looks at the asking agent's header, row or node, **Then** the state says it is asking another agent and names it.
2. **Given** the orbit view and an open question between two agents the person may see, **When** the person looks at the map, **Then** the line between the two nodes is lit, the direction from the asking agent to the asked one is readable from its form, and both nodes show their part in the exchange.
3. **Given** a lit line, **When** the asked agent answers, **Then** the line returns to rest and the asking agent's state goes on to its next phase.
4. **Given** a lit line, **When** the asked agent refuses or fails, **Then** the line shows the failure with a steady mark for a few seconds and the asking agent's state says in words that the other agent did not answer.
5. **Given** an agent asks a peer the person is not allowed to see, **When** the person looks at the asking agent, **Then** its state says it is asking another agent without naming it, and no line or node reveals who.
6. **Given** two agents that talk for a conversation that is not the viewer's, **When** a person who does not manage those agents looks at the map, **Then** nothing is shown.
7. **Given** a person who manages agents and already sees the lines between them, **When** any of those agents asks another, **Then** the line is lit for that person, but nothing of the question or the answer is shown on the map.
8. **Given** one agent asks several peers at once, or a chain of agents ask one another, **When** the person looks at the map, **Then** each open question has its own lit line and none hides another.
9. **Given** an exchange shorter than a second, **When** it happens, **Then** the line stays lit long enough to be seen.
10. **Given** the list view, where there are no lines, **When** an agent asks another, **Then** the exchange is shown in words on the asking agent.

---

### User Story 7 - The indicator goes quiet with the agent, and motion can be paused (Priority: P2)

A turn runs long. The agent has not reported anything for a while. Instead of an animation that keeps promising progress, the indicator cools down: the ring and the lights dim, and the status line says how long the agent has been silent. If the silence lasts long enough for the console to give up, the state becomes "not finished" (Story 2). A person who finds movement near the text distracting, or whose system asks for reduced motion, can pause all of it with one switch and still read every state.

**Why this priority**: Without it the indicators would lie in the one case people complain about most, a turn that looks alive and is not, and they would fail the accessibility requirement for content that moves beside text.

**Independent Test**: Start a turn with a long silent tool call and watch the indicator dim and name the silence. Then pause motion and walk through every phase: each is still told apart by its word and shape.

**Acceptance Scenarios**:

1. **Given** a turn in progress, **When** the agent has sent nothing for 30 seconds, **Then** the status line says the agent is quiet and shows the length of the silence, and the ring and the row light are visibly dimmer.
2. **Given** a quiet turn, **When** the agent reports something again, **Then** the indicator returns to the reported phase at full strength.
3. **Given** a quiet turn, **When** the silence reaches the point where the console gives up, **Then** the state becomes "not finished" with a steady light.
4. **Given** a phase that lasts less than half a second, **When** phases change quickly, **Then** the status line does not flicker: a phase stays long enough to be read, except "waiting for you" and "not finished", which appear at once.
5. **Given** the person has paused motion, or the system asks for reduced motion, **When** a turn runs, **Then** nothing loops or slides, every phase is still shown by its word and a distinct shape, and the running time is replaced by the time the turn started.
6. **Given** any phase, **When** it is shown, **Then** it differs from the others by a word and a shape, never by colour alone.
7. **Given** a person using a screen reader, **When** a turn starts, ends, fails or needs a decision, **Then** that is announced once; the change of individual steps and the arriving text are not announced.

---

### User Story 8 - The browser tab tells me the agent is done (Priority: P3)

A person sends a task and switches to another browser tab. When the agent finishes, asks for a decision or fails, the title of the console's tab changes to say so, and returns to normal when the person comes back.

**Why this priority**: It closes the last gap, the person who is not looking at the console at all. It is a small addition on top of Story 1 and nothing else depends on it.

**Independent Test**: Send a message, switch to another tab, and watch the console's tab title change when the agent answers; return and the title is normal again.

**Acceptance Scenarios**:

1. **Given** the console's tab is in the background, **When** an agent the person wrote to finishes its turn, asks for a decision or fails, **Then** the tab title carries a short mark naming which of the three happened.
2. **Given** a marked tab title, **When** the person returns to the tab, **Then** the title is the normal one again.
3. **Given** the console's tab is in the foreground, **When** a turn ends, **Then** the title does not change.
4. **Given** a turn in progress, **When** the tab is in the background, **Then** the title is not animated and does not change on every step.

---

### Edge Cases

- A turn started by someone else under a shared identity: the header shows the turn, and no wording claims it is "your" request.
- The agent reports further steps after it has started writing: the phase goes back to the step, and the receipt is issued only when the agent ends the turn.
- The connection to the chat drops during a turn: the status line says there is no connection, which takes precedence over the turn phase; on reconnect the true phase is shown again.
- The agent is running but not connected to the chat hub: the status line says so in words instead of showing "waiting for a reply".
- The agent is restarted or stopped during a turn: the lifecycle state replaces the turn state in the header and the row.
- The person leaves the agent during a turn and comes back: the header shows the true phase and a time that still counts from the original send, not from the return.
- The step text sent by the agent is very long or in another language: it is shown as received, cut with an ellipsis to fit one line, and never translated.
- A decision request arrives while a lost-message block is shown: both are reachable; the decision request is shown first.
- The message box already has queued messages waiting above it: the alert block does not hide them and they do not hide it.
- The agent list is collapsed to icons or the screen is phone-sized: the state of each agent is still told apart by a shape on its tile, and the open agent's status line stays visible.
- A draft exists for a conversation that has since been closed or deleted: the draft is dropped and never appears in a different conversation.
- A draft is longer than the box shows: it is restored whole.
- The same chat is open in two tabs with different unsent text: each tab keeps what was typed in it while it stays open; a reload shows the text saved last.
- An agent the person can no longer reach: its row, its state and its draft are gone together.
- The server cannot be reached for list states: rows fall back to the lifecycle word and show no turn state, rather than a stale "working".
- The server reports a kind of activity this version of the console does not know: the agent is shown as working, with a general word, never blank and never broken.
- An exchange between agents never gets an answer: the line stops being lit when the asking agent's turn ends or is declared unfinished, and never stays lit for ever.
- The asked agent is on a ring far from the asking one, or the two are not joined by a line today: the exchange is still shown between the two nodes for its length.
- An agent is asked by another agent while it is also working on the person's own message: the node shows the state that needs the person first, then the person's own turn, then work for other agents.
- More agents are active than the bound on simultaneous motion allows: the ones that need the person keep their marks first, then the open agent, then the most recently started.
- The orbit view is shown on a phone: marks and lit lines remain, moons around the open agent may fold into a number.

## Requirements *(mandatory)*

### Functional Requirements

**Phases of a turn**

- **FR-001**: The app console MUST derive one current phase for a conversation from what the agent and the channel have actually reported: idle, sending, waiting for a reply, a step, writing, done, quiet, waiting for the person, not finished, no connection, agent not connected to the chat.
- **FR-002**: When several conditions hold at once, every surface MUST show the same single phase, chosen in this order of urgency: lifecycle state other than running, no connection, agent not connected to the chat, not finished, waiting for the person, writing, a step, waiting for a reply, sending, idle.
- **FR-003**: The console MUST NOT show a percentage, a remaining-time estimate, a tool name or any activity the agent has not reported.
- **FR-004**: The elapsed time of a turn MUST count from the moment the person's message was sent, keep counting across phases, survive leaving and reopening the agent, and stop when the turn ends.
- **FR-005**: The text of a step MUST be shown exactly as the agent sent it, untranslated; every other phase MUST be named in the console's own words, in the person's language.
- **FR-006**: The "done" state MUST be issued when the agent ends the turn, not when a first piece of text is complete, and MUST carry the number of steps and the total time.
- **FR-007**: A phase MUST stay visible long enough to be read before the next one replaces it; "waiting for the person" and "not finished" MUST appear without that delay.

**Header of the open agent**

- **FR-008**: During a turn, the line under the agent's name in the header MUST show the phase, the current step where there is one, and the elapsed time; outside a turn it MUST show what it shows today.
- **FR-009**: After a finished turn, the header MUST keep the receipt until the person sends the next message or leaves the agent.
- **FR-010**: During a turn, a ring MUST surround the agent's tile in the header: dashed until the agent takes the message, with one mark per finished step, and the step count as a number beyond twelve steps.
- **FR-011**: The ring MUST be the only continuously moving element in the header, and its motion MUST stay in place rather than travel across the header.
- **FR-012**: The header's status line MUST remain visible when the header is folded, on narrow screens and in the narrow panel of the orbit view.

**Agent list**

- **FR-013**: An agent that is running with nothing to report MUST show no pulse and no light in the list; the permanent pulse on running agents MUST be removed.
- **FR-014**: For every agent the person can see, the list MUST show whether, in the person's own conversation with it, the agent is working (told apart as analysing, writing, or asking another agent), waiting for the person, has an unseen reply, or did not finish its turn.
- **FR-015**: The server MUST make that state available for all agents in the person's list, whether or not their chat is open, and the list MUST reflect the start and end of a turn within 5 seconds.
- **FR-016**: The state shown for an agent MUST be limited to the viewer's own conversation with it; no row may reveal that another person is talking to the agent or what state their conversation is in.
- **FR-017**: "New reply" MUST be set when the agent ends a turn while that chat is not on the person's screen, MUST show when the reply arrived, and MUST be cleared when the person opens that chat; it MUST follow the person across reloads and devices.
- **FR-018**: The edge bar of a row MUST carry the turn state by rhythm and form: slow breathing for working, steady light in the "your move" colour for waiting for the person, a steady mark for an unseen reply, steady red with a distinct shape for not finished.
- **FR-019**: Lifecycle states (deploying, stopped, failed, unreachable) MUST keep their present marks and MUST take precedence over turn states in a row.
- **FR-020**: The list and orbit views MUST each show the same per-agent state, in the form that fits the view, and MUST never disagree with each other or with the header.
- **FR-021**: The row of the open agent MUST show the finer phase from the header in one or two words; rows of other agents MUST show only the states of FR-014, without step text or elapsed time.
- **FR-022**: When list states cannot be obtained, rows MUST show the lifecycle state only and MUST NOT keep an outdated turn state.

**Orbit view**

- **FR-044**: In the orbit view every node MUST show its agent's state from FR-014 by the form of a ring and a mark on the node, while position and base colour keep the meaning they have today.
- **FR-045**: A node with nothing to report MUST look as it does today, so that an idle map is still and a working agent stands out.
- **FR-046**: Analysing, writing, waiting for the person, unseen reply and not finished MUST each have a form of their own on a node, and "waiting for the person" MUST be the most noticeable of them.
- **FR-047**: The node of the open agent MUST show the steps of its turn as marks around it under the same rules as the header ring (FR-010).
- **FR-048**: Every node state MUST have a word reachable by hover, by keyboard focus and by assistive technology.
- **FR-049**: Dimming by search or by a filter MUST NOT hide a state that needs the person.
- **FR-050**: The number of elements moving at once on the map MUST be bounded whatever the size of the fleet; agents beyond the bound MUST show their state with a steady mark, in the order: needs the person, the open agent, most recently started.

**Conversations between agents**

- **FR-051**: When an agent asks another agent, the asking agent's state MUST say so on every surface, naming the other agent where the viewer is allowed to see it.
- **FR-052**: In the orbit view an open question between two agents MUST light the line between their nodes for as long as it is open, with the direction readable from the line's form without relying on motion.
- **FR-053**: The asked agent MUST show that it is answering another agent, below any state of the viewer's own conversation with it.
- **FR-054**: An answer MUST return the line to rest; a refusal or a failure MUST be shown on the line with a steady mark for a short time and in words on the asking agent.
- **FR-055**: A lit line MUST stay visible long enough to be noticed even when the exchange is shorter than a second, and MUST never outlive the turn it belongs to.
- **FR-056**: A person MUST see an exchange only when it belongs to their own conversation or when they manage the agents and already see the connection between them; in the second case only the fact of the exchange is shown.
- **FR-057**: The content of a question or an answer between agents MUST NOT be shown on the map, in a row or in a header.
- **FR-058**: An agent the viewer is not allowed to see MUST NOT be named, drawn or implied by an exchange.

**Growth**

- **FR-059**: The kinds of activity, their order of urgency and their words MUST be defined in one place that the header, the list, the orbit view, the tab title and announcements all read, so that no two surfaces can disagree.
- **FR-060**: Adding a new kind of activity later MUST NOT require redrawing the existing surfaces: a surface that has no form of its own for a kind MUST show it as general work with its word.
- **FR-061**: A kind of activity the console does not recognise MUST be shown as general work and MUST NOT break or blank any surface.
- **FR-062**: The cost of keeping states current MUST grow with the number of agents that are active, not with the size of the fleet, and one person's view MUST NOT slow down as other people's agents work.
- **FR-063**: The console MUST stay as responsive with 200 agents and 30 of them active as with none active.

**Alert block above the message box**

- **FR-023**: When the agent asks for an action to be confirmed, a block MUST appear directly above the message box with the agent's question, and MUST stay in place regardless of where the feed is scrolled. A viewer who is allowed to decide for this agent MUST get the Confirm and Decline actions in it; a viewer who is not MUST see the question without actions and a line saying that someone who manages the agent has to decide, and for that viewer the state is not shown as "your move".
- **FR-024**: When a message was not delivered, or a turn was not finished, a block in the same place MUST say which of the two happened in one sentence and offer Retry; Retry MUST resend the same text and attachments.
- **FR-025**: An answer given in the block and the request shown in the feed MUST always agree, and the block MUST disappear once the request is answered anywhere.
- **FR-026**: The block MUST NOT prevent typing or sending.
- **FR-027**: With several open requests, the block MUST show the oldest with a count of the rest; a decision request MUST come before a lost-message notice.
- **FR-028**: While the agent waits for the person, the message box MUST be outlined in the "your move" colour with a one-line caption saying whose move it is.
- **FR-029**: A failure MUST be shown with a steady light, never a blinking one.

**Draft**

- **FR-030**: Both consoles MUST keep the unsent text of the message box separately for each conversation and restore it whenever that conversation's message box is shown again.
- **FR-031**: The draft MUST survive opening another agent, switching between the chat, its history and a closed conversation, changing the fleet view, and reloading the page.
- **FR-032**: The draft MUST be removed when it is sent, when the person starts a new chat in that conversation's place, and when the conversation no longer exists or is no longer reachable. Signing out MUST NOT hand it to anyone else: a draft is kept under the account that wrote it.
- **FR-033**: A draft MUST never appear in a conversation other than the one it was typed in, nor to another person who signs in on the same browser.
- **FR-034**: Text that the console itself returns to the box (a message that could not be sent, a prepared message from a link) MUST combine with an existing draft as it does today.

**Calm, motion and access**

- **FR-035**: After 30 seconds without any report from the agent during a turn, the indicators MUST dim and the status line MUST say the agent is quiet and for how long; a new report MUST restore them.
- **FR-036**: No element may flash more than twice a second, and no travelling or looping motion may run in the rows of agents other than a slow change of brightness in place.
- **FR-037**: The app console MUST offer one switch that pauses all indicator motion, remember the choice, and start paused when the person's system asks for reduced motion.
- **FR-038**: With motion paused, every phase MUST still be told apart by its word and shape, and the running time MUST be replaced by the time the turn started.
- **FR-039**: Every phase and every list state MUST differ from the others by a word and a shape, not by colour alone, and MUST remain distinguishable when the system forces its own colours.
- **FR-040**: The start of a turn, its end, a failure and a request for a decision MUST each be announced once to assistive technology; step changes and arriving text MUST NOT be.

**Outside the page**

- **FR-041**: When the console's tab is in the background and a turn ends, fails or needs a decision, the tab title MUST carry a short mark for it, changed only on those events, and MUST return to normal when the person comes back.

**Consistency and scope**

- **FR-042**: The step list inside the message feed MUST keep its present appearance in both consoles.
- **FR-043**: All new wording in the app console MUST be available in every language the console supports.

### Key Entities

- **Turn**: one piece of work by an agent on one message, from the person's send to the agent's end of turn. Has a start time, the steps reported so far, a current phase, an end time and an outcome (done, waiting for the person, not finished).
- **Phase**: the single state of a conversation that all surfaces show, chosen by the order of urgency in FR-002.
- **Step**: a named piece of a turn reported by the agent, active or finished. Its text belongs to the agent and is shown as received.
- **Conversation activity**: what the list shows for one agent in one person's conversation with it: working, waiting for the person, unseen reply (with its time), not finished, or nothing. Known to the server, private to that person.
- **Activity kind**: one entry of the single vocabulary of states: its word, its place in the order of urgency, whether it needs the person. Surfaces give a kind its form; a kind without a form of its own appears as general work.
- **Exchange between agents**: one question from an agent to another and its outcome: open, answered, refused or failed. Belongs to the turn in which it was asked. Its content is not part of what indicators show.
- **Decision request**: a question from the agent that needs Confirm or Decline. Shown in the feed as a record and in the alert block as the place to act.
- **Draft**: the unsent text of one conversation's message box. Belongs to one person and one conversation, lives in that person's browser, and is not sent anywhere until they press Send.
- **Motion preference**: the person's choice to pause indicator motion, remembered between visits.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: At any moment of a turn, a person looking only at the agent header can say which phase the turn is in and how long it has been running, without reading the feed.
- **SC-002**: A person looking at the agent list for 5 seconds can name every agent that waits for them and every agent with an unseen reply, with nothing else lit.
- **SC-003**: In a test of ten turns, including turns that fail and turns that go silent, the header, the agent's row and the feed never show different phases for longer than 1 second.
- **SC-004**: No indicator shows activity for longer than 30 seconds after the agent's last report without also saying that the agent is quiet.
- **SC-005**: A request for a decision is answered from the alert block without scrolling in 100% of cases, at phone width and at desktop width.
- **SC-006**: A lost message is resent with one press and no retyping.
- **SC-007**: In a walk through every way of leaving a chat and returning to it (another agent, history, closed conversation, fleet view, page reload), unsent text is restored in 100% of cases in both consoles, and never appears in another chat.
- **SC-008**: The state of an agent whose chat is not open appears in the list within 5 seconds of the turn starting or ending, and is the same after a reload.
- **SC-009**: With motion paused, every phase and list state is still identified correctly from a still screenshot.
- **SC-010**: A list of 50 agents with ten of them working scrolls and responds to typing as smoothly as the same list with none working.
- **SC-011**: A person who switched to another browser tab learns from the tab title alone that the agent finished, failed or waits for them.
- **SC-012**: No person can learn from the list or the map that somebody else is talking to an agent, and nobody who does not manage two agents can learn that they talked for someone else.
- **SC-013**: Looking at the orbit view for 5 seconds, a person can point to every agent that is working for them and say which are analysing and which are writing.
- **SC-014**: When an agent asks another, a person watching the orbit view can say which agent asked which, in 9 cases out of 10, without opening a chat.
- **SC-015**: With 200 agents and 30 of them active, the orbit view, the list and typing in the message box stay as smooth as with none active.
- **SC-016**: A kind of activity added after release appears with its word on every surface without any surface being redesigned.
- **SC-017**: With nothing happening, the orbit view shows no movement at all.

## Assumptions

- **Chosen design**: the look of each surface follows the prototype `agent-activity-prototype.html`: variant A for the status line, variant B for the ring around the tile, variant D for the agent list, the message-box outline and the alert block. Where the prototype and the research note differ in detail (a circling satellite against stationary marks on the ring), the plan settles it under the rules of FR-010, FR-011 and FR-036.
- **Consoles**: indicators, the alert block, the motion switch and the tab title are for the app console. The admin console gets the draft only; bringing indicators to admin is a separate piece of work. The shared step list in the feed is untouched, so the two consoles stay alike where they already are.
- **Server work is part of this feature**: the per-agent state for the whole list is new. The server already knows when a turn is in progress and when a decision is pending; it does not yet tell the console for agents whose chat is closed, and it does not yet keep "answered while you were away".
- **Thresholds already in the product are kept**: a message is called slow after 5 seconds and failed after 30 seconds without confirmation; a silent turn is declared unfinished after 75 seconds. This feature adds the "quiet" word at 30 seconds and changes none of those.
- **Draft scope**: a draft is text only. Attachments chosen but not yet sent are not kept across a switch. Drafts stay in the person's browser and are not synchronised between devices.
- **Actions**: Retry exists today in the feed. Confirm and Decline exist today in the admin console only; the app console shows a request read-only. This feature brings the two actions to the app console for people who may already decide for the agent, under the same permission. Nothing the agent could not already be asked to do is added.
- **What counts as a request for a decision**: a change the agent proposes and the server holds until someone confirms it. A question the agent asks in plain text ("Shall I move the booking?") is an ordinary message: nothing marks it as a request, so it is not shown as one. Showing such questions as requests needs the agent to report them and is a separate piece of work.
- **Views of the fleet**: the list and the orbit map. The third view from the prototype, the drum, was removed from the product earlier and is not brought back.
- **Left out on purpose**: the seismograph variant, sound, desktop notifications, a changing tab icon, a counter of agents needing attention, cancelling a turn, and telling "thinking" from "using a tool" (the agent does not report that difference).
- **Step wording**: step text comes from the agent and may be in a language other than the console's. That is accepted, in line with the rule that text from the server is shown as received.
- **Who sees what**: list states follow the existing ownership rule for conversations: a person sees the state of their own conversations only.
- **Who sees exchanges between agents**: a person sees an exchange that happened inside their own conversation. People who manage agents see the lines between them today; for them a line also lights up when those agents talk for someone else, as a fact without content. Everyone else sees nothing of it. This is a default taken from how the lines are shown now and is the one rule here worth confirming before the plan.
- **What an exchange is**: one agent asking another through the product's own agent-to-agent connection, which the server already records with an outcome and a duration. Messages agents might exchange by other routes are not covered.
- **Analysing against writing**: the agent reports steps and arriving text, so these two can be told apart honestly. What kind of step it is (reasoning or a tool) is still not reported and still not shown.
- **Scale target**: 200 agents visible to one person with 30 active at once is the size the feature is checked against; the present fleets are far smaller.
