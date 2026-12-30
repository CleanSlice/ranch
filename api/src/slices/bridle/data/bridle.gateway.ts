import { Injectable, Logger, Optional } from '@nestjs/common';
import { AgentLimitService } from '#/agent/limit/domain';
import type { RUNTIME_CAPABILITIES } from '#/agent/agent/domain/runtimeCapabilities';
import { limitFallbackLine, visitorLimitLine } from '../domain/limitLine';
import { ConsoleReachService } from '../domain/consoleReach.service';
import {
  MESSENGER_ACCESS_ENDED,
  MESSENGER_CANNOT_ANSWER,
  readMessengerMessage,
  type MessengerAnswer,
} from '../domain/messengerMessage';
import { hubTurnPhase, type HubTurnPhases } from '../domain/turnPhase';
import { Observable, Subject } from 'rxjs';
import {
  IBridleGateway,
  ISyncAgentResult,
  IBridleAgentEvent,
  IHubTurn,
  IHubTurnChange,
  IHubExchange,
} from '../domain/bridle.gateway';
import type {
  IBridleHealthData,
  IBridleAgentHealthData,
  IBridleOutgoingEvent,
  IBridleSyncResponse,
  IBridleDebugEvent,
  IBridleClientData,
  BridlePart,
  IBridleAttachment,
  IActiveTurn,
  IBridleSendOptions,
  BridleSendResult,
  IBridleUserIdentity,
  IBridleMcpConnectedEvent,
  IBridleAgentLimitEvent,
} from '../domain/bridle.types';
import { randomUUID } from 'crypto';
import { OWNER_CLIENT_ID } from '../domain/chatIdentity';

interface IPendingSync {
  resolve: (value: ISyncAgentResult) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
  agentId: string;
}

const DEFAULT_SYNC_TIMEOUT_MS = 15_000;

/** The runtime's promise to take `channels_saved`, among the rest (RANCH-126). */
const MESSENGER_ACCESS: (typeof RUNTIME_CAPABILITIES)[number] =
  'messenger_access';

/** How much a reconnecting browser can catch up on — whichever runs out first. */
const REPLAY_MAX_EVENTS = 500;
const REPLAY_MAX_AGE_MS = 10 * 60_000;
/** A conversation nobody is connected to is forgotten after this long. */
const CHANNEL_IDLE_MS = REPLAY_MAX_AGE_MS;
/** How long a message id is remembered, so a resend is not delivered twice. */
const SEEN_TTL_MS = 10 * 60_000;
const SEEN_MAX = 200;
/**
 * How long a turn may stay silent before the hub stops calling it open. The
 * same 75 s after which the consoles declare a turn dead and tell the person
 * so (`THINKING_STALE_MS` in the app's bridle store): past it neither side
 * waits any longer, so a reset is no longer held back by it (CLEAN-136).
 */
const TURN_SILENCE_MS = 75_000;

interface IBufferedEvent {
  at: number;
  event: Record<string, unknown> & { seq: number };
}

interface IClientChannel {
  /** Every socket open on this conversation, by socket id. */
  sockets: Map<string, IBridleClientData>;
  /** Last number issued; strictly increasing for the conversation's life. */
  seq: number;
  buffer: IBufferedEvent[];
  /** clientMessageId → when it was accepted. */
  seen: Map<string, number>;
  idleTimer?: NodeJS.Timeout;
  /**
   * When a message was handed to the agent and nothing that ends a turn has
   * come back yet (a `message`, a `stream_end`, the terminal thinking event).
   * `typing` and thinking steps do not clear it: they say the agent is
   * working, which is the opposite of done.
   */
  awaitingSince: number | null;
  /** Streams that started and have not ended, by message id. */
  openStreams: Set<string>;
  /**
   * The agent has a step list open for this conversation (CLEAN-285). Kept
   * here and not read off `activeTurns`, which is forgotten the moment the
   * last socket leaves: a person who opens another agent must still be told
   * that this one is working, not merely that it has their message.
   */
  thinkingOpen: boolean;
  /** Hub clock of the last event the agent sent for this conversation. */
  lastAgentEventAt: number;
}

/**
 * Hub implementation — manages per-agent connections and per-agent browser
 * client connections. Routes messages between them scoped by agentId.
 */
@Injectable()
export class BridleGateway extends IBridleGateway {
  private readonly logger = new Logger(BridleGateway.name);

  /** Agent connections: agentId → owning socket + send function. Tracking the
   * owning socketId prevents the duplicate-connection race: during a restart
   * the OLD pod's socket can disconnect AFTER the new pod already registered
   * (blackholed TCP is only detected by the server's ping timeout), and an
   * agentId-keyed delete would wipe the NEW registration — leaving a healthy
   * runtime invisible ("Agent reconnecting…") until its next restart. */
  private agents = new Map<
    string,
    {
      socketId: string;
      send: (data: unknown) => void;
      connectedAt: number;
      /** What this runtime last said about its tool servers (CLEAN-245). */
      tools: 'connecting' | 'limited' | null;
      /**
       * The capabilities this runtime named, once its socket proved itself
       * with the agent's own token (RANCH-126). Null until then, and for
       * good on a socket admitted on the shared hub key alone.
       */
      capabilities: string[] | null;
    }
  >();

  /**
   * Browser clients keyed by `${clientId}\u0000${agentId}`. Keying by the pair
   * (not clientId alone) lets ONE user hold several concurrent conversations —
   * e.g. a multi-slot dashboard chatting with N agents.
   *
   * A conversation holds EVERY socket open on it, not one (CLEAN-102). An
   * identity is routinely open in several places at once — two tabs, the admin
   * panel beside the console, a colleague (every Owner/Admin shares
   * clientId='admin'), an HTTP sendAndAwait — and with a single slot the last
   * one to connect took every event while the others sat on a spinner for an
   * answer that was delivered somewhere else.
   *
   * It also outlives its sockets for a while: events are numbered and kept in
   * a bounded buffer so a browser that was mid-reconnect when the answer
   * landed can ask for what it missed instead of never seeing it.
   */
  private channels = new Map<string, IClientChannel>();

  /**
   * The limiter is optional so the hub can still be built bare (unit tests,
   * the reference package): without one, nothing is ever refused for a limit.
   * The hub hands itself to the limiter rather than the other way round, so
   * the limit slice never has to import this module.
   *
   * `reach` says whether the account behind a messenger chat still reaches
   * the agent (RANCH-126). Nest must provide it; only a hub built by hand
   * goes without, and then refuses the question that needs it.
   */
  constructor(
    @Optional() private readonly limiter?: AgentLimitService,
    private readonly reach?: ConsoleReachService,
  ) {
    super();
    limiter?.attachHub({
      inFlight: (agentId) => this.openTurns(agentId),
      broadcast: (agentId, state) => {
        const event: IBridleAgentLimitEvent = {
          type: 'agent_limit',
          agentId,
          ...state,
        };
        for (const client of this.sockets()) {
          if (client.agentId === agentId) client.send(event);
        }
      },
    });
  }

  agentLimitEvent(agentId: string): IBridleAgentLimitEvent | null {
    const state = this.limiter?.stateFor(agentId);
    return state?.limited ? { type: 'agent_limit', agentId, ...state } : null;
  }

  limitRemaining(
    agentId: string,
  ): { remaining: number; resetSec: number } | null {
    return this.limiter?.remainingFor(agentId) ?? null;
  }

  /** Conversations of this agent with a turn open right now. */
  private openTurns(agentId: string): number {
    const suffix = `\u0000${agentId}`;
    let open = 0;
    for (const key of this.channels.keys()) {
      if (!key.endsWith(suffix)) continue;
      if (this.isTurnOpen(agentId, key.slice(0, -suffix.length))) open++;
    }
    return open;
  }

  private clientKey(clientId: string, agentId: string): string {
    return `${clientId}\u0000${agentId}`;
  }

  private *sockets(): IterableIterator<IBridleClientData> {
    for (const channel of this.channels.values()) {
      yield* channel.sockets.values();
    }
  }

  private channelFor(clientId: string, agentId: string): IClientChannel {
    const key = this.clientKey(clientId, agentId);
    let channel = this.channels.get(key);
    if (!channel) {
      channel = {
        sockets: new Map(),
        // Seeded from the clock, not zero: after an API restart the new
        // numbers are still above any `lastSeq` a browser kept, so its
        // catch-up request returns the new buffer instead of skipping it.
        seq: Date.now(),
        buffer: [],
        seen: new Map(),
        awaitingSince: null,
        openStreams: new Set(),
        thinkingOpen: false,
        lastAgentEventAt: 0,
      };
      this.channels.set(key, channel);
    }
    return channel;
  }

  /**
   * Number an event, remember it, and hand it to every socket on the
   * conversation — minus the one that caused it, for `user_message`.
   */
  private route(
    channel: IClientChannel,
    data: Record<string, unknown>,
    exceptSocketId?: string,
  ): void {
    const now = Date.now();
    const event: IBufferedEvent['event'] = { ...data, seq: ++channel.seq };
    // A `stream` frame carries the whole text so far, so only the newest one
    // per message is worth replaying — keeping them all would fill the buffer
    // with every intermediate state of one long answer.
    if (data.type === 'stream' && typeof data.messageId === 'string') {
      channel.buffer = channel.buffer.filter(
        (b) =>
          !(b.event.type === 'stream' && b.event.messageId === data.messageId),
      );
    }
    channel.buffer.push({ at: now, event });
    while (
      channel.buffer.length > REPLAY_MAX_EVENTS ||
      (channel.buffer.length > 0 &&
        now - channel.buffer[0].at > REPLAY_MAX_AGE_MS)
    ) {
      channel.buffer.shift();
    }
    for (const socket of channel.sockets.values()) {
      if (socket.socketId !== exceptSocketId) socket.send(event);
    }
  }

  replaySince(clientId: string, agentId: string, lastSeq: number): unknown[] {
    const channel = this.channels.get(this.clientKey(clientId, agentId));
    if (!channel) return [];
    const cutoff = Date.now() - REPLAY_MAX_AGE_MS;
    return channel.buffer
      .filter((b) => b.at >= cutoff && b.event.seq > lastSeq)
      .map((b) => b.event);
  }

  currentSeq(clientId: string, agentId: string): number {
    return this.channels.get(this.clientKey(clientId, agentId))?.seq ?? 0;
  }

  /**
   * Turns in flight, keyed like `channels`. Written from the thinking events
   * the hub already relays, so the API can drop a step of its own into the
   * timeline a person is watching (CLEAN-74) instead of minting a turnId that
   * would close the runtime's own block in every console.
   */
  private activeTurns = new Map<string, IActiveTurn & { agentId: string }>();

  // ── What a turn is doing, for whoever is not on its socket (CLEAN-285) ──
  // A conversation's own sockets get every frame. A person's LIST of agents
  // needs far less and gets it from here: the coarse phase of each of their
  // turns, said once when it changes and never per frame.

  private readonly turnChanges = new Subject<IHubTurnChange>();
  /** The phase last said for a conversation, and since when it has a turn. */
  private saidTurns = new Map<
    string,
    { agentId: string; clientId: string; phase: HubTurnPhases; since: number }
  >();

  get turnChanges$(): Observable<IHubTurnChange> {
    return this.turnChanges.asObservable();
  }

  /**
   * Say the conversation's phase if it is not the one said last. Called
   * wherever one of the three facts behind it changes. A conversation of one
   * agent with another (`peer:`) belongs to nobody's list and is not said;
   * the hand-over's own record tells that story.
   */
  private noteTurn(agentId: string, clientId: string): void {
    if (clientId.startsWith('peer:')) return;
    const key = this.clientKey(clientId, agentId);
    const channel = this.channels.get(key);
    const phase = channel
      ? hubTurnPhase({
          awaiting: channel.awaitingSince !== null,
          thinking: channel.thinkingOpen,
          openStreams: channel.openStreams.size,
        })
      : null;
    const said = this.saidTurns.get(key);
    if ((said?.phase ?? null) === phase) return;
    if (phase === null) {
      this.saidTurns.delete(key);
      this.turnChanges.next({ agentId, clientId, phase: null, since: null });
      return;
    }
    const since = said?.since ?? channel?.awaitingSince ?? Date.now();
    this.saidTurns.set(key, { agentId, clientId, phase, since });
    this.turnChanges.next({ agentId, clientId, phase, since });
  }

  turnOf(agentId: string, clientId: string): IHubTurn | null {
    const said = this.saidTurns.get(this.clientKey(clientId, agentId));
    if (!said || !this.isTurnOpen(agentId, clientId)) return null;
    return { agentId, phase: said.phase, since: said.since };
  }

  openTurnsOf(clientId: string): IHubTurn[] {
    const turns: IHubTurn[] = [];
    for (const said of this.saidTurns.values()) {
      if (said.clientId !== clientId) continue;
      if (!this.isTurnOpen(said.agentId, clientId)) continue;
      turns.push({
        agentId: said.agentId,
        phase: said.phase,
        since: said.since,
      });
    }
    return turns;
  }

  hasOpenTurns(): boolean {
    return this.saidTurns.size > 0;
  }

  /**
   * A turn that went silent ends without a frame (the runtime died, or the
   * turn was cancelled: neither is ever announced). Whoever asks, on a timer
   * of their own, gets those turns closed here and said as ended.
   */
  expireSilentTurns(): { agentId: string; clientId: string }[] {
    const expired: { agentId: string; clientId: string }[] = [];
    for (const [key, said] of this.saidTurns) {
      if (this.isTurnOpen(said.agentId, said.clientId)) continue;
      this.saidTurns.delete(key);
      expired.push({ agentId: said.agentId, clientId: said.clientId });
      this.turnChanges.next({
        agentId: said.agentId,
        clientId: said.clientId,
        phase: null,
        since: null,
        silent: true,
      });
    }
    return expired;
  }

  // ── Questions between agents (RANCH-3) ──
  // Passed on and not kept: the delegation's row is the record, and the
  // activity feed holds what is open for as long as it shows it.

  private readonly exchangeChanges = new Subject<IHubExchange>();

  get exchangeChanges$(): Observable<IHubExchange> {
    return this.exchangeChanges.asObservable();
  }

  noteExchange(exchange: IHubExchange): void {
    this.exchangeChanges.next(exchange);
  }

  /**
   * Forget a conversation nobody is connected to, once it has been idle long
   * enough, but never in the middle of a turn (CLEAN-285). The person may
   * have left a long task running and opened another agent: the frames of
   * that turn are still what says "working" in their list, and the answer
   * is still what a reconnect is replayed. A turn cannot hold the
   * conversation for ever: one that goes silent stops being open after 75 s.
   */
  private forgetWhenIdle(
    key: string,
    channel: IClientChannel,
    agentId: string,
    clientId: string,
  ): void {
    channel.idleTimer = setTimeout(() => {
      if (channel.sockets.size > 0) return;
      if (this.isTurnOpen(agentId, clientId)) {
        this.forgetWhenIdle(key, channel, agentId, clientId);
        return;
      }
      this.channels.delete(key);
      this.noteTurn(agentId, clientId);
    }, CHANNEL_IDLE_MS);
    channel.idleTimer.unref?.();
  }

  /** Pending sync requests awaiting agent ack: requestId → pending */
  private pendingSyncs = new Map<string, IPendingSync>();

  /** Connect/disconnect events for AgentStatusService to reconcile DB status. */
  private readonly agentEvents = new Subject<IBridleAgentEvent>();

  registerAgent(
    agentId: string,
    socketId: string,
    send: (data: unknown) => void,
  ): void {
    // A new registration starts with nothing said about its tools: the
    // runtime reports right after it registers, and one that predates the
    // report never does.
    this.agents.set(agentId, {
      socketId,
      send,
      connectedAt: Date.now(),
      tools: null,
      capabilities: null,
    });
    this.logger.log(
      `Agent registered: agentId=${agentId} socket=${socketId} (total agents: ${this.agents.size})`,
    );
    this.broadcastAgentStatus(agentId, true);
    this.agentEvents.next({ type: 'connected', agentId });
  }

  unregisterAgent(agentId: string, socketId: string): void {
    const current = this.agents.get(agentId);
    if (!current) return;
    if (current.socketId !== socketId) {
      // A stale socket (usually the old pod's, detected late via ping
      // timeout) is disconnecting after a newer registration took over.
      // The live registration must survive.
      this.logger.log(
        `Ignoring stale disconnect for agentId=${agentId}: socket=${socketId} is not the current owner (${current.socketId})`,
      );
      return;
    }
    this.agents.delete(agentId);
    this.logger.warn(
      `Agent unregistered: agentId=${agentId} (total agents: ${this.agents.size})`,
    );
    // Cancel any pending sync requests for this agent — agent dropped before acking
    for (const [requestId, pending] of this.pendingSyncs) {
      if (pending.agentId !== agentId) continue;
      clearTimeout(pending.timer);
      this.pendingSyncs.delete(requestId);
      pending.reject(new Error('Agent disconnected before sync completed'));
    }
    this.broadcastAgentStatus(agentId, false);
    this.agentEvents.next({ type: 'disconnected', agentId });
  }

  isAgentSocket(agentId: string, socketId: string): boolean {
    return this.agents.get(agentId)?.socketId === socketId;
  }

  agentEvents$(): Observable<IBridleAgentEvent> {
    return this.agentEvents.asObservable();
  }

  /**
   * Push current agent connection state to every browser client scoped to
   * this agentId. Used so the chat header can show green (both chat and
   * agent connected) vs orange (one side down) without polling.
   */
  private broadcastAgentStatus(agentId: string, connected: boolean): void {
    const tools = this.agentTools(agentId);
    for (const client of this.sockets()) {
      if (client.agentId !== agentId) continue;
      client.send({ type: 'agent_status', agentId, connected, tools });
    }
  }

  setAgentTools(
    agentId: string,
    socketId: string,
    tools: 'connecting' | 'limited' | null,
  ): void {
    const current = this.agents.get(agentId);
    if (!current || current.socketId !== socketId) return;
    if (current.tools === tools) return;
    current.tools = tools;
    this.broadcastAgentStatus(agentId, true);
  }

  agentTools(agentId: string): 'connecting' | 'limited' | null {
    return this.agents.get(agentId)?.tools ?? null;
  }

  setAgentCapabilities(
    agentId: string,
    socketId: string,
    capabilities: string[],
  ): void {
    const current = this.agents.get(agentId);
    if (!current || current.socketId !== socketId) return;
    current.capabilities = capabilities;
  }

  async answerMessengerMessage(
    agentId: string,
    socketId: string,
    frame: unknown,
  ): Promise<MessengerAnswer | null> {
    const agent = this.agents.get(agentId);
    if (!agent || agent.socketId !== socketId || agent.capabilities === null) {
      return null;
    }
    try {
      const asked = readMessengerMessage(frame);
      if (!asked) {
        this.logger.warn(
          `Refused a messenger_message that is not shaped like one: agentId=${agentId}`,
        );
        return MESSENGER_CANNOT_ANSWER;
      }
      if (asked.by !== undefined) {
        if (!this.reach) return MESSENGER_CANNOT_ANSWER;
        if (!(await this.reach.admitsAccount(asked.by, agentId))) {
          return MESSENGER_ACCESS_ENDED;
        }
      }

      // From here it is a visitor's message, in the order `sendToAgent`
      // asks: the person's own day first, so one who used theirs does not
      // spend the agent's shared allowance, and counted only once admitted.
      const now = Date.now();
      const person = asked.open
        ? { channel: asked.channel, from: asked.from }
        : null;
      const own = person && this.limiter?.checkVisitor(agentId, person, now);
      if (own && !own.admitted) {
        return {
          admitted: false,
          line: visitorLimitLine(own.retryAfterMs),
          retryAfterMs: own.retryAfterMs,
          window: 'visitor',
        };
      }
      const decision = this.limiter?.check(agentId, 'visitor', now);
      if (decision && !decision.admitted) {
        return {
          admitted: false,
          line: limitFallbackLine(decision.retryAfterMs),
          retryAfterMs: decision.retryAfterMs,
          window: decision.window,
        };
      }
      if (person) this.limiter?.recordVisitor(agentId, person, now);
      return { admitted: true };
    } catch (e) {
      // The kind of the error and no more: its text can name the account
      // that was asked about.
      this.logger.warn(
        `A messenger_message could not be answered and was refused: agentId=${agentId} (${e instanceof Error ? e.name : typeof e})`,
      );
      return MESSENGER_CANNOT_ANSWER;
    }
  }

  notifyChannelsSaved(agentId: string): boolean {
    const agent = this.agents.get(agentId);
    if (!agent?.capabilities?.includes(MESSENGER_ACCESS)) {
      this.logger.debug(
        `channels_saved skipped: no runtime that takes it for agentId=${agentId}`,
      );
      return false;
    }
    agent.send({ type: 'channels_saved' });
    this.logger.log(`Pushed channels_saved to agent agentId=${agentId}`);
    return true;
  }

  isAgentConnected(agentId: string): boolean {
    return this.agents.has(agentId);
  }

  agentConnectedSince(agentId: string): number | null {
    return this.agents.get(agentId)?.connectedAt ?? null;
  }

  registerClient(
    clientId: string,
    agentId: string,
    socketId: string,
    send: (data: unknown) => void,
    isAdmin: boolean,
    prompt?: string,
    capabilities?: string[],
    user?: IBridleUserIdentity,
    origin?: string,
  ): void {
    const channel = this.channelFor(clientId, agentId);
    if (channel.idleTimer) {
      clearTimeout(channel.idleTimer);
      channel.idleTimer = undefined;
    }
    channel.sockets.set(socketId, {
      clientId,
      agentId,
      socketId,
      send,
      isAdmin,
      ...(prompt ? { prompt } : {}),
      ...(capabilities && capabilities.length ? { capabilities } : {}),
      // Per socket, not per conversation: two admins share `admin` but each
      // sits on their own socket, so the identity follows the sender.
      ...(user?.id ? { user } : {}),
      ...(origin ? { origin } : {}),
    });
    this.logger.log(
      `Browser client registered: ${clientId} agentId=${agentId} socket=${socketId} admin=${isAdmin}${capabilities?.length ? ` caps=[${capabilities.join(',')}]` : ''} (sockets on this conversation: ${channel.sockets.size})`,
    );
  }

  unregisterClient(clientId: string, agentId: string, socketId: string): void {
    const key = this.clientKey(clientId, agentId);
    const channel = this.channels.get(key);
    // Removing by socket id is what makes a stale/blackholed connection's late
    // disconnect harmless: it can only ever remove itself.
    if (!channel?.sockets.delete(socketId)) return;
    this.logger.log(
      `Browser client unregistered: ${clientId} agentId=${agentId} socket=${socketId} (sockets left: ${channel.sockets.size})`,
    );
    if (channel.sockets.size > 0) return;

    this.activeTurns.delete(key);
    this.noteTurn(agentId, clientId);
    // Keep the numbering and the buffer for a while — the usual reason for an
    // empty conversation is a page that is about to reconnect.
    this.forgetWhenIdle(key, channel, agentId, clientId);
  }

  sendToAgent(
    clientId: string,
    agentId: string,
    text: string,
    parts: BridlePart[],
    attachments?: IBridleAttachment[],
    options: IBridleSendOptions = {},
  ): BridleSendResult {
    const channel = this.channelFor(clientId, agentId);
    const now = Date.now();

    // A resend of something already handed over (the ack was lost, not the
    // message) must not make the agent answer twice.
    const { clientMessageId } = options;
    if (clientMessageId) {
      const acceptedAt = channel.seen.get(clientMessageId);
      if (acceptedAt !== undefined && now - acceptedAt < SEEN_TTL_MS) {
        return {
          status: 'accepted',
          messageId: clientMessageId,
          ts: acceptedAt,
          duplicate: true,
        };
      }
    }

    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      this.logger.warn(
        `Cannot send to agent — not connected (agentId=${agentId})`,
      );
      // A caller that asked for an acknowledgement is told the truth and shows
      // it under the person's own message. Everyone else (embed widget, older
      // bundles) keeps the sentence they have always rendered as a reply.
      if (!options.withAck) {
        this.sendToClient(clientId, agentId, {
          type: 'message',
          text: 'Agent is not connected. Please try again later.',
          parts: [
            {
              type: 'text',
              text: 'Agent is not connected. Please try again later.',
            },
          ],
          messageId: randomUUID(),
          ts: now,
        });
      }
      return { status: 'rejected', code: 'AGENT_OFFLINE' };
    }

    // The one place every relayed request passes, whichever way it arrived
    // (CLEAN-224). Asked here, after the two checks above, on purpose: a
    // repeat of an accepted message and a message to an offline agent are not
    // requests the agent takes, so neither uses up allowance.
    // A visitor without an account has a day of their own as well
    // (RANCH-55), asked first: one who used theirs is refused before the
    // agent's shared allowance is touched, so it is not spent for others.
    const source = options.source ?? 'visitor';
    const visitorAddress =
      source === 'visitor' ? (options.visitorAddress ?? null) : null;
    if (visitorAddress && this.limiter) {
      const own = this.limiter.checkVisitor(agentId, visitorAddress, now);
      if (!own.admitted) {
        if (!options.withAck && !options.silentRefusal) {
          const line = visitorLimitLine(own.retryAfterMs);
          this.sendToClient(clientId, agentId, {
            type: 'message',
            text: line,
            parts: [{ type: 'text', text: line }],
            messageId: randomUUID(),
            ts: now,
          });
        }
        return {
          status: 'rejected',
          code: 'RATE_LIMITED',
          retryAfterMs: own.retryAfterMs,
          window: 'visitor',
        };
      }
    }

    const decision = this.limiter?.check(agentId, source, now);
    if (decision && !decision.admitted) {
      // Same split as for an offline agent: a caller that renders the outcome
      // itself gets only the result; everyone else gets a sentence in the
      // conversation, which also ends their "agent is typing" state.
      if (!options.withAck && !options.silentRefusal) {
        const line = limitFallbackLine(decision.retryAfterMs);
        this.sendToClient(clientId, agentId, {
          type: 'message',
          text: line,
          parts: [{ type: 'text', text: line }],
          messageId: randomUUID(),
          ts: now,
        });
      }
      return {
        status: 'rejected',
        code: 'RATE_LIMITED',
        retryAfterMs: decision.retryAfterMs,
        window: decision.window,
      };
    }

    if (visitorAddress)
      this.limiter?.recordVisitor(agentId, visitorAddress, now);

    // The browser's own id travels end to end when it sent one, so the bubble
    // on screen, the message the agent gets and (once the runtime stores it)
    // the transcript entry are one and the same message.
    const messageId = clientMessageId ?? randomUUID();
    const client =
      (options.socketId && channel.sockets.get(options.socketId)) ||
      channel.sockets.values().next().value;
    // Who is sending. A caller that verified the sender itself says so (the
    // HTTP routes, `null` for nobody); only without that does the socket's
    // own identity stand in. The fallback socket above may belong to someone
    // else on a shared channel, which is fine for the prompt and never for
    // the person (CLEAN-232).
    const user = options.user !== undefined ? options.user : client?.user;
    agentSend({
      type: 'message',
      clientId,
      text,
      parts,
      ...(client?.prompt ? { prompt: client.prompt } : {}),
      ...(client?.capabilities?.length
        ? { capabilities: client.capabilities }
        : {}),
      ...(user ? { user } : {}),
      // Minted by whoever verified the sender (the socket handler, the HTTP
      // routes) and passed in with the message: `sendToAgent` is synchronous
      // and the token is per message, not per socket (CLEAN-232).
      ...(options.acting?.token ? { acting: options.acting } : {}),
      // A visitor whose share link the caller has just checked (RANCH-148).
      ...(options.admitted === true ? { admitted: true } : {}),
      // An administrator is sending (CLEAN-236). The runtime read this off
      // the client id while every Owner and Admin was `admin`.
      ...((options.admin ?? client?.isAdmin) === true ? { admin: true } : {}),
      // Another agent's question (CLEAN-236): the token the runtime carries
      // on this turn's tool calls, which is what tells it and the API that
      // a colleague is asking, not a visitor.
      ...(options.handover?.token ? { handover: options.handover } : {}),
      ...(client?.origin ? { origin: client.origin } : {}),
      // Metadata only: the runtime persists this array verbatim into its
      // session transcript. The url is this API's own route (useless to the
      // runtime) and readableByAgent is a UI concern — neither belongs in
      // every future replay.
      ...(attachments?.length
        ? {
            attachments: attachments.map((a) => ({
              id: a.id,
              name: a.name,
              mimeType: a.mimeType,
              size: a.size,
              kind: a.kind,
            })),
          }
        : {}),
      messageId,
    });
    // A turn is open from here until the agent says otherwise (isTurnOpen).
    channel.awaitingSince = now;
    this.noteTurn(agentId, clientId);

    if (clientMessageId) {
      channel.seen.set(clientMessageId, now);
      for (const [id, at] of channel.seen) {
        if (channel.seen.size <= SEEN_MAX && now - at < SEEN_TTL_MS) break;
        channel.seen.delete(id);
      }
    }

    // The other places this conversation is open get the question too —
    // otherwise they would show an answer to something nobody asked there.
    this.route(
      channel,
      {
        type: 'user_message',
        messageId,
        text: options.displayText ?? text,
        ...(attachments?.length
          ? {
              attachments: attachments.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
                size: a.size,
                kind: a.kind,
              })),
            }
          : {}),
        ts: now,
      },
      options.socketId,
    );

    return { status: 'accepted', messageId, ts: now };
  }

  sendToClient(clientId: string, agentId: string, data: unknown): void {
    const channel = this.channels.get(this.clientKey(clientId, agentId));
    if (channel) this.route(channel, data as Record<string, unknown>);
  }

  handleAgentEvent(agentId: string, data: IBridleOutgoingEvent): void {
    const clientId = data.clientId;
    if (!clientId) return;

    if (data.type === 'thinking') {
      this.trackTurn(agentId, clientId, data);
    }

    // No socket right now is not a reason to drop the event: `route` keeps it
    // for the reconnect. An identity the hub has never seen gets nothing.
    const channel = this.channels.get(this.clientKey(clientId, agentId));
    if (!channel) return;
    this.noteAgentEvent(channel, data);
    this.noteTurn(agentId, clientId);
    this.route(channel, { ...data });
  }

  /** Keep the conversation's turn state in step with what the agent sends. */
  private noteAgentEvent(
    channel: IClientChannel,
    data: IBridleOutgoingEvent,
  ): void {
    channel.lastAgentEventAt = Date.now();
    if (data.type === 'thinking') {
      channel.thinkingOpen =
        data.done !== true && typeof data.turnId === 'string';
    }
    if (data.type === 'stream') {
      if (typeof data.messageId === 'string') {
        channel.openStreams.add(data.messageId);
      }
      return;
    }
    if (data.type === 'stream_end') {
      if (typeof data.messageId === 'string') {
        channel.openStreams.delete(data.messageId);
      }
      channel.awaitingSince = null;
      return;
    }
    if (data.type === 'message') {
      channel.awaitingSince = null;
      return;
    }
    if (data.type === 'thinking' && data.done === true) {
      channel.awaitingSince = null;
    }
  }

  isTurnOpen(agentId: string, clientId: string): boolean {
    const key = this.clientKey(clientId, agentId);
    const channel = this.channels.get(key);
    if (!channel) return false;
    const open =
      channel.awaitingSince !== null ||
      channel.openStreams.size > 0 ||
      this.activeTurns.has(key);
    if (!open) return false;
    const lastSign = Math.max(
      channel.lastAgentEventAt,
      channel.awaitingSince ?? 0,
    );
    return Date.now() - lastSign < TURN_SILENCE_MS;
  }

  resetConversation(agentId: string, clientId: string): void {
    const key = this.clientKey(clientId, agentId);
    this.activeTurns.delete(key);
    this.clearAgentSession(agentId, clientId);

    const channel = this.channels.get(key);
    if (!channel) return;
    channel.awaitingSince = null;
    channel.openStreams.clear();
    channel.thinkingOpen = false;
    this.noteTurn(agentId, clientId);
    // Emptied BEFORE the frame is routed: a browser that reconnects with an
    // older `lastSeq` must be replayed the reset and nothing of the
    // conversation that was just closed.
    channel.buffer = [];
    this.route(channel, { type: 'conversation_reset', ts: Date.now() });
  }

  /** A step opens or refreshes the turn; the terminal `done` closes it. */
  private trackTurn(
    agentId: string,
    clientId: string,
    data: IBridleOutgoingEvent,
  ): void {
    const key = this.clientKey(clientId, agentId);
    if (data.done === true || typeof data.turnId !== 'string') {
      this.activeTurns.delete(key);
      return;
    }
    this.activeTurns.set(key, {
      agentId,
      clientId,
      turnId: data.turnId,
      ts: typeof data.ts === 'number' ? data.ts : Date.now(),
    });
  }

  isAdminChannel(clientId: string, agentId: string): boolean {
    if (clientId === OWNER_CLIENT_ID) return true;
    const channel = this.channels.get(this.clientKey(clientId, agentId));
    if (!channel) return false;
    for (const socket of channel.sockets.values()) {
      if (socket.isAdmin) return true;
    }
    return false;
  }

  findActiveTurn(
    agentId: string,
    clientId?: string | null,
  ): IActiveTurn | null {
    if (clientId) {
      const turn = this.activeTurns.get(this.clientKey(clientId, agentId));
      return turn
        ? { clientId: turn.clientId, turnId: turn.turnId, ts: turn.ts }
        : null;
    }
    // Nobody said whose turn it is. One running turn can only be that one;
    // with two, a guess would put one person's delegation in the other's
    // chat (CLEAN-236), so there is no answer.
    const running = [...this.activeTurns.values()].filter(
      (turn) => turn.agentId === agentId,
    );
    if (running.length !== 1) return null;
    const [only] = running;
    return { clientId: only.clientId, turnId: only.turnId, ts: only.ts };
  }

  setDebug(agentId: string, enabled: boolean): void {
    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      this.logger.debug(
        `setDebug skipped: agent not connected for agentId=${agentId}`,
      );
      return;
    }
    agentSend({ type: 'debug_set', enabled });
    this.logger.log(`Pushed debug_set=${enabled} to agent agentId=${agentId}`);
  }

  notifyBrowserStateImported(agentId: string, path: string): void {
    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      this.logger.debug(
        `browser_state skipped: agent not connected for agentId=${agentId}`,
      );
      return;
    }
    agentSend({ type: 'browser_state', path });
    this.logger.log(
      `Pushed browser_state path=${path} to agent agentId=${agentId}`,
    );
  }

  notifyMcpConnected(
    agentId: string,
    event: Omit<IBridleMcpConnectedEvent, 'type'>,
  ): void {
    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      this.logger.debug(
        `mcp_connected skipped: agent not connected for agentId=${agentId}`,
      );
      return;
    }
    const payload: IBridleMcpConnectedEvent = {
      type: 'mcp_connected',
      ...event,
    };
    agentSend(payload);
    this.logger.log(
      `Pushed mcp_connected server=${event.server} subject=${event.subject} to agent agentId=${agentId}`,
    );
  }

  /**
   * Tell the running agent to drop its local copy of a session (file +
   * in-memory cache). Without it the agent's own S3 watcher would re-upload
   * its still-intact local session file on the next local change.
   */
  private clearAgentSession(agentId: string, channel: string): void {
    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      this.logger.debug(
        `clearAgentSession skipped: agent not connected for agentId=${agentId}, channel=${channel}`,
      );
      return;
    }
    agentSend({ type: 'session_clear', channel });
    this.logger.log(
      `Pushed session_clear for channel=${channel} to agent agentId=${agentId}`,
    );
  }

  handleDebugEvent(agentId: string, data: IBridleDebugEvent): void {
    // Admin-only fan-out. We ignore data.clientId on purpose: the runtime
    // only knows the immediate sender, but multiple admins may be observing
    // the same agent and they all want to see prompt traces.
    let delivered = 0;
    for (const client of this.sockets()) {
      if (client.agentId !== agentId) continue;
      if (!client.isAdmin) continue;
      client.send(data);
      delivered++;
    }
    if (delivered === 0) {
      this.logger.debug(
        `Debug event dropped: no admin clients for agentId=${agentId}`,
      );
    }
  }

  health(): IBridleHealthData {
    return {
      ok: true,
      agentConnected: this.agents.size > 0,
    };
  }

  agentHealth(agentId: string): IBridleAgentHealthData {
    let clientCount = 0;
    for (const client of this.sockets()) {
      if (client.agentId === agentId) clientCount++;
    }
    return {
      ok: true,
      agentConnected: this.agents.has(agentId),
      browserClients: clientCount,
      agentId,
    };
  }

  syncAgent(
    agentId: string,
    timeoutMs: number = DEFAULT_SYNC_TIMEOUT_MS,
  ): Promise<ISyncAgentResult> {
    const agentSend = this.agents.get(agentId)?.send;
    if (!agentSend) {
      return Promise.resolve({ agentOnline: false, pushed: 0 });
    }

    const requestId = randomUUID();
    return new Promise<ISyncAgentResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSyncs.delete(requestId);
        reject(
          new Error(`Sync timed out after ${timeoutMs}ms (agentId=${agentId})`),
        );
      }, timeoutMs);

      this.pendingSyncs.set(requestId, { resolve, reject, timer, agentId });
      agentSend({ type: 'sync', requestId });
    });
  }

  handleSyncResponse(agentId: string, data: IBridleSyncResponse): void {
    const pending = this.pendingSyncs.get(data.requestId);
    if (!pending) {
      this.logger.warn(
        `Got sync_done for unknown requestId=${data.requestId} agentId=${agentId}`,
      );
      return;
    }
    clearTimeout(pending.timer);
    this.pendingSyncs.delete(data.requestId);
    if (data.error) {
      pending.reject(new Error(data.error));
    } else {
      pending.resolve({ agentOnline: true, pushed: data.pushed ?? 0 });
    }
  }

  listAgents(): Array<{ agentId: string; clients: number }> {
    const result: Array<{ agentId: string; clients: number }> = [];
    for (const agentId of this.agents.keys()) {
      let clients = 0;
      for (const c of this.sockets()) {
        if (c.agentId === agentId) clients++;
      }
      result.push({ agentId, clients });
    }
    return result;
  }
}
