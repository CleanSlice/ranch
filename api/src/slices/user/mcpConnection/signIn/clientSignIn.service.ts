import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { resolveAppOrigin } from '#/agent/shareLink/shareLink.tool';
import { IInfraConfigGateway } from '#/setting/domain/infraConfig.gateway';
import { OutsideAddressService } from '#/setup/outsideAddress';
import { McpConnectionService } from '../domain/mcpConnection.service';
import type { ISignInHint } from '../domain/clientKeyLimits';
import {
  MCP_CONNECTIONS_MAX,
  MCP_CONNECTION_DEFAULT_DAYS,
  MCP_CONNECTION_LABEL_MAX,
  MCP_CONNECTION_TERMS_DAYS,
} from '../domain/mcpConnection.types';
import {
  CLIENT_DOCUMENT_MAX_BYTES,
  CLIENT_DOCUMENT_TIMEOUT_MS,
  CLIENT_DOCUMENT_TTL_MS,
  ISignInClient,
  ISignInInspection,
  ISignInRequest,
  RESOURCE_METADATA_PATH,
  SIGN_IN_ANSWERED_TTL_MS,
  SIGN_IN_CODE_TTL_MS,
  SIGN_IN_MEMORY_MAX,
  SIGN_IN_PAGE_PATH,
  SIGN_IN_RESOURCE_PATH,
  SIGN_IN_TOKEN_PATH,
  SignInTokenError,
} from './clientSignIn.types';

const DAY_SECONDS = 24 * 60 * 60;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

interface IAddresses {
  /** This API as clients reach it: the issuer of what it hands out. */
  issuer: string;
  /** The tool server's address. */
  resource: string;
  /** The consent page. */
  page: string;
}

interface IClientDocument {
  name: string;
  redirectUris: string[];
}

interface IPendingCode {
  userId: string;
  sessionId: string | undefined;
  label: string;
  clientHost: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  days: number;
  expiresAt: number;
}

type Judged =
  | {
      ok: true;
      client: ISignInClient;
      clientId: string;
      codeChallenge: string;
      state: string | null;
    }
  | { ok: false; inspection: ISignInInspection };

const str = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

function urlOf(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * Where a person may be sent back to, and whether that is this computer.
 * Three kinds of address and no other: the client's site over https; a
 * program listening on this computer (http, loopback only: over the network
 * a plain-http address would carry the code in the clear); and an
 * application's own scheme, which has a dot in it by the rule for native
 * apps (`com.example.app:/callback`). Everything else is null, and with it
 * every scheme a browser would run or open instead of leaving the page:
 * `javascript:`, `data:`, `file:`, `blob:`.
 */
export function returnAddress(
  value: string,
): { url: URL; local: boolean } | null {
  const url = urlOf(value);
  if (!url || url.hash !== '') return null;
  if (url.protocol === 'https:') {
    return { url, local: LOOPBACK_HOSTS.has(url.hostname) };
  }
  if (url.protocol === 'http:') {
    return LOOPBACK_HOSTS.has(url.hostname) ? { url, local: true } : null;
  }
  return url.protocol.includes('.') ? { url, local: true } : null;
}

/**
 * Whether the client described this return address. Character for
 * character, with one exception: a program on this computer listens on
 * whatever port is free, so it describes its loopback address without one
 * and the port is not compared there (RFC 8252, 7.3).
 */
export function describedReturn(listed: string[], asked: string): boolean {
  if (listed.includes(asked)) return true;
  const portless = (value: string): string | null => {
    const url = urlOf(value);
    if (url?.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
      return null;
    }
    url.port = '';
    return url.href;
  };
  const wanted = portless(asked);
  return wanted !== null && listed.some((uri) => portless(uri) === wanted);
}

/** Keeps a memory to a size: the oldest entry goes first. */
function remember<K, V>(map: Map<K, V>, key: K, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > SIGN_IN_MEMORY_MAX) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

/**
 * The exchange behind the consent page (see `clientSignIn.types.ts`).
 *
 * A client names itself by an https address that serves its description
 * (a Client ID Metadata Document, which is what the tool protocol prefers
 * today). Nothing about a client is stored: its description is read when
 * the person is asked, and what they agreed to lives for a minute as a
 * code. Both memories are this process's own, like the hub and the chat
 * feed; the API runs as one process, and a restart costs a person who was
 * on the page one more click in their client.
 *
 * Self-registration of clients, the older way, is not offered: it is an
 * open route that writes, and the protocol has deprecated it.
 */
@Injectable()
export class ClientSignInService implements ISignInHint {
  private readonly logger = new Logger(ClientSignInService.name);
  private readonly documents = new Map<
    string,
    { at: number; document: IClientDocument | null }
  >();
  private readonly codes = new Map<string, IPendingCode>();
  /** Code challenges of requests that were answered, with when. */
  private readonly answered = new Map<string, number>();
  private challengeHeader: { at: number; value: string | null } | null = null;

  constructor(
    private readonly connections: McpConnectionService,
    private readonly infra: IInfraConfigGateway,
    private readonly outside: OutsideAddressService,
  ) {}

  /**
   * Where everything is, or null when the installation has not said where
   * people reach it: with no public API address or no app console address
   * there is nowhere to send a client, and sign-in by key goes on working.
   */
  async addresses(): Promise<IAddresses | null> {
    const api = await this.infra.getConfiguredApiPublicUrl();
    const app = resolveAppOrigin();
    if (!api || !app) return null;
    return {
      issuer: api,
      resource: `${api}${SIGN_IN_RESOURCE_PATH}`,
      page: `${app}${SIGN_IN_PAGE_PATH}`,
    };
  }

  /**
   * What a 401 of the tool server says besides "no": where a client finds
   * out how to sign in. Read by the guard, which cannot wait, so it is the
   * last known value, renewed in the background once a minute.
   */
  challenge(now = Date.now()): string | null {
    if (!this.challengeHeader || now - this.challengeHeader.at > 60_000) {
      const previous = this.challengeHeader?.value ?? null;
      this.challengeHeader = { at: now, value: previous };
      void this.addresses()
        .then((found) => {
          this.challengeHeader = {
            at: now,
            value: found
              ? `Bearer resource_metadata="${found.issuer}${RESOURCE_METADATA_PATH}${SIGN_IN_RESOURCE_PATH}"`
              : null,
          };
        })
        .catch(() => undefined);
    }
    return this.challengeHeader.value;
  }

  async resourceMetadata(): Promise<Record<string, unknown> | null> {
    const found = await this.addresses();
    if (!found) return null;
    return {
      resource: found.resource,
      authorization_servers: [found.issuer],
      bearer_methods_supported: ['header'],
    };
  }

  async serverMetadata(): Promise<Record<string, unknown> | null> {
    const found = await this.addresses();
    if (!found) return null;
    return {
      issuer: found.issuer,
      authorization_endpoint: found.page,
      token_endpoint: `${found.issuer}${SIGN_IN_TOKEN_PATH}`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** What the consent page shows, before anybody is signed in. */
  async inspect(request: ISignInRequest): Promise<ISignInInspection> {
    const judged = await this.judge(request);
    return judged.ok ? this.inspection('ok', judged.client) : judged.inspection;
  }

  /**
   * The person's answer. Hands back where to send them: to the client, with
   * a code or with the refusal. Asked again from the start, never from what
   * the page was told a moment ago.
   */
  async decide(
    person: { userId: string; sessionId?: string },
    request: ISignInRequest,
    answer: { allow: boolean; days?: unknown },
    now = Date.now(),
  ): Promise<
    | { redirectTo: string; until: Date | null }
    | { inspection: ISignInInspection }
    | { limit: true }
  > {
    const judged = await this.judge(request, now);
    if (!judged.ok) return { inspection: judged.inspection };
    const found = await this.addresses();
    if (!found) return { inspection: this.inspection('off', null) };

    const back = new URL(judged.client.redirectUri);
    if (judged.state !== null) back.searchParams.set('state', judged.state);
    back.searchParams.set('iss', found.issuer);

    if (!answer.allow) {
      remember(this.answered, judged.codeChallenge, now);
      back.searchParams.set('error', 'access_denied');
      return { redirectTo: back.toString(), until: null };
    }

    const days =
      typeof answer.days === 'number' &&
      MCP_CONNECTION_TERMS_DAYS.includes(answer.days)
        ? answer.days
        : MCP_CONNECTION_DEFAULT_DAYS;
    // Said here, while the person is still on the page and can remove one;
    // the exchange a moment later asks again.
    if (
      (await this.connections.countOwn(person.userId)) >= MCP_CONNECTIONS_MAX
    ) {
      return { limit: true };
    }

    const code = randomBytes(32).toString('base64url');
    remember(this.codes, code, {
      userId: person.userId,
      sessionId: person.sessionId,
      label: judged.client.name.slice(0, MCP_CONNECTION_LABEL_MAX),
      clientHost: judged.client.host,
      clientId: judged.clientId,
      redirectUri: judged.client.redirectUri,
      codeChallenge: judged.codeChallenge,
      days,
      expiresAt: now + SIGN_IN_CODE_TTL_MS,
    });
    remember(this.answered, judged.codeChallenge, now);
    back.searchParams.set('code', code);
    return {
      redirectTo: back.toString(),
      until: new Date(now + days * DAY_SECONDS * 1000),
    };
  }

  /** The client's side: a code for a connection. A code works once. */
  async exchange(
    body: Record<string, unknown>,
    now = Date.now(),
  ): Promise<{
    access_token: string;
    token_type: 'Bearer';
    expires_in: number;
  }> {
    if (str(body.grant_type) !== 'authorization_code') {
      throw new SignInTokenError(
        'unsupported_grant_type',
        'Only authorization_code is offered.',
      );
    }
    const code = str(body.code);
    const pending = code ? this.codes.get(code) : undefined;
    // Taken out before anything is checked: a second try with the same
    // code finds nothing, whatever the first one got wrong.
    if (code) this.codes.delete(code);
    const verifier = str(body.code_verifier);
    if (
      !pending ||
      pending.expiresAt <= now ||
      pending.clientId !== str(body.client_id) ||
      pending.redirectUri !== str(body.redirect_uri) ||
      !verifier ||
      createHash('sha256').update(verifier).digest('base64url') !==
        pending.codeChallenge
    ) {
      throw new SignInTokenError(
        'invalid_grant',
        'The code is unknown, used, expired, or not this client’s.',
      );
    }
    const found = await this.addresses();
    const resource = str(body.resource);
    if (!found || (resource && !this.isOurs(resource, found))) {
      throw new SignInTokenError(
        'invalid_target',
        'The resource is not this tool server.',
      );
    }
    try {
      const { key } = await this.connections.create(
        pending.userId,
        { label: pending.label, days: pending.days },
        new Date(now),
        pending.sessionId,
        { kind: 'browser', clientHost: pending.clientHost },
      );
      return {
        access_token: key,
        token_type: 'Bearer',
        expires_in: pending.days * DAY_SECONDS,
      };
    } catch (e) {
      // The limit was reached, or the account's sessions ended, between the
      // person's yes and this call. The client is told to start again.
      this.logger.warn(
        `A sign-in code could not become a connection: ${(e as Error).message}`,
      );
      throw new SignInTokenError('invalid_grant', (e as Error).message);
    }
  }

  // ── The request, judged ──────────────────────────────────────

  private inspection(
    status: ISignInInspection['status'],
    client: ISignInClient | null,
    extra: Pick<ISignInInspection, 'requested' | 'described'> = {},
  ): ISignInInspection {
    return {
      status,
      client,
      ...extra,
      terms: MCP_CONNECTION_TERMS_DAYS,
      defaultDays: MCP_CONNECTION_DEFAULT_DAYS,
      limit: MCP_CONNECTIONS_MAX,
    };
  }

  private isOurs(resource: string, found: IAddresses): boolean {
    const asked = urlOf(resource);
    const ours = urlOf(found.issuer);
    return !!asked && !!ours && asked.origin === ours.origin;
  }

  private async judge(
    request: ISignInRequest,
    now = Date.now(),
  ): Promise<Judged> {
    const refuse = (
      status: ISignInInspection['status'],
      client: ISignInClient | null = null,
      extra: Pick<ISignInInspection, 'requested' | 'described'> = {},
    ): Judged => ({
      ok: false,
      inspection: this.inspection(status, client, extra),
    });

    const found = await this.addresses();
    if (!found) return refuse('off');

    const clientId = str(request.clientId);
    const redirectUri = str(request.redirectUri);
    const codeChallenge = str(request.codeChallenge);
    const resource = str(request.resource);
    // Not a request a client of this protocol makes: nothing to ask about.
    if (
      !clientId ||
      !redirectUri ||
      codeChallenge.length < 43 ||
      codeChallenge.length > 128 ||
      str(request.codeChallengeMethod) !== 'S256' ||
      (str(request.responseType) || 'code') !== 'code' ||
      (resource !== '' && !this.isOurs(resource, found))
    ) {
      return refuse('expired');
    }
    const at = this.answered.get(codeChallenge);
    if (at !== undefined && now - at < SIGN_IN_ANSWERED_TTL_MS) {
      return refuse('expired');
    }

    const address = urlOf(clientId);
    if (!address || address.protocol !== 'https:' || address.pathname === '/') {
      return refuse('bad_client');
    }
    const document = await this.documentOf(clientId, now);
    if (!document) return refuse('bad_client');

    const back = returnAddress(redirectUri);
    const client: ISignInClient = {
      name: document.name,
      host: address.host,
      redirectUri,
      verified:
        !!back &&
        !back.local &&
        back.url.protocol === 'https:' &&
        back.url.host === address.host,
      local: !!back && back.local,
    };
    // The person is never sent to an address the client did not name itself.
    if (!back || !describedReturn(document.redirectUris, redirectUri)) {
      return refuse(
        'bad_redirect',
        { ...client, verified: false, local: false },
        {
          requested: redirectUri.slice(0, 500),
          described: document.redirectUris[0]?.slice(0, 500) ?? '',
        },
      );
    }
    const state = typeof request.state === 'string' ? request.state : null;
    return { ok: true, client, clientId, codeChallenge, state };
  }

  /**
   * The client's own description, read from the address it names itself
   * by. Through the outside-address rule like every address a stranger
   * gave: https, public, no redirect followed. Null for anything that is
   * not a description of that very address.
   */
  private async documentOf(
    clientId: string,
    now: number,
  ): Promise<IClientDocument | null> {
    const kept = this.documents.get(clientId);
    if (kept && now - kept.at < CLIENT_DOCUMENT_TTL_MS) return kept.document;
    let document: IClientDocument | null = null;
    try {
      const response = await this.outside.fetch(clientId, {
        maxBytes: CLIENT_DOCUMENT_MAX_BYTES,
        headers: { Accept: 'application/json' },
        redirect: 'manual',
        // Named by a stranger who is not signed in: public addresses only,
        // the Owner's list of internal hosts does not apply.
        withoutList: true,
        signal: AbortSignal.timeout(CLIENT_DOCUMENT_TIMEOUT_MS),
      });
      if (response.status === 200) {
        const body = (await response.json()) as Record<string, unknown>;
        const name = str(body.client_name);
        const uris = Array.isArray(body.redirect_uris)
          ? body.redirect_uris.filter(
              (uri): uri is string =>
                typeof uri === 'string' && returnAddress(uri) !== null,
            )
          : [];
        if (body.client_id === clientId && name && uris.length > 0) {
          document = {
            name: name.slice(0, 80),
            redirectUris: uris.slice(0, 20),
          };
        }
      }
    } catch (e) {
      this.logger.warn(
        `A client's description could not be read: ${(e as Error).message.slice(0, 200)}`,
      );
    }
    remember(this.documents, clientId, { at: now, document });
    return document;
  }
}
