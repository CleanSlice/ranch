/**
 * The page of this console a person was on their way to (`?redirect=`), or
 * null. An address of another host is not one: `//host`, and `/\host`, which
 * a browser reads the same way.
 */
export function returnPath(redirect: unknown): string | null {
  if (typeof redirect !== 'string' || !redirect.startsWith('/')) return null;
  return redirect[1] === '/' || redirect[1] === '\\' ? null : redirect;
}
