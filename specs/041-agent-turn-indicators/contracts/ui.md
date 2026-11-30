# UI Contract: what each surface shows

Visual reference: `agent-activity-prototype.html`, variant A for the status line, B for the ring, D for the list, the composer outline and the alert block. Where this file and the prototype differ, this file wins; the reasons are in [research.md](../research.md) R9.

Every surface renders the result of `indicatorFor(agentId)` and computes nothing itself. Words come from i18n keys; a step's text is the agent's and is shown as received.

## Kinds and their form

| Kind | Word (en source) | Tone | Row edge bar | Map node | Moves |
|------|------------------|------|--------------|----------|-------|
| nothing | lifecycle word | lifecycle | as today, no pulse on running | as today | no |
| `waiting` | Waiting for a reply | lilac | dashed | dashed ring | no |
| `analysing` | Working | lilac | solid, breathing | dotted ring, breathing | opacity |
| `writing` | Writing | lilac | solid, breathing faster | solid ring | opacity |
| `asking` | Asking {name} / Asking another agent | lilac | solid, breathing | dotted ring; line lit | opacity |
| `answering` (derived) | Answering {name} / Answering another agent | lilac, dim | none | thin ring | no |
| `new_reply` | New reply · {when} | lilac | steady dot | steady dot on the node | no |
| `needs_you` | Waiting for your decision | copper | steady, full height | copper ring and a mark; drawn above dimming | no |
| `waiting_decision` | Waiting for a decision | muted | steady, thin | thin ring | no |
| `unfinished` | Turn not finished | red | steady, with a cross | red ring with a cross | no |
| unknown kind | Working | lilac | as `analysing` | as `analysing` | opacity |

Each kind differs from the others by form as well as tone: dashed, dotted, solid, dot, cross. Under forced colours the ring and the bar fall back to a real border.

## Header of the open agent (`Sheet.vue`)

- The class line becomes the status line during a turn and for the receipt after it: `{PHASE} · {step text} · {m:ss}`. One line, ellipsis on the step text, tabular digits. It stays visible when the sheet is folded and below the 700 px container width, where the class line is hidden today.
- Phases only the open agent has: Sending, Still sending (after 5 s), Step text, Quiet · {m:ss} (after 30 s without a frame), Done · {n} steps · {m:ss}, No connection, Agent is not connected.
- A change of phase plays one short flip, at most 400 ms, then the text is still.
- The ring around the tile: dashed while `waiting`; one mark per finished step from twelve o'clock; the active step's mark breathes; above twelve steps the marks give way to the number. Nothing travels around it.
- After 30 s without a frame the ring and marks dim; a new frame restores them.
- The timer counts from the send. With motion paused it reads "since {HH:mm}".

## List (`RailItem.vue`)

- The row's second line shows the kind's word in place of the lifecycle word while there is a kind; the lifecycle word returns when there is none.
- The edge bar is one element. The selected row keeps its marker; the bar sits inside it.
- The open agent's row shows the header's phase in one or two words (Sending, Step 3, Writing, Quiet). Other rows show the kind's word only.
- With the list collapsed to tiles, the kind is the tile's border form.

## Orbit map (`Orbit.vue`)

- One ring element per node carries the kind. Position, base colour, badges and the lit selected node keep their meaning.
- The open agent's node carries step marks like the header ring.
- An open exchange lights the line between its two nodes. Direction is shown by the line's form (it thickens toward the asked agent) and does not depend on motion. If the two nodes have no line today, one is drawn for the length of the exchange.
- A closed exchange: `answered` returns the line to rest; `refused` or `failed` shows a steady red line for 3 s. A line is lit for at least 1.2 s.
- At most 8 elements breathe at once: first the ones that need the person, then the open agent, then the most recently started. The others show their kind steadily.
- Search and the "Mine" filter dim nodes as today, except a node whose kind needs the person.
- Every node's kind is in its accessible name and in its tooltip.
- An idle map has no movement except what it has today.

## Alert block (`bridle/chat/Alert.vue`)

Placed above the queue and the composer, outside the scrolling feed.

| Case | Text | Actions |
|------|------|---------|
| request, viewer may decide | the agent's question | Confirm, Decline |
| request, viewer may not decide | the agent's question; "Someone who manages this agent has to decide" | none |
| message not delivered | "The message did not reach the agent" and the existing reason line | Retry, Discard |
| turn not finished | "The turn was not finished: the agent has been silent for {n} s" | Retry, Dismiss |

- Several requests: the oldest, with "+{n} more". A request comes before a lost message.
- The block never disables the composer. While the kind is `needs_you`, the composer is outlined in copper with the caption "Your move: the agent is waiting for a decision".
- The request card in the feed and the failed-message line stay as the record and call the same store actions.
- Failure cases use `role="alert"`; a request uses the shared status region.

## Draft

The composer shows the conversation's draft on mount and writes it back as the person types. Returning to a chat puts the cursor at the end. Nothing in the list marks that a chat has a draft.

## Motion switch

One toggle in the console header, beside the language switch: "Pause motion". (The header and not the workspace toolbar: the toolbar is hidden on a phone, and motion is paused for the whole console.) It sets `html[data-motion]`. Off by default, on by default when the system asks for reduced motion, and it follows a change of the system setting until the person chooses.

With motion paused: no breathing, no flip, no line animation; every kind keeps its form and word; timers show the start time.

## Tab title

Hidden tab only, changed on the event and never on a timer:

| Event | Title |
|-------|-------|
| a turn ended | `● {agent} replied · Ranch` |
| a request for the viewer | `◆ {agent} is waiting for you · Ranch` |
| a turn not finished | `✕ {agent} did not finish · Ranch` |

Several at once: the most urgent, with the count. The plain title returns when the tab is visible again.

## Announcements

One polite status region in the workspace, present from the first render: "{agent} started working", "{agent} replied", "{agent} is waiting for your decision", "{agent} did not finish". Steps and arriving text are not announced.

## Checked in the browser

At 1440 px and 390 px, list view and orbit view, light on the console for errors and failed requests: every row of the kinds table, the header through a whole turn, the alert block in its four cases, the draft across an agent switch and a reload, motion paused, and a forced-colours pass.
