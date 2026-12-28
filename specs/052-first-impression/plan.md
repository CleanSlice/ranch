# Implementation Plan: First impression

**Branch**: `feat/RANCH-117-first-impression` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

**Input**: `specs/052-first-impression/spec.md`. Builds on v0.3.209.

## Summary

Eight stories in seven pull requests, each released on its own. The app gets one direct way into the console (a redirect before anything is painted, one header geometry), one pair of button looks on the landing, a closing section that hands over the install prompt, a static scheme of what an agent is connected to, and links in the row of technologies. The command line prints a banner made of facts it can read from files.

Templates gain a use case, a longer description, a list of needs and an uploaded picture, shown on one card in both consoles; a template without a picture gets the approved drawn cover, computed from its id. Templates offered to Users form a public catalogue, rendered on the server, open to guests while registration is open. "Official" is one rule on the server, guests receive a hand-written list of fields, and every address that is not open answers the same 404.

## Technical Context

**Language/Version**: TypeScript 5 (api: NestJS 11; app and admin: Nuxt 4, Vue 3; cli: Bun build for Node 18+)

**Primary Dependencies**: Prisma, zod (tool input), Pinia and the hey-api SDK in both consoles, `@nuxtjs/i18n` in app, citty and consola in the CLI. **No new dependency**: pictures are cleaned by our own code (research E2), four brand marks are copied as paths with a notice (B3)

**Storage**: PostgreSQL, four new columns on `Template` in two additive migrations; uploaded pictures in the installation's private bucket under `template-pictures/`

**Testing**: jest in `api`; `bun test` in app, admin, `scripts/` and `cli`; browser scripts in `specs/052-first-impression/e2e/`

**Target Platform**: the Ranch API (one process), both consoles in current Chrome, Firefox and Safari, the CLI on Windows, macOS and Linux

**Project Type**: web service, two web consoles and a command line

**Performance Goals**: the landing's largest element at most 5 % later than on v0.3.209 (SC-010); the banner under 0.1 s (SC-009); a public list costs three small reads

**Constraints**: the API runs as one process with 768 MiB, so it never decodes a picture; the app's server does not see the session; statistics never receive a template's name, id or title; the repository is public, so no real names

**Scale/Scope**: tens of templates, a catalogue of up to about 30 before it needs a route per item; about 60 files in `api`, 50 in `app`, 25 in `admin`, 8 in `cli`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | How this plan meets it |
|---|---|
| I. The slice is the unit | Texts, picture, card and the rule of "official" live in `api/src/slices/agent/template`. The catalogue is a leaf slice of its own that calls exported services of `template`, `setting` and `agentQuota`. "Registration is open" moves into `setting`, and sign-up asks it there. |
| II. Twin consoles | `agent`, `common`, `setup`, `user` are twins. The card, details and cover change in both consoles; the cover is byte-identical and held by a test. App only, with the reason in the PR: the landing, the way into the console (admin has one layout, nothing jumps), `safeRedirect` (copied **from** admin, closing a gap). |
| III. Secrets stay behind `api/` | No key reaches a console. The picture's address carries a token for one picture, refused as a session and never put into a tool's result. Guests get a named list of fields; names of skills, tool servers and knowledge bases never leave. Hidden data of an uploaded picture is removed before it is stored. |
| IV. One entity, one store | Templates live once in the admin store, once in the app's catalogue store; the offer stays in `agentOffer`. Picture writes upsert the returned record. Loading state only in `useAsyncData`. |
| V. The console is a window, the chat is the hands | `create_template` and `update_template` gain the texts, `remove_template_picture` is new, four tools say what becomes public before doing it. Uploading a file has no tool, by the rule for files from a person's machine. |
| VI. English is the source | New texts in `en.json` of `common`, `template` and `agent`; `ru` by `i18n:sync`, two labels shortened by hand afterwards. Admin and CLI stay English. Texts of a template are shown as written. |
| VII. A rule stays a rule | Official, open to guests, what a guest may do, the drawn cover, the picture's checks: comparisons, a hash and a table. No model call. |

Gate: **pass**.

## Delivery

Each pull request comes from fresh `main`, bumps the version and is released before the next one that depends on it. 1 to 4 do not depend on each other, except that 2 goes before 3, because both renumber and restyle the closing section. 5, 6 and 7 follow in this order.

| # | Pull request | Stories | Requirements | Surface |
|---|---|---|---|---|
| 1 | The way into the console does not jump | 8 | FR-044, 045 | app |
| 2 | One button style, the closing prompt, links in "Built on" | 1, 4, 7 | FR-001–012, 016 | app |
| 3 | What an agent is connected to | 5 | FR-013–015 | app, README |
| 4 | The banner | 6 | FR-037–039 | cli, published to npm by the merge |
| 5 | Templates say what they do | 2 | FR-017–024, 036, and the assistant's own template of FR-030 | api, admin, app |
| 6 | A picture of one's own | 2 | FR-025 | api, admin, app |
| — | Templates on the public site: three made and checked after 6, Default given its texts, all four offered to Users right before 7 is released (no code) | 3 | FR-029, 034 | operator's console |
| 7 | The catalogue | 3 | FR-026–028, 030–033, 035 | api, app, admin |

Four requirements belong to several of them: FR-040 (both languages) to 1, 2, 3, 5 and 7; FR-041 (four widths) to 2, 3 and 7; FR-042 (contrast) to 2, 3, 5, 6 and 7; FR-043 (licences) to every one that adds a picture or a mark, the pictures of the three templates included.

**Order inside a pull request that must not be broken**

- 1: the change of account (research G4) ships together with the redirect.
- 5: the owner compares the drawn covers with the mockup before the cards are built on them. The picture of the New agent form in the install guide is taken again once the form is final.
- 6: the picture's route answers only with a token. It opens to guests in 7, together with the catalogue's rule.
- 7: the statistics filter (F7) and the empty `templateId` for guests (F8) come before the pages.
- 7 is released only after the app's server was seen reaching the API on a stand (quickstart, part 7), and after the first four templates are offered to Users, so that nobody meets an empty catalogue.

**Release notes must say**: templates offered to Users become visible to guests where registration is open (7); the number of copied prompts drops because shell commands are no longer counted (2); page views of `/agents` drop because it is no longer shown on the way (1); the assistant asks before it offers a template to Users and before it opens registration (7). The CLI's release notes say that the message about PATH appears once (4).

## Project Structure

### Documentation (this feature)

```text
specs/052-first-impression/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── contracts/{api,ui,cli}.md
├── quickstart.md
├── checklists/requirements.md
├── e2e/{console-way,landing,load,templates,catalogue}.mjs   # written with their pull requests
└── tasks.md
```

### Source code

```text
api/prisma/migrations/
├── 20261229100000_template_texts/            # PR 5
└── 20261229110000_template_picture/          # PR 6
api/src/slices/agent/template/
├── domain/
│   ├── officialTemplate.ts                   # isAssistantOwnTemplate, isOfficialTemplate, the sentence for tools
│   ├── templateCard.ts                       # the one card shape for the offer and the catalogue
│   ├── templateTexts.ts                      # zod shapes shared by two tools and the import
│   ├── cleanPicture.ts                       # kind, size limit, allow list; no dependency
│   ├── templatePicture.service.ts            # set, remove, address with a token, the one check behind the read
│   └── template.types.ts, templateId.ts, templateVisibility.service.ts   # extended
├── data/template.{gateway,mapper}.ts         # emptying a field, setPicture
├── template.controller.ts                    # PUT, DELETE, public GET :id/picture; delete with the picture
├── templateAdmin.tool.ts                     # texts, confirm for "users", remove_template_picture; delete with the picture
└── ADR.md                                    # PR 7: official = offered to Users, open to guests with registration, one 404, the address with a token
api/src/slices/agent/templateCatalogue/       # new leaf slice: two list routes, one service
api/src/slices/agent/templateInstall/         # manifestTexts.ts; export of present values, lenient import; confirm for "users"
api/src/slices/agent/agent/                   # offer in the card shape, without the assistant's own; empty templateId for guests
api/src/slices/setting/domain/registration.ts # one reading of "registration is open"
api/src/slices/user/{templateAccess,agentQuota}/   # the rule of "official"; usersMayCreate()
api/src/slices/rancher/rancher.tool.ts        # update_template texts; confirm when registration opens
api/src/slices/setup/browserContent/          # optional etag
rancher/.agent/skills/ranch/SKILL.md          # recipe 4 with the texts (PR 5), the picture's tool (PR 6), what "users" means (PR 7)

app/slices/agent/
├── middleware/agentLanding.ts, utils/agentLanding.ts      # the way in
├── stores/agent.ts                                        # listed
├── pages/agents/index.vue                                 # only "nothing to open"
└── components/agent/create/                               # cards, details, ?template=
app/slices/template/                          # PR 5: the card's type and mapping (used by the offer too), Card, Details, Cover; PR 7: pages, store, data, the action
app/slices/common/
├── components/landing/{action,brand,connections}/, hero, header, cta, stack, install
├── components/layout/Provider.vue            # one header geometry
├── assets/css/landing.css, layouts/landing.vue, utils/modelProviders.ts
└── composables/{useCopyText,useInstallPrompt}.ts, useFxTokens.ts, useFxPause.ts
app/slices/setup/theme/components/ui/marquee/ # the first set and its repeats; ShimmerButton and Meteors go away
{admin,app}/slices/setup/api/data/repositories/api/   # the generated SDK, committed again in PR 5, 6 and 7
app/slices/user/auth/                         # useAccountEntry, safeRedirect, useReturnTo, accountScope, auth.global
app/public/landing/install/admin-new-agent.en.webp   # taken again in PR 5
app/slices/{seo,analytics,setup/i18n}/        # head per request, site map, scrub, route manifest

admin/slices/agent/template/                  # Cover (twin), Card, Details, OfficialBadge, form fields, picture, duplicate
admin/slices/agent/agent/                     # both New agent forms use the cards
admin/slices/setting/                         # useRegistrationOpen, the text when registration opens
admin/slices/user/templateAccess/             # the assistant's own template is not an exception to give

cli/src/utils/{banner,pathSetup}.ts, cli/src/index.ts, cli/src/commands/dev.ts

scripts/{template-cover-twin,model-providers-twin}.test.ts
scripts/async-data-check.allow.json           # entries removed by PR 1, 2 and 7
docs/operations/{analytics,growth,seo}.md, docs/{state,agent-tools}.md, docs/guides/auth.md
app/slices/setup/i18n/ADR.md, app/slices/seo/ADR.md, NOTICE, README.md, cli/README.md
```

**Structure decision**: the existing slices of the monorepo, plus one new leaf slice in `api`. The catalogue is not put into the template slice because it needs `agentQuota`, which itself imports the template module, and that would close a circle.

## Phase 0 and Phase 1

[research.md](./research.md) · [data-model.md](./data-model.md) · [contracts/api.md](./contracts/api.md) · [contracts/ui.md](./contracts/ui.md) · [contracts/cli.md](./contracts/cli.md) · [quickstart.md](./quickstart.md)

The research changed the spec where a requirement could not hold as written or left a case open; the changes are listed at the end of the spec's Clarifications.

## Constitution Check (after design)

Re-checked against the contracts: **pass**. Two points the design added and the first check did not name:

- **III**: an address with a token given to a signed-in person opens one picture for up to two hours, whoever holds it. It is the same trade as links to agent files, it is refused as a session, and FR-031 now says so.
- **V**: duplicating a template stays a console action without a tool of its own. In chat it is `get_template` and `create_template`, as recipe 4 of the Ranch skill describes, and that recipe gains the new texts. Such a copy has no uploaded picture, because it is a new template.

## Complexity Tracking

None. One rule outside the constitution is changed on purpose: `app/slices/setup/i18n/ADR.md` says that pages rendered on the server ask the API nothing. The catalogue needs an exception, because a crawler could not read it otherwise (FR-035); the ADR gets an addendum with the timeout, its reason and the retry in the browser.
