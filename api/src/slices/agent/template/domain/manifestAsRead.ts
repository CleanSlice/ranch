import {
  SECRET_FIELDS,
  isSecretSet,
  stripSecretsDeep,
} from '#/setup/writeOnly';

/** A `$secret:NAME` reference names a secret; it is not one. */
const SECRET_REFERENCE = /^\$secret:[A-Za-z0-9_.-]+$/;

/**
 * A template manifest as it is read (CLEAN-275), by an install preview and,
 * since RANCH-79, by every read of a template: the row keeps the manifest it
 * was installed from, and what a template answers is that row.
 *
 * An author should write `$secret:NAME` where a tool server needs a
 * credential, and the operator supplies the value at install; a manifest
 * may still carry a literal one. A reference is shown (it is a name), a
 * literal is not: the entry says `authValueSet` instead. Any other
 * secret-named field anywhere in the manifest is left out the same way.
 *
 * Reading a manifest that is already in this form changes nothing: an entry
 * that has no `authValue` keeps the `authValueSet` it carries. That is what
 * lets the form be stored and then read through the same function.
 */
export function manifestAsRead(manifest: unknown): Record<string, unknown> {
  const source = (manifest ?? {}) as Record<string, unknown>;
  // Every secret-named field goes, at any depth, `authValue` included. The
  // one place a reference is shown is a tool server entry's own `authValue`,
  // which is where an install resolves one; it is put back below.
  const rest = stripSecretsDeep(source);
  if (!Array.isArray(source.mcp)) return rest;
  const mcp = source.mcp.map((entry: unknown) => {
    const ref = (entry ?? {}) as Record<string, unknown>;
    const shown = stripSecretsDeep(ref);
    const value = ref.authValue;
    if (isSecretReference(value)) return { ...shown, authValue: value };
    const authValueSet =
      'authValue' in ref ? isSecretSet(value) : ref.authValueSet === true;
    return { ...shown, authValueSet };
  });
  return { ...rest, mcp };
}

function isSecretReference(value: unknown): value is string {
  return typeof value === 'string' && SECRET_REFERENCE.test(value);
}

/**
 * Whether a stored manifest holds something a read withholds: a value under
 * a secret-named field, anywhere, that is not a reference in a tool server
 * entry. For the start pass that names such rows (RANCH-79). A field that
 * is there and empty holds nothing, and a manifest in its read form holds
 * nothing, so a row is no longer named once it has been stored again.
 */
export function manifestHoldsSecret(manifest: unknown): boolean {
  const secretNamed = new Set<string>(SECRET_FIELDS);
  const walk = (value: unknown, serverEntry: boolean): boolean => {
    if (Array.isArray(value)) return value.some((inner) => walk(inner, false));
    if (!value || typeof value !== 'object' || value instanceof Date) {
      return false;
    }
    return Object.entries(value).some(([key, inner]) => {
      if (secretNamed.has(key)) {
        if (serverEntry && key === 'authValue' && isSecretReference(inner)) {
          return false;
        }
        return isSecretSet(inner);
      }
      return walk(inner, false);
    });
  };
  const source = (manifest ?? {}) as Record<string, unknown>;
  return Object.entries(source).some(([key, inner]) =>
    key === 'mcp' && Array.isArray(inner)
      ? inner.some((entry) => walk(entry, true))
      : walk({ [key]: inner }, false),
  );
}

/**
 * The address a template was installed from, as it is read and as it is
 * kept (RANCH-79). A repository address may carry what it was cloned with:
 * `https://<token>@host/…`, `https://user:password@host/…`. The clone needs
 * it; the row and every read of it do not. In a web address the whole user
 * part goes, because a token is often written as the user. In any other
 * address (`ssh://git@host/…`) the user is a login name and stays, and a
 * password goes. An address that is not a URL (`git@host:path`) has no
 * place for a password and is left as it is.
 *
 * A web address also loses what follows `?` or `#`: some hosts take a
 * token as a query parameter, and a repository is named by its path alone.
 */
export function sourceUrlAsRead(url: string): string;
export function sourceUrlAsRead(url: string | null | undefined): string | null;
export function sourceUrlAsRead(url: string | null | undefined): string | null {
  if (url === null || url === undefined) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const web = parsed.protocol === 'http:' || parsed.protocol === 'https:';
  const tail = web ? url.search(/[?#]/) : -1;
  if (tail >= 0) url = url.slice(0, tail);
  if (!parsed.username && !parsed.password) return url;
  const user = web ? '' : parsed.username;
  // Cut from the text rather than rebuilt, so the rest of the address stays
  // exactly as it was written.
  const scheme = url.indexOf('://');
  if (scheme < 0) return url;
  const host = scheme + 3;
  const rest = url.slice(host).search(/[/?#]/);
  const authorityEnd = rest < 0 ? url.length : host + rest;
  // The user part ends at the last `@` of the authority: a password may
  // hold one.
  const at = url.lastIndexOf('@', authorityEnd);
  if (at < host) return url;
  return `${url.slice(0, host)}${user ? `${user}@` : ''}${url.slice(at + 1)}`;
}
