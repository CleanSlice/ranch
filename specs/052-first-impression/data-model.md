# Data model: First impression (052)

Decisions behind the shapes: [research.md](./research.md). Routes and tools: [contracts/api.md](./contracts/api.md).

## Template (existing table, four new columns)

| Column | Type | Default | Meaning |
|---|---|---|---|
| `useCase` | `String?` | null | One of the seven values below. Null means "not set" and is not the same as `general` on a card |
| `longDescription` | `String` | `''` | Plain text with its line breaks, up to 2000 characters |
| `needs` | `String[]` | `[]` | What must be prepared, one sentence each: up to 6, up to 200 characters, none blank |
| `picture` | `String?` | null | `<hash>.<png\|jpg\|webp>` of the uploaded picture; null means the drawn one |

Two additive migrations, no backfill, no index, no table rewrite: `20261229100000_template_texts` (the first three) and `20261229110000_template_picture`. The previous version of the API runs against the new schema.

**Use cases** (`TEMPLATE_USE_CASES`): `support`, `research`, `documents`, `data`, `marketing`, `development`, `general`. A string column with a type guard, as skill groups are. An unknown stored value reads as null.

**Rules**

- Writing: null, `''` and `[]` clear a field; an absent key changes nothing. This now holds for the short description too.
- `picture` is not accepted by the create or update body. Its only writer is `setPicture(id, picture | null)`.
- Editing any of the four moves `updatedAt` and nothing else: no version, no restart, no "outdated" mark, no change of the assistant's build fingerprint.
- Reader's rule: `useCase ?? 'general'` for the drawn picture and for the catalogue's filter.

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

One shape for the offer and for both catalogue routes. Built field by field; a test pins this exact set.

`id`, `name`, `description`, `useCase`, `longDescription`, `needs`, `exampleQuestions`, `skills`, `mcpServers`, `knowledgeBases` (counts), `cpu`, `memory`, `pictureUrl`, `official`

Never in it: creator, audience, image, model, configuration, files, names or ids of skills, tool servers and knowledge bases, dates, facts about the assistant.

## Uploaded picture

| | |
|---|---|
| Object | `template-pictures/<templateId>/<hash>.<ext>` in the installation's private bucket |
| Hash | first 32 hex characters of the SHA-256 of the cleaned bytes |
| Accepted | PNG, JPEG, WebP by signature; up to 1,048,576 bytes; 1 to 4096 px a side; not an animated WebP |
| Kept from the file | the picture itself, transparency, a JPEG's orientation number and its Adobe colour mark |
| Removed | place, device, author, comments, colour profile, anything after the end mark |

**States**: drawn → uploaded → replaced (new hash, the old object deleted) → removed (drawn again). Deleting the template deletes its object, also where storage is reached through a cloud role. Uploading files, installing, upgrading, restarting and syncing agents do not touch it. A copy of a template gets an object of its own.

**Picture token**: `{ typ: 'template-picture', templateId, v }`, `iat` floored to the hour, valid 2 hours from it, so between one and two hours.

## Drawn cover (computed in the console)

Input: the template's id and use case. FNV-1a of the id gives four independent values: the light's x, its y, the tilt, one of three patterns. The use case gives a pair of colours and one line icon. The same function is in both consoles, byte for byte.

## Template file (`agent.yaml`, format `ranch/v1`)

Four optional keys in `metadata`: `useCase`, `longDescription`, `needs`, `exampleQuestions`.

| Case | Result |
|---|---|
| Export | name, description and all four keys with the present values, empty ones too |
| Import, key absent | nothing is written for it; an upgrade keeps what the operator filled in |
| Import, value not acceptable | the field is left out whole, with a warning that names it |
| Import of a file made before the change | accepted, the fields stay empty |

The picture is not in the file.

## Client state

| Store | Change |
|---|---|
| admin `template` | records gain the new fields, `official`, `assistantOwn`, `pictureUrl`; `setPicture`, `removePicture` upsert the returned record |
| app `agentOffer` | templates have the card shape |
| app `agent` | gains `listed`: the whole list was read for this account; set by a successful `fetchAll`, cleared by `resetForAccount` |
| app `template` | rewritten: `templates`, `access` (`unknown`, `open`, `signed-in`, `closed`), `usersMayCreateAgents`, `failed`, view state `useCase` and `query`; `fetchAll`, `byId`, `resetForAccount` (does nothing while `access` is `open`; the account change also keeps the page's `useAsyncData` key then) |

`access` becomes `open` after the public route answered 200, `signed-in` after the second route answered, `closed` after 403 for a signed-out visitor. On the server a 403 leaves it at `unknown`: there everybody looks signed out, and only the browser can tell the two apart.

## Product analytics

`install_prompt_copied` gains `{ place: 'hero' | 'closing' | 'guide' }`. No new event. `title` is removed from every event. Own paths are sent as route patterns without the language (`/templates/:id`) under every key that ends in `pathname`, in the event and in the person's profile (`$set`, `$set_once`).
