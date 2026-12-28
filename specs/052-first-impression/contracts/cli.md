# CLI contract: First impression (052)

`@cleanslice/ranch` 0.1.18. Reasons: [research.md](../research.md), section H.

## When the banner appears

| Command | Terminal | File, pipe, `CI` set, `TERM=dumb` |
|---|---|---|
| `ranch` | banner, then the list of commands | as before |
| `ranch dev`, `ranch dev api\|app\|admin`, `ranch up` | banner before the first question | as before |
| `ranch dev <unknown>` | the present error, no banner | as before |
| `--help`, `--version`, `-v`, any other command | as before | as before |

Streams, the list of commands and exit codes do not change. `ranch` without a command still prints "No command specified." and exits with 1.

## What it shows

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

| Line | Shown when | Taken from |
|---|---|---|
| `cli` | always | the CLI's own package |
| `ranch` | a project folder is known | `package.json` of the folder |
| `project` | a project folder is known | the same search the start uses; the home part becomes `~`, the name in another home and a folder above the project named after the person become `…`; a long path keeps its end |
| `api`, `app`, `admin` | a local start with a known folder; with a target only its own line | the port list `ranch status` uses; the API's port from `api/.env`, else 3333 |

**The box about PATH** (macOS and Linux, the first run after `bun add -g`) comes after the banner, once. Today it comes first and repeats at every start.

## Forms

| Condition | Form |
|---|---|
| 55 columns or more | as above |
| fewer than 55 | one line: `RANCH v0.1.18` |
| `NO_COLOR` set, `--no-color`, or fewer than 256 colours | the same text without colour |

With the banner on screen the header of the command list reads `Ranch project CLI (ranch)`, so the CLI's version appears once.

## Limits

- Only file reads: no network, no git, no child process. Under 0.1 s.
- A failure while preparing the banner is silent, and the command runs as before.
- The addresses are the intended ones. When a port is taken, Nuxt may choose another and prints it below.
