import type { Observable } from 'rxjs';
import type { HubTurnPhases } from './turnPhase';

/** One conversation's turn, as the activity feed needs it (CLEAN-285). */
export interface IHubTurn {
  agentId: string;
  phase: HubTurnPhases;
  /** Hub clock (ms) of the moment the turn began. */
  since: number;
}

export interface IHubTurnChange {
  agentId: string;
  clientId: string;
  phase: HubTurnPhases | null;
  since: number | null;
  /** The turn ended by silence, not by the agent. */
  silent?: boolean;
}

/** How a question from one agent to another stands (RANCH-3). */
export type HubExchangeStatuses = 'open' | 'answered' | 'refused' | 'failed';

/**
 * One question from an agent to another, as the activity feed needs it
 * (RANCH-3): who asked whom, in whose conversation, and how it stands.
 * Nothing of the task, the reason or the answer is here, so nothing of them
 * can reach a list of agents.
 */
export interface IHubExchange {
  /** The delegation's id. */
  id: string;
  /** The asking agent. */
  from: string;
  /** The asked agent; null when it is not an agent of this installation. */
  to: string | null;
  /** The conversation it was asked in; null when the hub could not tell. */
  clientId: string | null;
  /** The person the turn is for is served by the asked agent without reaching it. */
  masked: boolean;
  status: HubExchangeStatuses;
  /** With `open`: the longest the question can stay open (ms). */
  lastsMs?: number;
}
import type {
  IBridleHealthData,
  IBridleAgentHealthData,
  IBridleOutgoingEvent,
  IBridleSyncResponse,
  IBridleDebugEvent,
  BridlePart,
  IBridleAttachment,
  IActiveTurn,
  IBridleSendOptions,
  BridleSendResult,
  IBridleUserIdentity,
  IBridleMcpConnectedEvent,
  IBridleAgentLimitEvent,
} from './bridle.types';
import type { MessengerAnswer } from './messengerMessage';

export interface ISyncAgentResult {
  agentOnline: boolean;
  pushed: number;
}

export interface IBridleAgentEvent {
  type: 'connected' | 'disconnected';
  agentId: string;
}

/**
 * Hub gateway — manages per-agent connections from agents and browser clients.
 * Routes messages between them, scoped by agentId.
 */
export abstract class IBridleGateway {
  /** Send a message from a browser client to the agent for a specific agent.
   * `attachments` are the stored-file references behind any image/file parts —
   * the runtime persists them into its session transcript so replays can
   * re-link the files (only metadata crosses the wire, never bytes). */
  abstract sendToAgent(
    clientId: string,
    agentId: string,
    text: string,
    parts: BridlePart[],
    attachments?: IBridleAttachment[],
    options?: IBridleSendOptions,
  ): BridleSendResult;
  /**
   * What a chat that connects now must be told about the agent's request
   * limits (CLEAN-224): the `agent_limit` event when an hour or day window is
   * full, null otherwise.
   */
  abstract agentLimitEvent(agentId: string): IBridleAgentLimitEvent | null;
  /**
   * Room left in the agent's tightest limit window, for a caller that paces
   * itself. Null when the agent has no limits.
   */
  abstract limitRemaining(
    agentId: string,
  ): { remaining: number; resetSec: number } | null;
  /** Send an event to every socket open on this conversation (clientId +
   * agentId), numbered and kept for replay like the agent's own events. */
  abstract sendToClient(clientId: string, agentId: string, data: unknown): void;
  // There is no send to every conversation of an agent, on purpose
  // (RANCH-79): the one there was carried a proposal's outcome to share
  // visitors. An event about a conversation is addressed to it.
  /**
   * Events routed to this conversation after `lastSeq`, oldest first — what a
   * browser missed while it was reconnecting. Empty when nothing is buffered
   * or the conversation is unknown.
   */
  abstract replaySince(
    clientId: string,
    agentId: string,
    lastSeq: number,
  ): unknown[];
  /** Last sequence number issued for this conversation; 0 when unknown. */
  abstract currentSeq(clientId: string, agentId: string): number;
  /** Register a browser socket on a conversation. Several sockets may share
   * one clientId+agentId — they all receive its events; `socketId` tells them
   * apart so each one can only ever unregister itself. */
  abstract registerClient(
    clientId: string,
    agentId: string,
    socketId: string,
    send: (data: unknown) => void,
    isAdmin: boolean,
    /** Integrator context from the embed's `data-prompt`; forwarded to the
     * agent on every message in this session. */
    prompt?: string,
    /** Handshake-advertised render capabilities; forwarded to the agent on
     * every message so runtimes can gate `thinking`/`ui` emission. */
    capabilities?: string[],
    /** The console login behind this socket (JWT `sub` + email); forwarded
     * on every message it sends so a runtime can keep per-person state
     * (CLEAN-80). Absent for share visitors and anonymous embeds. */
    user?: IBridleUserIdentity,
    /** Browser origin from the handshake, forwarded on every message this
     * socket sends so a runtime can link back to the page (CLEAN-120). */
    origin?: string,
  ): void;
  /** Unregister one browser socket. The conversation's other sockets are
   * untouched; its numbering and replay buffer outlive the last one for a
   * while so a reconnect can catch up. */
  abstract unregisterClient(
    clientId: string,
    agentId: string,
    socketId: string,
  ): void;
  /** Register an agent connection for a specific agent. `socketId` marks the
   * owning socket so a stale connection's late disconnect can't wipe a newer
   * registration for the same agentId. */
  abstract registerAgent(
    agentId: string,
    socketId: string,
    send: (data: unknown) => void,
  ): void;
  /** Unregister an agent connection — no-op unless `socketId` still owns the
   * current registration. */
  abstract unregisterAgent(agentId: string, socketId: string): void;
  /** Whether this exact socket owns the current registration for agentId. */
  abstract isAgentSocket(agentId: string, socketId: string): boolean;
  /** Handle an event from the agent — route to the target browser client for that agent */
  abstract handleAgentEvent(agentId: string, data: IBridleOutgoingEvent): void;
  /**
   * Handle a debug snapshot from the agent — fan out to admin clients of this
   * agent only. Non-admin clients never see this event.
   */
  abstract handleDebugEvent(agentId: string, data: IBridleDebugEvent): void;
  /** Health status (all agents) */
  abstract health(): IBridleHealthData;
  /** Health status for a specific agent */
  abstract agentHealth(agentId: string): IBridleAgentHealthData;
  /**
   * The one word on the agent's tool servers that every client of the agent
   * may read (CLEAN-245), re-broadcast as `agent_status` when it changes.
   * Ignored unless `socketId` owns the current registration.
   */
  abstract setAgentTools(
    agentId: string,
    socketId: string,
    tools: 'connecting' | 'limited' | null,
  ): void;
  /** That word, or null: nothing said, or no runtime on the hub. */
  abstract agentTools(agentId: string): 'connecting' | 'limited' | null;
  /**
   * This socket proved itself with the agent's own token, and these are the
   * capabilities its runtime named, the known ones (RANCH-126). Ignored
   * unless `socketId` owns the current registration. A socket admitted on
   * the shared hub key alone is never noted here, so the two methods below
   * answer it nothing and send it nothing.
   */
  abstract setAgentCapabilities(
    agentId: string,
    socketId: string,
    capabilities: string[],
  ): void;
  /**
   * May the agent answer this message from a messenger (RANCH-126)? The
   * runtime's `messenger_message`, asked before the model is. In this order:
   * with an account named, whether it is active and reaches the agent, the
   * rule a console message of that person is put to; for a chat the agent
   * answers only because it answers everyone, the day's allowance of one
   * visitor, for the person who wrote; then the agent's limits, and the
   * count, as for a visitor's message. Only an admitted message costs that
   * person's day. A frame that is not the contract's, and any failure while
   * answering, is refused: an outage is not free use.
   *
   * Null is no answer at all: for a socket that is not the agent's current
   * one, or that did not prove itself with the agent's own token. The agent
   * is always the socket's, never the frame's.
   */
  abstract answerMessengerMessage(
    agentId: string,
    socketId: string,
    frame: unknown,
  ): Promise<MessengerAnswer | null>;
  /**
   * Tell a running agent that its channels were saved (RANCH-126), once the
   * file is in storage: it reads its channel folder again, so a replaced
   * token or a removed bot is taken without a restart, and its own copy no
   * longer goes back over the save. Sent only to a runtime that named
   * `messenger_access` on a socket that proved itself with the agent's own
   * token. Says whether it was sent.
   */
  abstract notifyChannelsSaved(agentId: string): boolean;
  /** Whether an agent runtime is currently registered for this agentId. */
  abstract isAgentConnected(agentId: string): boolean;
  /**
   * When the currently registered runtime for agentId joined the hub (epoch
   * ms), or null when none is. "Connected" alone cannot tell the instance a
   * restart is replacing from the one it is bringing up — for several seconds
   * after a restart begins the OLD runtime is still the one on the hub
   * (CLEAN-106).
   */
  abstract agentConnectedSince(agentId: string): number | null;
  /**
   * Observable stream of agent connect/disconnect events. Consumed by
   * AgentStatusService to flip the DB status the moment a runtime registers
   * (faster + more reliable than the K8s readiness probe — runtime connects
   * to bridle inside `runtime.start()`, before Bun.serve binds port 3000).
   */
  abstract agentEvents$(): Observable<IBridleAgentEvent>;
  /** List all connected agents with their client counts */
  abstract listAgents(): Array<{ agentId: string; clients: number }>;
  /**
   * Ask the agent for agentId to push its local .agent/ directory to S3 and
   * resolve when the agent acks. Resolves with `agentOnline=false` immediately
   * if no agent is connected for agentId.
   */
  abstract syncAgent(
    agentId: string,
    timeoutMs?: number,
  ): Promise<ISyncAgentResult>;
  /** Resolve a pending syncAgent() Promise by requestId. */
  abstract handleSyncResponse(agentId: string, data: IBridleSyncResponse): void;
  /**
   * Push a debug-enable/disable command to the running agent. Silently
   * skipped if the agent for agentId isn't currently connected — the new
   * value will be re-sent on the next agent register handshake.
   */
  abstract setDebug(agentId: string, enabled: boolean): void;
  /**
   * Wake a running agent right after an MCP server's OAuth "Connect" flow
   * completes (CLEAN-75), so it brings up that MCP immediately instead of only
   * on the next boot. Silently skipped if the agent isn't currently connected —
   * the token is already persisted as a secret, so a fresh boot picks it up.
   */
  /**
   * Tell a running agent that browser state was written for it into its
   * storage (CLEAN-243): the Ranch Cookies extension's import. The runtime
   * restores its storage only at boot, so without this the agent signs in
   * with nothing — or with a stale copy it would then push back over the
   * import. It pulls the folder again. Silently skipped when the agent is
   * not connected: the next boot restores the file anyway.
   */
  abstract notifyBrowserStateImported(agentId: string, path: string): void;
  abstract notifyMcpConnected(
    agentId: string,
    event: Omit<IBridleMcpConnectedEvent, 'type'>,
  ): void;
  /**
   * The turn this agent is in the middle of, for the client that is watching
   * it — or null when nothing is known. Lets API-side code (CLEAN-74) add a
   * step to a timeline the runtime opened, instead of inventing a turn of its
   * own: a step under an unknown turnId would close the runtime's block in
   * every console that renders thinking.
   *
   * Derived purely from the thinking events already passing through the hub,
   * so it costs nothing and stays correct without the runtime knowing.
   *
   * `clientId` is the conversation the tool call says it belongs to
   * (CLEAN-236): the answer is then that client's running turn with this
   * agent, or null. Without it the hub can only tell when the agent has
   * exactly one turn running. With two it answers null: the most recent one
   * used to win, which showed one person the task and the answer of another
   * person's delegation.
   */
  abstract findActiveTurn(
    agentId: string,
    clientId?: string | null,
  ): IActiveTurn | null;
  /**
   * Whether an administrator is on this conversation (CLEAN-236): the
   * Owner's own, or one with a socket whose token carried the role. What a
   * frame pushed to it may show, where that used to be read off the id.
   */
  abstract isAdminChannel(clientId: string, agentId: string): boolean;
  /**
   * Whether the agent is in the middle of a turn for this conversation: a
   * message was handed over and nothing that ends a turn came back, a stream
   * is open, or a thinking turn is open — and there was a sign of life within
   * the last 75 s. False for a conversation the hub has never seen. A reset
   * is refused while this holds, so an answer to the conversation being
   * closed cannot land in the new one (CLEAN-136).
   */
  abstract isTurnOpen(agentId: string, clientId: string): boolean;
  /**
   * The coarse phase of every conversation's turn, said once when it changes
   * and never per frame (CLEAN-285): what a person's list of agents is fed
   * from. `phase: null` ends a turn; `silent` marks one that ended because
   * nothing was heard for 75 s, not because the agent finished it.
   */
  abstract get turnChanges$(): Observable<IHubTurnChange>;
  /** The open turn of one conversation, or null. */
  abstract turnOf(agentId: string, clientId: string): IHubTurn | null;
  /** Every open turn of one chat identity, across agents. */
  abstract openTurnsOf(clientId: string): IHubTurn[];
  /** Whether any turn is being followed: what a silence check runs for. */
  abstract hasOpenTurns(): boolean;
  /**
   * Close the turns that went silent and say so on `turnChanges$`. The hub
   * has no timer of its own for this; whoever needs it calls on theirs.
   */
  abstract expireSilentTurns(): { agentId: string; clientId: string }[];
  /**
   * "An agent asked another", and later how it ended (RANCH-3). The hub only
   * passes it on: the delegation's own record stays the truth, and whoever
   * shows it keeps what is open.
   */
  abstract noteExchange(exchange: IHubExchange): void;
  /** Every question between agents, once when asked and once when it ends. */
  abstract get exchangeChanges$(): Observable<IHubExchange>;
  /**
   * "This conversation was reset." Called after its transcript was archived
   * or deleted: the running agent is told to drop its own copy
   * (`session_clear` — otherwise its S3 watcher re-uploads the file and the
   * history comes back), the replay buffer and the turn state are dropped,
   * and one numbered `conversation_reset` frame goes to every socket on the
   * conversation, so other tabs, devices and the other console empty with it.
   * Sockets and the sequence survive. Safe for a conversation nobody is
   * connected to; the agent part is skipped when no agent is connected.
   */
  abstract resetConversation(agentId: string, clientId: string): void;
}
