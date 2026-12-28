# Research: First impression (052)

Phase 0 of [plan.md](./plan.md). Nine read-only studies of the code at v0.3.209, then one pass that settled where they disagreed (section A). Every unknown of the Technical Context is resolved here. Exact shapes are in [data-model.md](./data-model.md) and [contracts/](./contracts/); this file keeps the decisions and their reasons.

**What was not run.** The studies read code; they did not start a browser, a server or a test suite. Widths and contrast ratios are computed from the shipped font files and colour tokens. The picture cleaning (E2), the terminal behaviour (H) and the cover's hash (D7) were tried in throwaway scripts outside the repository. Checks that must happen on screen are listed in [quickstart.md](./quickstart.md).

## A. Where the areas met

### A1. How a picture reaches an `<img>`

**Decision**: one public route, `GET /templates/:id/picture?v=<hash>[&token=<jwt>]`. It answers 200 when `v` is the present picture and either the template is in the catalogue open to guests, or the token is valid for this template and this `v`. Everything else gets the same 404. Signed-in answers carry the address with a token; the guest catalogue carries it without one.

**Rationale**: an `<img>` cannot send the session: the access token lives in memory and the cookie is limited to `/auth`. An address that carries its own short permission works in both consoles and in a page rendered on the server.

**Alternatives**: a second public route under `/catalogue` plus bytes fetched into blob addresses (about 40 lines per console, no browser cache, nothing in server-rendered HTML); a public bucket (stays readable after a template is taken back).

### A2. Two list routes, and 403 when registration is closed

**Decision**: `GET /catalogue/templates` is public and answers only while registration is open, otherwise 403 `SIGN_IN_REQUIRED` before anything about templates is read. `GET /me/catalogue/templates` is for signed-in people in any state. Both return the same body. The app asks the public route first and the second one only after that 403, when somebody is signed in.

**Rationale**: a `@Public()` route returns before the token is looked at, so one route cannot tell a person from a guest without a second authentication path written by hand. 401 would make the app's HTTP client sign the person out.

**Alternatives**: one route with an optional bearer; 404 or an empty list when closed (the page could not say "sign in").

### A3. No route for one template

**Decision**: the page of a template finds its record in the list. `shortcut: the whole list travels to each page, add an item route when an installation offers more than about 30 templates` (30 templates with full texts are about 120 KB before compression).

**Rationale**: unknown, taken back, deleted and never offered are then the same by construction (FR-031), and no input of a guest reaches the database.

### A4. "Official" is computed once, on the server

**Decision**: `domain/officialTemplate.ts` has two pure functions: `isAssistantOwnTemplate(t)` (the fixed id of the Ranch assistant's template) and `isOfficialTemplate(t)` (audience `users` and not that one). `TemplateDto` gains `official` and `assistantOwn`; the consoles read them and never compare audiences or ids. No column.

**Rationale**: two copies of "audience is users" exist today (`TemplateAccessService`, `AgentQuotaService`); a third one for guests is the one that would drift into a leak. `assistantDependency` is not usable: it also marks an ordinary template the assistant was made from, which the spec keeps as a normal choice.

### A5. The assistant's own template is not a choice anywhere

**Decision**: left out of the offer (for operators too), of `templateFor` (404 like any other), of per-User exceptions, of both admin forms, and of "Spawn agent". `POST /agents` and the `create_agent` tool keep accepting it. In the admin forms `useAgentCreate` drops `assistantOwn` records once, before the notice "no templates yet" counts them, before the preselection and before `?templateId=` is read.

**Rationale**: it is created with audience `admins`, so today every Owner and Admin is offered it and the admin form even preselects it. `POST /agents` is how an Owner re-creates the assistant, so refusing there would break recovery. The app reads a template's name from the offer in two places (`workspace/Sheet.vue`, `launch/FirstLaunch.vue`); both get a fallback better than a raw id: "Ranch assistant" for the assistant and "Name not available" for the rest, with the id in the hint. Both ask for the offer themselves, because today it is requested for Users only. The editor of per-User exceptions leaves the assistant's template out as well.

### A6. Duplicate stays in the console and becomes complete

**Decision**: `onDuplicate` in the admin console keeps its sequence. It gains the three new texts, the model (`llmCredentialId`) and the tool limit (`setTools`), which it silently loses today, and as the last step fetches the picture from its address and uploads it to the copy. If that last step fails the copy stays, the page stays on the original and says that the copy was created and its picture was not copied.

**Rationale**: a few lines beside code that already works. A copy that loses the tool limit gives its agents more tools than the original, so it is fixed in the same edit. Cleaning a picture twice gives the same bytes, so the copy is identical.

**Alternatives**: `POST /templates/:id/duplicate` with a `duplicate_template` tool: a new route, permission rows, a tool and specs for one caller. Worth it when a second caller appears.

### A7. "Users" says what it means before the click

**Decision**: a permanent line under the Users option in `AudienceChoice.vue`, visible before anything is pressed, worded by the present state of registration (open, closed, unknown). No dialog. In the assistant's tools the same fact comes as a `confirm` step. It is asked every time the audience becomes `users` and was not, whatever the state of registration (only the sentence differs), and in `upsert_setting` only when registration goes from closed to open.

`set_template_audience` is marked `destructive` already. `create_template`, `install_template_from_git` and `upsert_setting` stay unmarked, with an optional `confirm`: the console writes "asks first" beside every marked tool, and most of their calls do not ask. In exchange each of the three has a test that such a call without `confirm` writes nothing.

**Rationale**: the template's own page saves on the click, so words that appear after choosing come too late. One component serves creating, installing and changing. A tool description is static and cannot know whether registration is open now; a confirm step can.

### A8. One card shape for the offer and the catalogue

**Decision**: `domain/templateCard.ts` with `templateCardOf(template, pictureUrl)` writes the fields one by one and serves the offer, both catalogue routes and nothing else. A test pins the exact set of keys and says in its message that these fields are public.

**Rationale**: the API has no serializer that filters, so only a hand-written mapping keeps a field in. `TemplateDto` is for operators and is never reused for guests.

### A9. Migrations and releases follow the pull requests

**Decision**: two additive migrations, one for the texts and one for the picture column, each in the pull request that uses it. The delivery order is in [plan.md](./plan.md).

## B. Buttons, hero and closing section (Stories 1 and 4)

### B1. One CSS class, two looks, two sizes

**Decision**: `.land-btn` stays the primitive in `landing.css`, with `--main` (fill `--land-orange`, text `#120c18`), `--second` (fill `--land-surface-2`, text `--land-text`) and one size modifier `--bar`. Page size 3rem, bar size 3.25rem, because the header pills beside it are 3.25rem. The repeated actions become `landing/action/Console.vue` and `landing/action/Repo.vue`, so the same label, icon and look hold by construction.

**Alternatives**: a polymorphic button component: `ShimmerButton` is one, and it forces hand-built language paths on its callers.

### B2. Surface painted once

**Decision**: three opaque background layers (grain, a light gradient, the fill) and one static box-shadow for rim and glow. The grain is a 128 px `feTurbulence` SVG in the stylesheet as the token `--land-grain`, opacity .12. Hover is only `filter: brightness` (1.07 main, 1.35 second, because a near-black fill barely changes at 1.07), inside `@media (hover: hover)`. Press is `translateY(2px)`. Focus is a 2 px light outline with a 3 px gap.

**Rationale**: no request, no script, no loop, no blend mode over the hero's video. At opacity .12 no point of the grain moves the fill by more than 12 %, which bounds the contrast: 9.3:1 (main) and 15.3:1 (second) at rest, never below 6.5:1. An orange focus ring would melt into the orange button's glow.

### B3. Icons

**Decision**: `landing/brand/Mark.vue` draws four single-colour paths: GitHub, Claude Code and Cursor from simple-icons 16.42.0 (CC0), Codex from lobe-icons (MIT, needs a notice, which goes into `NOTICE`). The arrow is the existing lucide icon at 16 px. The star count loses its badge.

**Rationale**: simple-icons has no Codex and no OpenAI mark. Four paths are about 2 KB; either package is thousands of files. The four text keys of B9 are `hero.cta_console` and three `final.cta_*`; `landing_nav.github` and `install.cta_repo` stay. The owner decided to use the marks; OpenAI asks that its logos keep their colours, so if that ever becomes a complaint the names as text are the fallback and nothing else changes.

### B4. A swap that moves nothing

**Decision**: the hero's pair is a grid whose columns depend on the window only: `width: min(100%, 35.75rem)`, columns `repeat(auto-fit, minmax(min(100%, 17rem), 1fr))`. 35.75rem is two columns of 280 px plus the gap; 280 px holds the longest label (the Russian star button with a five-digit count, 279 px computed). Two Russian labels are shortened by hand: «Зарегистрироваться», «Скопировать промпт».

**Rationale**: the server always renders the guest's buttons, and the session is not visible to it, so geometry that does not read the labels is the only cure.

### B5. Registration or sign-in

**Decision**: `useAccountEntry()` in the auth slice, asked in the browser under one shared key; until the answer, and when it fails, the button says "Sign in".

**Rationale**: the sign-in page exists on every installation, so the first words are never false. The entrance hides the button for its first 560 ms, so most guests never see the words change; under reduced motion they may.

### B6. The desktop header starts at 1280 px

**Decision**: the header's row starts at 1280 px, with the menu button below that. It keeps today's compact text (0.84rem) at every desktop width, with 0.55rem of padding in the links, and its repository button keeps the short label "GitHub".

**Rationale**: at 1024 px 960 px are available and the signed-in row needs more in both languages, so it already runs off the screen. Moving the breakpoint alone would not be enough: measured in Chrome with the shipped fonts, the full-size Russian row with the new arrow is 1295 px, and at 1280 px 1206 px are available. With the compact text it is 1185 px, and a guest's row with a five-digit star count is at most 1190 px. "Star on GitHub" in the header would make the guest's row at least 1251 px in Russian, so the long label stands in the hero only.

### B7. One way to copy, and the place

**Decision**: `useCopyText()` (copied, failed, copy, reset) and `useInstallPrompt(place)` with `InstallPromptPlaces = 'hero' | 'closing' | 'guide'`. Only the second sends `install_prompt_copied`, and only after a successful copy. Shell commands send nothing.

**Rationale**: the clipboard code exists three times today. `guide`, because in `github_clicked` the value `closing` already means the install guide's button. The API and the Growth page count by name and change nothing, but the number drops at this release: the release notes and `docs/operations/growth.md` say so.

### B8. Preview panel in plain CSS

**Decision**: a panel above the button, opened by `:hover` after 120 ms (a pointer passing by does not flash it) or by `:focus-visible`, closed by Escape, `z-index: 80` (above the demo chat 60, the cookie notice 60 and the open video 70). `.land-cta` loses `overflow: hidden` and `isolation: isolate`, and a comment there says why they must not come back. A refused clipboard shows the whole prompt in a selected read-only field.

**Alternatives**: the installed Tooltip and HoverCard primitives close when the page scrolls, and tabbing to a button below the fold scrolls the page, so the panel would close as it opened.

### B9. What goes away

**Decision**: `ShimmerButton`, `Meteors`, `useButtonGlow`, eight pictures of the old closing section (about 560 KB), four text keys. Each has no other user. The thin line and the falling sparks in the hero's beam went with part 3: above the demo chat they looked out of place (the owner, 2026-12-28). The soft wide beam stays.

## C. Connection scheme and "Built on" (Stories 5 and 7)

### C1. One file, static text

**Decision**: `landing/connections/Provider.vue` between "How it works" and "Platform", number 03; the numbers after it move by one. No request, no link in the header.

### C2. Names checked against the product

**Decision**: providers are exactly Anthropic and OpenAI, the two the operator's form offers; "Other agents and systems" carries the detail `A2A, HTTP API`; limits are "Request limits". Slack and Google are not named. `app/slices/common/utils/modelProviders.ts` holds the provider names and `scripts/model-providers-twin.test.ts` compares them with the lists in `admin` and `api`.

**Rationale**: an outside system reaches an agent over HTTP, not A2A: that credential is issued for a pair of agents of one Ranch. The product limits requests, and those limits do not cover Telegram, so no sentence says that limits apply everywhere. The README gains what SC-004 needs and does not find today: providers, logs, request limits and connecting a Telegram bot.

### C3. Lines without measuring

**Decision**: each line is an absolutely positioned box whose two borders are the line, sized in percent of the element it starts from; a line with two corners is two such boxes. A light is one round glow per line on `offset-path: shape()`, an open way along the whole line, cut to a band along it with `clip-path: shape()`, behind `@supports`. The way begins behind one end and goes on, unseen, behind the other until it is about 87.5rem long for every line, so one linear animation from 0 to 100 % gives all lights one speed. One breakpoint, 1024 px written as 64em, one order of elements for every width.

**Rationale**: the lines cannot come apart at any width, language or zoom, and they are complete before any script runs. `AnimatedBeam` measures every line with an observer and puts a random id on a server-rendered page. A bar that travels the path instead of a glow stuck out at the corners. The first version ran two glows per line on closed outlines (`offset-path: rect()`) and shipped a fault: a place past the end of an outline is on its other side, and on a straight line both sides are the line itself, so the light went backwards at both ends and at the joint in the middle. With an open way Chrome and Firefox still start again from the beginning past its end and Safari stops there, so no light is ever placed outside 0 to 100 %. `landing.mjs --only lights` follows every light frame by frame. Two more traps: Safari 27 takes a moving light for its scroll anchor and scrolls the page after it, so a line has `overflow-anchor: none`; and on a phone the lines of a group lie on one another, so all lines are painted under all lights, or a later card's line dims an earlier card's light. A mask made of a box minus the same box without its border was tried and dropped: when an edge falls between pixels, Firefox, and Chrome at 110 to 150 % screen scale, draw a hair beside the line, and WebKit loses its last pixel. The band is half a pixel wider than the line on each side, so nothing has to coincide. A line that goes up or to the left is drawn with the other borders of its box, never flipped with a transform: Chrome puts a flipped line between pixels, pale and two pixels wide. At 110 or 125 % screen scale it does so with any thin border, on this page as on any other. Media queries in em, because the cards and the hub are in rem: with "Very large" text in the browser three columns do not fit into 1024 px.

### C4. Four reasons to stop

**Decision**: `useFxPause` covers "off screen" and "hidden tab"; the attribute is also written statically, so nothing runs before hydration; reduced motion uses the existing rule; the pause button sets the same attribute on the inner container. The choice is not stored.

### C6. Nothing before it is needed

**Decision**: the section is laid out when the reader comes near it (`content-visibility: auto`, with a height that stands in until then), its script when it is 300 px away (`hydrate-on-visible`), and its lights do not exist while it is off screen. The landing's layout fetches the script once it is idle, so that coming from the install guide does not wait for it.

**Rationale**: measured against v0.3.209 with a processor four times slower, the section below the fold cost the first screen 50 ms of style and layout at 390 px, and at 1440 px its resting lights cost 250 ms, because a paused animation keeps a layer. With both the first screen is as fast as before (SC-010).

### C5. The row of technologies

**Decision**: real links in the first set; the repeated sets are `aria-hidden` with `tabindex="-1"` and stay clickable by mouse. On keyboard focus the animation is dropped, so the first set returns to its start. With less motion the repeats disappear and the names wrap.

**Rationale**: at 1440 px the name under the pointer is often a repeat, so a repeat must open the site too. Pausing in place would leave the focused link off screen.

## D. Template texts, cards and covers (Story 2)

### D1. Three columns, one list of use cases

**Decision**: `useCase String?`, `longDescription String @default("")`, `needs String[] @default([])`. The use case is a string checked against `TEMPLATE_USE_CASES`, exposed with `enumName: 'TemplateUseCase'`; an unknown stored value reads as null. Limits: 2000 characters (about 300 words, about 500 tokens in `list_templates`), 6 needs (the four kinds FR-034 names plus two), 200 characters each (the length an example question already has). Plain text, never Markdown.

**Rationale**: this copies how skill groups and example questions are built. Without `enumName` the generator drops `| null` and a use case could not be cleared.

### D2. Emptying a field works

**Decision**: null, `''` and `[]` clear; an absent key changes nothing. The same edit fixes the short description, which ignores an empty value today.

### D3. The assistant can do the same

**Decision**: `create_template` and `update_template` gain the fields through one shared `templateTextParams`. No new tool for the texts.

### D4. Export and import

**Decision**: four optional keys in `metadata` of the same `ranch/v1` format. Export writes the present values over the kept manifest. Import leaves out a field it cannot accept, with a warning, and on an upgrade writes only the keys present in the file. An empty short description is accepted. A released older version refuses a file whose short description is empty, so such a file installs only on this version or later; no code for that.

**Rationale**: today an installed template is exported with the texts of the day it was installed, and example questions are not exported at all. Older versions accept the new file because their validator ignores unknown keys. A card text is not a reason to refuse an install.

### D5. Outsiders get nothing new

**Decision**: no code for FR-023: the share page and the A2A card name their fields one by one. Two guard tests with a sentinel text keep it so.

### D6. No new version, no restart

**Decision**: changing a text or a picture marks no agent, restarts nothing and does not enter the assistant's build fingerprint.

### D7. The cover, as approved, painted cheaper

**Decision**: colours, icons, positions and opacities of the approved mockup. The technique changes: lights are CSS gradients, the icon's glow is wide low-opacity strokes, and the grain is one 200 px tile shared by all covers instead of a filter per card. The light, the tilt and one of three patterns come from an FNV-1a hash of the template's id. No use case means the General colours and icon.

**Rationale**: the mockup's markup would run 30 turbulence filters on a page of 30 cards and needs unique ids that must match between server and browser. The id is stable and survives a rename. Because the technique differs, the owner compares screenshots with the mockup before the cards are built on it.

**Consequence**: while a template is being created it has no id, so the preview shows the right icon and colours and a neutral light (x 320, y 300, no tilt, pattern `rings`); the final light appears after the first save. The mockup is not in the repository, so its colours, icons and formulas are written out in the tasks that build the cover.

### D8. Three byte-identical twins, the rest per console

**Decision**: `Cover.vue`, `templateCover.ts` and its test are the same text in both consoles, held by `scripts/template-cover-twin.test.ts`, which also compares the use cases with the API's list. `Card.vue` and `Details.vue` are separate per console, because the words differ (`$t` in app, English in admin).

### D9. Details open in a sheet

**Decision**: the existing `Sheet` with "Use this template" and Close; the form behind keeps its values. The card has a pick button and, beside it, a Details button (a button inside a button is invalid HTML). Both New agent forms of the admin console use the same block of cards.

### D10. The operator's pages

**Decision**: the list card gets the cover and loses processor, memory and counts; the table keeps them. The hints "No skills attached yet" stay on the template's management page, where they lead to an action. The edit form passes the new fields in its initial values: it sends a complete record, so a forgotten field would be wiped by any other save.

## E. Uploaded picture (Story 2)

### E1. Where it lives

**Decision**: `template-pictures/<templateId>/<hash>.<ext>` in the installation's private bucket, and one nullable column `picture` with `<hash>.<ext>`. The hash is the first 32 hex characters of the SHA-256 of the cleaned bytes.

**Rationale**: everything under `templates/<id>/` is copied into agents and wiped by an upload, an upgrade and the assistant's refresh. A separate prefix gives "survives file changes" and "not passed to agents" without a rule in five places. It answers the owner's question about a bucket: the existing one is enough. Every read, write and deletion goes through `S3Repository`. The template gateway's own way to storage gives up without static keys, so on an installation with a cloud role it would leave the picture behind.

### E2. Cleaning without an image library

**Decision**: a pure `cleanPicture(bytes)` that decides the kind by signature and rewrites the file keeping an allow list of parts. Location, device, author, comments, colour profile and bytes after the end go; a JPEG keeps only its orientation number, otherwise phone photos would turn on their side. An animated WebP is refused; an animated PNG becomes its still first image. The Adobe colour mark of a JPEG stays, because a reader needs it to show the colours right. Up to 1,048,576 bytes and 4096 px a side; the upload parser counts a file that reaches its limit as too large, so its limit is one byte more.

**Rationale**: `sharp` ships LGPL packages, which the core does not take without a separate decision. An allow list also removes kinds of data nobody listed. 4096 px lets through a 12-megapixel phone photo and a 4K screenshot, and keeps a decoded picture at 64 MiB in the viewer's browser; without the limit a 1 MB file can declare a size that freezes a phone. A prototype removed planted data from ten kinds of file, kept the pixels, and survived 20,000 random mutations.

`shortcut: does not verify the compressed pixels, decode them when a picture is ever processed on the server`.

### E3. Order of writes

**Decision**: clean, store the new object, update the row, delete the old object. A failure at any step leaves the present picture shown; the worst result is an unused object nobody can address. Deleting a template reads the stored name first, deletes the row, then the object. Both ways to delete (the route and the `delete_template` tool) call the same service for it.

### E4. The token

**Decision**: a JWT with `typ: 'template-picture'`, added to the list of purpose tokens, so no guard takes it for a session. It names the template and the `v`, and lives one to two hours: `iat` is floored to the hour, so the address stays the same within an hour and the browser's cache works. The parameter is called `token`, which the error-tracking rules already remove.

**Consequence**: an address given to a signed-in person works for whoever holds it until it expires, even if only the audience changed meanwhile. It stops at once when the picture or the template is gone. Links to agent files already behave this way.

### E5. Headers

**Decision**: through `sendStoredContent`, with one new optional field `etag`: `private, no-cache` plus `ETag`, 304 after the database check and before storage. Without the field nothing changes. The comparison with `If-None-Match` is exported from `browserContent.ts`, and the route asks it before it reads storage: a storage error found after the headers were sent could no longer become the common 404.

**Rationale**: "ask every time" makes a taken-back picture disappear at the next view, and saves a megabyte per card on every visit.

### E6. Signed addresses never reach a transcript

**Decision**: `pictureUrl` is added in the controller, the offer and the catalogue, never in `TemplateVisibilityService.present`, whose result feeds the assistant's tools. `tool-secrets.spec.ts` pins it.

### E7. One tool

**Decision**: `remove_template_picture`, marked `destructive`, with a required `confirm`, because the original file cannot be brought back from Ranch. Uploading stays in the console, as `docs/agent-tools.md` rules for files from a person's machine; the neighbouring tools say so.

### E8. Upload on the Edit form only

**Decision**: the create form shows the drawn cover and one line saying a picture can be uploaded afterwards. On save the picture goes first; if it is refused, its reason stands under the field, nothing else is saved and the typed values stay. Without storage the field is replaced by a link to the storage settings (`hasS3` is already served to operators).

## F. Catalogue (Story 3)

### F1. The pages are new and render on the server

**Decision**: `/templates` and `/templates/:id` become `server` + `public` in the route manifest and use the landing's layout for everybody. The request goes through `useAsyncData` without a top-level `await` that would hold the previous page back, and the status is set inside its handler. The server waits for the answer 3000 ms at most. When there was none, or a 403, the page asks again in the browser once it is mounted, because Nuxt itself takes the server's result as final. Statuses: 200 found, 404 for an id outside the open catalogue, 200 with a neutral loading shape and `noindex` when registration is closed, 503 when the API did not answer. `app/slices/setup/i18n/ADR.md` gets an addendum: these are the only public pages that ask the API on the server.

**Rationale**: today's Templates page is a stub whose store never calls the API. Without the server's text a crawler reads nothing (FR-035). The server cannot know who is signed in, so a layout that depended on it would jump. 3000 ms, because the list is three small reads that take well under a second when the API is healthy, and a crawler or a person should not wait longer for a page that will say "try again" anyway. The number and its reason stand beside it in the code and in the ADR addendum (constitution, Quality Gate 4).

### F2. State

**Decision**: one Pinia store with the records and the view state (use case, words of the search). The filter stays out of the address, so typed words reach neither logs nor a referrer. `resetForAccount` does nothing while the catalogue is open to everyone: it runs before hydration on every hard load, and would throw the server's page away. The same plugin then calls `clearNuxtData()` with no keys, so it gets a filter that keeps the catalogue's key while `access` is `open`. The page draws its loading shape only while `access` is `unknown`, never from `pending` alone.

### F3. What the page offers

**Decision**: a pure `catalogueAction()`. A guest gets "Create an agent" leading to sign-up when `usersMayCreateAgents` is true, and otherwise the sentence that an administrator has to allow it. A signed-in person is answered by the existing offer: may create, limit reached, no agents allowed, or not available for this account.

**Rationale**: the offer is already the one answer to "may this person create, and from what".

### F4. Three reasons, not four

**Decision**: "limit reached", "not available for your account" (still in the catalogue, not in the offer), "no longer offered" (in neither). When the catalogue cannot be read the second one is shown: it is true in both cases. A template that was taken back and one that was deleted read the same.

**Rationale**: telling them apart would confirm to a person that a template they may not see still exists. The New agent page also stops wiping its own message, which happens today when the refreshed offer arrives.

### F5. The choice travels in `redirect`

**Decision**: the parameter that exists. The admin console's tested `safeRedirect` is copied to the app, with the language stripped first and the sign-in pages refused as destinations; registration starts to honour it; all five links between the two forms keep it. The global guard of the app sends a signed-in person from the sign-in pages to `/agents` and drops the parameter today; it goes to `safeRedirect(redirect)` first, as in admin.

### F6. Search engines

**Decision**: the page hands its head to the `seo` slice per request, only when the catalogue is open and the template was found; everything else stays `noindex` by the present default. The tab's title is set by the page with `useHead`, because it is known only per request; `docs/operations/seo.md` gets that exception. The site map asks for the ids on each request and lists none when the catalogue is closed.

### F7. Statistics must be fixed first

**Decision**: `scrub.ts` drops `title` from every event and turns our own paths into route patterns without the language prefix, through the route manifest. This covers every key that ends in `pathname`, in `properties` and also in `$set` and `$set_once`: the library writes the first page a person ever opened into their profile as `$initial_pathname`, and today only `properties` are cleaned of paths. Ships in the same pull request as the pages, before them in the order of commits.

**Rationale**: the library adds the tab's title to every page view, and an installed template's id is a plain word that today's rule lets through. Without this FR-035 is broken on the first visit.

### F8. A guest already learns a template's id

**Decision**: `GET /agents/public` sends an empty `templateId`. Checked on the public site on 2026-12-28: all three public agents carry one. The app already accepts an empty value.

### F9. Upgrade

**Decision**: nothing is migrated; templates offered to Users become visible to guests where registration is open. The release notes say it and the operator's list marks them. On the public site no template is offered to Users today (checked on 2026-12-28), so nothing becomes public by itself there. Two of its accounts have a template by a personal exception, which is not the same: such a template is not official, and a person who registers is offered nothing.

### F10. The first four templates (FR-029, FR-034)

**Decision**: made in the operator's console once pictures are released (pull request 6), checked with a User account while still closed to Users, and offered to Users right before pull request 7 is released. The catalogue then opens with four templates and is never seen empty (FR-029). The fourth is the present template Default. The owner decided on 2026-12-28 to open it together with the others and not at once: its card would say "basic agent" to every guest, so it gets its texts first.

A User may create only from what is offered to them and may own one agent. So the template under check is added for one User only, the team's existing test account, as the per-User exception that exists today. The agent made for the check is deleted, this exception is removed while the account's other ones stay, and the next template follows. No account is made and nothing is left behind. It is still a test agent on production; the owner agreed to it on 2026-12-28.

| Template | Works at once because | Named on its page as an administrator's part |
|---|---|---|
| Answers from documents | its operator attaches a knowledge base with Ranch's own documentation; a file can also be attached in the chat | connecting a knowledge base with other documents |
| Website support | it answers in the console's chat and on its share link | allowing a website to show the agent: only an Administrator may change an agent's sites |
| Web research | `web_search` and `web_fetch` are part of the agent runtime | nothing |
| Default | nothing is attached, it answers with the model alone | nothing; the page says what its owner can change in the agent |

**Rationale**: `PUT /agents/:id` and the knowledge routes are for operators, so a User cannot do these steps alone and the page has to say it.

### F11. The first template of a new installation (FR-036)

**Decision**: the README and `AGENTS.md` already say that a template has to be added first. The install guide in the app does not (`install.step3_body`, `install.step3_item3_body`): it says to press New agent and pick a template. Both texts are corrected.

The same step shows a picture of the New agent form (`ADMIN_SHOT`, `admin-new-agent.en.webp`), and while the picture is there the second text is not shown. The form changes in pull request 5, so that pull request takes the picture again, from a local installation that has a template, and corrects `install.step3_body`, which stands beside it.

## G. Way into the console (Story 8)

### G1. Resolve before painting

**Decision**: a named route middleware on `/agents` chooses the agent and redirects. Links keep pointing at `/agents`. While the list has not been read yet it waits for it, and the page being left stays on screen. "Has been read" is a flag of its own, `listed`, set by a successful `fetchAll` and cleared by `resetForAccount`: a store that is not empty proves nothing, because a notice about an answer loads a single agent on any page.

**Accepted**: the agent's workspace asks for the list once more right after it opens. It is asked every 30 seconds anyway.

**Rationale**: a redirect in a middleware ends the navigation before `/agents` is ever the current page, so neither its content nor its layout can be painted, for all of its 17 or so entry points at once.

**Detail**: the redirect replaces the history entry only when the address already is `/agents`; otherwise Back from the agent would skip the page the person came from, or trap them.

**Detail**: found in review. With nothing to open the middleware asks for the list again even if it was read: an agent may have been given to the person since. And it notices when the person went elsewhere while the list was on its way: the router follows a redirect without looking for a newer navigation, so a late answer would pull them back.

### G2. One header geometry

**Decision**: the header row is full width on every console page (the logo at 16 px), and console pages reserve the scrollbar's 10 px with `scrollbar-gutter`. The content and the footer keep their present widths.

**Rationale**: the agent page needs the full width, so the full width is the only geometry all pages can share. The agent page never scrolls and the others do, so without the reserve the right-hand links would still move 10 px. An open dialog adds the scrollbar's width to the page as padding, which would move them again, so that padding is switched off under the same selector.

### G3. A list that cannot be read

**Decision**: `/agents` says the agents could not be loaded and offers to try again. Today it tells a person with agents that they have none.

**Detail**: the page keeps its request under the key `agents`. "Try again" uses it, and so does the console after an API update, when it asks again for everything on the page. When the list stops being empty while this page is open, it opens the agent with `replace`, as today.

### G4. Another person signs in in the session-ended dialog

**Decision**: a full page load of `/agents`, the console's way in, in the present language, instead of a route change.

**Rationale**: that flow relies on passing through `/agents` to unmount the previous person's workspace. With the direct way in it would stay mounted with a closed chat channel. Must ship in the same pull request.

### G5. Admin needs nothing

**Decision**: no change. The admin console has a similar resolver, one layout, no footer and no centred header, so nothing jumps, and its accepted rule (RANCH-40) forbids holding the next page back.

## H. Command line (Story 6)

### H1. Where

**Decision**: `printBanner()` in `cli/src/utils/banner.ts`, called from `runMain` when there are no arguments (a lone `--no-color` counts as none) and from `dev` before the setup questions; `up` inherits it. A failure inside never breaks a command.

**Detail**: `ensureGlobalBinOnPath()` runs before any command and, on macOS and Linux after `bun add -g`, prints a box about PATH. It would stand above the banner, and it repeats at every start: the check looks for `.bun/bin`, while the block the CLI itself writes says `$BUN_INSTALL/bin`. The box is printed after the banner, and the check also recognises the CLI's own marker line.

### H2. Facts are file reads

**Decision**: the CLI's version, and when a project folder is known the Ranch version, the folder and the addresses. Ports come from the list `down` and `status` already use, the API's from `api/.env`. No network, no child process.

### H3. When not

**Decision**: only when stdout is a terminal, `CI` is not set and `TERM` is not `dumb`. No switch of our own.

### H4. Look

**Decision**: five rows of full blocks, 43 columns with the indent, two entries of the 256-colour palette near the brand colours, 215 for the letters and 182 for the labels; no colour with `NO_COLOR`, `--no-color` or a poorer terminal. Below 55 columns (the widest fixed line plus one) a single line `RANCH v…`.

### H5. The version once

**Decision**: when the banner was printed, the usage header under it drops the version it shows today. `ranch` without a command still ends with "No command specified." and exit code 1, because FR-039 forbids changing the exit result.

### H6. Release

**Decision**: `cli/package.json` 0.1.17 → 0.1.18 in the same pull request; the merge publishes it to npm. The CLI's tests do not run in CI, so they are run by hand and named in the pull request.

## Left out on purpose

- "Sign up free" in the landing's demo chat always leads to registration, also where it is closed. The same defect as in the hero, but FR-002 leaves the demo chat out. Proposal: a small ticket of its own.
- Thumbnails, a rate limiter for the public routes, structured needs, tracking of clicks on technologies, an address per filter, a CI step for the CLI's tests, showing the banner on the install page.
- Template files are not deleted together with a template on installations whose storage access comes from a cloud role. An older gap, not touched here.
