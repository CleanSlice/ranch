/**
 * What a client key may not do, whatever role its account has (RANCH-121).
 *
 * A connection is bounded on purpose: it opens the tool server only, it ends
 * by itself, and removing it stops the client. A key that could issue another
 * credential would undo all three: an Owner's leaked key could mint an
 * installation API key with the `admin` scope, or set a password, and that
 * would go on working after the connection was revoked.
 *
 * So a call that arrived with a client key is refused the tools that issue
 * or change a sign-in credential: an API key, a new account (it is created
 * with a password), and a password or email of an existing one. Everything
 * else the role allows stays: the client is the console's equal for the
 * work, not for handing out ways in.
 *
 * The mark is set by `JwtAuthGuard` on the request it let in with a key, and
 * read through the per-call view the MCP handler makes of that request.
 */
export const CLIENT_KEY_REQUEST_MARK = 'ranchClientKey';

/**
 * What a refusal of the tool server adds to say where a client may sign in
 * (RANCH-123). A token and an interface here, in a file that imports
 * nothing, because the guard that reads it is imported by nearly every
 * module: naming the service's class there closes an import cycle.
 */
export const SIGN_IN_HINT = Symbol('SIGN_IN_HINT');
export interface ISignInHint {
  /** The `WWW-Authenticate` value, or null when browser sign-in is off. */
  challenge(): string | null;
}

export const CLIENT_KEY_CONSOLE_ONLY =
  'A client connected with a key cannot issue or change a sign-in ' +
  'credential: an API key, a new account, a password or an email. That is ' +
  'done in the console, signed in.';

/** Mark a request as let in with a client key. Not enumerable, like the party. */
export function markClientKeyRequest(request: object): void {
  Object.defineProperty(request, CLIENT_KEY_REQUEST_MARK, {
    value: true,
    enumerable: false,
    configurable: true,
  });
}

/** Whether this call arrived with a client key. Reads through a per-call view. */
export function viaClientKey(httpRequest: unknown): boolean {
  return (
    typeof httpRequest === 'object' &&
    httpRequest !== null &&
    (httpRequest as Record<string, unknown>)[CLIENT_KEY_REQUEST_MARK] === true
  );
}

/** The refusal a credential tool answers such a call with, or null. */
export function clientKeyRefusal(
  httpRequest: unknown,
): { error: string; reason: 'console_only' } | null {
  return viaClientKey(httpRequest)
    ? { error: CLIENT_KEY_CONSOLE_ONLY, reason: 'console_only' }
    : null;
}
