# Search and link previews

What a search engine and a messenger see of the `app` console, which install
is allowed into search, and how to add a public page. Introduced in RANCH-33;
the code is the `seo` slice, `app/slices/seo/`.

## What is public

Two pages: the landing (`/`) and the install guide (`/install`). They are
listed in `app/slices/seo/domain/seoPages.ts`, and that list is the only
definition: the head, the sitemap and the tab title read it.

Everything else is answered with `noindex, nofollow`: the sign-in forms, a
shared chat, the console behind the login, and any address that does not
exist. A shared link carries a token, so it is kept out by `noindex` and not
by `robots.txt`: a crawler that may not fetch a page never sees its `noindex`,
and the address alone could still be listed.

The `admin` console has no public page at all. It answers every address with
`noindex, nofollow`, as a tag in the head and as an `X-Robots-Tag` header, and
its `robots.txt` is `Disallow: /`. That is fixed in `admin/nuxt.config.ts` and
`admin/public/robots.txt`, with no setting: it holds on every install.

## Which install is indexed

Every install runs the same landing. Only one of them is the public site, and
the others must not show up in search next to it. So indexing is off until an
install is told its public address. The decision and what it means for an
install that is upgraded without the address are in the slice's ADR,
`app/slices/seo/ADR.md`.

| `siteUrl` | Public pages | `robots.txt` | `sitemap.xml` |
|---|---|---|---|
| empty (default) | title and description, `noindex` | `Disallow: /` | 404 |
| set | canonical, link preview, structured data, `index` | `Allow: /` and the sitemap | the public pages |

Set it at run time, with the `NUXT_PUBLIC_SITE_URL` environment variable of
the app container. It is not baked into the image: other installs pull the
published image as it is, and one built with an address in it would announce
itself as that site, with no way to turn it off. For the public site the
deploy job does it: it sets the variable on the `ranch-app` deployment from
the repository variable `SITE_URL`, before each rollout
(`.github/workflows/build-images.yaml`).

The value is the origin, with the scheme: `https://ranch.example.com`. A path
or a trailing slash is dropped; a value that is not an http(s) address counts
as empty. Local `ranch dev` leaves it empty, so a development machine is never
indexable.

### Search Console

A site is added to Google Search Console as a URL-prefix property and proved
by the HTML tag method. Search Console hands out a tag,
`<meta name="google-site-verification" content="…">`; its `content` is the
install's ownership code. Give it to the install the same way as the address,
at run time: `NUXT_GOOGLE_SITE_VERIFICATION` on the app container. For the
public site the deploy job sets it from the repository variable
`GOOGLE_SITE_VERIFICATION`. The tag is then written into the public pages, and
only on an install that has its address set.

The code is never written into the source and never baked into the image. The
image is the same on every install, and a code inside it would let whoever
holds it claim every install's address in Search Console. It is not a secret
either: it is in the
page for anyone to read, and it proves nothing without the Google account it
was issued to.

After the tag is live: Verify in Search Console, submit
`https://<site>/sitemap.xml`, and request indexing for the public pages
through URL inspection. The tag has to stay: Search Console re-checks it.

### Bing Webmaster Tools

Bing is the index behind the search in several AI assistants, so a site that
wants to be found there is added to Bing Webmaster Tools too. It works the
same way (RANCH-59): the meta tag method hands out
`<meta name="msvalidate.01" content="…">`, and its `content` is given to the
install at run time as `NUXT_BING_SITE_VERIFICATION`. For the public site the
deploy job sets it from the repository variable `BING_SITE_VERIFICATION`.
Everything said above about the Search Console code holds for this one.

After a release, check what a crawler gets, without a browser:

```bash
curl -s https://<site>/ | grep -o '<title>[^<]*</title>\|<meta name="robots"[^>]*>\|<link rel="canonical"[^>]*>'
curl -s https://<site>/robots.txt
curl -s https://<site>/login | grep -o '<meta name="robots"[^>]*>'
```

## Why the server writes the head

The public pages (the landing, the install guide) and the sign-in pages are
rendered on the server (RANCH-46): a crawler that runs no JavaScript, a
messenger building a link preview included, reads their text. The console
behind the sign-in and the share page are still drawn in the browser; their
HTML has no content. Which page renders where is the route manifest
(`app/slices/setup/i18n/domain/routes.ts`, ADR in `app/slices/setup/i18n/ADR.md`).

Either way the title, the description, the canonical, the language versions,
the preview and the structured data are written by one Nitro plugin on the
`render:html` hook (`app/slices/seo/server/plugins/seoHead.ts`), the only
writer of those tags. It writes `<html lang>` and the title only where the page
has none yet, so a server-rendered page never carries two.

It is written on each request and not prerendered at build time. The same HTML
carries the settings the app reads at run time (the API address, the
error-tracking destination), and a page baked at build would freeze them for
the public pages.

The head is in the language of the address: English without a prefix
(`/install`), Russian under `/ru` (`/ru/install`). Each public page names
itself as canonical and lists its versions with `hreflang` (`en`, `ru`, and
`x-default` for English); the sitemap lists every page in every language with
the same alternates. In the browser, the tab title and `<html lang>` follow the
language as the person moves and switches
(`app/slices/seo/plugins/seoTitle.client.ts`).

The structured data of the home page also carries an alternate name, `Ranch
AI` (`SEO_ALTERNATE_NAME` in `seoHead.ts`, RANCH-51). It is there for search
engines only: the visible title and `og:site_name` stay the product's name.

## Size and caching

Page speed is a ranking signal, and most of it is bytes (RANCH-75). Both
consoles compress what they send themselves, with nothing required in front
of them: every rendered page goes out as brotli or gzip, whichever the
browser asks for (`setup/compression`, the same slice in `admin` and `app`),
and the scripts, stylesheets and other text files are compressed once at
build time. The landing's HTML is about 27 KB instead of 172.

Caching, in `routeRules` of `app/nuxt.config.ts`:

| What | `Cache-Control` |
|---|---|
| pages, `robots.txt`, `sitemap.xml`, the manifest | `no-cache` |
| `/_nuxt/**`, named by hash | a year, `immutable` |
| landing media, fonts, icons, `og-image.jpg` | a day, then a week of `stale-while-revalidate` |

Those files have no hash in their name, so a replaced one reaches everyone
within a day; one that must show at once gets a new name. Both consoles send
`Strict-Transport-Security` for a year, without `includeSubDomains`.

Check after a release:

```bash
curl -sI -H 'Accept-Encoding: br' https://<site>/ | grep -i 'content-encoding\|strict-transport'
```

## For AI assistants

A published install also answers two plain-text documents (RANCH-77), for an
assistant that is handed the site's address and would otherwise read the
designed landing:

| Address | What |
|---|---|
| `/llms.txt` | the index in the [llmstxt.org](https://llmstxt.org) format: a summary and links |
| `/ai.md` | Ranch in Markdown: what it is, when to use it and when not, install, how an agent can act on it (the MCP server, the HTTP API), how it works, licence |

Both come from `app/slices/seo/domain/aiSheet.ts`, in English only, and both
answer 404 on an install with no published address, like the sitemap. The
install commands and local addresses are read from `installSetup`, the module
the install guide renders, so the two cannot disagree. `/ai.md` sends
`Link: <home>; rel="canonical"`, so search engines keep the landing as the
page to list, and the home page names it with
`<link rel="alternate" type="text/markdown">`.

It is `/ai.md` and not `/ai`: an address without an extension is a page in
every language under the address rules (`/ru/ai`), and llmstxt.org puts the
Markdown version of a page at `<page>.md`.

Google does not read `llms.txt`; this changes nothing in search ranking. It is
for assistants that fetch the page. Whether they do shows in the access log:
requests to `/ai.md` and `/llms.txt` by user agent (`GPTBot`, `ClaudeBot`,
`PerplexityBot`, `ChatGPT-User`, `Claude-User`).

The text states facts and nothing else. A product change that makes a line
wrong (a new way in, a requirement, the licence) changes `aiSheet.ts` in the
same pull request.

## Adding a public page

1. Add the page to `SEO_PAGES` in `seoPages.ts`.
2. Add its title and description to `app/slices/seo/i18n/locales/en.json` and
   run `bun run i18n:sync`. A title is 30 to 60 characters, a description 120
   to 160; the slice's test fails outside those lengths.
3. Do not call `useHead` for the title or the description in the page: there
   would be two of each.
4. Give the page `render: 'server'` in the route manifest
   (`app/slices/setup/i18n/domain/routes.ts`); `routes.test.ts` fails for a
   public page that is not rendered on the server.

## Images

All in `app/public/`:

| File | For |
|---|---|
| `og-image.jpg` (1200x630) | the link preview, `og:image` and `twitter:image` |
| `logo-512.png` | the logo in the structured data |
| `favicon.ico`, `favicon-48.png`, `favicon-96.png` | the browser tab and the icon in search results |
| `apple-touch-icon.png` (180x180, opaque) | the iOS home screen |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | `site.webmanifest` |

The preview image carries English copy and the public site's address. A change
to the hero headline means a new image.
