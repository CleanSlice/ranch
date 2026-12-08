# Contract: addresses of the app console

What the app server answers for an address, before any page renders. Owned by
`resolveAddress` in `app/slices/setup/i18n/domain/` and the server middleware
that calls it. Every row is a case in its table test; rows marked *live* are
also requests in [../quickstart.md](../quickstart.md).

Notation: `→ 301 X` is a permanent redirect to `X`; the query string of the
request is appended unchanged. `200` means the request passes through and the
page renders.

## Canonical addresses (pass, 200)

| Request | Answer | Note |
| --- | --- | --- |
| `/` | 200 English landing, or 302 `/ru` (root detection) | *live*; `Vary: Cookie, Accept-Language` |
| `/ru` | 200 Russian landing | *live* |
| `/install`, `/ru/install` | 200 | *live*, server-rendered |
| `/login`, `/register`, `/ru/login`, `/ru/register` | 200 | server-rendered |
| `/agents`, `/agents/<id>`, `/agents/create`, `/chats`, `/chats/<id>`, `/templates`, `/profile` | 200 shell | client-rendered; signed-out → sign-in in the browser |
| the same under `/ru` | 200 shell | |
| `/share?token=t`, `/ru/share?token=t` | 200 shell | visitor page, no session restore |

## Normalised (one 301)

| Request | Answer |
| --- | --- |
| `/en`, `/en/` | → 301 `/` |
| `/en/install?x=1` | → 301 `/install?x=1` |
| `/EN/install`, `/En/install` | → 301 `/install` |
| `/install/` | → 301 `/install` |
| `/ru/` | → 301 `/ru` |
| `/ru/install/` | → 301 `/ru/install` |
| `/RU/install`, `/Ru/install/` | → 301 `/ru/install` |
| `/EN/install/?a=b` | → 301 `/install?a=b` |
| `//install`, `/install//` | → 301 `/install` |

Never more than one hop; the target of every row above answers 200. A request
whose normalised form would not match a route is answered 404 directly, never
redirected first.

## Not found (404, never 200, never a redirect home)

| Request | Page language |
| --- | --- |
| `/no-such-page`, `/install/extra` | English |
| `/ru/no-such-page` | Russian |
| `/de`, `/de/install` | English |
| `/ru/ru/install`, `/ru/en/install` | Russian |
| `/en/en/install`, `/en/ru/install` | English |

## Untouched (no prefix, no redirect, no 404 from this rule)

`/robots.txt`, `/sitemap.xml`, `/favicon.ico`, `/favicon-*.png`,
`/apple-touch-icon.png`, `/site.webmanifest`, `/og-image.jpg`, `/logo-512.png`,
`/google*.html`, `/_nuxt/**`, `/__nuxt_*`, `/_ipx/**`, and any path with a file
extension that is served from `public/`.

## Methods

`HEAD` answers as `GET`. Other methods to page addresses are not routed by this
rule.
