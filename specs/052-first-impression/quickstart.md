# Quickstart: checking the first impression (052)

What proves that the feature works, part by part. Shapes and texts are in [contracts/](./contracts/) and [data-model.md](./data-model.md); this file only says what to run and what must come out.

## Prerequisites

- The worktree prepared: `bun install`, `cd api && bun run generate`, `bun run build:api` in both consoles after an API change, `npx nuxt prepare` before the consoles' tests.
- A scratch database and storage for the parts with templates, never the shared ones. Not on production: nobody signs up or creates test data there.
- For the frame and load measurements: production builds of the branch and of the baseline `v0.3.209` in a second worktree.
- Production is opened in a browser only through `/?analytics=off`.

## Gates of every pull request

```bash
bun run test:scripts
cd app && bun test slices/<touched> && npx nuxt typecheck
cd admin && bun test slices/<touched> && npx nuxt typecheck
cd api && NODE_OPTIONS=--experimental-vm-modules npx jest <touched specs>
bun run i18n:check && bun run locale:check && bun run route:check   # app texts and links
```

The whole API suite runs once, before the pull request. Independent gates run side by side.

## 1. Way into the console (Story 8)

`node specs/052-first-impression/e2e/console-way.mjs` against a build, 390 and 1440 px, English and once Russian. It records the logo's and the links' position and the footer in every frame. Start Chrome with visible scrollbars, otherwise the 10 px cannot be seen.

| Way | Expected |
|---|---|
| agent's page, logo | one page, one logo position, no footer, history length unchanged |
| profile, logo and Agents | exactly two pages, one logo position, one Back returns to the profile |
| landing, Open console and Agents | exactly the landing and the agent's page |
| the list held back for 3 s | the landing stays for all of it, still two pages |
| from the profile, after a notice about one agent's answer | the remembered agent opens, not the one from the notice: one loaded agent is not a list |
| `/agents` and `/ru/agents` opened directly | the agent's page is the first page painted, the language is kept |
| the remembered agent is gone | the first running one, no request for the old one |
| the list is empty | "No agents yet"; after creating one, Back is not a trap |
| the list was empty, an agent is given meanwhile, then the logo | the list is asked for again and the agent opens |
| the person opens another page while the list is on its way | they stay on that page, the late answer does not pull them back |
| the list answers 500 | "Could not load your agents.", "Try again" opens the agent |
| "No agents yet" is open while the API is updated, and an agent appears meanwhile | the page asks again by itself and opens the agent |
| another person signs in in the session-ended dialog | their agent with a live chat |
| profile, New agent, chats, agent at 390, 768, 1024, 1440 | equal positions of the logo and links, also with a dialog open |

On a page opened directly the header's links are not compared, only the logo: the words change width when the web font arrives.

On the baseline the first three must **fail**, with the logo at 16, 96 and 16 px. If they pass, the recorder is broken.

## 2. Buttons, hero, closing section, "Built on" (Stories 1, 4, 7)

`node specs/052-first-impression/e2e/landing.mjs`, signed out and signed in, both languages, four widths:

- the prompt stands above the buttons; every main action has the same computed fill, text colour and height for its size; no section and not the header has two filled buttons;
- nothing below the hero's buttons moves when the session, the registration answer and the star count arrive (each held back for 2 s);
- at 1280 px the Russian signed-in header does not overflow; at 1024 px the menu button is there;
- the closing button by mouse, keyboard and touch; the clipboard text equals the hero's in both languages; with the clipboard refused the text is selected and "Copied" is not shown;
- the panel is not under the demo chat, the cookie notice or the video at 1440 and 1024 px;
- "Built on": five keyboard stops, each visible when focused, each opening its site;
- with less motion nothing moves and all five names are visible;
- three copies are recorded with `hero`, `closing`, `guide`; a copied shell command records nothing (a local console with a stand-in for the analytics host).

Contrast is measured on screenshots, not judged: the text of both looks against the lightest and the darkest pixel behind it, at rest, under the pointer and over the hero's beam, is at least 4.5:1 (FR-042). By eye: the grain at 100 % and 150 % zoom.

`node specs/052-first-impression/e2e/load.mjs` (SC-010): baseline and branch side by side, on a machine that does nothing else, thirteen loads each at 1440 and at 390 px (single loads of one build differ by a tenth and by a third, so fewer decide nothing), new profile per load, fixed network and processor limits. Passes when the median of the largest element is at most 1.05 of the baseline and unplanned movement is not higher. Repeated after part 3, which also extends `landing.mjs` with the scheme.

## 3. Connection scheme (Story 5)

- Lines join the cards at four widths and two languages, at a screen scale of 110, 125 and 150 %, and in Chrome, Firefox and Safari; `landing.mjs` compares painted pixels in Chrome. With the browser's text size at "Very large" nothing is cut off. A browser without `offset-path: shape()` or `clip-path: shape()` shows lines and no lights.
- `landing.mjs --only lights` follows the light on every line: from behind one end, one way, out behind the other, all at one speed. On v0.3.216 it must **fail**, above all on "Share link" and "Usage and cost".
- In Safari's engine, 390 px wide: scroll to the scheme with the wheel and leave it for 8 s. The page stands still.
- The lights stop off screen, in a hidden tab, by the button and with less motion, and go on after the first three. A contrast theme (Windows) has edges on every card, no lights and no button.
- A screen reader's text of the section has every name once; the section has one keyboard stop.
- `bun test scripts/model-providers-twin.test.ts` fails when a provider is added on one side only.
- Every name is found in the README, and the owner confirms on screenshots at 1440 and 390 px that the scheme shows where to talk to an agent and what it can use (SC-004).
- The text of every card has a contrast of at least 4.5:1. No line, and so no light, runs behind words.

## 4. Banner (Story 6)

```bash
cd cli && bun install && bun test && bun run build
```

The CLI's tests do not run in CI; name this run in the pull request.

- By hand: `ranch` and `ranch dev` in Windows Terminal, the old Windows console, macOS Terminal and one Linux terminal; a window of 54 columns; `NO_COLOR=1`; a folder that is not a project.
- SC-009: set the same version in `cli/package.json` on the baseline and the branch, send the output of `ranch`, `--help`, `--version`, `nope`, `where`, `dev --help` and `dev mobile` to files, and compare: no difference.
- The banner's cost: the time of `ranch` in a terminal on the baseline and the branch, ten starts each, median; the difference is under 0.1 s (SC-009).
- On macOS or Linux, installed with `bun add -g` and a startup file without bun's folder: the first `ranch dev` prints the banner and then the box about PATH; the second prints no box, and the startup file has one block, not two.
- After the merge: `npm view @cleanslice/ranch version` says 0.1.18.

## 5. Template texts, cards, covers (Story 2)

Three templates in the scratch installation: everything filled in, a name and one line, a name only.

`node specs/052-first-impression/e2e/templates.mjs`, both consoles, 390 and 1440 px:

- three understandable cards, no zero, no processor or memory; the cover of one template is the same picture in both consoles and after a reload;
- details open and close without losing the typed name; "Use this template" picks it;
- saving another field of a template in the edit form leaves all its texts as they were;
- the assistant's own template is in no list of choices, for a User, an Administrator and the Owner;
- duplicate keeps the texts, questions, model and tool limit; export and import into an empty installation keep the texts; a file exported by v0.3.209 imports with the new fields empty.

In chat: the assistant changes the use case for a person who may, and refuses one who may not.

The use case on the cover and every text of the card have a contrast of at least 4.5:1 in both consoles, for every use case. The install guide's first-agent step describes a template that has to be made first, and its picture shows the new form (FR-036).

By eye, before the cards are built on the cover: the drawn covers beside the approved mockup at 1440 and 390 px, confirmed by the owner. A performance trace of a list with 30 cards.

## 6. Ten covers to pick from (Story 2)

`node specs/052-first-impression/e2e/templates.mjs` again, now with ten use cases, both consoles, 390 and 1440 px:

- the form for a new template shows ten covers with their names and none picked; the card beside them has the neutral cover and no label; saved like that, the template has no use case;
- a cover picked by mouse or with the arrow keys is on the card at once, and after saving on every card in both consoles;
- the Edit form has the template's present use case picked, and that tile is the same picture as the card; after picking another one and saving, nothing else in the template has changed;
- two covers in a row on a phone, five where there is room, no cut-off name, no sideways scrolling;
- Commerce, Website and Testing are on the app's cards in English and in Russian; every label has a contrast of at least 4.5:1.

By eye: the three new covers beside the seven approved ones, at 1440 and 390 px.

In chat: the assistant gives a template one of the three new use cases and takes it away again.

After the release, in the operator's console of the public site with the Owner's account: every template there except the Ranch assistant's own gets the use case closest to what it really does, and its texts. Nothing else in it changes. Then look at the cards.

## 7. Catalogue (Story 3)

`node specs/052-first-impression/e2e/catalogue.mjs`, four widths, both languages:

| Case | Expected |
|---|---|
| open registration, one of two templates offered to Users, a guest | exactly that one, and its page with scripts switched off shows all texts |
| guest, page, sign-up, New agent, on a test installation with the first four templates imported from their exported files | the template is chosen without choosing again; the agent is made (SC-003, under 3 minutes by hand) |
| the sign-in link of a template opened by someone who is signed in already | New agent with this template, not `/agents` |
| the same with an existing account through sign-in, and in Russian | the same, the language is kept |
| the template is taken back | gone from the list at the next load; its page answers 404 as a made-up id does |
| closed registration, guest | a neutral loading shape, then sign-in; the page source names no template |
| closed registration, signed in | the catalogue with its covers |
| new Users may own no agents | no button, the sentence about an administrator |
| limit reached; no agents allowed; taken away from the person; deleted while New agent is open; nothing offered at all | the matching one of three reasons, nothing chosen, a link back |
| signed in, hard load, registration open | the catalogue at once, no flash of the loading shape, no hydration warning |
| signed in, hard load, registration closed | the loading shape, then the catalogue; no sign-in page in between, no hydration warning |
| the API does not answer the app's server | 503 within about 3 s, and the browser shows the catalogue when it can reach the API |
| the line under Users when creating, installing and changing a template, with registration open and closed | the matching sentence, before anything is pressed |
| the assistant is asked to create a template for Users, to offer an existing one to them, to install one from Git for them | it asks first, and nothing is written before the yes |
| Owner opens registration in Settings and through the assistant | both name the templates that become visible |

The use case, the "Official" mark and the texts of a card have a contrast of at least 4.5:1 with each of the ten covers.

Statistics, with a stand-in for the analytics host and a new browser profile: open a template's page as the very first page, allow statistics, search, sign up. No event and no property of the person (`$set`, `$set_once`, the first page included) holds the template's name, id, title or the typed words.

Site map: the page of an offered template is in it in both languages, leaves when it is taken back, and none is there when registration is closed.

Before the release of this part: on a stand, the app's server reaches the API by its public address. If it cannot, every page of the catalogue waits 3 s.

## 8. The first four templates (after the release of part 6, before the release of part 7)

Made in the operator's console of the public site with the Owner's account, at the owner's word, and closed to Users at first. Default exists already and has its use case and texts since part 6. For each of the four:

1. It is added for one User only, the team's existing test account (which has Default already), which must own no agent at that moment. An agent made from it with that account answers its example questions as the page promises. Then the agent is deleted and the exception removed; exceptions the account had before stay as they were.
2. What a User cannot set up is on the template already or named under "What it needs" ([research.md](./research.md), F10).
3. The texts name no client, partner or product made for one.
4. The owner has read the card (SC-002).

All four are offered to Users right before part 7 is released. From that moment a person who registers can create an agent; today they are offered nothing. After that release, look at `/templates` as a guest: four templates, never an empty page.
