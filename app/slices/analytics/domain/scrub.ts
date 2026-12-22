import { isCatalogueEvent } from './events';
import { stripLocalePrefix } from './locale';

/** The shape of what the SDK hands `before_send`; only what this file reads. */
export interface ScrubbableEvent {
  uuid: string;
  event: string;
  properties: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

/** Campaign tags are the only part of a query that is kept. */
export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;

/**
 * The SDK's own events that may leave the browser. Everything else the SDK can
 * produce (autocapture, exceptions, recordings, surveys, web vitals) is
 * switched off in the plugin; this list drops it again should a remote setting
 * or an SDK upgrade turn one back on.
 */
const SDK_EVENTS: ReadonlySet<string> = new Set(['$pageview', '$identify', '$set', '$opt_in']);

/** Person properties of our own that may be set; the SDK's `$` ones are kept. */
const PERSON_KEYS: ReadonlySet<string> = new Set(['role']);

// A path segment that is an id or a token: 16 or more id characters with at
// least one digit. The API's ids are UUIDs; share tokens and invitation codes
// are long and random. Words in our addresses (`agents`, `install`) have no
// digit, so they are never taken for an id.
const ID_SEGMENT = /^(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}$/;

function cleanPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => (ID_SEGMENT.test(segment) ? ':id' : segment))
    .join('/');
}

/**
 * An address of this console without anything that identifies a person or a
 * conversation: query dropped except campaign tags, hash dropped, id-like
 * segments replaced. Another site's address is returned as it is (a referrer
 * from a search engine is what the team wants to see).
 */
export function cleanUrl(value: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.origin !== origin) return value;
  const kept = new URLSearchParams();
  for (const key of UTM_KEYS) {
    const v = url.searchParams.get(key);
    if (v !== null) kept.set(key, v);
  }
  const query = kept.toString();
  return `${url.origin}${cleanPath(url.pathname)}${query ? `?${query}` : ''}`;
}

/** Every string that contains our origin is an address of ours and is cleaned. */
function cleanValue(value: unknown, origin: string): unknown {
  if (typeof value !== 'string') return value;
  if (!value.includes(origin)) return value;
  return value.startsWith(origin)
    ? cleanUrl(value, origin)
    : value.replace(new RegExp(`${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\s"']*`, 'g'), (m) =>
        cleanUrl(m, origin),
      );
}

function cleanBag(bag: Record<string, unknown>, origin: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(bag)) {
    // An at sign is how an email looks; nothing we send needs one.
    if (typeof value === 'string' && value.includes('@')) continue;
    out[key] = cleanValue(value, origin);
  }
  return out;
}

function personBag(bag: Record<string, unknown>, origin: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cleanBag(bag, origin))) {
    if (key.startsWith('$') || PERSON_KEYS.has(key)) out[key] = value;
  }
  return out;
}

/**
 * The `before_send` hook: the last guard before an event leaves the browser.
 * Page views are already built clean from the route pattern (`pagePath.ts`);
 * this catches what the SDK adds on its own to every event. Returns null to
 * drop an event that is not ours to send.
 */
export function scrubEvent<T extends ScrubbableEvent>(event: T, origin: string): T | null {
  if (!isCatalogueEvent(event.event) && !SDK_EVENTS.has(event.event)) return null;
  const properties = cleanBag(event.properties ?? {}, origin);
  // Paths come without the origin, so the URL rule above does not see them:
  // `$pathname`, and the SDK's own `$session_entry_pathname` and the like.
  for (const [key, value] of Object.entries(properties)) {
    if (!/pathname$/i.test(key) || typeof value !== 'string') continue;
    const path = cleanPath(value.split(/[?#]/)[0] ?? '');
    properties[key] = key === '$pathname' ? stripLocalePrefix(path) : path;
  }
  const out: T = { ...event, properties };
  if (event.$set) out.$set = personBag(event.$set, origin);
  if (event.$set_once) out.$set_once = personBag(event.$set_once, origin);
  return out;
}
