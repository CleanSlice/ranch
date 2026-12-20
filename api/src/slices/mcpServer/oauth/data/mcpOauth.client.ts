import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  internalHostOf,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import {
  REMOTE_ANSWER_CHARS,
  quotedRemoteText,
  shownHost,
} from '#/setup/remoteText';
import { IOauthTokenResponse } from '../domain/mcpOauth.types';
import { discoverOauthServer, IOauthDiscovery } from './oauthDiscovery';

/** A discovery answer is reused this long: start and callback share one. */
const DISCOVERY_CACHE_MS = 10 * 60 * 1000;

/** One call to an authorization server, body included. */
const CALL_TIMEOUT_MS = 15_000;
/** A registration or a token answer is small; past this it is not one. */
const ANSWER_MAX_BYTES = 1024 * 1024;
/** How much of a failed answer goes to the API log. */
const LOGGED_BODY_CHARS = 300;

/**
 * Thin HTTP client for the remote OAuth 2.1 authorization server backing an MCP
 * server. Isolates every outbound call (discovery, dynamic client
 * registration, code exchange, revocation) so the service stays pure
 * orchestration. See CLEAN-75.
 *
 * Every address here was announced by a remote document, so every call goes
 * through the outside-address rule (RANCH-79): checked at the moment of the
 * call, made at the address that was checked, a redirect never followed. An
 * announced endpoint is judged without the Owner's internal host list,
 * unless the tool server it belongs to is on that list and the endpoint is
 * on that server's own host, the same as in the discovery walk.
 *
 * What a remote server answers is not ours to relay: a failed answer goes
 * to the API log, and what is thrown is a sentence of our own. The caller may
 * be the public callback page, a chat, or a tool result.
 */
@Injectable()
export class McpOauthClient {
  private readonly logger = new Logger(McpOauthClient.name);

  private readonly discovered = new Map<
    string,
    { at: number; answer: IOauthDiscovery }
  >();

  constructor(private readonly outside: OutsideAddressService) {}

  /**
   * The authorization server for this MCP URL, found the way the agent
   * runtime's MCP SDK finds it (RFC 9728 resource metadata first, the host
   * document as the fallback — see `oauthDiscovery.ts`, CLEAN-122), so the
   * token we mint is one the runtime can refresh. Cached briefly: the
   * callback reads the same answer the start did.
   */
  async discover(serverUrl: string): Promise<IOauthDiscovery> {
    const hit = this.discovered.get(serverUrl);
    if (hit && Date.now() - hit.at < DISCOVERY_CACHE_MS) return hit.answer;
    const answer = await discoverOauthServer(serverUrl, this.outside);
    if (!answer) {
      throw new BadGatewayException(
        `OAuth discovery failed: no authorization server metadata on ${hostOf(serverUrl)}`,
      );
    }
    // The issuer is the document's own text: last, quoted, short, on one
    // line. The tool server is named by its host: its address can carry a
    // key in its path or query.
    this.logger.log(
      `OAuth discovery for ${hostOf(serverUrl)} via ${answer.via}: issuer ` +
        (quotedRemoteText(answer.metadata.issuer, REMOTE_ANSWER_CHARS) ||
          'not named'),
    );
    this.discovered.set(serverUrl, { at: Date.now(), answer });
    return answer;
  }

  /**
   * RFC 7591 dynamic client registration as a PUBLIC client (PKCE, no secret).
   * Done once per MCP server; the returned client_id is shared across agents.
   * `serverUrl` is the tool server the endpoint was announced for.
   */
  async register(
    registrationEndpoint: string,
    clientName: string,
    redirectUri: string,
    serverUrl?: string,
  ): Promise<string> {
    const res = await this.post(
      'Dynamic client registration',
      registrationEndpoint,
      serverUrl,
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          client_name: clientName,
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          application_type: 'web',
        }),
      },
    );
    const json = await this.json<{ client_id?: unknown }>(
      'Dynamic client registration',
      res,
    );
    if (typeof json.client_id !== 'string' || !json.client_id) {
      throw new BadGatewayException(
        'Dynamic client registration failed: the authorization server answered without a client id.',
      );
    }
    return json.client_id;
  }

  /**
   * Exchange an authorization code (+ PKCE verifier) for tokens. `resource`
   * (RFC 8707) goes on the token request too, as it did on the authorize
   * request — a server that binds tokens to a resource expects both.
   */
  async exchangeCode(input: {
    tokenEndpoint: string;
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
    resource: string;
    /** The tool server the endpoint was announced for. */
    serverUrl?: string;
  }): Promise<IOauthTokenResponse> {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      client_id: input.clientId,
      redirect_uri: input.redirectUri,
      resource: input.resource,
    });
    const res = await this.post(
      'Token exchange',
      input.tokenEndpoint,
      input.serverUrl,
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      },
    );
    return this.json<IOauthTokenResponse>('Token exchange', res);
  }

  /**
   * RFC 7009 revocation of a refresh token we are about to forget (the
   * CLEAN-80 sweep). Public client, so only `client_id` identifies us. A
   * provider answers 200 whether or not it knew the token; anything else is
   * reported and the caller deletes the bundle regardless. The endpoint was
   * stored with the bundle, possibly long ago: it is checked now, and
   * without the Owner's list when the tool server is gone or not on it.
   */
  async revoke(
    revocationEndpoint: string,
    refreshToken: string,
    clientId: string,
    serverUrl?: string,
  ): Promise<void> {
    const form = new URLSearchParams({
      token: refreshToken,
      token_type_hint: 'refresh_token',
      client_id: clientId,
    });
    const res = await this.post(
      'Token revocation',
      revocationEndpoint,
      serverUrl,
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
    );
    // Nothing in the answer is needed; let the connection go.
    await res.body?.cancel().catch(() => undefined);
  }

  /**
   * One POST under the rule. A refused address is a 400 with the rule's
   * sentence; an unreachable server, a redirect or any other failed answer
   * is a 502 with a sentence of ours, the answer itself going to the log.
   */
  private async post(
    what: string,
    endpoint: string,
    serverUrl: string | undefined,
    init: { headers: Record<string, string>; body: string },
  ): Promise<Response> {
    const judged = await this.outside.announced(serverUrl, endpoint);
    let res: Response;
    try {
      res = await this.outside.fetch(endpoint, {
        method: 'POST',
        headers: init.headers,
        body: init.body,
        redirect: 'manual',
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: ANSWER_MAX_BYTES,
        ...judged,
      });
    } catch (e) {
      if (e instanceof OutsideAddressRefused) {
        throw outsideAddressRefusal(e, `${what} is not possible. `);
      }
      this.logger.warn(
        `${what} failed: no answer (${e instanceof Error ? e.name : 'unknown error'})`,
      );
      throw new BadGatewayException(
        `${what} failed: the authorization server did not answer.`,
      );
    }
    if (res.ok) return res;
    const body = await res.text().catch(() => '');
    this.logger.warn(
      `${what} failed (${res.status})` +
        `: ${quotedRemoteText(body, LOGGED_BODY_CHARS) || 'no answer body'}`,
    );
    throw new BadGatewayException(
      res.status >= 300 && res.status < 400
        ? `${what} failed: the authorization server answered with a redirect, which is not followed.`
        : `${what} failed: the authorization server refused the request. Its answer is in the API log.`,
    );
  }

  private async json<T>(what: string, res: Response): Promise<T> {
    try {
      const parsed = (await res.json()) as unknown;
      if (parsed && typeof parsed === 'object') return parsed as T;
    } catch {
      // Falls through: an answer that is not a JSON object.
    }
    throw new BadGatewayException(
      `${what} failed: the authorization server answered with something that is not JSON.`,
    );
  }
}

/** A tool server as a message or a log line names it: its host. */
function hostOf(serverUrl: string): string {
  const host = internalHostOf(serverUrl);
  return host ? shownHost(host) : 'an address that is not a web address';
}
