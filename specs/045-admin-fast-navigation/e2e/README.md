# RANCH-40 browser check

`transitions.mjs` walks every page of the admin console in a real browser and times each page change. It is how the feature is accepted, and how a later regression is seen. `shots.mjs` photographs every page at 1440 px and 390 px, while it loads and once it has, and fails on a console error, a failed request or a page wider than its viewport. Reports and pictures go to `E2E_OUT` (default: the system temp directory), never into the repository.

`failures.mjs` makes the request a page lives on fail (answered 500 in the browser) on five lists and two edit pages, and checks that the page says it could not be loaded with a "Try again", does not read as empty or "not found", leaves the menu working, and fills in on a retry; that a refresh failing behind rows already shown keeps the rows and says so in one line; and that a second click 100 ms after the first wins.

What follows is about `transitions.mjs`.

| Round | What it proves |
|-------|----------------|
| 1, every API answer held 3 s | the next page is on screen within 300 ms of the click, whatever the server is doing; no page says "empty" or "not found" before an answer |
| 2 and 3, the same, every page already seen | a page seen before shows what is known; the "placeholder on a return visit" note marks the pages that do not yet |
| last, nothing held back | what each page asks for and how long each answer took; anything over 1 s is listed as slow on its own |

Per page change it prints `frame` (the old page is off the screen), `content` (nothing on the new page says "loading"), `filled` (no request open) and a note. It exits 1 when a frame is over the limit or a false state was seen.

**Run on a build without the fix it must fail**, with frames near the delay. A check that passes there is not measuring the complaint.

## The scratch stack

Nothing here touches a database that holds real data.

1. Containers: `docker start ranch-postgres cleanslice-ranch-minio-1`.
2. A database of its own in that Postgres, migrated: `create database "ranch-e2e-40"`, then `cd api && DATABASE_URL=<the same URL with that database name> npx prisma migrate deploy`.
3. The API on a side port, with the variables of `api/.env` plus `DATABASE_URL` (the scratch one), `PORT=3340`, `CORS_ORIGIN=http://localhost:3140,http://localhost:3141`, `WORKFLOW_PROVIDER=mock`: `cd api && bun run generate && bun run build && node dist/main`.
4. The admin, built, against it: `cd admin && npx nuxt build`, then `PORT=3140 NUXT_PUBLIC_API_URL=http://localhost:3340 node .output/server/index.mjs`.
5. `PLAYWRIGHT_CORE=<a directory with playwright-core installed> node specs/045-admin-fast-navigation/e2e/transitions.mjs`.

Use a build, not `nuxt dev`, for numbers that go on a task: the development server prepares each page on first visit and adds time a deployed console does not have.

When exporting `api/.env` into a shell for step 3, split each line at its first `=`. Do not `eval` the lines.

For the "before": a second worktree of the commit to compare with (`git worktree add --detach worktrees/<name> <commit>`), built the same way and served on 3141, then `E2E_ADMIN=http://localhost:3141`.

## Options

| Variable or flag | Default | Meaning |
|---|---|---|
| `DELAY_MS` | 3000 | how long every API answer is held in the slow rounds |
| `ROUNDS` | 3 | how many slow rounds |
| `LIMIT_MS` | 300 | the longest a click may leave the old page on screen |
| `E2E_ONLY` or `--only=` | all | one destination, with or without its leading slash. Leave the slash out in Git Bash on Windows (`E2E_ONLY=chats`), which rewrites anything that looks like a path |
| `--no-fast` | off | skip the last round |
| `E2E_API`, `E2E_ADMIN` | 3340, 3140 | where the stack is |

## How a page change is timed

The script marks the root element of the page that is on screen, asks the console's own router to go to the destination, and reads every animation frame from inside the page. The frame is the moment the marked element is gone. Requests to the API are counted inside the page, so "before any answer" is known without guessing.

The answers are held in the browser, by request interception. The API needs no switch for it and is not slowed for anybody else. The live status stream is not held: it never ends.

## What it visits

Every address the console links to from its menu and from the settings page, read from the page itself, so a new menu entry is walked without anybody adding it here. Plus the pages reached by address: create forms, and the detail and edit pages of one user and one model credential the script makes.

## What this stack cannot show

- Agents, templates, skills, MCP servers, conversations and evaluations are not made by the script, so those lists are timed empty and their detail pages are not visited. An empty list still waits for its answer, which is what is timed, but a detail page that draws a large record is not exercised here.
- The local cluster starts no agent pod (`WORKFLOW_PROVIDER=mock`), so an agent's workspace is not walked with a live agent.
- The timings are of one machine with the API beside the browser. The last round's request times say which answers are slow relative to the others, not what they take on a deployed install.
- `failures.mjs` fails seven pages, not every page. The others have the same `LoadingFailed` and the same check in their gateway, and were not each made to fail in a browser.
