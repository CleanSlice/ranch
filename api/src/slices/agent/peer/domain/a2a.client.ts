import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  internalHostOf,
} from '#/setup/outsideAddress';
import {
  A2A_VERSION,
  A2A_VERSION_HEADER,
  A2aMethods,
  isA2aCardShape,
  type A2aSendMessageResult,
  type IA2aAgentCard,
  type IA2aMessage,
  type IA2aSendMessageParams,
  type IA2aTask,
  type IJsonRpcResponse,
} from './a2a.types';
import {
  A2A_LEGACY_SEND_METHOD,
  A2aDialects,
  fromLegacyResult,
  normalizeLegacyCard,
  toLegacySendParams,
  type A2aDialect,
} from './a2a.legacy';
import {
  DelegationError,
  DelegationErrorCodes,
  PeerCardUnreachableError,
} from './peer.types';

/** A card read is a small GET; ten seconds is generous and bounds a hung peer. */
const CARD_TIMEOUT_MS = 10_000;

/** Headroom over the peer's own wait, so its stated timeout wins the race. */
const CLIENT_TIMEOUT_MARGIN_MS = 5_000;

/** A card is a small document; a reply is text. Past these it is not one. */
const CARD_MAX_BYTES = 2 * 1024 * 1024;
const REPLY_MAX_BYTES = 16 * 1024 * 1024;

/**
 * How one call is made. `installationOwn` is said by a caller that built
 * the address from this API's own base (`AgentCardService`), which is an
 * Owner-only setting or the environment: the host of that address is then
 * this installation's own for the call. It is never said for an address a
 * person pasted or a card named.
 *
 * `withoutList` is said for an address that came out of a card: the
 * request is made without the Owner's internal host list, the same way the
 * caller judged the address before it (`OutsideAddressService.announced`).
 * A check made one way and a request made another would be two rules.
 */
export interface IA2aCallOptions {
  installationOwn?: boolean;
  withoutList?: boolean;
}

/** Enough of a failing body to diagnose, not enough to flood a log line. */
const BODY_EXCERPT_CHARS = 200;

/** A failed RPC body is read further than an excerpt: a JSON-RPC error
 *  envelope must parse whole to be recognised as one. */
const FAILED_RPC_BODY_CHARS = 8_000;

/**
 * The outbound half of A2A (CLEAN-74): reading a peer's card and handing it a
 * task. Every failure is translated into a code the caller can turn into
 * product wording — a delegating agent must be able to tell the person *why*
 * it came back empty-handed, and "TypeError: fetch failed" is not that.
 *
 * Both requests go through the outside-address rule's own fetch (RANCH-79):
 * the address is checked where the request is made, so every caller is held
 * to it, and the connection goes to the address that was checked. https
 * only, public addresses only, the Owner's internal host list and (in a run
 * from source) the developer's machine as the exceptions. A redirect is
 * handed back and reported, never followed.
 */
@Injectable()
export class A2aClient {
  private readonly logger = new Logger(A2aClient.name);

  constructor(private readonly outside: OutsideAddressService) {}

  /**
   * Reads a card at connect and refresh time. Validated beyond "it parsed":
   * a snapshot missing skills or an interface is useless later, and failing
   * now names the problem while an operator is still looking at the screen.
   */
  async fetchCard(
    cardUrl: string,
    token?: string,
    options: IA2aCallOptions = {},
  ): Promise<IA2aAgentCard> {
    let response: Response;
    try {
      response = await this.outside.fetch(cardUrl, {
        ...ownHost(cardUrl, options),
        maxBytes: CARD_MAX_BYTES,
        headers: {
          // External agents may serve their card openly (CLEAN-95): no
          // credential means no Authorization header, not an empty one.
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          Accept: 'application/json',
        },
        // A redirect would let a vetted public URL bounce the request onto a
        // private address AFTER the SSRF guard ran, so none is followed.
        // 'manual' rather than 'error' keeps the 3xx and its Location, so the
        // operator is told which address to paste instead of "fetch failed"
        // (CLEAN-97). The target is never requested either way.
        redirect: 'manual',
        signal: AbortSignal.timeout(CARD_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof OutsideAddressRefused) {
        // The rule's own sentence: it names the host and what to do, and
        // nothing the host resolved to.
        throw new PeerCardUnreachableError(err.message, undefined, 'invalid');
      }
      throw new PeerCardUnreachableError(
        `Could not reach the card at ${cardUrl}: ${describe(err)}`,
      );
    }

    const redirect = redirectTarget(response);
    if (redirect !== null) {
      throw new PeerCardUnreachableError(
        `The card at ${cardUrl} redirects${redirect ? ` to ${redirect}` : ''}. ` +
          'Redirects are not followed — import the final address instead.',
        response.status,
        'invalid',
      );
    }

    if (!response.ok) {
      const body = await excerpt(response);
      throw new PeerCardUnreachableError(
        `The card at ${cardUrl} answered ${response.status}${body ? `: ${body}` : ''}`,
        response.status,
      );
    }

    let card: unknown;
    try {
      card = await response.json();
    } catch {
      throw new PeerCardUnreachableError(
        `The card at ${cardUrl} is not valid JSON`,
        response.status,
        'invalid',
      );
    }

    if (!isCard(card)) {
      // A 0.3 card is a real card in the wrong dialect: it names one `url` at
      // the top level where 1.0 has `supportedInterfaces`. Rewriting it here
      // means one card shape is stored and read everywhere; the version it
      // declared rides on the interface and is what later decides which
      // dialect to speak (CLEAN-114).
      const legacy = normalizeLegacyCard(card);
      if (legacy) return legacy;

      const legacyVersion = legacyProtocolVersion(card);
      if (legacyVersion) {
        throw new PeerCardUnreachableError(
          `This card declares A2A ${legacyVersion} but names no address to call`,
          response.status,
          'invalid',
        );
      }
      throw new PeerCardUnreachableError(
        `The document at ${cardUrl} is not an agent card`,
        response.status,
        'invalid',
      );
    }

    return card;
  }

  /**
   * Hands a task to a peer and waits for its reply.
   *
   * SECURITY NOTE. For an outside agent `interfaceUrl` comes from a stored
   * card snapshot, and a card is remote content: import vets it before
   * anything is saved (CLEAN-97), and this request is made under the
   * outside-address rule whatever the caller checked (RANCH-79), to the
   * address the rule resolved and checked, so a name that answers
   * differently a moment later changes nothing. For an agent of this Ranch
   * the caller does not take the address from the snapshot at all: it
   * builds it from this API's own base (`DelegationService`).
   *
   * The spec lets a peer answer a blocking SendMessage with either a task or
   * a plain message, and most public agents choose the message for a direct
   * reply. Both are returned as-is; reading the answer out of them is the
   * caller's job (CLEAN-97).
   */
  async sendMessage(
    interfaceUrl: string,
    token: string | undefined,
    params: IA2aSendMessageParams,
    timeoutMs: number,
    dialect: A2aDialect = A2aDialects.V1,
    options: IA2aCallOptions = {},
  ): Promise<A2aSendMessageResult> {
    // 0.3 has a different method name, no version header (its absence is how
    // a 0.3 server knows the caller is one of its own) and its own spelling
    // of messages and parts (CLEAN-114).
    const legacy = dialect === A2aDialects.Legacy;
    let response: Response;
    try {
      response = await this.outside.fetch(interfaceUrl, {
        ...ownHost(interfaceUrl, options),
        maxBytes: REPLY_MAX_BYTES,
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json',
          ...(legacy ? {} : { [A2A_VERSION_HEADER]: A2A_VERSION }),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: crypto.randomUUID(),
          method: legacy ? A2A_LEGACY_SEND_METHOD : A2aMethods.SendMessage,
          params: legacy ? toLegacySendParams(params) : params,
        }),
        // Same reason as fetchCard: a redirect is an SSRF-guard bypass, so it
        // is reported, never followed.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs + CLIENT_TIMEOUT_MARGIN_MS),
      });
    } catch (err) {
      if (err instanceof OutsideAddressRefused) {
        throw new DelegationError(
          DelegationErrorCodes.AddressRefused,
          err.message,
        );
      }
      throw new DelegationError(
        DelegationErrorCodes.Unreachable,
        `could not be reached: ${describe(err)}`,
      );
    }

    const redirect = redirectTarget(response);
    if (redirect !== null) {
      throw new DelegationError(
        DelegationErrorCodes.Unreachable,
        `redirects${redirect ? ` to ${redirect}` : ''}, and redirects are not followed`,
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new DelegationError(
        DelegationErrorCodes.Unauthorized,
        'refused this credential — the connection may have been removed',
      );
    }

    if (!response.ok) {
      const body = await excerpt(response, FAILED_RPC_BODY_CHARS);
      // Some servers send a JSON-RPC error with a 4xx status. The peer was
      // reached and said why it refused; "could not be reached" would send
      // the operator after the network instead of the request (CLEAN-97).
      const rpcError = jsonRpcErrorMessage(body);
      if (rpcError) {
        throw new DelegationError(DelegationErrorCodes.Error, rpcError);
      }
      throw new DelegationError(
        DelegationErrorCodes.Unreachable,
        `answered ${response.status}${body ? `: ${body.slice(0, BODY_EXCERPT_CHARS)}` : ''}`,
      );
    }

    let payload: IJsonRpcResponse;
    try {
      payload = (await response.json()) as IJsonRpcResponse;
    } catch {
      throw new DelegationError(
        DelegationErrorCodes.Error,
        'answered with something that is not JSON',
      );
    }

    if (payload.error) {
      throw new DelegationError(
        DelegationErrorCodes.Error,
        payload.error.message || `protocol error ${payload.error.code}`,
      );
    }

    if (legacy) {
      const normalized = fromLegacyResult(payload.result);
      if (normalized) return normalized;
      throw new DelegationError(
        DelegationErrorCodes.Error,
        'answered with neither a task nor a message',
      );
    }

    const result = payload.result as
      | { task?: IA2aTask; message?: IA2aMessage }
      | undefined;

    if (result?.task?.status) return { task: result.task };
    if (result?.message && Array.isArray(result.message.parts)) {
      return { message: result.message };
    }

    throw new DelegationError(
      DelegationErrorCodes.Error,
      'answered with neither a task nor a message',
    );
  }
}

/** The version a pre-1.0 card declares at its top level, when it looks like one. */
function legacyProtocolVersion(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const card = value as Record<string, unknown>;
  if (Array.isArray(card.supportedInterfaces)) return null;
  return typeof card.protocolVersion === 'string' &&
    typeof card.name === 'string'
    ? card.protocolVersion
    : null;
}

/**
 * How the rule's fetch is told to judge this call: the host of an address
 * the caller vouched for as this installation's own, or no list at all for
 * an address that came out of a card. Nothing for any other call: the
 * Owner's list alone decides those.
 */
function ownHost(
  url: string,
  options: IA2aCallOptions,
): { installationHosts?: string[]; withoutList?: boolean } {
  if (options.withoutList) return { withoutList: true };
  if (!options.installationOwn) return {};
  const host = internalHostOf(url);
  return host ? { installationHosts: [host] } : {};
}

const isCard = isA2aCardShape;

function describe(err: unknown): string {
  if (err instanceof Error) {
    // AbortSignal.timeout rejects with TimeoutError; "aborted" alone reads as
    // if somebody cancelled it.
    if (err.name === 'TimeoutError') return 'it did not answer in time';
    return err.message;
  }
  return String(err);
}

async function excerpt(
  response: Response,
  limit: number = BODY_EXCERPT_CHARS,
): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, limit).trim();
  } catch {
    return '';
  }
}

/**
 * For a 3xx answer: where it points ('' when it names nowhere). Null for any
 * other status. An opaque redirect (status 0, as browsers report it) counts
 * as a redirect with no known target.
 */
function redirectTarget(response: Response): string | null {
  const opaque = response.type === 'opaqueredirect';
  if (!opaque && (response.status < 300 || response.status >= 400)) {
    return null;
  }
  return response.headers?.get?.('location') ?? '';
}

/** The message of a JSON-RPC error envelope, when a failed body is one. */
function jsonRpcErrorMessage(body: string): string | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as {
      error?: { code?: unknown; message?: unknown };
    };
    const error = parsed?.error;
    if (!error || typeof error !== 'object') return null;
    if (typeof error.message === 'string' && error.message.trim()) {
      return error.message.trim();
    }
    return typeof error.code === 'number'
      ? `protocol error ${error.code}`
      : null;
  } catch {
    return null;
  }
}
