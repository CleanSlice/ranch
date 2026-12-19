import { BadRequestException, ForbiddenException } from '@nestjs/common';

/**
 * A rejection of an OAuth callback that this service worded for the person
 * who is signing in ("handshake expired, start again"). The callback page is
 * public, and these two are the only errors it repeats: anything else that
 * surfaces there (a remote server's answer, an address the outside-address
 * rule refused, a setting that is not configured) is logged and shown as one
 * fixed sentence (RANCH-79, A35).
 *
 * Throw one only with a sentence written here, never with text that came
 * from a remote server or from another part of the API.
 */
export class McpOauthCallbackRefused extends BadRequestException {}

/** The same, for a sign-in the person is not allowed to complete. */
export class McpOauthCallbackForbidden extends ForbiddenException {}

/** Whether the callback page may repeat this error's message. */
export function isSaidOnCallbackPage(
  err: unknown,
): err is McpOauthCallbackRefused | McpOauthCallbackForbidden {
  return (
    err instanceof McpOauthCallbackRefused ||
    err instanceof McpOauthCallbackForbidden
  );
}
