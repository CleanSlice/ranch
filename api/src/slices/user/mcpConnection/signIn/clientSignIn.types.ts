/**
 * Browser sign-in for an MCP client (RANCH-123): the client opens a page of
 * the app console, the person agrees there, and the client is handed a
 * connection without anybody copying a key.
 *
 * It is not a second kind of connection. What the client ends up holding
 * is a client key (`rmc_…`) on a row of `McpConnection`, made by the same
 * service as a key from the connect page: same terms, same limit of rows,
 * same list, same revoke, and it ends with the account's sessions like any
 * other. The OAuth exchange is only how the key reaches the client.
 */

/** The page of the app console the client sends the person to. */
export const SIGN_IN_PAGE_PATH = '/connect/authorize';
export const SIGN_IN_TOKEN_PATH = '/oauth/token';
/** The tool server, as the resource a client asks a token for. */
export const SIGN_IN_RESOURCE_PATH = '/mcp/mcp';
export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';
export const SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server';

/**
 * A code lives one minute: the client exchanges it within a second of the
 * redirect, and a code that leaked through a history entry or a referrer is
 * dead before anybody finds it.
 */
export const SIGN_IN_CODE_TTL_MS = 60_000;
/**
 * How long an answered request is remembered, so that the page opened again
 * from the browser's history says "no longer valid" instead of asking the
 * person a second time. Long enough for a back button, short enough that
 * the memory stays a handful of entries.
 */
export const SIGN_IN_ANSWERED_TTL_MS = 15 * 60_000;
/** A client's description of itself is a few fields; more is not one. */
export const CLIENT_DOCUMENT_MAX_BYTES = 64 * 1024;
export const CLIENT_DOCUMENT_TIMEOUT_MS = 5_000;
/** The document is read once per sign-in at most a few times: cache it. */
export const CLIENT_DOCUMENT_TTL_MS = 5 * 60_000;
/** Entries kept of each memory; the oldest goes first. A flood cannot grow it. */
export const SIGN_IN_MEMORY_MAX = 2_000;

/** What the client sent with the person, as the page passes it on. */
export interface ISignInRequest {
  clientId?: unknown;
  redirectUri?: unknown;
  codeChallenge?: unknown;
  codeChallengeMethod?: unknown;
  state?: unknown;
  resource?: unknown;
  responseType?: unknown;
}

/** Who asks, as the consent page shows it. */
export interface ISignInClient {
  /** The name the client gave itself. Never checked, and shown as such. */
  name: string;
  /** Host of the address that describes the client. */
  host: string;
  redirectUri: string;
  /**
   * The person is sent back to the client's own site over https: the site
   * that described the client is the one that receives the answer.
   */
  verified: boolean;
  /**
   * The person is sent back to a program on this computer. Anything running
   * here can claim to be that client, so it cannot be checked.
   */
  local: boolean;
}

export type SignInStatuses =
  /** Ask the person. */
  | 'ok'
  /** Browser sign-in is not set up on this installation. */
  | 'off'
  /** Already answered, or not a request at all. */
  | 'expired'
  /** The return address is not in the client's own description. */
  | 'bad_redirect'
  /** The client's description could not be read or is not one. */
  | 'bad_client';

export interface ISignInInspection {
  status: SignInStatuses;
  client: ISignInClient | null;
  /** For `bad_redirect`: what the client asked for and what it describes. */
  requested?: string;
  described?: string;
  terms: readonly number[];
  defaultDays: number;
  limit: number;
}

/** A refusal of the token endpoint, in OAuth's own words. */
export class SignInTokenError extends Error {
  constructor(
    readonly error:
      | 'invalid_request'
      | 'invalid_grant'
      | 'unsupported_grant_type'
      | 'invalid_target',
    message: string,
  ) {
    super(message);
    this.name = 'SignInTokenError';
  }
}
