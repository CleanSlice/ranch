# Contract: routes and tools whose answer or refusal changes

Only observable changes. Route paths are today's; the implementing pull request confirms each by symbol. Every refusal carries a machine-readable `code` beside its sentence, in the style of `ASSISTANT_BUILT_FROM`.

## Answers that lose something

| Where | Change | Finding |
|---|---|---|
| Browser session tools and console routes | no `cdpUrl` unless the caller is the agent's own runtime token | A11 |
| Hub list and status routes | no connected-browser count unless the caller manages the agent | A30 |
| Template read (route and tools) | manifest always masked | A25 |
| Statistics that name agents | no deleted agents for an account with access lists on record | A26 |
| Knowledge search through the shared pool | only passages of the asked base's sources | A14 |
| File tools, for a person who manages only by a granted ability | transcript paths not listed, not readable | A21 |

Both console SDKs are regenerated for A11 and A30; types are not hand-written.

## Bytes sent to a browser (A3, A9)

Every handler that writes stored or uploaded bytes sends: the recorded type only when it is on the safe list (PDF, PNG, JPEG, GIF, WebP, plain text, Markdown, CSV), otherwise `application/octet-stream` as an attachment; `X-Content-Type-Options: nosniff`; a sandboxing content policy; no caching. The attachment route answers 404 for an id that is not a UUID or an object without the upload's metadata.

## New refusals

| Action | Refused for | Code | Finding |
|---|---|---|---|
| Any token whose algorithm is not the installation's | everybody | 401 as for a bad signature | K4 |
| Tool call with a declared argument of the wrong shape | everybody | tool error naming the argument | A2 |
| Issue an API key | an account with access lists | `KEY_ISSUER_LIMITED` | A19 |
| Issue an API key with an administrator scope | anybody but the Owner | `KEY_SCOPE_OWNER_ONLY` | A19 |
| Write an Owner-only setting (list in data-model) | an Admin | the existing Owner-only refusal, with the entry's reason | A16, A20 |
| Leave an account unlimited | a limited Admin | the existing ceiling refusal | A40 |
| Change an account's assistant setting to a state wider than the editor's | a limited Admin | the existing ceiling refusal | A41 |
| Read or continue a share conversation | any credential but the visitor's proof or a managing console session | 403 | A6, A39 |
| Write a personal tool-server connection | anybody but its person and the Owner | `SUBJECT_NOT_YOURS` | A23 |
| Save or call an outside address that fails the rule | everybody | `OUTSIDE_ADDRESS_REFUSED` with `reason` (`scheme`, `credentials`, `private_host`, `private_address`, `unresolved`, `redirect`) | A15, A24, A35, K7 |
| Install a template whose manifest leaves its archive | everybody | `TEMPLATE_PATH_OUTSIDE_ARCHIVE` | A17 |
| Create, import or install a template whose id is not one segment | everybody | `TEMPLATE_ID_SHAPE` | A18 |
| Write a template file on a secret-store path | everybody | the existing secret-store refusal | A22 |
| Cross-site form post to a public route that writes | everybody | 415 for a non-JSON body, 403 for a foreign origin | A28 |
| Second first-setup request | everybody | the existing "setup is finished" answer | A27 |
| Delete a source or base the index did not confirm | — | `INDEX_DELETE_UNCONFIRMED`; the row stays | A38 |

A refusal says what was refused and what to do; it never names something the person could not otherwise see, and an unauthenticated page never shows a remote server's answer (FR-033, FR-055).

## New or changed calls

| Call | Who | What | Finding |
|---|---|---|---|
| Read what an agent is built from, with a fingerprint | Owner | template, skills, tool servers, model credential, knowledge, workspace files changed by others | A5 |
| Promote to assistant | Owner | must carry the fingerprint just read; a stale one is refused and the list is returned again | A5 |
| `set_agent_admin` tool | for the Owner | same service method, same fingerprint, `confirm` | A5 |
| Mint an embed token | key holder | a plain token is given at most 7 days and the answer says the life it got | A29 |
| Change a password; disable or delete an account | as today | also ends that account's sessions (all but the caller's own on a self-change) | A7 |
| Delete a source or base with `force` | Owner | removes the row when the pool is gone; `confirm` on the tool | A38 |
| Internal host list | Owner | read and write through settings and the settings tools | K7 |
| Share conversation handshake | visitor | presents a proof; a legacy id is exchanged for a proof once, for 30 days | A39 |

## Tool dispatcher (A2)

Before a tool runs, its arguments are parsed with the schema the tool declares. Undeclared keys are dropped. A declared key of the wrong shape refuses the call. A missing `confirm` on a tool that requires it answers with today's sentence. `tool-arguments.spec.ts` walks every registered tool with one undeclared key and one wrong-typed key.
