import { isSecretSet, stripSecretsDeep } from '#/setup/writeOnly';

/** A `$secret:NAME` reference names a secret; it is not one. */
const SECRET_REFERENCE = /^\$secret:[A-Za-z0-9_.-]+$/;

/**
 * A template manifest as a preview answers it (CLEAN-275). An author should
 * write `$secret:NAME` where a tool server needs a credential, and the
 * operator supplies the value at install; a manifest may still carry a
 * literal one. A reference is shown (it is a name), a literal is not: the
 * entry says `authValueSet` instead. Any other secret-named field anywhere
 * in the manifest is left out the same way.
 */
export function manifestAsRead(manifest: unknown): Record<string, unknown> {
  const source = (manifest ?? {}) as Record<string, unknown>;
  const mcp = Array.isArray(source.mcp)
    ? source.mcp.map((entry: unknown) => {
        const ref = { ...((entry ?? {}) as Record<string, unknown>) };
        const value = ref.authValue;
        if (typeof value === 'string' && SECRET_REFERENCE.test(value)) {
          return ref;
        }
        delete ref.authValue;
        return { ...ref, authValueSet: isSecretSet(value) };
      })
    : source.mcp;
  return stripSecretsDeep({ ...source, ...(mcp ? { mcp } : {}) }, [
    'authValue',
  ]);
}
