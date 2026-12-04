// Where to go after signing in, when a page was asked for first (RANCH-31).
//
// The value comes from the address bar, so it is whatever anybody put there.
// It is accepted only as a path inside this console: one leading slash, then
// anything but a second slash or a backslash, which a browser reads as
// "another host". Everything else is nothing, and the caller falls back to
// its usual landing page.

/** Pages that are not a destination after signing in. */
const NOT_A_DESTINATION = ['/login', '/setup', '/access-denied'];

export function safeRedirect(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length < 2 || value[0] !== '/') return null;
  if (value[1] === '/' || value.includes('\\')) return null;
  // A control character or a space before the path is how a scheme is hidden.
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) <= 32) return null;
  }
  const pathOnly = value.split(/[?#]/)[0] ?? '';
  if (NOT_A_DESTINATION.includes(pathOnly)) return null;
  return value;
}
