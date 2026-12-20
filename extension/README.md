# Ranch Cookies — Chrome extension

Hands your signed-in browser session to your Ranch agents, so `browser_play`
opens a site already logged in. No VNC, no passwords, no scripted logins that
break on 2FA.

You sign in to the site in your normal Chrome, click the Ranch icon, and the
site's cookies go to Ranch as a Playwright `storageState`.

## Install (dev)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. **Load unpacked** → pick the `extension/` directory of this repo.
3. Pin **Ranch Cookies** to the toolbar.

After pulling a new version, press the reload arrow on the extension's card.

The extension is installed by hand, so it never updates itself. The build you
have is on its card in `chrome://extensions` and at the bottom of the popup's
⋯ menu. **Builds before 0.7.0 are out of date** (see "What changed in 0.7.0"
below): take the current one — from the admin console's Sessions page where
the installation serves it, or this folder of the repository — put it over the
old folder and press the reload arrow.

## Connect

Open your Ranch console in a tab — the app (`https://ranch.cleanslice.org`) or
the admin console — and click the icon. The console advertises its API
(`<meta name="ranch-api-url">`), so the popup offers **Connect** in one click.

Any page could carry that tag, so the page only gets to name the API, and the
card is offered only where the tab's address is exactly one of the two that
API's own address derives: `api.<domain>` serves the app at `<domain>` and the
admin console at `admin.<domain>`, over https. Those two derived addresses are
what is saved, and which console the tab is comes from which of the two it
is — never the page's own address as it stands, never what the page calls
itself. A page on any other host of the same domain gets no card, whatever
tags it carries. (A local stack has nothing to derive: there a local page
names a local API, and each console is learnt from its tab.)

On any other page the popup asks for the **Ranch address**: the console you
sign in to. The API address is filled in for you (`api.` of the domain,
`admin.` dropped). For a local stack open **API address** and type it — there
the API has its own port, e.g. `http://localhost:3000`.

An installation whose API is not at `api.<domain>`, or whose consoles are not
at the two derived addresses, has no one-click card: the popup says so on its
console and you type the addresses, once.

When a Ranch you already connected does not answer, the popup shows the error
with **Try again** and keeps the saved addresses. It does not offer to connect
to the page that happens to be open.

## How it signs in

Since CLEAN-236 each console keeps its own HttpOnly session cookie on the API
host — `ranch_session_app` and `ranch_session_admin` — and holds its access
token in memory only. The extension borrows that sign-in the way the console
renews it: `POST /auth/refresh` with `X-Ranch-Console`. Chrome sends the API
host's cookies with the extension's request because the extension has host
permission for it. A refresh does not rotate the session secret, so the
console tab stays signed in, and signing out of the console signs the
extension out too.

**App / Admin tabs.** The two consoles may be two different people on one
browser — a User in the app, the Owner in the admin console. The tabs say
which sign-in the cookies are sent as; a dot marks each console that holds a
session here, and the header shows the account's email. The extension never
falls over to the other console on its own: a tab whose console is signed out
offers that console's sign-in, and says when the other one is signed in.
Before the first pick it opens on the console that is signed in, the app
first. The addresses of both consoles come from the API's (`api.<domain>` →
`<domain>` and `admin.<domain>`); on a local stack each is learnt from its
tab.

The access token lives in the popup's memory only. Stored in
`chrome.storage.local`: the API and console addresses, the chosen console,
the long-lived `integration:cookies` token for "All my agents" with the
account it belongs to, the integration catalogue (refreshed daily) and the
last profile name per site.

## Use

1. Open the site you want your agents to use and sign in to it.
2. Click the Ranch icon. The site, its cookie count and — for a known service —
   the integration it belongs to are shown at the top.
3. Check the **Profile name** — the name agents open this site by, so one
   site can hold several accounts (e.g. `business`). It's guessed from the
   page title and remembered per site. For a catalogue service the profile is
   `<service>:<name>` (e.g. `instagram:business`); for any other site, the
   name itself.
4. Choose **who gets the cookies**:
   - **All my agents** — saved to your integrations; every agent you use can
     sign in with it. The site must be a catalogue service.
   - **Specific agents** — tick the agents. Works for any site. The cookies
     land in each agent's browser store under *your* chat identity (the Owner
     is `admin`, anyone else their account id), decided by the API — nobody
     writes into another person's browser state.
5. **Send**. For one agent, its chat opens in the console you sent from, with
   a message ready in the box — the site, the profile, and a «what to do there»
   for you to finish; nothing is sent until you press Enter. For several
   agents, a button per agent opens each chat. The link carries only the
   profile and the site (`?shared=…&site=…`); the console writes the message
   itself, so no link can put free text in front of an agent.

Talk to the agent as the same person who sent the cookies — from the same
console. The session is filed under your chat identity: sent from the Admin
tab as the Owner, only your admin-console chat finds it; the app is another
identity and sees nothing.

## How the agent gets it

1. The API writes the cookies into the agent's storage as
   `browser-state/<your chat identity>-<profile>.json`
   (`{ userAgent, storageState: { cookies, origins } }`).
2. It tells the running agent through the hub: `browser_state { path }`.
3. The runtime pulls `browser-state/` from storage over its local copy — no
   restart (runtime 0.38). An agent that is offline gets the file at its next
   boot.
4. `session_list` lists the profile as `source: shared`, `connected`, and
   `browser_play(profile: …)` opens the site with those cookies and that user
   agent, then saves the updated cookies back to the same file.

Who may send what (CLEAN-243): **Specific agents** is open to every signed-in
role, for the agents the person reaches. **All my agents** is an Owner's or
Admin's: the runtime resolves an integration profile across every account,
so a User's import would be the session any agent signs in with.

## What's not sent

- **localStorage** — the runtime restores cookies only.
- Ranch's own cookies, on any tab: every cookie of the API host, and every
  cookie named like a Ranch session (`ranch_session_app`,
  `ranch_session_admin`, `ranch_session`) wherever it sits. That sign-in is
  yours, not a site's — alone it renews access as you — so it never goes to an
  agent. They are left out before the count, so the count, the names on hover
  and what is sent are one list; the hover says how many were left out. The API
  leaves the same names out again, whatever build sent them. On a Ranch
  console tab the popup says so instead of offering to send.
- Cookies of other sites. The popup sends every cookie the browser would send
  to the open site's host on any path — parent domains included, where
  sign-ins like `.google.com` live, and cookies scoped to a path such as
  `/api/auth` — and those of the site's other subdomains. Hover the cookie
  count to see their names.

## What changed in 0.7.0

Two fixes that only a new build carries; an older one keeps the old behaviour
until it is replaced.

- **Your Ranch sign-in is never part of a hand-over.** Before, on a tab whose
  host is a parent domain of the Ranch API's host (`example.com` with the API
  at `api.example.com`), "the site's own subdomains" took the API host in, and
  the session cookies with it. The API now drops them from any build's
  hand-over, so nothing new is stored; the popup of an older build still
  counts and sends them.
- **Connect is offered by address, not by what a page says.** Before, any page
  on the same parent domain as the API could carry the console's tags and be
  saved as "your Ranch console" — the address the sign-in button opens. If you
  connected with an older build, open the ⋯ menu and check that the App and
  Admin addresses are your Ranch's; if one is not, **Disconnect** and connect
  again.

## Tests

The rules — what is left out of a hand-over, which page gets the Connect card,
how addresses are derived — are plain functions in `lib/ranch.js`, tested by
`lib/ranch.test.ts`: `bun test ./extension` from the repository root, and
part of `bun run test:scripts`, which CI runs.

## Look

The popup wears the app console's theme: the plum surfaces, copper accent and
Geist of `app/slices/setup/theme/assets/themes/default.css`, and the orbit
mark of `app/public/landing/brand/`. Change the theme there first.
