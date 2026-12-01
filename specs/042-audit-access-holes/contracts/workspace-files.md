# Contract: secret stores in workspace files (Story 3)

FR-010 … FR-013. `S/` = `api/src/slices/`. Applies to every caller: Owner,
Admins, Users with a ticked file ability, the assistant, the agent's own
token. Write-only is for everybody (`S/setup/writeOnly/writeOnly.ts:1-21`).

## Denied paths

Relative to `agents/<agentId>/`:

| Path | Holds | Writer |
|---|---|---|
| `data/secrets/` (folder) | agent and per-person secrets, tool-server OAuth bundles (file provider) | `S/agent/secret/data/fileSecret.gateway.ts:23,62,71,87` |
| `data/channels/` (folder) | Telegram `botToken` (`telegram.json`), channel status | `S/agent/agentChannel/data/agentChannel.gateway.ts:21,23,71,78` |
| `data/channels.json` | legacy channel settings with `telegram.botToken` | read-only fallback, `agentChannel.gateway.ts:26` |
| `browser-state/` (folder) | a person's browser cookies and storage state | `S/browser/data/browser.gateway.ts:238,241` |

## Matching (FR-012)

The caller's path is normalised before comparison: percent-decoded once,
`\` → `/`, empty and `.` segments dropped, trailing `/` dropped, compared
lower-case. `..` stays refused by `assertSafePath` as today. So all of these
match `data/secrets/u.json`: `data/secrets/u.json`, `./data/secrets/u.json`,
`data//secrets/u.json`, `data\secrets\u.json`, `Data/Secrets/U.json`,
`data%2Fsecrets%2Fu.json`, `data/secrets/` (the folder).

## Responses per surface

Refusal sentence (`SECRET_STORE_REFUSAL`, `S/agent/file/domain/secretStorePaths.ts`):

```text
This file holds stored secrets and is write-only. Change them in the agent's
Secrets or Channels settings.
```

| Surface | Route / tool (file:line today) | Denied path |
|---|---|---|
| list | `GET agents/:id/files` (`file.controller.ts:74`), `list_agent_files` (`file.tool.ts:114`) | entries left out; no marker that they exist |
| read | `GET …/files/content` (`:100`), `read_agent_file` (`:161`) | 403 / `err(refusal)` |
| write / create | `PUT …/files/content` (`:123`), proposals (`fileProposal.service.ts:294`), `write_agent_file` (`:212`), `create_agent_file` (`:255`) | 403 / `err(refusal)`, before any proposal is stored |
| delete | `DELETE …/files/content` (`:147`), `DELETE …/files` selection (`:168`), `delete_agent_file` (`:777`) | single file: 403 / `err`; a folder or selection: deletes everything else, skips the secret keys |
| raw / open link | `POST …/files/open-link` (`:305`), `GET …/files/raw` (`:333`) | mint: 403; raw with an older link: 403 |
| export | `GET`/`POST …/files/export` (`:271`, `:286`), `export_agent_files` (`file.tool.ts:923`) | secret keys skipped; when any were, the zip holds `SECRET_STORES_NOT_EXPORTED.txt` (below); an agent with nothing else yields an empty zip plus that note, not an error |
| import | `fileImport.controller.ts:100-400`, `import_agent_files` (`file.tool.ts:341`) | archive entries for denied paths skipped and listed in the plan as skipped; replace mode never removes an existing secret store |
| sync guard | `file.controller.ts:248-251`, `file.tool.ts:891-894` | denied paths left out of "at risk" |
| search | none exists | — |

Export note content:

```text
Stored secrets are write-only and are not exported: the agent's secrets, its
channel settings and saved browser sessions. Set them again on the target
agent through its Secrets and Channels settings.
```

The admin console shows route refusals through the global error toast; no
admin UI change beyond that.

## Census (FR-013)

`S/setup/writeOnly/writeOnly.census.spec.ts` gains a section: a `*.controller.ts`
or `*.tool.ts` that injects `IFileGateway` directly fails unless filed with the
reason. Filed: `agent/agent/agent.controller.ts`, `agent/agent/agentAdmin.tool.ts`
(wipe), `bridle/bridle.controller.ts` (`data/sessions/`),
`usage/usage.controller.ts` (`data/usage.json`), `rancher/rancher.tool.ts`
(unused). The file-slice surfaces hold `WorkspaceFiles`. Adding the bare name
to `SECRET_BEARING` is not done: its row-presenter check cannot see file
content (research R4).

## Internal callers, unchanged

`AgentChannelGateway`, `BrowserGateway`, `FileSecretGateway` (own S3 client),
the bridle transcript reader, chat sync, usage, the paddock envelope, wipe,
seed, resync and skill sync keep `IFileGateway` and their fixed paths.
