import { LANGUAGE_CODES, SOURCE_LOCALE, localePrefix, type LanguageCode } from '../locales';
import { matchRoute } from './routes';

/**
 * One page, one address (RANCH-46).
 *
 * What the app server answers for an address before any page renders. Pure:
 * no Nuxt, no request object, so every row of
 * specs/046-app-ssr-locale-routes/contracts/addresses.md is a line in
 * `address.test.ts`.
 *
 * The rules live in the app, not at a CDN or a proxy in front of it: Ranch is
 * installed by other people, often with nothing in front of it, and every
 * install has to give the same answers. The failure this prevents was seen on
 * another site with language prefixes: `/en/` with a trailing slash answered
 * 200 with the default language's page, so one page lived under several
 * addresses, some in the wrong language, and the fix had to be patched in at
 * the CDN.
 */

export type AddressResolution =
  | { kind: 'pass' }
  | { kind: 'redirect'; location: string; status: 301 }
  | { kind: 'notFound'; language: LanguageCode };

const PASS: AddressResolution = { kind: 'pass' };

function isLanguage(value: string): value is LanguageCode {
  return (LANGUAGE_CODES as readonly string[]).includes(value);
}

/**
 * Not a page: a file served from `public/` (anything with an extension in its
 * last segment) or a framework path (`/_nuxt/…`, `/__nuxt_error`, `/_ipx/…`,
 * `/_i18n/…`: every one starts with an underscore).
 */
function isFile(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean);
  if (segments[0]?.startsWith('_')) return true;
  const last = segments[segments.length - 1] ?? '';
  return /\.[A-Za-z0-9]+$/.test(last);
}

function splitUrl(url: string): { pathname: string; search: string } {
  const cut = url.search(/[?#]/);
  if (cut === -1) return { pathname: url, search: '' };
  const rest = url.slice(cut);
  const hash = rest.indexOf('#');
  return { pathname: url.slice(0, cut), search: hash === -1 ? rest : rest.slice(0, hash) };
}

/**
 * The language of an address and the path without it. Only a shipped
 * language's code counts as a prefix, in lower case: `/russia` is an English
 * path. The query string, if any, is dropped.
 */
export function stripLocale(url: string): { language: LanguageCode; path: string } {
  const { pathname } = splitUrl(url);
  const segments = pathname.split('/').filter(Boolean);
  const first = segments[0];
  if (first && first !== SOURCE_LOCALE && isLanguage(first)) {
    return { language: first, path: `/${segments.slice(1).join('/')}` };
  }
  return { language: SOURCE_LOCALE, path: `/${segments.join('/')}` };
}

/** The one address of a page: its language's prefix plus the path. */
export function localizedPath(language: LanguageCode, path: string): string {
  const prefix = localePrefix(language);
  if (path === '/' || path === '') return prefix || '/';
  return `${prefix}${path}`;
}

/**
 * What to answer for `url` (a path with an optional query string):
 *   - `pass`: a file, or the page's one address;
 *   - `redirect` (301, query kept): `/en…`, a trailing or doubled slash, a
 *     prefix in another case; always straight to the final address, never a
 *     chain;
 *   - `notFound`: no page there, including a doubled prefix (`/ru/en/…`) and
 *     an unshipped language (`/de/…`). Never a redirect first.
 */
export function resolveAddress(url: string): AddressResolution {
  const { pathname, search } = splitUrl(url);
  if (isFile(pathname)) return PASS;

  const segments = pathname.split('/').filter(Boolean);
  const head = segments[0]?.toLowerCase();
  const language: LanguageCode = head && isLanguage(head) ? head : SOURCE_LOCALE;
  const rest = head && isLanguage(head) ? segments.slice(1) : segments;

  // A second language code right after the first is never a page.
  const second = rest[0]?.toLowerCase();
  if (second && isLanguage(second)) return { kind: 'notFound', language };

  const path = `/${rest.join('/')}`;
  if (!matchRoute(path)) return { kind: 'notFound', language };

  const canonical = localizedPath(language, path);
  if (canonical === pathname) return PASS;
  return { kind: 'redirect', location: `${canonical}${search}`, status: 301 };
}
