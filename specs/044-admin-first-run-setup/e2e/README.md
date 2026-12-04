# RANCH-31 browser checks

Five scripts that walk first-run setup in a real browser at 390 px and 1440 px, against a scratch stack. Each asserts what its screenshots are meant to show. Screenshots go to `E2E_OUT` (default: the system temp directory), never into the repository.

| Script | Story | What it proves |
|--------|-------|----------------|
| `landing.mjs` | US1 | the Owner lands on setup; the count is in the menu on every page; an asked-for page wins; a foreign redirect is dropped; an Admin lands on Agents |
| `steps.mjs` | US2, US6 | the model and storage steps are done on the page; bundled storage in one click; no configuration key in the text |
| `steps.mjs --non-local` | FR-012 | an API with a baked version offers no bundled storage |
| `create.mjs` | US3 | one button; stages follow facts; a real storage outage fails the first stage with a retry; two browsers make one Rancher; the welcome |
| `first-agent.mjs` | US4 | the short form on an empty Agents page; preselected model; notices; a refused create lets go of the button |
| `storage.mjs` | US5 | no "Saved" for nothing; the setup banner; save and continue |

## The scratch stack

Nothing here touches a database that holds real data.

1. Containers: `docker start ranch-postgres cleanslice-ranch-minio-1` (MinIO is needed: the template is seeded into it).
2. A database of its own in that Postgres, migrated: `create database "ranch-e2e-31"`, then `cd api && DATABASE_URL=<the same URL with that database name> npx prisma migrate deploy`.
3. The API of this branch on a side port, with the variables of `api/.env` plus `DATABASE_URL` (the scratch one), `PORT=3391`, `CORS_ORIGIN=http://localhost:3191`: `cd api && bun run build && node dist/main`.
4. The admin against it: `cd admin && API_URL=http://localhost:3391 NUXT_PUBLIC_API_URL=http://localhost:3391 npx nuxt dev --port 3191`.
5. `PLAYWRIGHT_CORE=<a directory with playwright-core installed> node specs/044-admin-first-run-setup/e2e/landing.mjs`, and the others the same way.

The scripts create their own Owner through the first-run init route on an empty database, and an Admin through the users route. Every script starts by emptying the install through the API (agents, templates, model credentials, storage settings), so they can run in any order and again.

`create.mjs` stops and starts the MinIO container to provoke a failed seed (`--skip-outage` leaves it alone). `steps.mjs --non-local` needs the API restarted with `RANCH_VERSION=0.0.0-test`.

When exporting `api/.env` into a shell for step 3, split each line at its first `=`. Do not `eval` the lines: an odd one turns into a bare `export`, which prints every variable of the environment.

## What this stack cannot show

Run on 2026-12-04 with `WORKFLOW_PROVIDER=mock`: the local cluster had no Argo and no reachable API, so no agent pod could start. The scripts therefore prove everything up to "the Rancher is starting", and that the welcome does not say "ready" while it is not online. They do not prove the last stage turning "done", the page becoming the chat by itself, or a first reply. Those need a cluster that can start a pod, and so does the measurement of the first start (research R6, task T037), which is still open: `RANCHER_START_EXPECTED_MS` is `null` and the "taking longer than usual" note is off until it is measured.

## Twin consoles

Slices that exist in both consoles and were touched in `admin`: `agent`, `bridle`, `common`, `user`. `setup` changed in both by SDK regeneration only. What was looked at in `app`, and why it needed nothing:

- **`user` (sign-in and the asked-for page).** `app/slices/user/auth/middleware/auth.global.ts` already sends a signed-out visit to `/login?redirect=<page>`, and `app/slices/user/auth/components/auth/login/Provider.vue` already goes there after signing in, accepting only a value that starts with `/`. `admin` dropped the page and now does the same, with a stricter check (`safeRedirect` also refuses `//host`, a backslash, control characters and the pages around signing in). `app` was not changed. Its looser check is a difference worth its own ticket, not part of this one.
- **`common` (the menu).** `app/slices/common` has no `stores/menu` and no sidebar of this kind; the badge has no counterpart.
- **`agent` (creating an agent).** Nothing in `app/slices/agent` creates an agent: no `agentStore.create`, no create form. "No agents yet" there is an empty list for somebody who was given no agents, a different page with a different meaning. The preselected model and the released button have nothing to be copied to.
- **`bridle` (the chat's empty state).** `app`'s chat is `app/slices/bridle/components/bridle/chat/Provider.vue`, a different component with its own empty state, and `app` has no Rancher page. The `empty` slot and the composer's `fill` were added in `admin` only.

## Saved marks

The fault fixed in the settings form (a "Saved at …" after a save that sent nothing) was looked for in every form that prints such a mark:

- `admin/slices/setting/components/setting/Form.vue`: had it, fixed. Every page built on `SettingForm` is covered.
- `admin/slices/setting/pages/settings/knowledge.vue`: had it (the same build-a-list-then-await pattern), fixed in place.
- `admin/slices/setting/pages/settings/auth.vue`: does not have it. Save always sends its one setting.
- `admin/slices/reins/components/knowledge/overview/Provider.vue`: does not have it. It tracks `dirty` and shows the mark only when not dirty after a real save.
- `admin/slices/skill/components/skill/create/Provider.vue`: not this kind of mark. It is the time a draft was kept in the browser.
