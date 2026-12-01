# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Delivery cycle (mandatory)

Applies to Claude Code, SpecKit, Brainstorm, and any other plugin. Plugins do not skip this.

At the start of every task, read `.cursor/rules/project.mdc` (project card), run `bun run env:pull`, and read `.env.project` (API keys). Never print key values.

- Tracker: Plane at `https://tasks.dreamvention.com`, workspace `dreamvention`, project `RANCH` ([work items](https://tasks.dreamvention.com/dreamvention/projects/1bb00764-cb1b-4293-a28c-3a9c2fd4b8f8/issues/))
- Task: `https://tasks.dreamvention.com/dreamvention/browse/RANCH-123/`
- Time: solidtime at `https://time.dreamvention.com`, organization `Dreamvention`, project `Ranch`, written through Shadow (`time_log` on the `shadow` MCP server), never by calling solidtime
- Team: `RANCH` — branch `{type}/RANCH-<n>-short-slug` (`feat`, `fix`, `chore`, …), PR into `main`
- `CLEAN-<n>` in older commits, specs and comments is the Jira project this one replaced. Those ids stay as history; nothing new is filed there.
- Git author: keep this clone's existing `user.name` / `user.email`. Do not overwrite them.
- Keys: `TASKS_API_KEY` (Plane), `TIME_API_KEY` (solidtime, read by the timesheet skill only), `GITHUB_TOKEN`, and any other tokens in `.env.project` only
- Source of the keys: Infisical. `.env.project` is a copy that `bun run env:pull` rewrites, using the read-only login in `.env.infisical` (gitignored, one per repo). Do not edit `.env.project` by hand: a key that is missing or answers 401 is fixed in Infisical and pulled again. If the pull fails, say so and work from the file as it is.

**No `RANCH-<n>` in the request:** the user's description *is* the ticket. Create the Plane work item first (keys in `.env.project`), mark `[ADMIN]` / `[APP]` in the title and labels, **assign it to the owner of `TASKS_API_KEY`** (`GET /api/v1/users/me/` gives the id, which goes into `assignees`). If that fails, say so — do not leave the task unassigned silently. Send back the id/URL, move to In Progress, note the local time you started — then branch/code. Do not start SpecKit or implementation without that id.

**Time:** hours go into Time (solidtime) through Shadow, as finished intervals: note the local time when the task goes to In Progress, and each time the work stops — the PR is open and you are only waiting, you are blocked on an answer, the session ends, or a natural checkpoint on long work — call `time_log` on the `shadow` MCP server with `date`, `start`, `end` (`HH:MM`, local), `jiraKey: "RANCH-<n>"`, `jiraSummary: "<title>"` and `description: "RANCH-<n> · <title>"`. Shadow resolves the key to the Time project `Ranch` and finds or creates the Time task `RANCH-<n> · <title>`; pass the description yourself all the same, so the hours stay traceable without the task link. Do not pass `noProject`, `project` or `billable`. Trust only `logged: true` with an `entry.id`, project Ranch and a task; `logged: false` saved nothing: do not retry under another project or without one, report the interval (date, start, end, task) so it can be logged later. Never start, stop or edit a running timer, never touch an entry that is not yours, and never call solidtime directly: a running timer belongs to the person at the Shadow widget, and other agents log on the same account. Never put ranch hours under another project (Mazda USA, Mobiflor). Do not rename or edit the Time project `Ranch` or the Shadow project `Ranch`: the key resolves through that name. Other keys (`MZDAI`, for one) are not bound: ask before logging time for them. The other cases — a missed interval, correcting an entry of yours — are in the project card.

**OpenAPI:** if SDK/types or `api/swagger-spec.json` are missing, regenerate first (`cd api && bun run generate:swagger` or `bun run build`, then `cd admin && bun run build:api` / `cd app && bun run build:api`). Ask where the schema is only after that fails.

Flow: Plane task → In Progress + start time noted → branch from `origin/main` → work + comments on the task (small: start+end; large: checkpoints) → commit with `RANCH-<n>` → GitHub PR into `main` → link PR on the task → log the interval through Shadow → Done once it has shipped.

Do not commit, push, or open a PR without a `RANCH-` id. Do not use Jira or Linear in this repo.

**Merge and rollout:** the one who opened the PR merges it — Claude included —
once CI is green: `gh pr merge <n> --merge` with the `GITHUB_TOKEN` of that
repo's `.env.project`. Check the account first (`gh api user`): CleanSlice
repos merge as the DREAM account; the Mazda fork (`connectsolutions/mazda-ai-ranch`,
PRs into `dev`, reached through `chore/catch-up-upstream-N` merges) as the coso
account the device's git config sets for that path. Never cross them. A merge
is not the end of the task. After a merge into `main` here, watch the GitHub
Actions run for that push (`Release Platform` tags `v<root package.json version>`)
and report its conclusion. After a merge into the fork's `dev`, CodeBuild
rebuilds the images and rewrites `tag:` in `helm/*/values.dev.yaml` of
`connectsolutions/mazda-ai-gitops`, then ArgoCD syncs: allow about 15 minutes,
poll the gitops `main` for the new `chore(images)` commit, give the rollout a
few minutes more, and only then re-test on dev. A check before that runs
against the old image and proves nothing.

**Running tests:** while you work, run only the tests you touched; run the whole
suite once, before the PR, and leave the rest to CI, which runs everything on
every pull request. In `api`:
`cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <path>` — a spec
file, a slice (`src/slices/agent`), or `--changedSince=origin/main` for whatever
your branch changed; the same command with no path is the whole suite. In a
console: `bun test slices/<slice>`. Never `bun run test` while a dev API is
running: its `pretest` regenerates the Prisma client under it. The api suite is
capped at four workers (`maxWorkers` in `api/package.json`), and the number has
a reason: every jest worker type-checks the whole API, holds 1.5 GB from its
first file and about 3 GB by the end of a run. Four workers finish the suite in
43 s and peak at 12 GB; jest's default of one worker per logical CPU, less one,
is 23 of them on a 24-thread machine with 31 GB, and agents finishing at the
same time multiplied it (CLEAN-251). A task list that sends every checkpoint to
the full suite brings that back: name the affected specs there instead. The
speckit tasks template says the same, in
`.specify/templates/overrides/tasks-template.md` — an override, so that a
speckit reinstall, which restores the core templates, keeps it.

**i18n (`app` console):** read `docs/i18n.md` before adding any user-visible
string. `en.json` per slice is the source, `bun run i18n:sync` generates `ru`,
templates use the injected `$t`, and copy decided in script travels as a key.
Never hand-write `ru.json` as the first step. `admin/` stays English-only.
Dates, numbers and name order go through the console's format module
(`#common/utils/format`; in `app`, `useFormat()`), never `toLocale*String` or
`Intl.*` in a component: admin is English whatever the browser says, app follows
its active language. Logs and anything else the server sent are shown as
received, never translated or reformatted. `bun run locale:check` enforces it.

**Client state (`admin` + `app`):** read `docs/state.md` before adding a store,
a fetch or a live feed. An entity lives once in its Pinia store: fetches upsert,
pushes patch, components render by id, `useAsyncData` is for loading state only,
optimistic changes go through the store's `patch()` with a rollback.

**Twin consoles (`admin` + `app`):** seven slices exist in both — `agent`,
`bridle`, `chat`, `common`, `setup`, `share`, `user`. Touching one of them is
not finished until you have looked at its twin. Grep the symbol in both trees,
and say in the PR which console you checked and why the other needed nothing.
Shared behaviour gets copied rather than shared, and the copies drift silently:
`share` shipped two `buildShareUrl` functions with different env vars and
different token encoding, because CLEAN-104 and CLEAN-110 fixed the same problem
a day apart without meeting — CLEAN-111 went back and collapsed them. A fix that
lands in one console and leaves the other behind is half a fix, and the missing
half is the one the user clicks.

**Error tracking (`api` + `admin` + `app`):** read
`docs/operations/error-tracking.md` before changing what is reported. The rules
live in `sentry.rules.ts`, which exists three times, byte for byte — edit the
copy in `api/src/slices/setup/sentry/`, copy it to both consoles in the same
commit. `admin/slices/setup/sentry` and `app/slices/setup/sentry` are the same
directory, file for file. `bun run test:scripts` enforces both, and fails on a
real DSN anywhere in the repo: destinations live in a cluster secret, so a
fork that merges this code reports nowhere. Never print a DSN into a file, a
ticket or a PR.

**Agent tools (`api`):** read `docs/agent-tools.md` before adding or changing
any admin-console capability. The console is a window, the chat is the hands:
a module is not done until the Ranch agent has a tool for what the console
can do — in the slice, with `topic`/`title`/`template`/`effect`, gated to the right
audience (the party the call is made for, never the agent's own token; a tool
that names an agent also checks that party reaches it), `confirm` on anything destructive, no secrets in results, and a spec.
The API refuses to boot a tool without that metadata; the reviewer checks the
rest against the checklist at the end of that doc.

**Statistics (`api`):** read `docs/statistics.md` before adding a number to a
page or changing how one is counted. A fact is kept once, by time, by the slice
that owns it: what already exists as a row with a time (a rating, a citation, a
hand-over, an incident, a day of spend) is read where it is and never copied
into a counter; only what nothing keeps by time gets a table (`ChatActivityHour`,
`AgentLoadDay`), written in the same transaction as its fact and repaired by a
pass that only ever raises. A page view never counts conversations and never
opens a transcript. A new figure is one definition in
`api/src/slices/stats/domain/figures/`, and its interval, cap or retention
carries the reason where it is defined.

**Plans (`SpecKit`):** `.specify/memory/constitution.md` holds the principles a
plan is checked against at its Constitution Check gate — slice boundaries, twin
consoles, secrets behind `api/`, one entity per store, an agent tool per console
capability, English as the i18n source, and a rule before a judgment. The rules
above and that file must agree; when a change makes one wrong, fix both in the
same PR.

Project overview: `README.md`.
