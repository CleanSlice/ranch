# Data Model: Fast page transitions in the admin console

Client state only. No table, no API route, no SDK type changes.

## Load state

What one data part of a page is showing. Derived, never stored.

| State | When | What the operator sees |
|-------|------|------------------------|
| `loading` | no content yet, and the request is open or has not started | the part's placeholder |
| `shown` | there is content, whatever the request is doing | the content |
| `empty` | no content, and the server has answered | the part's empty state |
| `failed` | no content, and the request failed | "could not be loaded" and a retry |

Inputs of the rule (`partState` in `admin/slices/common/utils/partState.ts`):

- `status`: the request's status: `idle`, `pending`, `success`, `error`
- `hasContent`: whether the store holds something to draw for this part

Rules:

- `hasContent` wins: content on screen is never replaced by a placeholder or an error because a refresh is running or failed.
- `idle` is `loading`. With a non-blocking request the status is `idle` until just before the first render.
- For one record, "not found" is the `empty` state: it is said only after `success` without a record.
- A refresh that fails behind content is reported next to the content, not as a state of the part. The function returns it as a separate flag, `refreshFailed`.

Transitions:

```text
loading -> shown | empty | failed
failed  -> loading (retry) -> shown | empty | failed
empty   -> shown (something was created, or a refresh found rows)
shown   -> shown (refresh), -> empty (the last row was removed)
```

`shown -> loading` does not exist. That is story 2.

## Stores that start keeping what they fetch

A store that already keeps its collection is not listed: `agent`, `template`,
`skill`, `user`, `setting`, `knowledge`, `templateFile`, `mcpServer`,
`apiKey`, `session`. For the last three only the component changes.

### `llm` store

- `fetchById` upserts the credential it returns into `items`, and the store gains `byId(id)`. Today the edit page draws the value the request returned.

### `chat` store

Today it keeps nothing: `list`, `listOwn` and `getById` return rows to the caller.

- `sessions`: conversations by id. `list`, `listOwn` and `getById` upsert into it.
- `views`: one entry per list on screen, keyed by where the list is and its filters.
  - key: scope (`all` or an agent id) plus the query (search, channel, archived, internal, page)
  - value: the ordered ids of the rows, `total`, and the scope (`supervised` or `own`)
  - A view is replaced whole by each answer for its key. Rows are read from `sessions` by id.
- `counts`: per list scope and base filter, the number per channel.
- Only the most recent views are kept, 20 of them. The reason for a cap: the key includes free-text search, so an uncapped map grows with every keystroke. The reason for 20: it holds a working session's few lists and their pages, and a view that falls out costs one placeholder, not an error.
- An account change clears all three, with the other stores (`resetForAccount`, as `docs/state.md` "An account change" requires).

### `paddockEvaluation` and `paddockScenario` stores

Each keeps a single collection that the last fetch overwrites, although the
lists are filtered by template and agent. A list scoped to one template would
show another template's rows on return.

- Keep rows by id, and `views` keyed by the filter (template id, agent id), each an ordered list of ids. Same shape as the chat store, without pagination. No cap is needed: the keys are ids of things that exist, not free text.

## Form seed (class C)

Not stored; a rule for the six forms that fill themselves from a record.

| Field | Meaning |
|-------|---------|
| seeded for | the identity of the record the fields were last filled from (an id, or the settings group) |
| touched | whether the operator has changed any field since |

Rules:

- Fields are filled when a record arrives and `seeded for` is not that record.
- Fields are never filled when `touched` is true for the same record.
- Submit is disabled while the part is `loading` or `failed`.
- After a successful save the form is seeded again from what the server returned.

## Check allow list (`scripts/async-data-check.allow.json`)

| Field | Meaning |
|-------|---------|
| `file` | path of a component that still awaits a data request |
| `reason` | why it is allowed to, in one sentence |
| `task` | the id of the task that removes it |

An entry without all three fails the check. An entry whose file no longer
awaits anything also fails it, so the list cannot go stale.
