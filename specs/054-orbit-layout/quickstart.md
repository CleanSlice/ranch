# Quickstart: checking the Orbit layout

How to prove the feature works. Run on a local console, never on production (analytics counts browsers there).

## Prerequisites

- The worktree on `feat/RANCH-137-orbit-layout`, `bun install` done, `.env.project` present.
- A local stack with a signed-in account that has several agents in different states (running, starting, stopped, error, waiting for the person) and at least one agent with past conversations. Without Docker: the portable-Postgres stand with mocked workflows and a production build of `app`.

## Automated checks

```bash
cd app && bun test slices            # pure helpers: layout flags, orbit summary line
cd app && npx nuxt typecheck
bun run test:scripts                 # locale, route, twin-file checks
```

All pass.

## Visual check (Playwright, 390 / 768 / 1024 / 1440 px)

1. Open `/agents`: lands on an agent; at 1440 the four regions of [contracts/ui.md](./contracts/ui.md) are visible, no header across the top.
2. Agent search: type part of a name → the list narrows; type nonsense → "no agent with that name"; ⌘K focuses the search.
3. Pick another agent → conversations, chat and configuration switch; come back → the unsent text is still in the composer.
4. Open a past conversation → it opens for reading; the live chat was not interrupted; Back returns.
5. New chat → confirmation appears; Cancel leaves everything; Start moves the dialogue into history.
6. Configuration: Personality tabs show text for a managed agent; Edit opens the editor; Pin / Stop / Start / Restart work; Delete asks first. For an agent the person only uses, none of these are offered.
7. Tool servers block shows its empty state.
8. Small Orbit → full map opens; legend counts match; search dims non-matches; node menu acts; Escape closes and focus returns.
9. Collapse each of the three columns, reload → the choice is kept.
10. Account menu: Profile, Language, Pause motion, Sign out all work; Profile and Create agent open inside the frame.
11. Messages: the person's bubble and the agent's bare answer match the contract; the glow at the top is there.
12. At 1024: avatars, conversations behind a button, configuration beside the chat. At 768 and 390: one column, panels open and close, nothing scrolls sideways.
13. Console has no errors; the network has no failed requests besides expected 4xx of the scenario.

Screenshots stay in the scratchpad, never in the repository; the Before / After pair for the PR goes to the `pr-screenshots` release.
