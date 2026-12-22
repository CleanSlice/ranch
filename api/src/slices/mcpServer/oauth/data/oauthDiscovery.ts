import type { OutsideAddressService } from '#/setup/outsideAddress';
import type { IAuthServerMetadata } from '../domain/mcpOauth.types';

/**
 * Finding the authorization server behind an MCP URL (CLEAN-122).
 *
 * Two documents can describe it, and they may disagree. The protected
 * resource metadata (RFC 9728, `/.well-known/oauth-protected-resource`,
 * pointed at by the `WWW-Authenticate: Bearer resource_metadata="…"` a bare
 * request gets) names the authorization server for THIS resource; the
 * MCP host's own `/.well-known/oauth-authorization-server` (RFC 8414) is
 * whatever the host chose to publish. Atlassian publishes both, and they
 * differ: the host document still points at its retired v1 server, the
 * resource document at `auth.atlassian.com`. The MCP SDK inside the agent
 * runtime follows the resource document, so a token minted through the
 * host document could not be refreshed there — "refresh_token is invalid".
 *
 * This walks the same order the SDK does, so both halves of ranch agree
 * on who issued the token: resource metadata first (header hint, then the
 * path-qualified and the root well-known), the host document only as the
 * fallback for servers that publish nothing else (Silpo).
 *
 * Every address in this walk is held to the outside-address rule
 * (RANCH-79). The tool server's own address is checked first: a server the
 * rule refuses is not asked anything. Each document is then requested
 * through the rule's fetch (checked, pinned, no redirect followed), and a
 * document that names an authorization server, a token, registration or
 * revocation endpoint the rule refuses is dropped whole, as is one whose
 * authorization endpoint (the link a person is sent to) is not an https
 * address. What a document announces is judged without the Owner's internal
 * host list: the list is about hosts a person here named, not about what a
 * document names. The one exception is a tool server that is itself on the
 * list, speaking of its own host (`OutsideAddressService.announced`). So a
 * public server's documents cannot point the API at a host inside the
 * installation, and a listed server's cannot point it at another one.
 */
export interface IOauthDiscovery {
  metadata: IAuthServerMetadata;
  /**
   * RFC 8707 resource indicator sent with the authorize and token requests:
   * the `resource` the protected resource metadata names, else the MCP URL.
   */
  resource: string;
  /** Which document led here. */
  via: 'protected-resource' | 'origin';
}

interface IProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
}

const DISCOVERY_TIMEOUT_MS = 5_000;
const JSON_HEADERS = { Accept: 'application/json' };

/** The part of the outside-address rule this walk uses. */
export type DiscoveryAddresses = Pick<
  OutsideAddressService,
  'fetch' | 'assertCallable' | 'assertSaveable' | 'announced'
>;

/** One walk: the rule, and the tool server every address is announced for. */
interface IWalk {
  outside: DiscoveryAddresses;
  /** The address a person registered: what the walk started from. */
  serverUrl: string;
}

type FetchFn = (
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    redirect?: RequestRedirect;
    signal?: AbortSignal;
  },
) => Promise<Response>;

/** A document is small; past this it is not one. */
const DOCUMENT_MAX_BYTES = 1024 * 1024;

/**
 * Null when no OAuth metadata can be found — the probe reads that as "not
 * OAuth as far as we can tell"; the connect flow turns it into an error.
 * Null as well when the tool server's own address is refused by the rule:
 * nothing is requested from it.
 */
export async function discoverOauthServer(
  serverUrl: string,
  outside: DiscoveryAddresses,
): Promise<IOauthDiscovery | null> {
  let server: URL;
  try {
    server = await outside.assertCallable(serverUrl);
  } catch {
    return null;
  }
  const walk: IWalk = { outside, serverUrl };
  // Each request is made under the judgement its address was checked
  // under: with the list for the tool server's own host, without it for
  // any other host a document named.
  const fetchFn: FetchFn = async (url, init) =>
    outside.fetch(url, {
      ...init,
      ...(await outside.announced(serverUrl, url)),
      maxBytes: DOCUMENT_MAX_BYTES,
    });

  const prm = await findProtectedResource(server, fetchFn, walk);
  if (prm) {
    const metadata = await findAuthorizationServer(prm.server, fetchFn, walk);
    if (metadata) {
      const scopes = prm.doc.scopes_supported?.filter(
        (s): s is string => typeof s === 'string',
      );
      return {
        metadata: {
          ...metadata,
          ...(scopes?.length ? { scopes_supported: scopes } : {}),
        },
        resource:
          typeof prm.doc.resource === 'string' && prm.doc.resource
            ? prm.doc.resource
            : serverUrl,
        via: 'protected-resource',
      };
    }
  }

  const metadata = await readAuthServerMetadata(
    new URL('/.well-known/oauth-authorization-server', server.origin),
    fetchFn,
    walk,
  );
  return metadata ? { metadata, resource: serverUrl, via: 'origin' } : null;
}

/**
 * The resource document: from the challenge header when the server sends
 * one, else at the two well-known spots. Only a document that names at
 * least one authorization server counts.
 */
async function findProtectedResource(
  server: URL,
  fetchFn: FetchFn,
  walk: IWalk,
): Promise<{ doc: IProtectedResourceMetadata; server: URL } | null> {
  const candidates: URL[] = [];
  const hinted = await challengeHint(server, fetchFn);
  if (hinted) candidates.push(hinted);
  const path = server.pathname.replace(/\/+$/, '');
  if (path) {
    candidates.push(
      new URL(`/.well-known/oauth-protected-resource${path}`, server.origin),
    );
  }
  candidates.push(
    new URL('/.well-known/oauth-protected-resource', server.origin),
  );

  for (const url of candidates) {
    if (!(await admitted(url, walk))) continue;
    const doc = await readJson<IProtectedResourceMetadata>(url, fetchFn);
    const first = doc?.authorization_servers?.find(
      (s): s is string => typeof s === 'string' && s.length > 0,
    );
    if (!doc || !first) continue;
    try {
      const as = new URL(first);
      if (!(await admitted(as, walk))) continue;
      return { doc, server: as };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * `WWW-Authenticate: Bearer resource_metadata="…"` from a request without
 * credentials (RFC 9728 §5.1). A server that answers anything else, or
 * cannot be reached, simply gives no hint.
 */
async function challengeHint(
  server: URL,
  fetchFn: FetchFn,
): Promise<URL | null> {
  try {
    const res = await fetchFn(server.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: '{}',
      redirect: 'manual',
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (res.status !== 401) return null;
    const challenge = res.headers?.get?.('www-authenticate') ?? '';
    const match = /resource_metadata="([^"]+)"/i.exec(challenge);
    if (!match) return null;
    return new URL(match[1]);
  } catch {
    return null;
  }
}

/**
 * Authorization server metadata in the SDK's order: for an issuer with a
 * path, the RFC 8414 form with the path after the well-known segment, then
 * the two OpenID forms; for a bare origin, RFC 8414 then OpenID.
 */
async function findAuthorizationServer(
  issuer: URL,
  fetchFn: FetchFn,
  walk: IWalk,
): Promise<IAuthServerMetadata | null> {
  const path = issuer.pathname.replace(/\/+$/, '');
  const candidates = path
    ? [
        `/.well-known/oauth-authorization-server${path}`,
        `/.well-known/openid-configuration${path}`,
        `${path}/.well-known/openid-configuration`,
      ]
    : [
        '/.well-known/oauth-authorization-server',
        '/.well-known/openid-configuration',
      ];
  for (const candidate of candidates) {
    const url = new URL(candidate, issuer.origin);
    if (!(await admitted(url, walk))) continue;
    const metadata = await readAuthServerMetadata(url, fetchFn, walk);
    if (metadata) return metadata;
  }
  return null;
}

async function readAuthServerMetadata(
  url: URL,
  fetchFn: FetchFn,
  walk: IWalk,
): Promise<IAuthServerMetadata | null> {
  const doc = await readJson<Partial<IAuthServerMetadata>>(url, fetchFn);
  if (
    !doc ||
    typeof doc.authorization_endpoint !== 'string' ||
    typeof doc.token_endpoint !== 'string'
  ) {
    return null;
  }
  // The endpoints the API will call. One that fails the rule drops the
  // document: a server that announces a refused endpoint is not connected
  // to through the others.
  for (const called of [
    doc.token_endpoint,
    doc.registration_endpoint,
    doc.revocation_endpoint,
  ]) {
    if (called === undefined || called === null) continue;
    if (typeof called !== 'string') return null;
    if (!(await admittedAddress(called, walk))) return null;
  }
  // Never called by the API: it becomes the link a person opens. Held to
  // the address as written (https, no credentials), not to where it
  // resolves, which is the person's network to answer.
  try {
    await walk.outside.assertSaveable(
      doc.authorization_endpoint,
      await walk.outside.announced(walk.serverUrl, doc.authorization_endpoint),
    );
  } catch {
    return null;
  }
  return {
    ...doc,
    issuer:
      typeof doc.issuer === 'string' && doc.issuer ? doc.issuer : url.origin,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
  };
}

async function readJson<T>(url: URL, fetchFn: FetchFn): Promise<T | null> {
  try {
    const res = await fetchFn(url.toString(), {
      headers: JSON_HEADERS,
      redirect: 'manual',
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const doc = (await res.json()) as unknown;
    return doc && typeof doc === 'object' ? (doc as T) : null;
  } catch {
    return null;
  }
}

/**
 * An address a document handed us is followed only when the rule passes it:
 * https, no credentials, public (or, for a tool server the Owner listed,
 * that server's own host). Anything else is skipped, not reported: the next
 * candidate may do.
 */
function admitted(url: URL, walk: IWalk): Promise<boolean> {
  return admittedAddress(url.toString(), walk);
}

async function admittedAddress(raw: string, walk: IWalk): Promise<boolean> {
  try {
    await walk.outside.assertCallable(
      raw,
      await walk.outside.announced(walk.serverUrl, raw),
    );
    return true;
  } catch {
    return false;
  }
}
