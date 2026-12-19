import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_SURFACES,
  sessionCookieName,
} from './session.types';

/**
 * Ranch's own sign-in cookies, by name: one per console, and the one both
 * consoles shared before.
 *
 * A hand-over gives an agent a site's sign-in. Ranch's cookie is the
 * person's own sign-in to the console: alone it renews access tokens as that
 * person, so stored where an agent's runtime reads it would hand the agent
 * the person's account (RANCH-79). It is therefore never stored with a
 * hand-over, whoever sent it.
 *
 * The match is by exact name and not by domain: the domain on a cookie is
 * whatever the sender wrote, and the API does not know every host it is
 * reached by. A site that names its own cookie exactly like one of these
 * loses that cookie from a hand-over; the answer says how many were left out.
 */
const RANCH_SESSION_COOKIE_NAMES: ReadonlySet<string> = new Set([
  LEGACY_SESSION_COOKIE_NAME,
  ...SESSION_SURFACES.map(sessionCookieName),
]);

export function isRanchSessionCookie(name: unknown): boolean {
  return typeof name === 'string' && RANCH_SESSION_COOKIE_NAMES.has(name);
}

export interface IWithoutRanchSessionCookies<T> {
  kept: T[];
  /** How many of Ranch's own cookies were in the list and are not in `kept`. */
  leftOut: number;
}

/** The cookies of a hand-over, without Ranch's own. */
export function withoutRanchSessionCookies<T extends { name?: unknown }>(
  cookies: readonly T[],
): IWithoutRanchSessionCookies<T> {
  const kept = cookies.filter((cookie) => !isRanchSessionCookie(cookie?.name));
  return { kept, leftOut: cookies.length - kept.length };
}
