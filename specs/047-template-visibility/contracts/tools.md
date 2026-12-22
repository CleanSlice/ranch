# Assistant tools: template audience (047)

All judged for the party the call is made for (docs/agent-tools.md).

## Changed

| Tool | Needs | Change |
|---|---|---|
| `list_templates` | — | only visible templates; each with `audience`, creator name, `yours` |
| `get_template`, `list_template_files`, `read_template_file`, `export_template` | see | invisible → "not found" |
| `update_template`, `set_template_skills`, `set_template_mcps`, `set_template_tools`, `write_template_file`, `delete_template`, `restart_template_agents` | manage | visible but not manageable → "this template belongs to «name»; only they or the Owner can change it" |
| `create_template`, `install_template_from_git` | — | optional `audience`, default private; caller is the creator |
| `preview_template_install_from_git` | — | an invisible id reads as taken, no detail |
| `create_agent` | see | invisible template → "not found" |

## New: `set_template_audience`

- topic `ToolTopics.Templates` (the topic the other template tools use),
  effect `write`, title "Change who sees a template", template "Offer
  «template» to users".
- input `{ template, audience: 'private' | 'admins' | 'users', agents?: 'keep' | 'deny', confirm?: boolean }`.
- Lowering from users with User agents built from it and no `agents`: no
  change; the result names the agents and asks the person keep or deny.
- `agents: 'deny'` without `confirm: true`: no change; says what will happen.
