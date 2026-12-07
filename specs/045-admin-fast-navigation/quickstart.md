# Quickstart: proving the transitions are fast

How to show that the feature works. Details of what is asserted are in
[contracts/transition-check.md](./contracts/transition-check.md) and
[contracts/page-states.md](./contracts/page-states.md).

## Prerequisites

- Docker running, with the local Postgres and MinIO containers of this repo.
- `bun install` done at the root.
- A directory with `playwright-core` installed, passed as `PLAYWRIGHT_CORE`.

## 1. Fast checks (no stack)

```bash
bun run test:scripts                      # the static check and its fixtures
cd admin && bun test slices/common        # partState
cd admin && bun test slices/chat slices/paddock slices/llm   # the stores that changed
cd admin && npx nuxt typecheck
```

Expected: all pass. `bun run test:scripts` lists nothing for `admin`, and
`app`'s files only through the allow list.

## 2. The scratch stack

The same recipe as `specs/044-admin-first-run-setup/e2e/README.md`, with its
own database and ports so it can run next to anything else:

1. `docker start ranch-postgres cleanslice-ranch-minio-1`
2. A database of its own, migrated: `create database "ranch-e2e-40"`, then `cd api && DATABASE_URL=<that database> npx prisma migrate deploy`
3. The API on a side port: `cd api && bun run build`, then `node dist/main` with `PORT=3340`, `CORS_ORIGIN=http://localhost:3140` and the scratch `DATABASE_URL`
4. The admin against it: `cd admin && API_URL=http://localhost:3340 NUXT_PUBLIC_API_URL=http://localhost:3340 npx nuxt dev --port 3140`

Use a production build of the admin (`nuxt build` and `nuxt preview`) for the
numbers that go on the task: the development server prepares each page on
first visit and adds time that a deployed console does not have.

## 3. The browser check

```bash
PLAYWRIGHT_CORE=<dir> node specs/045-admin-fast-navigation/e2e/transitions.mjs
```

Expected after the fix:

- Pass 1 (every answer held 3 s): every destination shows its frame within 300 ms; no "empty" or "not found" before an answer.
- Pass 2 (return visits): content within 300 ms, no placeholder in between.
- Pass 3: a quick second click wins; a failed list says so and can be retried.
- Pass 4: a table of request times per page; anything over 1 s is listed.

Expected on `main` before the fix: pass 1 fails with times near 3000 ms. Run
it there first and keep the output: it is the "before".

Options: `DELAY_MS=5000` for a slower server, `--only=/chats` for one
destination, `E2E_OUT=<dir>` for the JSON report and the screenshots.

## 4. By eye

At 390 px and at 1440 px, with the browser's network throttled to "Slow 4G":

1. Click through the menu from top to bottom. Each page appears at once with placeholders.
2. Go back to the first page. It is filled at once.
3. Open a settings form, start typing in a field before it has loaded its values, wait. What was typed is still there.
4. Stop the API. Open a list. It says it could not be loaded and offers a retry; the menu still works. Start the API, retry: the list fills.
5. Console and network panels: no error other than the requests that were made to fail.

Screenshots go to `E2E_OUT` or the scratchpad, never into the repository.

## 5. After release

Ask the operator who reported it to walk the deployed console (SC-006).
