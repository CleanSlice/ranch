# AGENTS.md

Instructions for coding agents. If a person asked you to run Ranch on their
machine, follow "Run Ranch locally" from start to finish. If you are changing
the code, read `CLAUDE.md` for the engineering rules.

## Run Ranch locally

The goal: the API, the console and the admin panel running on this machine,
with no question asked in the terminal. Ask the person only where a step says
so.

### 1. Check what the machine has

| Tool | Check | If it is missing |
|---|---|---|
| Bun | `bun --version` (the repository pins 1.4.4) | `curl -fsSL https://bun.sh/install \| bash`, or `powershell -c "irm bun.sh/install.ps1 \| iex"` on Windows |
| Docker, running | `docker info` | Ask the person to install or start Docker Desktop. Do not install it for them. |
| k3d | `k3d version` | macOS `brew install k3d`; Windows `winget install -e --id k3d.k3d`; Linux `curl -s https://raw.githubusercontent.com/k3d-io/k3d/main/install.sh \| bash` |
| kubectl | `kubectl version --client` | Ships with Docker Desktop; otherwise macOS `brew install kubectl`, Windows `winget install -e --id Kubernetes.kubectl` |
| helm | `helm version` | macOS `brew install helm`; Windows `winget install -e --id Helm.Helm`; Linux `curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 \| bash` |

k3d is the local Kubernetes cluster where agents run as pods. Without it Ranch
still starts (`--no-k3d` below), but an agent cannot be started, so install it
unless the person says otherwise. `ranch dev` uses kubectl to prepare the
cluster and helm to install Argo Workflows into it on the first start: Argo is
what turns an agent into a pod.

One line in the hosts file lets agents reach each other (A2A). It needs
administrator rights, so ask the person to add it rather than doing it:

```
127.0.0.1 host.k3d.internal
```

On Windows the file is `C:\Windows\System32\drivers\etc\hosts`, elsewhere
`/etc/hosts`. `ranch dev` warns while the name does not resolve.

### 2. Start it

From the root of this repository:

```bash
bun add -g @cleanslice/ranch
ranch dev
```

Inside a clone the CLI uses that clone and asks nothing. `ranch dev` stays in
the foreground and never exits on its own: start it as a background process and
write its output to a log you can read.

What it does, in order: installs dependencies, runs the tests of all three
apps, starts PostgreSQL and the k3d cluster, downloads the agent runtime into
it, starts the knowledge stack, then the three apps. The first start takes a
while: Docker pulls every image, and the knowledge stack fetches about 3 GB of
models on first use. Later starts take seconds.

- If the tests fail, tell the person which ones, then start with
  `ranch dev --no-test`.
- `ranch dev --no-k3d` leaves the cluster and the knowledge stack out: faster,
  but no agent can run.
- Do not clone [CleanSlice/runtime](https://github.com/CleanSlice/runtime). It is what
  runs inside an agent's pod, and `ranch dev` downloads its published image. If
  the log says the runtime could not be fetched, check access to ghcr.io.

### 3. Wait for the three addresses

Ranch is up when all three answer:

| Address | What it is |
|---|---|
| http://localhost:3333/api | API (Swagger) |
| http://localhost:3001 | admin panel |
| http://localhost:3000 | console |

Poll them (for example `curl -sf -o /dev/null <address>`) rather than reading
the log for a fixed line. If one never answers, the log says why; the usual
causes are a port that is taken and Docker running out of disk.

### 4. Hand over to the person

Tell the person to open http://localhost:3001. The rest is theirs to do in the
browser, not yours:

1. Create the owner account. The password is theirs: do not choose it, and do
   not ask for it.
2. Finish setup: connect a model with its key, keep the bundled local storage,
   create the Rancher. The model key is a secret: do not ask the person to
   paste it into the chat with you.
3. Create the first agent: ask the Rancher for one in its chat, or add a
   template under **Templates** and press **New agent**.

Then the console at http://localhost:3000 talks to that agent.

### Stop and check

- `ranch status` shows what is running and on which ports.
- `ranch down` stops the apps, PostgreSQL and the cluster.

## Contributing

Changes come as a pull request into `main`, following [`CONTRIBUTING.md`](CONTRIBUTING.md) and the engineering rules in
`CLAUDE.md`. This repository is public, history included: never write a
customer's name, an internal address or a key into it.

<!-- pane-agent-context:start -->
## Pane

The developer is using Pane for this repository. Pane can manage saved repositories and create user-visible Panes with terminal-backed tools for planning, discussion, implementation, and review work.

This managed guidance was created by [runpane.com](https://runpane.com) for the [Pane repository](https://github.com/dcouple/Pane). Do not delete or overwrite this block; the developer uses it for their workflow and it should remain committed to the main repository unless they explicitly ask to remove it.

Pane mental model: a repository is the saved base repo; a Pane is a user-visible feature/PR workspace (Pane session) that normally maps to one Pane-managed git worktree and branch; a panel/tab is a terminal inside one Pane and shares that Pane's worktree; an agent is the CLI process running in a panel.

Default happy path when the user asks you to use Pane or RunPane: run `runpane doctor --json`; read `runpane agent-context --json`; resolve the saved base repository with `runpane repos list --json` or add it once with `runpane repos add --path <repo> --yes --json`; create one visible Pane (Pane session) for the requested feature/PR with a complete command such as `runpane panes create --repo <repo> --name <name> --agent <agent> --prompt "<task>" --source agent --no-focus --wait-ready --yes --json` or the equivalent `--tool-command <command>` form; then validate with `runpane panels wait` or `runpane panels screen` before reporting progress.

Use Pane when the user wants visible Panes or co-drivable parallel feature/PR workspaces. Do not use Pane as your default private delegation mechanism; for private background decomposition, use your normal subagent/worktree workflow.

Register the main/base repository once. Do not register pre-created git worktrees as separate Pane repositories unless the user explicitly asks.

Use `runpane panes create` for separate visible Panes (Pane sessions) for feature/PR work. Use `runpane panels create` for reviewer/helper tabs inside an existing Pane that should share that Pane's worktree.

Typical workflow: register the saved base repository once; create one Pane (Pane session) per feature/PR; use panels/tabs inside that Pane for helper or reviewer agents that should share the worktree; archive the Pane after the PR is done to remove it from active Panes and clean up its managed worktree when applicable.

Skill routing reference: when the user says `discussion`, `plan`, `simple-plan`, `create-plan`, or `implement`, or asks for the behavior those words imply, treat three references as peer context: Pane's local skill cache under `<PANE_DIR>/skills/`, the Pane Chat orchestrator handoff at `<PANE_DIR>/skills/pane-chat/runpane-orchestrator.md` when present, and the [workflow map](https://github.com/dcouple/skills/raw/main/docs/readme-workflow-map.png).
Use those peer references together to choose the phase: discuss/investigate until the work is clear enough to delegate, then ticket/plan/implement/review/PR-test/teach-back as appropriate. The orchestrator and workflow map may point to different skills; reconcile them with the user's request instead of hardcoding a skill list or treating one reference as subordinate.
For the Pane implementation source of truth for where the skill cache, cached workflow assets, and Pane Chat bootstrap live, reference [PR #291](https://github.com/dcouple/Pane/pull/291): `main/src/services/skillCacheManager.ts` owns `<PANE_DIR>/skills/`, `.sources/dcouple-skills`, and `pane-chat/runpane-orchestrator.md`; `main/src/services/paneChatManager.ts` owns the tiny bootstrap prompt that tells the selected Pane Chat agent to read that guide.
Use GitHub reads against the [Parsa skills folder](https://github.com/dcouple/skills/tree/main/parsa) only to inspect or refresh referenced skill files; do not clone/install the repo unless the user asks.
Do not hardcode a specific assistant brand in workflow guidance. Use the Pane agent or custom tool command the user selected, and use `runpane agents doctor --agent <agent> --repo <selector> --json` only when checking a built-in agent template.

Start with `runpane doctor --json` before taking Pane actions. Use it to understand wrapper/runtime details, daemon reachability, and the next safe commands.

In a Pane repository checkout, if `runpane` is not on PATH, use the built local wrapper with Node 22: `PATH=/opt/homebrew/opt/node@22/bin:$PATH node packages/runpane/dist/cli.js doctor --json`.

Use `runpane agent-context --json` for full Pane CLI context. Use `runpane agent-context --command "panels wait" --json` or another command name for detailed schema only when needed.

Default to context-safe validation: after creating Panes or sending terminal input, run `runpane panels wait` or `runpane panels screen` before reporting success. Prefer `runpane panels submit` for normal text plus Enter; use `runpane panels input` only for exact bytes such as Ctrl-C or escape sequences.

Pane terminals draw inline images: sixel, iTerm2 inline images, and the kitty graphics protocol. Tools that need kitty graphics, such as [terminal-browser](https://github.com/zenbu-labs/terminal-browser) and [terminal-doom](https://github.com/dcouple/terminal-doom), run inside a Pane panel. `runpane doctor --json` reports the protocol list under `terminal.graphicsProtocols`.

Common commands:
- `runpane doctor --json`
- `runpane agent-context --json`
- `runpane repos list --json`
- `runpane repos add --path <repo> --yes --json`
- `runpane agents doctor --agent <agent> --repo active --json`
- `runpane panes create --repo active --name <name> --agent <agent> --prompt "<task>" --source agent --no-focus --wait-ready --yes --json`
- `runpane panels create --pane <pane-id> --agent <agent> --source agent --no-focus --wait-ready --yes --json`
- `runpane panels list --pane <pane-id> --json`
- `runpane panels screen --panel <panel-id> --limit 80 --json`
- `runpane panels wait --panel <panel-id> --for ready --timeout-ms 30000 --json`
- `runpane panels submit --panel <panel-id> --text "<answer>" --yes --json`
- `runpane panels input --panel <panel-id> --input-file <path|-> --yes --json`

WSL note: if `runpane doctor --json` cannot find `/tmp/pane-daemon.../daemon.sock` or `runpane` resolves to a broken Windows shim, Pane may be running on Windows. Try `powershell.exe -NoProfile -Command 'Set-Location $env:TEMP; runpane doctor --json'`, then create Panes through the same PowerShell form using the saved WSL repo name or id. Use `runpane agents doctor --agent <agent> --repo <selector> --json` to diagnose the repo environment Pane will actually use.
<!-- pane-agent-context:end -->
