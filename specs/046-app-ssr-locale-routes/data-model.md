# Data model: Server-rendered public pages, Russian under `/ru`

No database change. The entities below are code-level values, kept in the
`setup/i18n` and `seo` slices of `app`.

## Language

| Field | Type | Rule |
| --- | --- | --- |
| `code` | `'en' \| 'ru'` | from `LOCALES` (`setup/i18n/locales.ts`), the single list |
| `prefix` | `'' \| '/ru'` | `''` for the default language (`en`), `/<code>` otherwise |
| `isDefault` | boolean | true for `SOURCE_LOCALE` (`en`) only |

Adding a language is one entry in `LOCALES` plus its files (`i18n:sync`); the
prefix, the route rules, the head alternates and the sitemap follow from it.

## App route (the route manifest)

One entry per page file under `app/slices/**/pages`.

| Field | Type | Rule |
| --- | --- | --- |
| `pattern` | string | path without a language, Nuxt style: `/`, `/install`, `/agents/:id`, `/chats/:id` |
| `render` | `'server' \| 'client'` | `server` for public and sign-in pages, `client` for the console and the share page |
| `access` | `'public' \| 'signed-in' \| 'visitor'` | `signed-in` replaces `PROTECTED_PREFIXES`; `visitor` replaces `VISITOR_PATH` (no session restore) |

Validation: every page file has exactly one entry (test); patterns are unique;
a `public` page in `SEO_PAGES` must have `render: 'server'`.

Derived:
- `routeRules`: for each `client` entry, `{ ssr: false }` on the pattern and on
  `/ru` + pattern (wildcards for `:param`).
- `matchRoute(pathWithoutLocale)` → entry or null, used by the address
  middleware and the auth middleware.

## Address resolution

Output of `resolveAddress(path, search)`:

| Kind | Fields | When |
| --- | --- | --- |
| `pass` | — | a non-page file, or an address already canonical that matches a route |
| `redirect` | `location` (path + original search), `status: 301` | `/en` prefix, trailing slash, prefix case; one hop to the final form |
| `notFound` | `language` (for the page) | doubled or unknown language prefix, no matching route |

Rules and examples: [contracts/addresses.md](./contracts/addresses.md).

## Public page (existing, `seo/domain/seoPages.ts`)

Unchanged fields (`path`, `titleKey`, `descriptionKey`, `schema`, `crumbKey`).
New derived values per language: `url` (site URL + prefix + path, no trailing
slash except the root `/` and `/ru`), `alternates` (one per language plus
`x-default` = English).

## Remembered choice

The `i18n_redirected` cookie the console already writes (`en` or `ru`). Read
only at the bare root; written by the switcher.
