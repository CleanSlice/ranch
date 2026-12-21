# Contributing to Ranch

Thanks for looking. Ranch runs AI agents as pods on Kubernetes, and it is
built in the open under the Apache-2.0 licence. Bug reports, docs fixes and
code are all welcome.

## Where to start

- **Run it first.** The [Quick start](README.md#quick-start) or the
  [setup page](https://ranch.cleanslice.org/install) gets Ranch running on your
  machine. You can also hand that to a coding agent: point it at the
  "Run Ranch locally" section of [`AGENTS.md`](AGENTS.md).
- **Pick an issue.** Issues labelled
  [`good first issue`](https://github.com/CleanSlice/ranch/labels/good%20first%20issue)
  are small, self-contained and say when they are done. Comment on one before
  you start, so two people don't do the same work.
- **Ask.** If something is unclear, ask in the issue or open a new one. A
  question that the docs should have answered is a docs bug, and we fix those.

## Reporting a bug

Open an issue with what you did, what you expected and what happened, plus
the Ranch version (`ranch --version`, or the version in the admin panel) and
your OS. Logs help; remove keys and addresses from them before you paste.

For a security problem, do not open a public issue: use
[private vulnerability reporting](https://github.com/CleanSlice/ranch/security/advisories/new).

## The repository

| Folder | What it is |
|---|---|
| `api/` | NestJS API: agents, templates, chat, knowledge, limits, usage |
| `app/` | The console people chat in (Nuxt), English and Russian |
| `admin/` | The admin panel for operators (Nuxt), English only |
| `cli/` | The `ranch` command (`ranch dev`, `ranch down`, `ranch status`) |
| `rancher/` | The Rancher, the agent that sets up other agents |
| `docs/` | Guides, operations notes and design records |
| `k8s/`, `terraform/` | Deployment |

Code is organised in slices: each feature keeps its domain, data, API and UI
together in one folder (`api/src/slices/<slice>`, `app/slices/<slice>`).
[`docs/guides/architecture.md`](docs/guides/architecture.md) has the picture,
and [`docs/guides/development.md`](docs/guides/development.md) has every
`ranch` and `make` command.

## Making a change

1. Fork the repository and branch from `main`. Name the branch after the
   change, for example `fix/chat-empty-state` or `docs/cli-flags`.
2. Make the change, with a test where the code has tests next to it.
3. Run the checks for what you touched (below).
4. Commit with [Conventional Commits](https://www.conventionalcommits.org/):
   `fix(app): …`, `feat(api): …`, `docs: …`. The scope is the folder.
5. Open a pull request into `main`. Say in two or three plain sentences what
   changed and why, and how you checked it. For a UI change, add a before and
   after screenshot.

CI runs the full suite on every pull request, so you only need to run the
parts you changed locally.

## Checks

```bash
# API: one spec file, a slice, or whatever your branch changed
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest src/slices/agent
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest --changedSince=origin/main

# Consoles: tests of one slice, and the type check
cd app && bun test slices/chat
bun run typecheck

# Repository-wide checks CI also runs
bun run i18n:check     # every app string has its translation
bun run locale:check   # no hard-coded text or browser date formatting in components
bun run lint
```

Do not run `bun run test` in `api/` while a dev API is running: it regenerates
the Prisma client under it.

## Rules worth knowing before you write code

[`CLAUDE.md`](CLAUDE.md) holds the engineering rules in full (it is written for
coding agents, and it reads fine for people). The ones newcomers meet first:

- **Strings in `app/`.** Text a person sees goes into the slice's `en.json` and
  is rendered with `$t(...)`; `bun run i18n:sync` writes the Russian. It needs
  an Anthropic API key; if you don't have one, add the English only and say so
  in the pull request, and a maintainer will run the sync.
  [`docs/i18n.md`](docs/i18n.md) explains it. `admin/` stays English.
- **Twin consoles.** Seven slices exist in both `admin/` and `app/` (`agent`,
  `bridle`, `chat`, `common`, `setup`, `share`, `user`). A fix in one usually
  belongs in the other too; say in the pull request which you checked.
- **Generated code.** API types in the consoles come from OpenAPI. Regenerate
  them (`cd api && bun run generate:swagger`, then `bun run build:api` in the
  console) instead of writing them by hand.
- **No secrets, no customer names.** The repository is public, history
  included. Keys, internal addresses and the names of anyone's customers never
  go into code, docs, tests or commit messages.

## Licence

By contributing you agree that your contribution is licensed under the licence
of the folder you change: the [Apache License 2.0](LICENSE) for most of the
repository, MIT for `cli/` ([`cli/LICENSE`](cli/LICENSE)). `ee/` is commercial
and does not take outside contributions.
