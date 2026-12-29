# Data model: First impression (052)

Decisions behind the shapes: [research.md](./research.md). Routes and tools: [contracts/api.md](./contracts/api.md).

## Template (existing table, three new columns)

| Column | Type | Default | Meaning |
|---|---|---|---|
| `useCase` | `String?` | null | One of the ten values below. Null means "not set" and is not the same as `general` on a card |
| `longDescription` | `String` | `''` | Plain text with its line breaks, up to 2000 characters |
| `needs` | `String[]` | `[]` | What must be prepared, one sentence each: up to 6, up to 200 characters, none blank |

One additive migration, no backfill, no index, no table rewrite: `20261229100000_template_texts`. The previous version of the API runs against the new schema.

**Use cases** (`TEMPLATE_USE_CASES`), in this order: `support`, `research`, `documents`, `data`, `marketing`, `commerce`, `website`, `development`, `testing`, `general`. A string column with a type guard, as skill groups are, so a new value needs no migration. An unknown stored value reads as null.

**Rules**

- Writing: null, `''` and `[]` clear a field; an absent key changes nothing. This now holds for the short description too.
- Editing any of the three moves `updatedAt` and nothing else: no version, no restart, no "outdated" mark, no change of the assistant's build fingerprint.
- Reader's rule: `useCase ?? 'general'` for the cover's colours and icon and for the catalogue's filter. A cover without a use case has no label.

## Derived, never stored

| Fact | Rule |
|---|---|
| `assistantOwn` | the id is the Ranch assistant's own template |
| `official` | `audience === 'users'` and not `assistantOwn` |
| open to guests | `official` and registration is open |
| `usersMayCreateAgents` | the User role's agent quota is above 0 |

"Registration is open" is read in one place, `registrationOpen(settings)`: true or `'true'`; unset means closed; always the live value, never the one approved for the assistant.

### What a template is, by audience and registration

| Audience | Registration | Official | Guest sees it | Signed-in person sees it in the catalogue |
|---|---|---|---|---|
| `private` | any | no | no | no |
| `admins` | any | no | no | no |
| `users` | closed | yes | no | yes |
| `users` | open | yes | **yes** | yes |
| any, the assistant's own | any | no | no | no |

A template added for one User only is not official and appears in that person's offer, not in the catalogue. One taken away from a User stays in the catalogue for them and is absent from their offer.

## Template card (what people choosing a template receive)

One shape for the offer and for both catalogue routes: 13 fields, built one by one; a test pins this exact set.

`id`, `name`, `description`, `useCase`, `longDescription`, `needs`, `exampleQuestions`, `skills`, `mcpServers`, `knowledgeBases` (counts), `cpu`, `memory`, `official`

Never in it: creator, audience, image, model, configuration, files, names or ids of skills, tool servers and knowledge bases, dates, facts about the assistant.

## Drawn cover (computed in the console)

Input: the template's id and use case. FNV-1a of the id gives four independent values: the light's x, its y, the tilt, one of three patterns. The use case gives a pair of colours and one line icon, ten in all. No id, while a template is being created, gives a neutral light; no use case gives the colours and icon of `general`. The same function is in both consoles, byte for byte. Nothing is stored or uploaded.

## Template file (`agent.yaml`, format `ranch/v1`)

Four optional keys in `metadata`: `useCase`, `longDescription`, `needs`, `exampleQuestions`.

| Case | Result |
|---|---|
| Export | name, description and all four keys with the present values, empty ones too |
| Import, key absent | nothing is written for it; an upgrade keeps what the operator filled in |
| Import, value not acceptable | the field is left out whole, with a warning that names it |
| Import of a file made before the change | accepted, the fields stay empty |

The cover is not in the file: the console draws it from the use case and the id.

## Client state

| Store | Change |
|---|---|
| admin `template` | records gain the new fields, `official`, `assistantOwn` |
| app `agentOffer` | templates have the card shape |
| app `agent` | gains `listed`: the whole list was read for this account; set by a successful `fetchAll`, cleared by `resetForAccount` |
| app `template` | rewritten: `templates`, `access` (`unknown`, `open`, `signed-in`, `closed`), `usersMayCreateAgents`, `failed`, view state `useCase` and `query`; `fetchAll`, `byId`, `resetForAccount` (does nothing while `access` is `open`; the account change also keeps the page's `useAsyncData` key then) |

`access` becomes `open` after the public route answered 200, `signed-in` after the second route answered, `closed` after 403 for a signed-out visitor. On the server a 403 leaves it at `unknown`: there everybody looks signed out, and only the browser can tell the two apart.

## Product analytics

`install_prompt_copied` gains `{ place: 'hero' | 'closing' | 'guide' }`. No new event. `title` is removed from every event. Own paths are sent as route patterns without the language (`/templates/:id`) under every key that ends in `pathname`, in the event and in the person's profile (`$set`, `$set_once`).
