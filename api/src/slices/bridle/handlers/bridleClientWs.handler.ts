import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import {
  HttpException,
  Inject,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  clientAddress,
  resolveTrustedProxyHops,
} from '#/setup/proxy/trust-proxy';
import {
  AuthErrorCodes,
  classifyJwtError,
  isCallToken,
} from '#/user/auth/domain/auth.types';
import { Server, Socket } from 'socket.io';
import {
  IBridleGateway,
  BridleAttachmentService,
  type BridlePart,
  type BridleSendAck,
  type BridleSurfaceTypes,
  type ChatRequesterKinds,
  IActingAssistant,
  actingAssistantOf,
  type IBridleActing,
  type IBridleUserIdentity,
  type IConsoleSession,
  BRIDLE_SURFACES,
  CHAT_AGENT_NOT_FOUND_CODE,
  ConsoleReachService,
  buildParts,
  clientIdFromJwtPayload,
  consoleSessionOf,
} from '../domain';
import { ActingPartyService } from '#/user/auth/domain/actingParty.service';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { originAllowed } from '#/agent/agent/domain/origin';
import {
  ShareLinkErrorCodes,
  ShareLinkService,
} from '#/agent/shareLink/domain';
import type { IShareLegacyExchange } from '#/agent/shareLink/domain';

/**
 * The share-link pair a visitor's socket was admitted with. Kept on
 * `client.data` so every message re-checks the link the way the HTTP routes
 * do — a revoked link must stop a live socket too, not only the next page load.
 *
 * `proof` is what the browser presented as `shareVisitor` (RANCH-79): the
 * visitor's proof, or, from a page loaded before the release, the id it
 * kept before visitors had one. Either is a secret of that browser: it
 * stays in memory here and is never logged. The conversation's name is
 * `client.data.clientId`, which the service answered.
 */
interface IShareSocketAuth {
  token: string;
  proof: string;
}

/**
 * What a console person's socket keeps from its handshake so that every
 * message it sends can carry an acting token (CLEAN-232). Kept on
 * `client.data`, like the share pair: it belongs to this one socket, and two
 * admins on the shared `admin` conversation must never mint for each other.
 */
/**
 * What a socket of an ended console session is told (RANCH-79): the code
 * both consoles renew on. A code of its own would be shown as an unknown
 * error by one console and ignored by the other.
 */
const SESSION_ENDED_SOCKET_CODE = 'TOKEN_EXPIRED';

interface IConsoleSocketAuth extends IConsoleSession {
  /** Which console this is, as the socket declared it. Display only. */
  surface?: BridleSurfaceTypes;
}

/**
 * WebSocket gateway for BROWSER clients.
 * Browsers connect here: ws://hub-host/ws/client
 *
 * Auth (token-first, same order as `BridleController.resolveRequester`):
 *   1. Authenticated — if a JWT is present it is verified and WINS: clientId is
 *      the JWT `sub` (or "admin" for the admin role). Takes precedence over the
 *      public path so a token-carrying embed keeps its stable per-user channel
 *      even on a public agent + whitelisted origin.
 *   2. Share link — `shareToken` + `shareVisitor` in the handshake (the socket
 *      twin of the `X-Share-Token` / `X-Share-Visitor` headers).
 *      `shareVisitor` is the visitor's proof; which conversation it opens is
 *      the service's answer, never a name built from it (RANCH-79). Checked
 *      against the agent on connect AND on every message, so a revoked link
 *      drops the socket with `SHARE_LINK_INVALID`. An unusable JWT next to a
 *      share pair is ignored, not fatal: a console user whose session expired
 *      must still be able to use a share page open in the same browser.
 *   3. Public agent — no credentials (or an invalid JWT on a public agent):
 *      allowed when `isPublic: true` and the request `Origin` matches
 *      `allowedOrigins`. clientId is `anon-<id>`, reusing a client-supplied
 *      stable id when given.
 *
 * Events (browser → hub):
 *   "message"  { text, images?, attachmentIds? }
 *   "ping"     {}
 *
 * Events (hub → browser):
 *   "welcome"       { clientId }
 *   "message"       { text, messageId, ts }
 *   "stream"        { text, messageId, ts }
 *   "stream_end"    { text, messageId, ts, interim? }   // interim: narration before a tool call, not the answer (CLEAN-189)
 *   "typing"        { ts }
 *   "pong"          { ts }
 *   "bridle_error"  { code, agentId?, origin? }  // emitted just before a rejected handshake disconnects, so the SDK can show a reason
 *   "message_error" { message }                  // a message that could not be delivered; the socket stays up
 *   "agent_limit"   { agentId, limited, retryAfterMs?, window? }  // an hour/day request limit of the agent is full, or room was made early (CLEAN-224)
 */
@WebSocketGateway({ namespace: '/ws/client', cors: { origin: '*' } })
export class BridleClientWsHandler
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(BridleClientWsHandler.name);

  constructor(
    private readonly hub: IBridleGateway,
    private readonly attachments: BridleAttachmentService,
    private readonly jwt: JwtService,
    @Inject(forwardRef(() => IAgentGateway))
    private readonly agentGateway: IAgentGateway,
    private readonly shareLinks: ShareLinkService,
    private readonly actingParty: ActingPartyService,
    private readonly reach: ConsoleReachService,
    // What the assistant offers the sender, for the wording of the turn
    // (CLEAN-240). Optional: a hub built without it says nothing.
    @Optional() private readonly assistant?: IActingAssistant,
  ) {}

  private stopListening: (() => void) | undefined;
  private stopListeningRemoved: (() => void) | undefined;
  private stopListeningEnded: (() => void) | undefined;
  private stopListeningExchanged: (() => void) | undefined;

  onModuleInit(): void {
    // A change of somebody's access applies to their very next action
    // (FR-010), and an open socket is an action that never ends: it keeps
    // receiving the conversation. So their sockets are looked at again the
    // moment the lists change (CLEAN-231).
    this.stopListening = this.reach.onChanged((userId) => {
      void this.dropUnreached(userId);
    });
    // A deleted account: nothing to ask, every socket it holds is closed.
    this.stopListeningRemoved = this.reach.onRemoved((userId) => {
      this.dropAll(userId);
    });
    // A session that was ended (RANCH-79): a sign-out, a new password, a
    // new role. The account is still there, and so may be its other
    // sessions; only the sockets of the ended one are closed.
    this.stopListeningEnded = this.reach.onSessionsEnded((sessionIds) => {
      this.dropEnded(sessionIds);
    });
    // A visitor from before the change came back, and their old id was
    // exchanged for a proof (RANCH-79). The id was the name on display, and
    // a socket admitted on it alone may be anybody's: it would go on
    // receiving the conversation the proof has just closed.
    this.stopListeningExchanged = this.shareLinks.onLegacyExchanged(
      (exchange) => {
        this.dropExchanged(exchange);
      },
    );
  }

  onModuleDestroy(): void {
    this.stopListening?.();
    this.stopListeningRemoved?.();
    this.stopListeningEnded?.();
    this.stopListeningExchanged?.();
  }

  /**
   * Close every socket of this conversation that was admitted on the old id
   * alone. Each is told `SHARE_VISITOR_REPLACED` first, the code a request
   * with that id gets from now on. The socket of the browser that made the
   * exchange is not among them: it presents the proof, and connects after.
   */
  private dropExchanged(exchange: IShareLegacyExchange): void {
    for (const client of this.openSockets()) {
      const share = client.data?.share as IShareSocketAuth | undefined;
      if (!share || share.proof !== exchange.legacyId) continue;
      if (client.data?.agentId !== exchange.agentId) continue;
      this.logger.log(
        `Browser dropped, share conversation has a proof now: agentId=${exchange.agentId}`,
      );
      client.emit('bridle_error', {
        code: ShareLinkErrorCodes.VisitorReplaced,
        agentId: exchange.agentId,
      });
      client.disconnect();
    }
  }

  /**
   * Close every socket of the console sessions that have just ended, on
   * whatever agent, without asking anything. Each is told `TOKEN_EXPIRED`
   * first, the code both consoles renew on: the renewal is refused for an
   * ended session, and the console then says the session is over instead of
   * reconnecting for ever. A socket of another session of the same person
   * is not touched: the tab a password was changed in stays connected.
   */
  private dropEnded(sessionIds: readonly string[]): void {
    const ended = new Set(sessionIds);
    for (const client of this.openSockets()) {
      const session = client.data?.console as IConsoleSocketAuth | undefined;
      if (!session || !ended.has(session.sid)) continue;
      const agentId = client.data?.agentId as string | undefined;
      this.logger.log(
        `Browser dropped, session ended: clientId=${String(client.data?.clientId)} agentId=${String(agentId)}`,
      );
      client.emit('bridle_error', { code: SESSION_ENDED_SOCKET_CODE, agentId });
      client.disconnect();
    }
  }

  /**
   * Close every socket of a deleted account, on whatever agent, without
   * asking the lists: the account is gone, and a failed question must not
   * be what keeps its sockets open.
   */
  private dropAll(userId: string): void {
    for (const client of this.openSockets()) {
      const session = client.data?.console as IConsoleSocketAuth | undefined;
      if (!session || session.userId !== userId) continue;
      const agentId = client.data?.agentId as string | undefined;
      this.logger.log(
        `Browser dropped, account removed: clientId=${String(client.data?.clientId)} agentId=${String(agentId)}`,
      );
      client.emit('bridle_error', { code: CHAT_AGENT_NOT_FOUND_CODE, agentId });
      client.disconnect();
    }
  }

  /** Every socket of this namespace, whatever shape the server has. */
  private openSockets(): Socket[] {
    const sockets = (this.server as unknown as { sockets?: unknown })?.sockets;
    if (sockets instanceof Map) return [...sockets.values()] as Socket[];
    const nested = (sockets as { sockets?: unknown } | undefined)?.sockets;
    return nested instanceof Map ? ([...nested.values()] as Socket[]) : [];
  }

  /**
   * Whether this console person may use this agent's chat from here. Their
   * lists first; when those leave the agent out, a public agent opened from
   * one of its allowed addresses still admits them (RANCH-85): the landing's
   * demo is for everyone, and the same person signed out would be let in as
   * an anonymous visitor anyway. An ended session or a removed account is
   * never let in.
   */
  private reachesHere(
    session: IConsoleSocketAuth,
    agentId: string,
    origin: string | string[] | undefined,
  ): Promise<boolean> {
    return this.reach.admitsFrom(session, agentId, origin);
  }

  /**
   * Close this person's sockets on agents they no longer reach. Each gets
   * the reason first, the same one a refused handshake gets, so the console
   * shows its not-found state instead of reconnecting.
   */
  private async dropUnreached(userId: string): Promise<void> {
    for (const client of this.openSockets()) {
      const session = client.data?.console as IConsoleSocketAuth | undefined;
      const agentId = client.data?.agentId as string | undefined;
      if (!session || session.userId !== userId || !agentId) continue;
      try {
        if (
          await this.reachesHere(
            session,
            agentId,
            client.handshake?.headers?.origin,
          )
        ) {
          continue;
        }
      } catch (err) {
        this.logger.warn(
          `Access re-check failed, socket kept: agentId=${agentId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        continue;
      }
      this.logger.log(
        `Browser dropped, access removed: clientId=${String(client.data?.clientId)} agentId=${agentId}`,
      );
      client.emit('bridle_error', { code: CHAT_AGENT_NOT_FOUND_CODE, agentId });
      client.disconnect();
    }
  }

  async handleConnection(client: Socket) {
    const auth = (client.handshake.auth ?? {}) as {
      agentId?: string;
      botId?: string;
      token?: string;
      anonId?: string;
      prompt?: string;
      capabilities?: unknown;
      shareToken?: unknown;
      shareVisitor?: unknown;
      lastSeq?: unknown;
      surface?: unknown;
    };
    // Offered AT ALL, like `hasShareToken` on the HTTP side: an empty token
    // must reach `authorizeChat` and come back rejected, never slip past into
    // the public/anonymous path.
    const shareOffered = auth.shareToken !== undefined;
    // Accept legacy `botId` from browsers running cached pre-0.3.0 SDK
    // bundles. Drop after CDN/embedders have rolled forward.
    const agentId = auth.agentId ?? auth.botId;
    const origin = client.handshake.headers.origin;

    // Emit a structured reason then drop the connection. Plain `disconnect()`
    // sends a namespace DISCONNECT after the queued event, so the SDK
    // reliably sees `bridle_error` first; `disconnect(true)` would force the
    // engine.io transport closed before the event packet flushes.
    const reject = (code: string, extra?: Record<string, unknown>) => {
      client.emit('bridle_error', {
        code,
        agentId,
        origin,
        ...(extra ?? {}),
      });
      client.disconnect();
    };

    if (!agentId) {
      this.logger.warn('Browser connection rejected: missing agentId');
      return reject('MISSING_AGENT_ID');
    }

    const agent = await this.agentGateway.findById(agentId);

    // Public (token-less) embeds are allowed only when the agent opts in AND
    // the browser's Origin is whitelisted.
    const publicAllowed = !!(
      agent?.isPublic &&
      origin &&
      originAllowed(agent.allowedOrigins, origin)
    );

    // Stable anonymous channel. Honor a client-supplied id (the SDK persists
    // one in the browser's localStorage) so a visitor keeps the SAME transcript
    // across reconnects and page reloads — otherwise we mint a fresh random id
    // on every connection, which churns through empty channels and loses
    // history. Always namespaced under `anon-` and sanitized, so a supplied id
    // can never collide with a JWT `sub`/`admin` nor escape the
    // `bridle:<clientId>.jsonl` session path. Falls back to a fresh random id.
    const anonClientId = () =>
      `anon-${sanitizeAnonId(auth.anonId) ?? randomId()}`;

    let clientId: string | undefined;
    let isAdmin = false;
    let email: string | undefined;
    // Carried onto client.data so attachment reads on this socket answer to
    // the same ownership rule as the HTTP routes, without anyone re-deriving
    // "was this a real login?" from the shape of the client id.
    let kind: ChatRequesterKinds = 'anonymous';
    let share: IShareSocketAuth | undefined;
    let user: IBridleUserIdentity | undefined;
    let consoleAuth: IConsoleSocketAuth | undefined;
    // The token verified and names a console session that was ended.
    let sessionOver = false;

    if (auth.token) {
      // Authenticated path takes PRECEDENCE over the public/anon path: a
      // token-carrying embed must get its stable per-user channel (JWT `sub`)
      // even when the agent is also public on a whitelisted origin.
      let payload: Record<string, unknown> | null = null;
      let verifyError: unknown;
      try {
        payload = this.jwt.verify<Record<string, unknown>>(auth.token);
        // An acting token names the person a tool call is made for; at the
        // handshake it is an invalid token (CLEAN-232).
        if (isCallToken(payload)) payload = null;
      } catch (err) {
        payload = null;
        verifyError = err;
      }
      // A console session that was ended (RANCH-79) is a dead token from
      // that moment, though it still verifies, and is treated as one below:
      // refused, or left to a share pair or a public embed to decide. A
      // question that cannot be answered counts as a yes: nobody connects
      // on a guess, and the console's one renewal is the retry.
      const tokenSession = consoleSessionOf(payload);
      if (tokenSession) {
        sessionOver = await this.reach.ended(tokenSession).catch(() => true);
        if (sessionOver) payload = null;
      }

      // A signed token with neither an admin role nor a `sub` proves nothing
      // usable — treated exactly like a bad one rather than becoming an
      // `undefined` client id.
      const identity = clientIdFromJwtPayload(payload);
      if (identity) {
        isAdmin = identity.isAdmin;
        clientId = identity.clientId;
        email = payload?.email as string | undefined;
        kind = 'jwt';
        // The person, apart from the channel: the Owner's conversation is
        // `admin`, and their `sub` is still who they are (CLEAN-80).
        const sub = payload?.sub;
        if (typeof sub === 'string' && sub) {
          user = { id: sub, ...(email ? { email } : {}) };
        }
        // A person's own console token, and nothing else, is worth an acting
        // token later: not an embed token, not an agent's (CLEAN-232).
        const session = consoleSessionOf(payload);
        if (session) {
          const surface = BRIDLE_SURFACES.find((s) => s === auth.surface);
          consoleAuth = { ...session, ...(surface ? { surface } : {}) };
        }
      } else if (shareOffered) {
        // Unusable console token next to a share pair: the pair decides
        // below, exactly like the HTTP guard. Nothing to reject yet.
      } else if (publicAllowed) {
        // A bad/expired token on an otherwise-public embed shouldn't hard-fail
        // the visitor — degrade to the anonymous path instead of rejecting.
        clientId = anonClientId();
        this.logger.log(
          `Browser connected (public, invalid token ignored): clientId=${clientId} agentId=${agentId} origin=${origin}`,
        );
      } else {
        // `TOKEN_EXPIRED` lets the admin console renew and reconnect once;
        // `INVALID_TOKEN` keeps its historical name for the embed SDK.
        // follow-up: embed SDK refresh path (the public-agent branch above
        // still degrades a dead token to anonymous for that reason).
        const code = sessionOver
          ? SESSION_ENDED_SOCKET_CODE
          : verifyError &&
              classifyJwtError(verifyError) === AuthErrorCodes.TokenExpired
            ? 'TOKEN_EXPIRED'
            : 'INVALID_TOKEN';
        this.logger.warn(`Browser connection rejected: ${code}`);
        return reject(code);
      }
    }

    // A console person whose access lists hide this agent is turned away
    // as from an agent that does not exist (CLEAN-231). Only they are
    // asked: a share visitor, an embed token and an anonymous visitor have
    // no console session.
    if (
      consoleAuth &&
      !(await this.reachesHere(consoleAuth, agentId, origin))
    ) {
      this.logger.warn(
        `Browser connection rejected: ${CHAT_AGENT_NOT_FOUND_CODE} (agentId=${agentId})`,
      );
      return reject(CHAT_AGENT_NOT_FOUND_CODE);
    }

    if (clientId === undefined && shareOffered) {
      // Share-link visitor. The agent id ALWAYS comes from the handshake's
      // own `agentId`, which is what this socket is bound to — a visitor can
      // never authorize against one agent and then talk to another. The
      // service's 403 code travels as-is so the page can tell a dead link
      // from a refused visitor. The token and the proof are secrets: never
      // logged. The client id is the service's answer (RANCH-79): the name
      // of the conversation the proof opens, never one built from it.
      const candidate: IShareSocketAuth = {
        token: typeof auth.shareToken === 'string' ? auth.shareToken : '',
        proof: typeof auth.shareVisitor === 'string' ? auth.shareVisitor : '',
      };
      try {
        clientId = await this.shareLinks.authorizeChat(
          candidate.token,
          agentId,
          candidate.proof,
        );
      } catch (err) {
        const code = shareRejectCode(err);
        this.logger.warn(
          `Browser connection rejected: ${code} (agentId=${agentId}, share visitor)`,
        );
        return reject(code);
      }
      kind = 'share';
      share = candidate;
      this.logger.log(
        `Browser connected (share): clientId=${clientId} agentId=${agentId}`,
      );
    }

    if (clientId === undefined) {
      if (publicAllowed) {
        // Public-agent path: anonymous browser session, no token required.
        clientId = anonClientId();
        this.logger.log(
          `Browser connected (public): clientId=${clientId} agentId=${agentId} origin=${origin}`,
        );
      } else {
        // No credentials AND public flow either disabled or origin not
        // whitelisted. When the agent IS configured public, surface
        // ORIGIN_NOT_ALLOWED so the embed UI can prompt the integrator to
        // whitelist their domain.
        const code = agent?.isPublic ? 'ORIGIN_NOT_ALLOWED' : 'MISSING_TOKEN';
        this.logger.warn(
          `Browser connection rejected: ${code} (agentId=${agentId}, origin=${origin ?? 'none'})`,
        );
        return reject(code);
      }
    }

    // The session was asked about at the top, and the handshake has waited
    // for other answers since. A session that ended in that wait passed the
    // first question, and `dropEnded` could not see this socket: it carried
    // no session yet. So it is asked once more here, of memory, and NOTHING
    // may be awaited between this question and the end of the handshake:
    // an ending either landed before this line, and is seen by it, or lands
    // after the socket has its session below, and `dropEnded` finds it
    // (RANCH-79).
    if (consoleAuth && this.reach.knownEnded(consoleAuth)) {
      this.logger.warn(
        `Browser connection rejected: session ended during the handshake (agentId=${agentId})`,
      );
      return reject(SESSION_ENDED_SOCKET_CODE);
    }
    // The same question for a share socket admitted on an id from before
    // the change, and under the same rule: nothing awaited from here to the
    // end. The id was exchanged for a proof while this handshake waited, so
    // `dropExchanged` could not see the socket; from the line below it can
    // (RANCH-79).
    if (share && this.shareLinks.knownExchanged(agentId, share.proof)) {
      this.logger.warn(
        `Browser connection rejected: ${ShareLinkErrorCodes.VisitorReplaced} during the handshake (agentId=${agentId})`,
      );
      return reject(ShareLinkErrorCodes.VisitorReplaced);
    }

    client.data = {
      clientId,
      agentId,
      email,
      isAdmin,
      kind,
      ...(share ? { share } : {}),
      ...(consoleAuth ? { console: consoleAuth } : {}),
    };

    // Integrator context from the embed's `data-prompt` (set on the `<script>`
    // tag or `<bridle-chat>` element). Sent once at handshake; the hub stores
    // it per-client and forwards it on every message so the agent runtime can
    // fold it into the system prompt. Treated as untrusted downstream.
    const prompt =
      typeof auth.prompt === 'string' && auth.prompt.trim()
        ? auth.prompt
        : undefined;

    // Render capabilities the client advertised at handshake (SDK ≥ 0.12
    // sends streaming/images/files/ui; ≥ 0.15 adds thinking). Forwarded on
    // every message so the runtime can gate what it emits to this peer.
    const capabilities = Array.isArray(auth.capabilities)
      ? (auth.capabilities as unknown[]).filter(
          (c): c is string => typeof c === 'string',
        )
      : undefined;

    const send = (data: unknown) => {
      const event =
        ((data as Record<string, unknown>)?.type as string) ?? 'data';
      client.emit(event, data);
    };

    // A reconnecting browser says how far it got (CLEAN-102). What it missed
    // goes out before the socket joins the conversation — all in one tick, so
    // nothing live can slip in between and arrive ahead of older events.
    const lastSeq =
      typeof auth.lastSeq === 'number' && Number.isFinite(auth.lastSeq)
        ? auth.lastSeq
        : 0;
    client.emit('welcome', {
      clientId,
      seq: this.hub.currentSeq(clientId, agentId),
    });
    if (lastSeq > 0) {
      for (const missed of this.hub.replaySince(clientId, agentId, lastSeq)) {
        send(missed);
      }
    }
    this.hub.registerClient(
      clientId,
      agentId,
      client.id,
      send,
      isAdmin,
      prompt,
      capabilities,
      user,
      // Only a browser has one; a runtime linking back to "the page the
      // person is on" must never guess it from a header a client did not send.
      typeof origin === 'string' && origin ? origin : undefined,
    );
    // Tell the new client whether the agent runtime is currently online so the
    // chat header can render the right indicator color before any subsequent
    // register/unregister broadcasts.
    client.emit('agent_status', {
      type: 'agent_status',
      agentId,
      connected: this.hub.isAgentConnected(agentId),
      // One word on its tool servers, never a server's name (CLEAN-245).
      tools: this.hub.agentTools(agentId),
    });
    // An hour or day limit that is already full is said now, so nobody writes
    // a long message only to be refused (CLEAN-224). Every socket gets it: a
    // limited person shows the notice, an operator the line that visitors are
    // being asked to wait.
    const limit = this.hub.agentLimitEvent(agentId);
    if (limit) client.emit('agent_limit', limit);

    this.logger.log(
      `Browser connected: clientId=${clientId} agentId=${agentId} admin=${isAdmin}`,
    );
  }

  handleDisconnect(client: Socket) {
    const clientId = client.data?.clientId as string | undefined;
    const agentId = client.data?.agentId as string | undefined;
    if (clientId && agentId) {
      this.hub.unregisterClient(clientId, agentId, client.id);
      this.logger.log(
        `Browser disconnected: clientId=${clientId} agentId=${agentId}`,
      );
    }
  }

  @SubscribeMessage('message')
  async handleMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: {
      text?: string;
      parts?: BridlePart[];
      images?: Array<{ base64: string; mediaType: string }>;
      attachmentIds?: string[];
      clientMessageId?: string;
    },
  ): Promise<BridleSendAck | undefined> {
    const clientId = client.data?.clientId as string;
    const agentId = client.data?.agentId as string;
    if (!clientId || !agentId) return;

    // The return value is the socket.io acknowledgement (CLEAN-102): Nest hands
    // it to the callback the browser passed, and drops it when there is none.
    // A browser that mints a `clientMessageId` is one that renders the outcome
    // under the person's message, so it is also the one that must not get the
    // hub's synthetic "Agent is not connected" reply. The embed widget and
    // older bundles send no id and keep today's behaviour byte for byte.
    const clientMessageId =
      typeof data.clientMessageId === 'string' &&
      data.clientMessageId.length > 0 &&
      data.clientMessageId.length <= 100
        ? data.clientMessageId
        : undefined;

    // A share link is re-validated per message, as the HTTP routes do: a
    // revoked link must stop a socket that is already open, not only the next
    // page load. The rejection goes out as `bridle_error` so the share page
    // can switch to its revoked state, then the socket is dropped.
    //
    // The answer is used, as the routes use it: it is the conversation the
    // proof opens now. One that is not this socket's means the holder
    // changed while the socket was open (a claim on an old conversation
    // deleted by hand, or a browser that took its old conversation back,
    // RANCH-79), and the socket is closed like one whose id was exchanged:
    // the page enters again and gets the conversation that is its own.
    const share = client.data?.share as IShareSocketAuth | undefined;
    if (share) {
      let code: string | null = null;
      try {
        const opens = await this.shareLinks.authorizeChat(
          share.token,
          agentId,
          share.proof,
        );
        if (opens !== clientId) code = ShareLinkErrorCodes.VisitorReplaced;
      } catch (err) {
        code = shareRejectCode(err);
      }
      if (code) {
        this.logger.warn(
          `Share message rejected: ${code} (clientId=${clientId} agentId=${agentId})`,
        );
        client.emit('bridle_error', { code, agentId });
        client.disconnect();
        return { status: 'rejected', code: 'SHARE_REJECTED', message: code };
      }
    }

    // The access lists are asked again on every message: the handshake may
    // be hours old, and access can be taken away in between (CLEAN-231).
    const session = client.data?.console as IConsoleSocketAuth | undefined;
    if (
      session &&
      !(await this.reachesHere(
        session,
        agentId,
        client.handshake?.headers?.origin,
      ))
    ) {
      this.logger.warn(
        `Message rejected: ${CHAT_AGENT_NOT_FOUND_CODE} (clientId=${clientId} agentId=${agentId})`,
      );
      client.emit('bridle_error', { code: CHAT_AGENT_NOT_FOUND_CODE, agentId });
      client.disconnect();
      return {
        status: 'rejected',
        code: CHAT_AGENT_NOT_FOUND_CODE,
        message: 'Agent not found',
      };
    }

    const text = data.text ?? '';
    const base = data.parts ?? buildParts(text, data.images);

    // Same expansion the HTTP routes perform, so a file behaves identically
    // whether the chat talks over the socket or posts a message — including
    // the ownership rule: this socket reads only what its identity may read.
    // Kind is read back from the handshake, never guessed from the client id;
    // a socket that somehow carries none is treated as anonymous, which is
    // exactly what a token-less embed visitor has always been.
    const kind = (client.data?.kind as ChatRequesterKinds) ?? 'anonymous';
    let expanded;
    try {
      expanded = await this.attachments.expand(
        agentId,
        text,
        data.attachmentIds,
        {
          clientId,
          kind,
          // Who is asking, when it is a person: reading somebody else's
          // file takes managing the agent, here as on the HTTP routes
          // (RANCH-79).
          ...(session ? { console: session } : {}),
        },
      );
    } catch (err) {
      // A dead or oversized attachment must not take the socket down with it —
      // the person still has their draft and every other file in the composer.
      const message =
        err instanceof Error ? err.message : 'Attachment could not be read';
      this.logger.warn(
        `Attachment expansion failed: clientId=${clientId} agentId=${agentId}: ${message}`,
      );
      client.emit('message_error', { message });
      return { status: 'rejected', code: 'ATTACHMENT_FAILED', message };
    }

    const parts = [...base, ...expanded.parts];
    if (!expanded.text && parts.length === 0) {
      return { status: 'rejected', code: 'EMPTY' };
    }

    // Minted per message, from what the handshake verified: the token names
    // this person, this agent and their console session, and the API checks
    // all three again when a tool call presents it (CLEAN-232).
    const consoleAuth = client.data?.console as IConsoleSocketAuth | undefined;
    let acting: IBridleActing | undefined;
    if (consoleAuth) {
      try {
        acting = {
          token: await this.actingParty.mint({
            userId: consoleAuth.userId,
            agentId,
            sid: consoleAuth.sid,
          }),
          role: consoleAuth.role,
          ...(consoleAuth.surface ? { surface: consoleAuth.surface } : {}),
          ...(await actingAssistantOf(this.assistant, agentId, {
            userId: consoleAuth.userId,
            role: consoleAuth.role,
          })),
        };
      } catch (err) {
        // The message still goes; without a token the turn is a guest's,
        // which is the safe side to fail on.
        this.logger.warn(
          `Acting token could not be minted: clientId=${clientId} agentId=${agentId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return this.hub.sendToAgent(
      clientId,
      agentId,
      expanded.text,
      parts,
      expanded.attachments,
      {
        socketId: client.id,
        ...(acting ? { acting } : {}),
        // The link was checked above, for this message (RANCH-148).
        ...(share ? { admitted: true } : {}),
        displayText: text,
        // Read back from the handshake, where it came out of a verified JWT:
        // an Owner or Admin must reach an agent that is at its limit, to test
        // it and to fix it. Everyone else is a visitor (CLEAN-224).
        source: client.data?.isAdmin === true ? 'operator' : 'visitor',
        // A visitor without an account is counted by address (RANCH-55),
        // read behind the trusted proxies as Express reads req.ip.
        ...(kind !== 'jwt'
          ? {
              visitorAddress: clientAddress(
                client.handshake?.address,
                client.handshake?.headers?.['x-forwarded-for'],
                resolveTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS),
              ),
            }
          : {}),
        ...(clientMessageId ? { clientMessageId, withAck: true } : {}),
      },
    );
  }

  @SubscribeMessage('ping')
  handlePing(@ConnectedSocket() client: Socket) {
    client.emit('pong', { ts: Date.now() });
  }
}

/**
 * The `{ code }` a share-link rejection carries (`SHARE_LINK_INVALID` /
 * `SHARE_VISITOR_INVALID`). Anything that is not the service's own 403 —
 * a database hiccup, say — is reported as an invalid link rather than leaking
 * an internal message to an anonymous visitor.
 */
function shareRejectCode(err: unknown): string {
  if (err instanceof HttpException) {
    const body = err.getResponse();
    const code = (body as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && code) return code;
  }
  return ShareLinkErrorCodes.LinkInvalid;
}

function randomId(): string {
  return (
    Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
  );
}

// Restrict a client-supplied anonymous id to a safe, bounded token so it can
// only ever produce an `anon-<id>` channel — never a path-traversal into the
// `bridle:<clientId>.jsonl` session store, and never a value that could
// impersonate a JWT `sub` or the reserved `admin` id.
function sanitizeAnonId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(trimmed) ? trimmed : undefined;
}
