# Quickstart: checking that the findings are closed

How to prove each pull request, and the feature as a whole. Details of each check are in the research file of its finding; contracts are in [contracts/](./contracts/).

## Prerequisites

In a fresh worktree, before any gate means anything:

```bash
cp <existing worktree>/api/.env api/.env            # before generating: the client bakes in where it was
cd api && bun run generate                          # the schema is assembled from per-slice files
cd ../admin && npx nuxt prepare
cd ../app && npx nuxt prepare
```

Never `bun run test` while a development API is running. Never `bun run lint` (it rewrites the tree): `npx eslint --quiet <touched files>`.

## Per pull request

1. **The failing check first.** Write the check named in the finding's research section, run it, see it fail. Then the fix.
2. **Touched specs only**, while working:

   ```bash
   cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <spec or slice path>
   cd admin && bun test slices/<slice>
   cd app && bun test slices/<slice>
   ```

3. **Once before the pull request**: the whole `api` suite, `npx nuxt typecheck` in each touched console, `bun run test:scripts`, and for app strings `bun run i18n:sync` and `bun run locale:check`.
4. **When a response shape changed** (pull request 8): `cd api && bun run build && bun run generate:swagger`, then `bun run build:api` in both consoles.
5. **When a console changed** (3, 4, 5, 7, 9): the affected route in a browser at 390 px and 1440 px, console and network clean.

## The checks that carry a whole rule

| Rule | Check |
|---|---|
| No token module with its own secret or without the algorithm | source-scan spec beside `ranchJwtOptions` |
| No tool exempt from argument parsing | `mcp/tool-arguments.spec.ts` walks every tool |
| No handler sends stored bytes outside the shared rule | census spec over handlers that take the raw response |
| No secret column outside the sealed table | the write-only census, extended |
| No Owner-only setting writable by an Admin on any surface | table-driven spec over route and both settings tools |
| No outside call outside the shared check | source-scan spec for bare `fetch` in the listed call sites |

## Start rules, by hand ([contracts/start-rules.md](./contracts/start-rules.md))

Build the API image once, then start it with each combination of the table: no signing secret, the printed one, a private one; no key on a fresh database, a key, then no key again. Expected: the refusals and the sealed state exactly as the table says, and after the sealed start a direct read of the database shows no stored secret in readable form (SC-004).

```sql
-- run against the scratch database; expect zero rows per sealed column
SELECT count(*) FROM "<table>" WHERE "<column>" IS NOT NULL AND "<column>" NOT LIKE '<envelope prefix>%';
```

The same image must still build: swagger generation runs with no secret and no database.

## Upgrade rehearsal (SC-007)

1. Restore a copy of a database from before the change into the scratch stack.
2. Start the new image with only what the installation already had. Expected: it starts; the start report lists what is not encrypted and which addresses no longer pass.
3. Sign in with an existing password. Expected: signed in under a second; the stored hash is in the new form afterwards.
4. Set the key, restart. Expected: sealed; agents and tool servers work without anything re-entered.
5. Run the decrypt script, start the previous image. Expected: it works.

## Hub key (A8), across two repositories

After step A, with a runtime from before the change: chat works, the log names the agent. With the new runtime: chat works, no warning, and a service call naming another agent is refused. Step B is checked the same way before it merges.

## Closing check (SC-001, SC-002)

When the last pull request is in: one reviewing pass re-reads the 41 finding paths on the finished code against the audit's records, and the table of 46 items is filled in with the check that proves each. Only then is this directory pushed.
