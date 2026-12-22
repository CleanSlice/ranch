import { UnauthorizedException } from '@nestjs/common';
import { IUserData, ROLE_LEVELS, UserRoleTypes } from '../../user/domain';

export interface IAuthTokenPayload {
  sub: string;
  email: string;
  // Always a singleton `[user.role]` for user tokens. Kept as an array for
  // wire compat with long-lived agent service tokens and embed tokens.
  roles: UserRoleTypes[];
  /**
   * Session id for console tokens (login / register / setup-init / refresh).
   * Absent on agent service, embed and extension tokens. No guard requires
   * it, and none looks the session up; what a guard does ask is whether the
   * session was ended, a question answered from memory
   * (`SessionService.isEnded`, RANCH-79).
   */
  sid?: string;
  /**
   * `'embed'` on browser embed tokens minted through `POST /auth/embed/token`
   * (CLEAN-175). The chat verifiers (`BridleChatAuthGuard`, the bridle
   * controller, the `/ws/client` handshake) accept such a token; every
   * platform-side verifier (`JwtAuthGuard`, `A2aCardGuard`) refuses it, so a
   * token rendered into a customer page is worth exactly one thing: chatting
   * as that visitor. Absent on console, agent service and extension tokens.
   */
  /**
   * `'acting'` on the token the hub mints with each message of a signed-in
   * console person (CLEAN-232, `ActingPartyService`). It says "this tool call
   * is made for that person" and nothing else: every verifier of a bearer
   * refuses it, and only the MCP tool layer reads it, from the call's
   * `_meta`, never from the `Authorization` header.
   */
  /**
   * `'handover'` on the token that travels with a question one agent hands
   * to another (CLEAN-236, `agent/peer/domain/handover.ts`). Like an acting
   * token it is read from a tool call's `_meta` and from the A2A message it
   * arrives in, and every verifier of a bearer refuses it.
   */
  /**
   * The purpose tokens (RANCH-8): each issued for one narrow job and
   * accepted by the endpoints of that job alone. `'vnc'`: the link to a
   * browser session view. `'ext-browser'` / `'ext-integration'`: the
   * browser and integration extension tokens. `'open-link'`: one stored
   * file. None is a sign-in: every bearer verifier and every chat path
   * refuses them.
   */
  typ?: 'embed' | 'acting' | 'handover' | PurposeTokenTypes;
  /**
   * Acting and hand-over tokens only: `agent:<id>` of the one agent the
   * token was minted for. A token carried to another agent's runtime is
   * refused.
   */
  aud?: string;
}

/** What a purpose token is for (RANCH-8): its `typ`. */
export const PURPOSE_TOKEN_TYPES = [
  'vnc',
  'ext-browser',
  'ext-integration',
  'open-link',
] as const;
export type PurposeTokenTypes = (typeof PURPOSE_TOKEN_TYPES)[number];

/**
 * True for a token issued for one narrow job (RANCH-8, FR-007): it names
 * its purpose in `typ` and is no credential anywhere else.
 */
export function isPurposeToken(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false;
  const typ = (payload as { typ?: unknown }).typ;
  return (PURPOSE_TOKEN_TYPES as readonly unknown[]).includes(typ);
}

/**
 * The longest an embed token lives, whatever was asked for and whichever
 * kind it is (RANCH-79, FR-038).
 *
 * An embed token is rendered into a page, so everybody who reads the page
 * reads it, and there is no session behind it to end: its expiry is the only
 * thing that ever takes it back. 7 days is the limit the administrator kind
 * always had; a visitor's token had none, and one minted for a year stayed a
 * working credential for a year after the key that made it was revoked. The
 * lasting credential is the API key on the integrator's server, which mints
 * a fresh token whenever a page is rendered.
 *
 * One number for both kinds. A plain token that asks for more is given this
 * much and the answer's `expiresAt` says so; the administrator kind is
 * refused, as it was (`AuthService.mintEmbedToken`).
 */
export const EMBED_MAX_TTL = '7d';

/** True for a verified payload that `mintEmbedToken` produced. */
export function isEmbedToken(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { typ?: unknown }).typ === 'embed'
  );
}

/** True for a verified payload that `HandoverService.mint` produced. */
export function isHandoverToken(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { typ?: unknown }).typ === 'handover'
  );
}

/**
 * True for a token that speaks from inside a tool call and nowhere else: an
 * acting token or a hand-over token. Every verifier of an `Authorization`
 * bearer asks this and refuses, so neither is ever worth anything as a
 * credential of its own.
 */
export function isCallToken(payload: unknown): boolean {
  return isActingToken(payload) || isHandoverToken(payload);
}

/** True for a verified payload that `ActingPartyService.mint` produced. */
export function isActingToken(payload: unknown): boolean {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as { typ?: unknown }).typ === 'acting'
  );
}

/**
 * Who a tool call is made for (CLEAN-232). An agent's token says what the
 * agent may do at most; the party says on whose behalf it is doing it, and
 * the API grants the lesser of the two (`#/mcp/tooling`).
 *
 * - `person`: a signed-in console account, proven by an acting token or by
 *   the person's own console token. The role is the one in the database.
 * - `trusted`: the agent speaking for itself (a scheduled job, an
 *   administrator its own configuration names). Bounded by the agent's token.
 * - `peer`: another agent's question, handed over through a connection
 *   (CLEAN-236), proven by a hand-over token the API signed. It has a
 *   guest's power: it manages and configures nothing. What it adds is the
 *   chain of agents the question came through and, when a person started
 *   that chain, who: `forUserId` decides which further colleagues may be
 *   asked, and grants nothing else.
 * - `guest`: everyone else, and every call that names nobody.
 *
 * `grantedThroughAssistant` is not part of who the person is. It is a fact
 * about one tool call (CLEAN-254): the call came through the installation's
 * assistant, and the `manage-agent` tool being called was ticked for that
 * person in a custom pick of the assistant setting. Only `manageCaller` in `#/mcp/tooling` writes it, from
 * what the MCP handler noted for the call; nothing that reads a token does,
 * so a console route never carries it.
 */
export type ICallerParty =
  | {
      kind: 'person';
      userId: string;
      role: UserRoleTypes;
      /**
       * The console session the person is in (RANCH-79): the `sid` of
       * their own console token, or of the acting token an agent presented
       * for them. It grants nothing. It is what lets a person who changes
       * their own password keep the session they asked from while every
       * other one ends. Absent when the party was not built from a token.
       */
      sid?: string;
      grantedThroughAssistant?: true;
      /**
       * With `grantedThroughAssistant` only: who ticked the ability in the
       * custom pick in force, when it was not the Owner (RANCH-8, FR-014).
       * The ability then works only on agents that account reaches at the
       * time of the call. Absent for the Owner's pick.
       */
      grantedBy?: string;
    }
  | { kind: 'trusted' }
  | {
      kind: 'peer';
      /** Every agent the question has passed, the asking one last. */
      chain: string[];
      /** The connection it arrived through. */
      connectionId: string;
      /** The person the chain was started for, when there is one. */
      forUserId?: string;
    }
  | { kind: 'guest' };

/** The roles a person can hold. `Agent` is not one. */
const PERSON_ROLES: readonly UserRoleTypes[] = [
  UserRoleTypes.Owner,
  UserRoleTypes.Admin,
  UserRoleTypes.User,
];

/**
 * The strongest person role in a list of roles, or null when it holds none.
 * One definition for the two places that turn a console token into a person:
 * `ActingPartyService.resolve` and the fallback in `#/mcp/tooling`.
 */
export function highestPersonRole(
  roles: readonly unknown[] | null | undefined,
): UserRoleTypes | null {
  if (!Array.isArray(roles)) return null;
  let best: UserRoleTypes | null = null;
  for (const role of PERSON_ROLES) {
    if (!roles.includes(role)) continue;
    if (best === null || ROLE_LEVELS[role] > ROLE_LEVELS[best]) best = role;
  }
  return best;
}

export interface IAuthResult {
  accessToken: string;
  /** Access-token lifetime in seconds at issue time (consoles never parse the JWT). */
  expiresIn: number;
  user: IUserData;
}

/**
 * Machine-readable reasons for a 401. `TOKEN_*` come from the bearer guards,
 * `SESSION_*` from `POST /auth/refresh`. Consoles branch on these (contracts/
 * session-api.md); the human `message` is for logs and curl.
 */
export const AuthErrorCodes = {
  TokenMissing: 'TOKEN_MISSING',
  TokenExpired: 'TOKEN_EXPIRED',
  TokenInvalid: 'TOKEN_INVALID',
  SessionMissing: 'SESSION_MISSING',
  SessionExpired: 'SESSION_EXPIRED',
  SessionInvalid: 'SESSION_INVALID',
} as const;

export type AuthErrorCode =
  (typeof AuthErrorCodes)[keyof typeof AuthErrorCodes];

const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  TOKEN_MISSING: 'Missing access token',
  TOKEN_EXPIRED: 'Access token expired',
  TOKEN_INVALID: 'Invalid access token',
  SESSION_MISSING: 'Missing session',
  SESSION_EXPIRED: 'Session expired',
  SESSION_INVALID: 'Invalid session',
};

/** 401 with an object body `{ code, message }` (same shape as the share-link 403s). */
export function unauthorized(code: AuthErrorCode): UnauthorizedException {
  return new UnauthorizedException({
    code,
    message: AUTH_ERROR_MESSAGES[code],
  });
}

/**
 * The 401 for an access token whose session was ended: by a sign-out, or by
 * a change to its account (RANCH-79, FR-036).
 *
 * The code is `TOKEN_INVALID` on purpose and not a new one. Both consoles
 * already know what to do with it: renew once, and when the renewal is
 * refused, which it is for an ended session, show that the session is over.
 * A code they did not know would leave the page failing request after
 * request. The sentence is for whoever reads the answer itself: it says
 * what happened and what to do, and nothing about why the session ended.
 */
export function sessionEnded(): UnauthorizedException {
  return new UnauthorizedException({
    code: AuthErrorCodes.TokenInvalid,
    message: 'This session has ended. Sign in again.',
  });
}

/**
 * Tell an expired token apart from every other verification failure without
 * importing `jsonwebtoken` (only transitive via `@nestjs/jwt`).
 */
export function classifyJwtError(err: unknown): AuthErrorCode {
  const name = (err as { name?: unknown } | null)?.name;
  return name === 'TokenExpiredError'
    ? AuthErrorCodes.TokenExpired
    : AuthErrorCodes.TokenInvalid;
}

// ── An ability that does not cover an agent (RANCH-8) ───────

const GRANT_NOT_COVERING = 'ranchGrantNotCovering';

/**
 * Note on the party of one tool call that the ability the assistant setting
 * gave it does not cover `agent`, and for that reason alone: the agent
 * exists, the person reaches it, the tool was ticked for them, and the
 * account that ticked it does not reach the agent today (FR-014). Written by
 * `AgentPermissionService.canManage`, read by `agentNotFound`, which says so
 * in words that name neither that account nor what it reaches (FR-017). Not
 * enumerable: it never travels as part of the party.
 */
export function noteGrantNotCovering(
  party: ICallerParty,
  agent: { id: string; name?: string | null },
): void {
  Object.defineProperty(party, GRANT_NOT_COVERING, {
    value: { id: agent.id, name: String(agent.name ?? '') },
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

/** What `noteGrantNotCovering` noted on this party, or null. */
export function grantNotCoveringOf(
  party: ICallerParty | null | undefined,
): { id: string; name: string } | null {
  const noted = (party as unknown as Record<string, unknown> | null)?.[
    GRANT_NOT_COVERING
  ];
  if (typeof noted !== 'object' || noted === null) return null;
  const { id, name } = noted as { id?: unknown; name?: unknown };
  return typeof id === 'string' && id
    ? { id, name: typeof name === 'string' ? name : '' }
    : null;
}
