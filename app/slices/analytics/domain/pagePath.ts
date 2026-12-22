import { localeOfPath, stripLocalePrefix } from './locale';
import { UTM_KEYS } from './scrub';

/** What this file reads of a vue-router route; a plain object in tests. */
export interface RouteLike {
  name?: unknown;
  matched: ReadonlyArray<{ path: string }>;
  query: Record<string, unknown>;
}

export interface PageViewProps {
  $current_url: string;
  $pathname: string;
  locale: string;
  route: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
}

// `/agents/:id()` and `/:slug(.*)*` are how Nuxt writes its patterns; the
// parameter's name is what the team reads, the regexp in brackets is noise.
const PARAM = /:([A-Za-z0-9_]+)(\([^)]*\))?[*+?]?/g;

function first(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/**
 * The page view of a route, built from the route's pattern so that an id or
 * a token in the real address can never be in it (research R4). The language
 * goes in `locale`; `$pathname` is the same for every language, so a page is
 * counted once across them. `$current_url` keeps the prefix: it is the
 * address the visitor was on, cleaned.
 */
export function pageViewProps(route: RouteLike, origin: string): PageViewProps {
  const matched = route.matched[route.matched.length - 1];
  const pattern = matched ? matched.path.replace(PARAM, ':$1') || '/' : null;
  const locale = pattern ? localeOfPath(pattern) : 'en';
  const pathname = pattern ? stripLocalePrefix(pattern) : '/:unknown';

  const name = typeof route.name === 'string' ? route.name.replace(/___[a-z]{2}$/, '') : 'unknown';

  const utm: Partial<Record<(typeof UTM_KEYS)[number], string>> = {};
  const kept = new URLSearchParams();
  for (const key of UTM_KEYS) {
    const v = first(route.query[key]);
    if (v === undefined) continue;
    utm[key] = v;
    kept.set(key, v);
  }
  const query = kept.toString();

  return {
    $current_url: `${origin}${pattern ?? pathname}${query ? `?${query}` : ''}`,
    $pathname: pathname,
    locale,
    route: name,
    ...utm,
  };
}
