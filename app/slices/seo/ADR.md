# Indexing is opt-in, by the install's public address (ADR)

**Date:** 2026-12-07
**Ticket:** RANCH-33
**Status:** accepted, shipped in 0.3.133

## Problem

Every install of Ranch serves the same landing and the same install guide. One
of them is the public site. The rest are private: a second production, a fork,
a staging cluster, a laptop. If all of them answered as indexable, each would
be a copy of the public pages under another address, and a private install
would show up in search next to the real site.

The code cannot tell which install it is. It is the same image everywhere.

## Decision

An install is advertised only when it is told its public address.

- `siteUrl` is empty by default. Empty means: every page is `noindex`,
  `robots.txt` answers `Disallow: /`, and there is no sitemap.
- With `siteUrl` set, the public pages (`domain/seoPages.ts`) get a canonical,
  a link preview and structured data, and `robots.txt` names the sitemap.
- The value comes from `NUXT_PUBLIC_SITE_URL` at run time, set on the
  install's own deployment. It is not baked into the image (RANCH-45): the
  first version passed it as a build argument, and the published image, which
  other installs pull as it is, then carried the public site's address. An
  install running that image announced itself as the public site and could
  not turn it off. The same holds for the Search Console ownership code.

The address was chosen as the switch, and not a separate on/off flag, because
an indexable page needs it anyway: a canonical and an `og:image` must be
absolute. One setting cannot be half set.

The existing `appUrl` was not reused. It exists for share links on an install
that answers on several hostnames, and an install may need that without
wanting to be in search.

## Consequences

**An install that does not set the address drops out of search when it takes
this change.** Before 0.3.133 nothing said `noindex`, so every install was
indexable by accident. From 0.3.133 on, a second production, a fork or any
other install built from this code answers `noindex` on every page until it is
given `NUXT_PUBLIC_SITE_URL`.

This is the intended default, and it is silent: nothing fails, the pages look
the same in a browser. So it has to be decided for each install when it is
upgraded:

- an install that should be found in search needs its own address set, in the
  environment of its app container;
- an install that should stay private needs nothing.

The address is per install. Copying the public site's value into another
install would point that install's canonical at a different site and hand its
pages' ranking away.

The check after an upgrade is one request, no browser:

```bash
curl -s https://<install>/ | grep -o '<meta name="robots"[^>]*>'
```

`index, follow` means the install is advertised; `noindex, nofollow` means it
is not.

## Not decided here

Since RANCH-46 the public pages are rendered on the server, in English at
their old addresses and in Russian under `/ru`, each with its own canonical
and `hreflang` alternates; that decision and the address rules are in
`app/slices/setup/i18n/ADR.md`. Why the head is written per request rather
than prerendered is in `docs/operations/seo.md`.
