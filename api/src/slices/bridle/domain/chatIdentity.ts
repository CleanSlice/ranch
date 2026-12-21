/**
 * One definition of "who is talking" for every chat surface — the HTTP message
 * routes, the attachment guard, the transcript routes and the websocket
 * handshake. It used to live in three hand-copied blocks that had already
 * drifted apart (one of them handed out `undefined` as a client id for a
 * signed token with no `sub`), so the rule now has exactly one home.
 *
 * Deliberately free of Nest and of the shareLink slice: it takes a plain
 * headers bag and a structural authorizer, so it can be unit-tested on its own
 * and imported from anywhere in the bridle slice.
 */

/**
 * The share-link header pair. Node lower-cases incoming header names.
 *
 * The second carries the visitor's proof (RANCH-79): a secret of their
 * browser, like the token beside it. It is read here and handed to the
 * authorizer, and goes nowhere else: not into a log line, not into an error,
 * and not into the client id, which used to be built from it.
 */
export const SHARE_TOKEN_HEADER = 'x-share-token';
export const SHARE_VISITOR_HEADER = 'x-share-visitor';

/** Express-shaped header bag; a repeated header arrives as an array. */
export type ChatHeaders = Record<string, string | string[] | undefined>;

/**
 * How a caller proved who they are. `anonymous` is the token-less embed
 * visitor the bridle routes have always allowed through.
 */
export type ChatRequesterKinds = 'jwt' | 'share' | 'anonymous';

/** What a guard leaves on the request: always a real, non-empty client id. */
export interface IChatAuth {
  clientId: string;
  kind: 'jwt' | 'share';
  /** A `jwt` whose token carries an administrator's role (CLEAN-236). */
  isAdmin?: boolean;
  /**
   * Set only when the bearer was a person's own console token (RANCH-79).
   * What reading somebody else's attachment takes is managing the agent,
   * and only a person does: without this the attachment rule could not tell
   * a person from an embed token or an agent's service token.
   */
  console?: IConsoleSession;
}

/**
 * Who is asking to read a stored attachment. `clientId` is null only for the
 * anonymous kind, which owns nothing.
 */
export interface IAttachmentRequester {
  clientId: string | null;
  kind: ChatRequesterKinds;
  /**
   * The console login behind a `jwt` requester — the JWT `sub` and email.
   * `clientId` is `admin` for the Owner, whose user id is elsewhere needed
   * as it is (per-person MCP tokens, CLEAN-80). Absent for share visitors
   * and anonymous callers.
   */
  user?: { id: string; email?: string };
  /**
   * The token carries an administrator's role (CLEAN-236). It used to be
   * read off the client id, when every Owner and Admin shared `admin`; an
   * Admin's client id is their own now, so it is stated.
   */
  isAdmin?: boolean;
  /**
   * Set only when the bearer was a person's own console token: what the hub
   * needs to mint an acting token for the message (CLEAN-232). An embed
   * token is a `jwt` requester too and has none.
   */
  console?: IConsoleSession;
}

/** A signed-in console person, as their own access token states it. */
export interface IConsoleSession {
  userId: string;
  /** The console session the token belongs to (`sid`). */
  sid: string;
  /** Strongest role on the token. For display; the API re-reads it. */
  role: string;
}

const CONSOLE_ROLES = ['Owner', 'Admin', 'User'] as const;

/**
 * The console session behind a verified JWT payload, or null when the token
 * is not a person's own console token: an embed token (`typ`), an agent
 * service token (`sub = agent:…`), or anything without a session id. Only
 * such a token may have an acting token minted from it; the session and the
 * account are checked again when that token is used.
 */
export function consoleSessionOf(
  payload: Record<string, unknown> | null | undefined,
): IConsoleSession | null {
  if (!payload || payload.typ !== undefined) return null;
  // A token issued for one job (RANCH-8) is no session, roles or not.
  if (payload.scope !== undefined) return null;
  const sub = payload.sub;
  const sid = payload.sid;
  if (sub === 'open-link') return null;
  if (typeof sub !== 'string' || !sub || sub.startsWith('agent:')) return null;
  if (typeof sid !== 'string' || !sid) return null;
  const roles = Array.isArray(payload.roles)
    ? (payload.roles as unknown[])
    : [];
  const role = CONSOLE_ROLES.find((r) => roles.includes(r));
  if (!role) return null;
  return { userId: sub, sid, role };
}

/**
 * The one method this module needs from `ShareLinkService`. Structural on
 * purpose: the bridle domain does not import the shareLink slice.
 *
 * `presented` is what the visitor sent as their proof. The answer is the
 * chat client id, the name of the conversation that proof opens: the
 * authorizer looks it up, and nothing here derives it (RANCH-79).
 */
export interface IShareChatAuthorizer {
  authorizeChat(
    token: string,
    agentId: string,
    presented: string,
  ): Promise<string>;
}

/** First value of a header that may have been repeated. */
export function headerValue(
  raw: string | string[] | undefined,
): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

/**
 * Whether the caller offered a share token AT ALL. An empty value counts as
 * offered: `X-Share-Token:` with nothing after it must reach `authorizeChat`
 * and come back as a 403, not slip past into the anonymous path.
 */
export function hasShareToken(headers: ChatHeaders | undefined): boolean {
  return headerValue(headers?.[SHARE_TOKEN_HEADER]) !== undefined;
}

/** The bearer token, or null when the header is missing or not a bearer. */
export function parseBearer(headers: ChatHeaders | undefined): string | null {
  const [scheme, token] = (headerValue(headers?.authorization) ?? '').split(
    ' ',
  );
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

// ── Client ids nobody outside may choose (CLEAN-232) ────────
//
// A client id travels to the agent runtime as the sender of the message,
// and a few of them mean something there or here: `admin` is the Owner's
// conversation (every Owner and Admin shared it until CLEAN-236), `cron` and
// `heartbeat` are the names the runtime gives the turns it starts for
// itself, `agent:<id>` is an agent's own service token,
// `peer:<connection>:<context>` is a task another agent handed over, and
// `handover:<connection>` is the subject of the token that task carries. The
// hub mints those itself or not at all. The runtime no longer trusts a turn
// for its sender's name; this is the second lock, on the side that hands the
// name out.

/**
 * The Owner's chat identity: the id of the conversation every administrator
 * shared, kept by the one person who still has it (CLEAN-236).
 */
export const OWNER_CLIENT_ID = 'admin';

/** Whole ids the hub keeps. */
export const RESERVED_CLIENT_IDS = [
  OWNER_CLIENT_ID,
  'cron',
  'heartbeat',
] as const;

/** Namespaces the hub keeps. */
export const RESERVED_CLIENT_PREFIXES = [
  'agent:',
  'peer:',
  'handover:',
] as const;

/**
 * Whether `id` is one an anonymous, share or embed identity must never be
 * given. Case and outer spaces aside, so `Cron` and ` cron ` are refused too:
 * nothing legitimate is named that way.
 */
export function isReservedClientId(id: string): boolean {
  const wanted = id.trim().toLowerCase();
  return (
    RESERVED_CLIENT_IDS.some((reserved) => wanted === reserved) ||
    RESERVED_CLIENT_PREFIXES.some((prefix) => wanted.startsWith(prefix))
  );
}

/**
 * The chat identity carried by a verified JWT payload.
 *
 * Every Owner and Admin used to be the client `admin`: one conversation per
 * agent for all of them. An Admin read what the Owner wrote, and a message
 * sent while the agent was busy joined the turn that was running, which kept
 * the power of whoever started it (CLEAN-236). So a person is their own
 * client now:
 *
 *  - the Owner is `admin`. There is one Owner, so the conversation the
 *    administrators shared is the Owner's from the moment nobody else can
 *    be `admin`, with nothing moved: the session files in every agent's
 *    storage, the chat index, the jobs addressed there;
 *  - an Admin is their `sub`, as a User always was;
 *  - an embed token is its `sub` whatever roles it carries. One minted with
 *    the Owner role used to be `admin` too, and would now have opened the
 *    Owner's conversation.
 *
 * `isAdmin` says the token carries an administrator's role, apart from the
 * id: an Owner's or an Admin's console token, or an embed token minted with
 * such a role.
 *
 * Returns null when the payload proves nothing usable. Callers MUST treat
 * that as an unusable token rather than letting an `undefined` client id
 * travel on; a request with no identity is exactly the case an ownership
 * check must not be skipped for.
 *
 * An agent's service token (`sub = agent:<id>`) is never an administrator,
 * whatever roles it carries (CLEAN-232). The Ranch admin agent's token
 * carries Owner, and its runtime can print it: read as the Owner here, it
 * could read and write the Owner's conversation. It is an `Agent` on routes
 * and a guest at the tools; here it is its own client, with a history of its
 * own that nobody else's token opens.
 *
 * A `sub` that is a reserved client id is unusable too (CLEAN-232): a token
 * never becomes `admin`, `cron`, `heartbeat` or a `peer:` task by naming
 * itself so. `agent:<id>` is the one reserved namespace a token may carry,
 * and only an agent's own service token: an embed token (`typ`) whose `sub`
 * starts with `agent:` proves nothing.
 */
export function clientIdFromJwtPayload(
  payload: Record<string, unknown> | null | undefined,
): { clientId: string; isAdmin: boolean } | null {
  // An allowlist (RANCH-8, FR-006/FR-007). Three kinds of credential speak
  // as somebody in chat; every other signed token is no identity, which the
  // callers answer exactly as a missing credential. A token issued for one
  // narrow job (the browser view link, an extension's token, a file link)
  // used to open the person's conversations on every agent, past their
  // lists: those carry a `scope`, a purpose `typ` or no person at all.
  if (!payload || payload.scope !== undefined) return null;
  const sub = payload.sub;
  if (typeof sub !== 'string' || !sub) return null;
  const roles = Array.isArray(payload.roles)
    ? (payload.roles as unknown[])
    : [];
  const holds = (role: string) => roles.includes(role);

  // 1. A chat embed token: its `sub`, whatever roles it was minted with. One
  //    minted with Owner is not the Owner's conversation (CLEAN-236).
  if (payload.typ === 'embed') {
    if (isReservedClientId(sub)) return null;
    return { clientId: sub, isAdmin: holds('Owner') || holds('Admin') };
  }
  if (payload.typ !== undefined) return null;

  // 2. The agent's own service token, for its own side: its own client,
  //    never an administrator, whatever roles it carries (CLEAN-232).
  if (sub.startsWith('agent:')) return { clientId: sub, isAdmin: false };

  // 3. A person's own console session (`sid`, a person role): the Owner is
  //    `admin`, anyone else their id.
  const session = consoleSessionOf(payload);
  if (!session) return null;
  if (session.role === 'Owner') {
    return { clientId: OWNER_CLIENT_ID, isAdmin: true };
  }
  if (isReservedClientId(sub)) return null;
  return { clientId: sub, isAdmin: session.role === 'Admin' };
}

/**
 * The chat identity of an account as the database has it now: the Owner is
 * `admin`, anyone else their own id — what `clientIdFromJwtPayload` gives
 * that person's console token. For a credential that outlives the session
 * it was minted in (the browser extension's token, CLEAN-243), so today's
 * role decides, not the one the token was minted with.
 */
export function clientIdOfAccount(account: {
  id: string;
  role: string;
}): string {
  return account.role === 'Owner' ? OWNER_CLIENT_ID : account.id;
}

/**
 * The share visitor's chat identity for this agent, re-validated on every
 * call: the conversation their proof opens, as the service answers it. The
 * identity used to be `share-` + the header's value, which made the name of
 * a conversation the key to it (RANCH-79); the header is a proof now and
 * the name is looked up.
 *
 * Throws the service's 403 for a dead, foreign or empty token
 * (`SHARE_LINK_INVALID`), a missing or malformed proof
 * (`SHARE_VISITOR_INVALID`), or an id from before the change that is no
 * longer taken (`SHARE_VISITOR_REPLACED`, `SHARE_VISITOR_EXPIRED`). The
 * caller must never degrade that into an anonymous identity. The token and
 * the proof are bearer secrets and are never logged.
 */
export function resolveShareIdentity(
  headers: ChatHeaders | undefined,
  agentId: string,
  shareLinks: IShareChatAuthorizer,
): Promise<string> {
  return shareLinks.authorizeChat(
    headerValue(headers?.[SHARE_TOKEN_HEADER]) ?? '',
    agentId,
    headerValue(headers?.[SHARE_VISITOR_HEADER]) ?? '',
  );
}
