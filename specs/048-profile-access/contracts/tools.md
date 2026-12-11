# Assistant tools: profile access (048)

Per docs/agent-tools.md: in the slice, with `topic`, `title`, `template` and
`effect`, judged for the party the call is made for (never the agent's own
token), `confirm` on anything destructive, no secrets in results, and a spec
beside each tool file. Topic for all five: `ToolTopics.UsersKeys`.

| Name | Effect | Who | Title | Template |
|---|---|---|---|---|
| `get_user_templates` | read | Admin | Show which templates a user gets | Which templates does «email» get? |
| `set_user_templates` | write | Admin | Change which templates a user gets | Give «email» the «template» template |
| `get_user_agent_quota` | read | Admin | Show a user's agent quota | How many agents may «email» create? |
| `set_user_agent_quota` | write | Admin | Set or reset a user's agent quota | Let «email» create «n» agents |
| `set_role_agent_quota` | write | Owner | Set how many agents every user may create | Let every user create «n» agents |

## Inputs and results

- `get_user_templates { user }` → the GET view of contracts/api.md, names
  only, no ids the person did not ask for.
- `set_user_templates { user, add?: string[], remove?: string[], clear?: string[], agents?: 'keep' | 'deny', confirm?: boolean }`
  — a change relative to the current state (the tool reads, merges and
  writes with the version, so a chat never has to restate the whole list).
  - If the change takes away templates the account owns agents built from
    and `agents` is absent: no change; the result names the agents and tells
    the assistant to ask the person "keep or deny?".
  - `agents: 'deny'` without `confirm: true`: no change; the result says what
    denying will do and asks for confirmation.
- `get_user_agent_quota { user }` → quota, source, owned, over.
- `set_user_agent_quota { user, quota?: number, reset?: boolean }` — exactly one
  of the two. A quota below owned is saved and the result says by how much
  the account is over.
- `set_role_agent_quota { quota }` — Owner only; the result says how many Users
  follow the role and will get the new number.

## Gating

- A template or user the person cannot see is answered as not existing.
- An Administrator naming an Administrator or the Owner gets the
  `ACCESS_NOT_EDITABLE` refusal in words.
- Every write is the same service call the console makes; nothing is checked
  only in the tool.
