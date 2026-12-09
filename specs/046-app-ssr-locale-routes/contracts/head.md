# Contract: the head of a page and the sitemap

Written by the `seo` server plugin (`app/slices/seo/server/plugins/seoHead.ts`)
from `buildSeoHead`, for every page the server sends. `S` is the install's
public address (`NUXT_PUBLIC_SITE_URL`), normalised without a trailing slash.

## Every page

- `<html lang="en">` or `<html lang="ru">`, from the address: one `lang`
  attribute, never two.
- One `<title>`, in the page's language.

## Public page, install with `S` set

For the install guide in Russian (`/ru/install`):

```html
<html lang="ru" class="dark" …>
<title>{seo.install_title in ru}</title>
<meta name="description" content="{seo.install_description in ru}">
<link rel="canonical" href="S/ru/install">
<link rel="alternate" hreflang="en" href="S/install">
<link rel="alternate" hreflang="ru" href="S/ru/install">
<link rel="alternate" hreflang="x-default" href="S/install">
<meta property="og:url" content="S/ru/install">
<meta property="og:locale" content="ru_RU">
<meta property="og:locale:alternate" content="en_US">
```

The landing's addresses are `S/` (English) and `S/ru` (Russian). The canonical
always equals the served address (spec FR-010, US3-6).

## Not a public page, or `S` empty

`<meta name="robots" content="noindex">`, no canonical, no alternates (RANCH-33,
unchanged), in both languages.

## Sitemap (`/sitemap.xml`, only with `S` set)

One `<url>` per public page per language; each carries the alternates of its
page:

```xml
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>S/install</loc>
    <xhtml:link rel="alternate" hreflang="en" href="S/install"/>
    <xhtml:link rel="alternate" hreflang="ru" href="S/ru/install"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="S/install"/>
  </url>
  <url>
    <loc>S/ru/install</loc>
    …same three links…
  </url>
</urlset>
```

Every `<loc>` answers 200 with no redirect (SC-002).
