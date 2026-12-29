# UI contract: First impression (052)

Widths to check everywhere: 1440, 1024, 768 and 390 px, English and Russian. English text is the source; Russian comes from `bun run i18n:sync`, then a read-through. Values and reasons: [research.md](../research.md).

## Landing: actions (Stories 1 and 4)

| Place | Guest | Signed in |
|---|---|---|
| Header, from 1280 px | Sign in (quiet), GitHub with the star count (**main**, bar) | Sign out (quiet), Open console (**main**, bar) |
| Mobile menu, below 1280 px | the same two, the first one quiet with a thin border | the same |
| Hero, under the prompt | Star on GitHub (**main**), account button (second) | Open console (**main**), Star on GitHub (second) |
| Closing section | Copy agent prompt (**main**); under it a text link to registration or sign-in | the same button; the link reads Open console |
| Install guide | repository button (second) | the same |

| State | Main | Second |
|---|---|---|
| Rest | orange, dark text, grain, light upper rim, orange glow | dark, light text, the same grain and rim, plum glow |
| Pointer | a little lighter, nothing moves | the same |
| Pressed | sinks by 2 px | the same |
| Keyboard focus | light 2 px outline with a gap | the same |

Icons: the GitHub mark on every repository button, one thin arrow on Open console and on the account button, the three coding tool marks on the closing button, nothing else. The star count is plain text; its place, three characters wide, is there before the number, so nothing moves when it arrives.

**Account button**: "Sign in" until the answer about registration arrives, then "Sign up free" where it is open. Nothing around it moves.

**Closing button**

| State | Behaviour |
|---|---|
| Pointer rests 120 ms, or keyboard focus | a panel above the button: "What you copy", six lines of the prompt, "Paste it into Claude Code, Codex or Cursor, opened in an empty folder." |
| Pointer moves into the panel | stays open |
| Escape | closes, focus stays on the button |
| Pressed | the whole prompt is copied; "Copied" for 2 s in a button of the same width; announced to a screen reader |
| Touch screen | no panel; a line under the button: "Copies a prompt that installs Ranch." and the sentence on where to paste it |
| Clipboard refused | "Your browser did not allow copying. Select the text below and copy it." and the prompt in a selected read-only field; never "Copied" |

## Landing: connection scheme (Story 5)

Section 03 "Connections", after "How it works". From 1024 px (64em, so later when the reader's text is larger): ways to reach an agent on the left, the hub in the middle, what an agent works with on the right, the owner's three icons below. Below that the same groups in the same order, one under another.

| Group | Names |
|---|---|
| Ways to reach an agent | Console chat · Website widget · Share link · Telegram · Other agents and systems (`A2A, HTTP API`) |
| Hub | the Ranch logo; Support, Documents, Research; "Each agent runs separately, on your own servers." |
| What an agent works with | Language model (`Anthropic, OpenAI`) · Knowledge bases · Skills · Tool servers (`MCP`) |
| What the owner gets | Logs · Usage and cost · Request limits |

Title: "Where people reach an agent, and what it works with." The pause button ("Pause the animation", "Resume the animation"), at the end of the small heading's row, above the title, is the section's only tab stop; it is not shown where there is nothing to pause. Every name is text and is read once. Lights run along the lines from who asks to what answers: each comes from behind one end, never turns back or stops, and leaves behind the other, all at one speed. They stop off screen, in a hidden tab, by the button and with less motion; the lines stay.

## Landing: "Built on" (Story 7)

| Name | Address |
|---|---|
| Kubernetes | `https://kubernetes.io/` |
| Argo Workflows | `https://argoproj.github.io/workflows/` |
| Docker | `https://www.docker.com/` |
| Socket.IO | `https://socket.io/` |
| Bridle | `https://bridle.cleanslice.org/` |

A new tab each. Five keyboard stops, one per name. On keyboard focus the row returns to its start and stands still. With less motion: all five names, wrapped, nothing moves.

## Template card and details (Story 2, both consoles)

**Card**: cover 640:340 with the use case and, when official, the mark, both on an opaque label, so that they stay readable on every cover; name, two lines at most; description, three lines at most. Absent parts leave no gap. Never processor, memory or a zero.

**Cover**: one of ten drawn pictures. The use case gives the icon and the colours, the template's id the light and the pattern. Without a use case it has General's icon and colours and no label. Hidden from screen readers, because the use case is text beside it.

**Details**, in this order: large cover, name, one line, mark, use case · what it does · what it needs · the action · example questions · what is inside as non-zero counts, and the pod's size.

| Where | Card | Details |
|---|---|---|
| App, New agent | pick, with a Details button beside | a sheet with "Use this template" and Close; the form keeps its values |
| Admin, both New agent forms | the same block of cards in both | the same sheet |
| Admin, list of templates | today's card with the cover in place of the tile and the Official badge added, without processor, memory and counts; the owner mark, the Managed badge, the date, the agents running, the image tag and the actions menu stay | the template's page, with a new "About" section |
| Admin, table view | a small cover; the Official badge; the Resources column stays; the Capabilities column shows a dash when nothing is attached | — |
| App, catalogue | the card is a link | the template's page, with "All templates" above the cover (the sheet has Close instead) |

The Ranch assistant's own template appears only in the admin list and on its own page, without "Spawn agent".

**Form for a template** (admin, new and Edit): name, description, use case picked by its cover, longer description, "What it needs" one per line. A live card beside the fields shows the result before saving. The hint under the texts says that people choosing a template read them.

**Cover choice**: one group "Use case" with ten radio buttons, each shown as its cover with the name under it. The order: Support, Research, Documents, Data, Marketing, Commerce, Website, Development, Testing, General. Two in a row on a phone, five where there is room.

| State | Shown |
|---|---|
| New template | the ten covers with a neutral light, none picked; the live card has the neutral cover and no label |
| Edit form | the ten covers with this template's own light and pattern: a tile is exactly the cover the template will have |
| Picked | a ring around the cover; the live card changes at once, saved on Save |
| Picked before | another one can be picked. No "Not set" tile: General is the neutral one, and the assistant can take the use case away |
| Keyboard | one stop for the group, the arrows go through the ten, focus is visible |
| Person who may only look | the present choice, nothing to change |

**Audience** (admin: create, install, template's page), a permanent line under the three options. It starts with "**Users:**", so that it does not read as a remark about the option that is chosen now:

| Registration | Line |
|---|---|
| open | Guests will see it too: anyone can register here. |
| closed | Guests do not see it while registration is closed. |
| unknown | If anyone can register here, guests see it too. |
| the assistant's own template | Never shown to guests. |

**Settings, registration**: when the switch is moved to open, before Save: which official templates become visible to everyone; the general rule when the list cannot be read; when none is offered to Users, that the catalogue will be empty.

**Badge**: "Official", and "Official, guests see it" while registration is open.

**What comes with which pull request**

| Pull request | On these screens |
|---|---|
| 5 | the texts, the card, the details, the drawn cover for seven use cases, the live card, the hint about people who choose |
| 6 | the use cases Commerce, Website and Testing with their covers; the cover choice in place of the list of use cases |
| 7 | guests in the hint (when the template is official and registration is open), the Official badge and mark, the line under Users, the text in Settings |

## Catalogue (Story 3)

`/templates` and `/templates/:id`, with `/ru`; the landing's header and footer for everybody.

| State | Who | What is on screen |
|---|---|---|
| shown | anyone who may open it | cards, use cases present in the list plus All, search by name and one line |
| nothing matches | — | a sentence and "Clear filter" |
| empty | — | "There are no official templates yet."; an operator also reads where templates are made, and gets a link to the assistant's chat when the assistant is among their agents |
| closed, signed out | guest | a neutral loading shape, then sign-in with the way back; the same for every id |
| missing | — | the page's own text and a link to the catalogue; status 404 |
| failed | — | a sentence and "Try again" |

**Action on a template's page**

| Who | What |
|---|---|
| Guest, new Users may own an agent | "Create an agent", to registration with this template kept; a note that they sign up first |
| Guest, new Users may own none | no button: "An administrator has to allow creating agents here." |
| Signed in, may create from it | "Create an agent", to New agent with it chosen |
| Signed in, limit reached or no agents allowed | the reason in the words New agent already uses, no button |
| Signed in, not in their offer | "This template is not available for your account." |
| Offer still loading / failed | a disabled button of the same size / a sentence with a retry |

**New agent with `?template=<id>`**: chosen once and changeable. When it cannot be used, nothing is chosen, one of the three reasons is on the page and a link leads to the catalogue.

| The person | What they read |
|---|---|
| may create, but not from this one | "not available for your account" or "no longer offered" above the cards, which stay |
| has reached the limit | the present page about the limit, which replaces the form, plus the link to the catalogue |
| may own no agents | the present words for that, plus the link; it counts as the limit |
| is offered nothing at all | "not available for your account" or "no longer offered" in place of "Nothing to create from yet", plus the link |

**Reading order on a template's page**: the needs come before the action at every width; from 1024 px both stand in the right column.

**Links to the catalogue**: both footers (exist), "Browse templates" in the landing's "Agent templates" cell, the New agent page. Not the header.

## Way into the console (Story 8)

| From | By | What follows |
|---|---|---|
| the agent's page | logo | nothing changes, no history entry; an open history panel gives way to the chat |
| another console page | logo, Agents | the agent's page; Back returns |
| landing | Open console, Agents | the landing, then the agent's page |
| address `/agents` opened directly | — | plain dark until the list answers, then the agent's page; the language is kept |
| anywhere, no agents | — | "No agents yet", as today |
| anywhere, the list cannot be read | — | "Could not load your agents." and "Try again" |
| the sign-in dialog, as another person | — | a full page load of `/agents` in the present language, then their agent |

At one window width the logo and every link of the console's header stand in the same place on the profile, New agent, chats and agent pages. The catalogue is a public page and has the landing's header.
