import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { Subscription } from 'rxjs';
import {
  clientIdFromJwtPayload,
  consoleSessionOf,
  type IConsoleSession,
} from '../domain/chatIdentity';
import { ConsoleReachService } from '../domain/consoleReach.service';
import { ActivityService, type IExchangeChange } from './activity.service';
import { exchangeViewOf, seesLinks } from './exchangeView';

/**
 * The personal feed (CLEAN-285): one socket per open console, on which a
 * person is told when the state of one of THEIR conversations changes.
 *
 * A namespace of its own on the host the chat socket uses, so a browser
 * carries both over one connection. Authenticated at the handshake by the
 * person own console token, the check the chat socket makes for a console
 * session; an agent token, an acting token and a share link get nothing.
 *
 * The server only ever sends. A console reads `GET /me/activity` when it
 * connects and after every reconnect, then applies these frames.
 */
@WebSocketGateway({ namespace: '/ws/me', cors: { origin: '*' } })
export class ActivityWsHandler
  implements OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ActivityWsHandler.name);
  private subscription: Subscription | undefined;
  private exchangeSubscription: Subscription | undefined;
  private stopListening: (() => void) | undefined;
  private stopListeningEnded: (() => void) | undefined;
  /** Every socket of the feed, by socket id. */
  private readonly open = new Map<string, Socket>();

  constructor(
    private readonly activity: ActivityService,
    private readonly jwt: JwtService,
    private readonly reach: ConsoleReachService,
  ) {}

  onModuleInit(): void {
    this.subscription = this.activity.changes$.subscribe((change) => {
      void this.send(change.clientId, change.agentId, change.activity);
    });
    this.exchangeSubscription = this.activity.exchanges$.subscribe(
      (exchange) => void this.sendExchange(exchange),
    );
    // An account that lost its access loses the feed with it.
    this.stopListening = this.reach.onRemoved((userId) => {
      for (const socket of this.open.values()) {
        const session = socket.data?.session as IConsoleSession | undefined;
        if (session?.userId === userId) socket.disconnect(true);
      }
    });
    // A session that was ended loses its feed with it (RANCH-79); another
    // session of the same person keeps its own.
    this.stopListeningEnded = this.reach.onSessionsEnded((sessionIds) => {
      for (const socket of this.open.values()) {
        const session = socket.data?.session as IConsoleSession | undefined;
        if (session && sessionIds.includes(session.sid)) {
          socket.disconnect(true);
        }
      }
    });
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
    this.exchangeSubscription?.unsubscribe();
    this.stopListening?.();
    this.stopListeningEnded?.();
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = (client.handshake.auth as { token?: unknown } | undefined)
      ?.token;
    let payload: Record<string, unknown> | null = null;
    try {
      payload =
        typeof token === 'string' && token
          ? this.jwt.verify<Record<string, unknown>>(token)
          : null;
    } catch {
      payload = null;
    }
    // `consoleSessionOf` refuses every token with a `typ` (acting, embed)
    // and every agent: only a person own console session passes.
    const identity = clientIdFromJwtPayload(payload);
    const session = consoleSessionOf(payload);
    if (!identity || !session) {
      client.disconnect(true);
      return;
    }
    // A disabled or deleted account's token still verifies until it
    // expires; its feed does not open (RANCH-8, FR-009). Nor does the feed
    // of a session that was ended (RANCH-79): `live` knows both.
    if (!(await this.reach.live(session).catch(() => false))) {
      client.disconnect(true);
      return;
    }
    // The account was read just above, and that took a wait. A session that
    // ended in it passed `live`, and the pass that closes the feeds of ended
    // sessions could not see this one: it was not among the open feeds yet.
    // Asked once more, of memory, with nothing awaited between this question
    // and the line that opens the feed (RANCH-79).
    if (this.reach.knownEnded(session)) {
      client.disconnect(true);
      return;
    }
    client.data = { clientId: identity.clientId, session };
    this.open.set(client.id, client);
    client.on('disconnect', () => this.open.delete(client.id));
  }

  /**
   * A question between agents, to every socket whose person may see it and
   * as far as they may (`exchangeView.ts`): the conversation's own person,
   * and an Owner or Admin who manages both agents. Asked per socket: what a
   * person reaches is their own account's business.
   */
  private async sendExchange(exchange: IExchangeChange): Promise<void> {
    for (const socket of this.open.values()) {
      const session = socket.data?.session as IConsoleSession | undefined;
      const clientId = socket.data?.clientId as string | undefined;
      if (!session || !clientId) continue;
      try {
        const view = await exchangeViewOf(exchange, {
          clientId,
          seesLinks: seesLinks(session.role),
          reaches: (agentId) => this.reach.admits(session, agentId),
          manages: (agentId) => this.reach.manages(session, agentId),
        });
        if (view) socket.emit('exchange', view);
      } catch (err) {
        this.logger.warn(
          'exchange frame skipped: ' +
            (err instanceof Error ? err.message : String(err)),
        );
      }
    }
  }

  /**
   * One frame to every socket of the identity, each asked whether its person
   * still reaches the agent. Two people can share an identity (every Owner
   * chats as `admin`), and what one may see is their own account business.
   */
  private async send(
    clientId: string,
    agentId: string,
    activity: { kind: string; since: number } | null,
  ): Promise<void> {
    for (const socket of this.open.values()) {
      if (socket.data?.clientId !== clientId) continue;
      const session = socket.data?.session as IConsoleSession | undefined;
      try {
        if (!(await this.reach.admits(session, agentId))) continue;
      } catch (err) {
        this.logger.warn(
          'activity frame skipped: ' +
            (err instanceof Error ? err.message : String(err)),
        );
        continue;
      }
      socket.emit('activity', {
        agentId,
        kind: activity ? activity.kind : null,
        since: activity ? new Date(activity.since).toISOString() : null,
      });
    }
  }
}
