# @cleanslice/ranch

Thin CLI wrapper for the Ranch monorepo. Replaces the most-used `make` targets with a single `ranch` command.

## Commands

```
ranch dev [api|app|admin]   Start dev servers (all by default)
ranch up                     Start without running the tests
ranch upgrade                Update the CLI (checks GitHub for a newer version, installs via npm or bun)
ranch down                   Stop dev servers, postgres and k3d
ranch stop                   Alias for down
ranch db <action>            start | stop | reset | studio
ranch generate               Regenerate Prisma schema from slices
ranch status                 Show what's currently running locally
ranch where                  Show which Ranch root the CLI is using
```

`ranch dev` also accepts `--no-k3d` (skip starting k3d), `--no-install` (skip installing dependencies) and `--no-test` (skip running the tests).

With the cluster, `ranch dev` also downloads the agent runtime image (`ghcr.io/cleanslice/runtime:latest`) into it, and updates it on every start. Agents then start from that copy, without network access. There is no need to clone the runtime repository.

Run `ranch --help` or `ranch <cmd> --help` for the full list.

### The banner

`ranch` without a command, `ranch dev` and `ranch up` begin with a banner:

```text
  ██████   █████  ███    ██  ██████ ██   ██
  ██   ██ ██   ██ ████   ██ ██      ██   ██
  ██████  ███████ ██ ██  ██ ██      ███████
  ██   ██ ██   ██ ██  ██ ██ ██      ██   ██
  ██   ██ ██   ██ ██   ████  ██████ ██   ██

  cli      v0.1.18
  ranch    v0.3.210
  project  ~/code/ranch
  api      http://localhost:3333/api
  app      http://localhost:3000
  admin    http://localhost:3001

  ranch dev · ranch status · ranch down · ranch --help
```

- `cli` is the version of this package.
- `ranch` and `project` are the checkout the command works on (see [the resolution order](#first-run--auto-setup)) and the version in its `package.json`. Both are left out while no checkout is known. Your home folder is written as `~`. The name in another person's home, and a folder above the project that is named after you, are written as `…`, so you can share a picture of your terminal.
- The addresses are the ones a local start is going to open, so only `ranch dev` and `ranch up` list them, and with a target only its own. The API's port comes from `api/.env`. When a port is taken, Nuxt may choose another and prints it below.

It appears only in a terminal: output sent to a file or to another program stays as it was. In a window narrower than 55 columns it is one line, `RANCH v0.1.18`. There is no switch of its own; `NO_COLOR`, `TERM` and `CI` below change it.

## Install

Install globally so the `ranch` command is available everywhere:

```bash
npm i -g @cleanslice/ranch
# or
bun add -g @cleanslice/ranch
pnpm add -g @cleanslice/ranch
yarn global add @cleanslice/ranch
```

> **Note: the `-g` (global) flag is required.** Without it the package
> is installed only into a project's local `node_modules/.bin` and
> the `ranch` command will not be on your `$PATH` — you'd have to
> invoke it with `npx ranch …`.

Verify:

```bash
ranch --help
```

On macOS and Linux, after `bun add -g`, the first command you run in bash or zsh
adds bun's global folder to your shell's startup file, once, and says so in a
box. Bun itself does that only when it was installed by its own script. In
another shell, add `~/.bun/bin` to `PATH` yourself.

## First run — auto-setup

The first time you run `ranch <command>` outside of a Ranch checkout,
the CLI offers to set one up:

- **Clone `CleanSlice/ranch`** into a directory of your choice and
  optionally run `bun install` there.
- **Point at an existing local copy** if you've already cloned it
  somewhere.

The chosen path is cached at:

- `~/.config/ranch/config.json` on macOS / Linux
- `%APPDATA%\ranch\config.json` on Windows

Subsequent `ranch` commands work from anywhere — no need to `cd` into
the project. Inspect / re-discover with `ranch where`.

Resolution order (first match wins):

1. `RANCH_ROOT` environment variable
2. `package.json#name === "ranch"` walking up from the current directory
3. The cached path from the config file
4. Interactive setup

## Environment variables

Every non-internal environment variable read by `cli/src`:

- `RANCH_ROOT` — Explicit path to a Ranch checkout; checked before directory walk-up and cached config (default: unset).
- `RANCH_NO_UPDATE_CHECK` — Set to `1` to disable both CLI and platform update checks (default: unset; update checks run unless `CI` is set).
- `RANCH_SKIP_PLATFORM_UPDATE` — Set to `1` to skip platform repository update checks while keeping CLI update checks (default: unset).
- `CI` — When set to a non-empty value, disables CLI/platform update checks and the banner, and skips automatic shell `PATH` setup (default: unset).
- `NO_COLOR` — When set, output has no colour, the banner included; `--no-color` does the same for the CLI's own lines in one command, not for the tests and servers it starts (default: unset).
- `TERM` — `dumb` switches the banner off (default: set by the terminal).
- `XDG_CONFIG_HOME` / `APPDATA` — Base directory for `ranch/config.json` on macOS/Linux vs Windows (defaults: `~/.config` on macOS/Linux; `~/AppData/Roaming` on Windows).
- `XDG_CACHE_HOME` / `LOCALAPPDATA` — Base directory for CLI update-check cache files on macOS/Linux vs Windows (defaults: `~/.cache/ranch` on macOS/Linux; `~/AppData/Local/ranch/cache` on Windows).
- `BUN_INSTALL` — Checked by `ranch upgrade` when detecting a Bun-installed CLI (default: unset).
- `GITHUB_TOKEN`, `GH_TOKEN`, `GHCR_PAT`, `CR_PAT` — Checked in order (environment, then `.env.project`) for GHCR authentication before falling back to `gh auth token` (default: unset).
- `GITHUB_USER`, `GH_USER`, `GITHUB_USERNAME` — Checked in order (environment, then `.env.project`) for the GHCR username before falling back to `gh api user` (default: unset).

## Local development

The CLI is intentionally **not** a bun workspace of the ranch monorepo —
keeping it out means `turbo dev` never tries to spawn it as one of the
dev tasks. Install its deps independently:

```bash
cd cli
bun install
bun run start -- --help        # runs src/cli.ts directly via bun
```

To link your working copy as if it were globally installed:

```bash
cd cli
bun link
bun link @cleanslice/ranch     # run from any other directory
```

## Standalone binary

Bun can compile the CLI to a single self-contained executable:

```bash
cd cli
bun run compile
# produces ./dist/ranch — copy it anywhere on $PATH
```

The compiled binary still shells out to `bun`, `docker`, `k3d`, `kubectl`,
so those tools must be present on the host.

## Publishing to npm

Releases are automated by `.github/workflows/publish-cli.yaml`.

The workflow publishes through **npm Trusted Publishing** (OIDC): GitHub
Actions proves to npm which repo and workflow is running, so there is no
`NPM_TOKEN`, no 2FA prompt and nothing that expires. Releasing is merging a
version bump to `main`; nobody needs an npm account for that.

**One-time setup (done once by an owner of `@cleanslice/ranch`):**

1. On npmjs.com open the package → **Settings → Trusted Publisher →
   GitHub Actions** and enter: organization `CleanSlice`, repository `ranch`,
   workflow filename `publish-cli.yaml`, environment empty.
2. The workflow file name is part of that binding — do not rename it.
3. The repository **must be public** — npm provenance refuses to verify
   packages built from private GitHub Actions runs.

Classic "Automation" tokens are deprecated by npm and granular tokens expire
after at most 90 days; neither is needed with the trusted publisher. To give
someone npm-side rights (deprecating versions, changing settings) an owner runs
`npm org set cleanslice <user> developer`.

**To cut a release:**

```bash
# 1. Bump the version in cli/package.json (semver)
cd cli
npm version patch          # or minor / major  → edits package.json
cd ..

# 2. Commit and push/merge the version bump to main
git add cli/package.json
git commit -m "chore(cli): release v$(node -p "require('./cli/package.json').version")"
git push
```

Merging a version bump under `cli/` to `main` triggers `.github/workflows/publish-cli.yaml`, which:

- checks out `main`,
- installs deps with bun,
- runs `bun run build` and verifies `node dist/ranch.mjs --version` matches `cli/package.json`,
- runs `npm pack --dry-run`,
- runs `npm publish --provenance --access public` from `cli/`,
- creates and pushes the `cli-v<version>` git tag,
- creates the `Ranch CLI v<version>` GitHub release (`--latest=false`).

Do not create and push a `cli-v*` tag by hand — `publish-cli.yaml` creates that tag after publishing, and a manual tag push triggers a duplicate publish of the same version.

**Manual publish (one-off, e.g. to test on the `next` dist-tag):**
GitHub → **Actions → Publish CLI → Run workflow** and pick a dist-tag.

**Installing the published CLI:**

```bash
npm install -g @cleanslice/ranch
ranch --help
```

## License

MIT — see [`LICENSE`](LICENSE).

That covers this package and nothing else. The CLI is a launcher: it clones the
Ranch repository, drives `docker`, `k3d` and `bun`, and the bundle published
here contains no code from the Ranch platform itself. The rest of the
`CleanSlice/ranch` repository is under the Apache License 2.0, apart from `ee/`.
