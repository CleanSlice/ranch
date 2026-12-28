# UI contract: The Orbit layout

What the console exposes to people, screen readers and checks. Selectors in `data-*` are the stable hooks for the Playwright checks; landmark names come from i18n keys.

## Regions (wide screen, ≥ 1280 px)

| Region | Landmark | Hook | Contents |
| --- | --- | --- | --- |
| Agents column | `nav` named "Navigation" | `data-console-nav` | brand, collapse button, agent search (⌘K / Ctrl+K), owner filter, agent rows (`data-nav-agent="<id>"`), Create agent, Connect a client, account button (`data-account-menu`) |
| Conversations column | `section` named "Conversations" | `data-console-threads` | title, Sync, collapse; New chat (confirmation); search; groups: going on now, today, this week, earlier (`data-history-group`) |
| Chat | `main` | `data-agent-pane` | header (status dot, agent name, conversation title, Share, configuration toggle `data-config-toggle`), messages, composer |
| Configuration column | `aside` named "Agent configuration" | `data-console-config` | small Orbit (`data-orbit-mini`), agent header and actions, Personality tabs (`data-identity-tab`), Tool servers (`data-tool-servers`), About the agent |
| Full Orbit | `region` named "Agents orbit", over everything | `data-orbit-full` | legend with counts, search, owner filter, map, node menu (`role=menu`), close (Escape), note |

## Widths

| Width | Agents | Conversations | Chat | Configuration |
| --- | --- | --- | --- | --- |
| ≥ 1280 | column (collapsible to avatars) | column (collapsible) | centre | column (collapsible) |
| 1024–1279 | avatars with status dots | behind a chat-header button | centre | column (collapsible) |
| < 1024 | panel from the top bar | panel from the top bar | full width | panel from the top bar; small Orbit in the top bar |

No width scrolls sideways (SC-003).

## Agent menu on the full map

Left click, right click, long press, and Enter / Space / menu key / Shift+F10 on a focused node open the same menu: name, status and resources, then Open chat, Pin, Stop, Restart, Personality, Delete (only those the person is allowed). Escape closes it and returns focus to the node.

## Account menu

Profile (→ `/profile`), Language (en / ru, changes the address as today), Pause motion (toggle, pressed state), Sign out. Opens from the account button, closes on Escape or an outside click.

## Messages

- Person: bubble `#4a2f27`, border `1px solid` copper at 28 %, radius 18 / 18 / 5 (bottom-right) / 18 px, max width 78 %, light text.
- Agent: no bubble, no avatar, light text; sources, proposals and code keep their frames.
- The copper glow at the top of the message area stays.

## Motion

Drift, pulse and dash animations stop when motion is paused or `prefers-reduced-motion: reduce` is set.

## Unchanged addresses

`/agents`, `/agents/:id` (with the panel query for a conversation), `/agents/create`, `/profile`, `/templates`, `/chats/:id`: same addresses, same Back behaviour. `bun run route:check` keeps passing.
