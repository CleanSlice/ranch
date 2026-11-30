/** One tool server as `MCP_SERVERS_B64` shows it to a person (CLEAN-275). */
export interface IRuntimeServerView {
  name: string;
  url: string;
  authType: string;
  /** Whether a credential is stored; the credential itself never comes. */
  authValueSet: boolean;
}

/** The env var that hands a pod its tool servers, base64 JSON. */
export const RUNTIME_SERVERS_ENV = 'MCP_SERVERS_B64';

/**
 * Reads `MCP_SERVERS_B64` as `GET /agents/:id/env` shows it: the servers'
 * names, addresses and auth types, each with `authValueSet` and no
 * credential. Null when the value does not decode to a list, so the page
 * shows it as it came instead.
 */
export function decodeRuntimeServers(
  value: string | null,
): IRuntimeServerView[] | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  return parsed.map((entry: unknown) => {
    const o = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    return {
      name: typeof o.name === 'string' ? o.name : typeof o.id === 'string' ? o.id : '',
      url: typeof o.url === 'string' ? o.url : '',
      authType: typeof o.authType === 'string' ? o.authType : 'none',
      authValueSet: o.authValueSet === true,
    };
  });
}
