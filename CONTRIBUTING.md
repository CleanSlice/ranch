# Contributing to Ranch

Bug reports, docs fixes and code are welcome.

## Start

1. Run Ranch locally: the [Quick start](README.md#quick-start), the
   [setup page](https://ranch.cleanslice.org/install), or hand it to a coding
   agent with [`AGENTS.md`](AGENTS.md).
2. Pick an issue labelled
   [`good first issue`](https://github.com/CleanSlice/ranch/labels/good%20first%20issue)
   and comment on it before you start, so two people don't do the same work.
3. Stuck or unsure? Ask in the issue.

## Report a bug

Open an issue: what you did, what you expected, what happened, the Ranch
version (`ranch --version`) and your OS. Remove keys and addresses from logs.
For a security problem, don't open an issue: use
[private vulnerability reporting](https://github.com/CleanSlice/ranch/security/advisories/new).

## Send a change

1. Fork, branch from `main`, make the change with a test where the code has
   tests next to it.
2. Run the checks for what you touched; CI runs everything on the pull request.
   Commands: [`docs/guides/development.md`](docs/guides/development.md).
3. Commit with [Conventional Commits](https://www.conventionalcommits.org/)
   (`fix(app): …`, `docs: …`) and open a pull request into `main`. Say in a few
   plain sentences what changed and how you checked it; add before and after
   screenshots for a UI change.

The engineering rules are in [`CLAUDE.md`](CLAUDE.md). Two that newcomers meet
first: text in `app/` goes through `en.json` ([`docs/i18n.md`](docs/i18n.md);
if you have no Anthropic key for `bun run i18n:sync`, add the English and a
maintainer runs the sync), and seven slices exist in both `admin/` and `app/`,
so a fix in one usually belongs in the other. Never commit a key, an internal
address or a customer's name: the repository is public.

## Licence

Contributions are licensed like the folder they change: Apache-2.0
([`LICENSE`](LICENSE)) for most of the repository, MIT for `cli/`. `ee/` takes
no outside contributions.
