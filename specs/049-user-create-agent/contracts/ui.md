# UI contract: a User creates an agent (049)

App console, English source with generated Russian. 390 px and 1440 px. The prototype's structure in the app's own theme.

## `/agents/create`

- **Closed states, before any input** (from the offer): `quota_reached` — "You have N of N agents. An administrator can raise the limit." + Back to agents; `no_templates` — "No templates are offered to you yet. An administrator offers them."; `quota_zero` — the page is not linked (see below) and, opened by address, says agent creation is not open for this account.
- **Form**: header "New agent" with "N of M agents" for a User; 01 Template — cards of the offered templates (name, description, `cpu · memory`, "n skills · n tool servers · n knowledge bases"), one picked, `aria-pressed`; 02 Name — labelled input, neutral placeholder; 03 Access — Private, fixed, one line why.
- **Aside**: "On your orbit" preview — the hub logo (`LandingBrandLogo variant="mark"`) in the centre, the person's agents, the new one placed by `previewPlacement` with a dashed breathing node and its initials; summary (template, resources, access); submit "Put on the orbit" or a disabled button saying what is missing; Cancel.
- **Submit errors**: `QUOTA_REACHED` → the page turns into the closed state; `NAME_TAKEN` → under the name field; `NO_ROOM` → "No room on the cluster right now. Try again in a while." above the button, input kept; 404 → the templates reload and say the template is no longer offered.

## Agents list and rail

New agent: shown and enabled with room; shown disabled with "You have N of N agents" at the limit; not shown at quota 0. Operators: as today.

## First launch on `/agents/:id`

While the agent has never deployed and its launch is running or failed: the prototype's launch screen — the orbit with the agent's node lighting up, "Step N of 5", the five steps of specs/037 with their state, the summary, Open chat (when ready) and Back to agents. Failure as specs/037 says. Afterwards the chat; restarts keep the overlay.

## Orbit

Rings drift gently on the map and the preview; nothing moves under reduced motion; nodes stay clickable.
