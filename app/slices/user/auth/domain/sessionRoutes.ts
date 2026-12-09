import { stripLocale } from '../../../setup/i18n/domain/address';

/**
 * Whether entering the app at `path` restores the console session.
 *
 * Every console route does. The share page (`/share?token=…`) does not: it is
 * a visitor page that happens to be served by this app, and whoever opens it
 * is talking to the agent as a visitor even when the same browser is signed
 * in to the console. Asking `/auth/refresh` there would renew and rotate the
 * owner's session from a page that never uses it (CLEAN-239).
 *
 * In every language: the address loses its language prefix first, so the
 * Russian share page (`/ru/share`, RANCH-46) is a visitor page too.
 */
const VISITOR_PATH = '/share';

export function restoresSession(path: string): boolean {
  const bare = stripLocale(path).path;
  return bare !== VISITOR_PATH && !bare.startsWith(`${VISITOR_PATH}/`);
}
