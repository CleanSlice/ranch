import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Observable, Subject, Subscription } from 'rxjs';
import { IChatGateway } from '#/chat/domain';
import { IBridleGateway, type IHubExchange } from '../domain/bridle.gateway';
import { activityOf, type IAgentActivity } from './activityKind';
import {
  exchangeViewOf,
  type ExchangeViewStatuses,
  type IExchangeView,
  type IExchangeViewer,
} from './exchangeView';

/** A question between agents as it stands now, or as it just ended. */
export type IExchangeChange = Omit<IHubExchange, 'status'> & {
  status: ExchangeViewStatuses;
};

/**
 * How long a question is believed open when whoever asked did not say how
 * long it can last. Longer than any answer timeout the product offers, so a
 * real question is never dropped early; short enough that one nobody ever
 * closed does not light a line for the rest of the day.
 */
const EXCHANGE_LASTS_MS = 5 * 60_000;

/** One change of one agent state for one chat identity. `activity: null` clears it. */
export interface IActivityChange {
  clientId: string;
  agentId: string;
  activity: IAgentActivity | null;
}

/**
 * How often open turns are checked for silence. A turn that dies sends no
 * frame, so somebody has to look; the limit itself is 75 s, and a check
 * every 5 s means a dead turn is said within 80 s at the latest. It runs
 * only while a turn is open: an idle installation has no timer at all.
 */
const SILENCE_CHECK_MS = 5_000;

/**
 * The shortest time between two frames about one agent for one person. An
 * agent that alternates quickly between steps and text would otherwise send
 * a frame on every flip. Half a second is below what a person can tell apart
 * on a list row and far inside the five seconds the list is allowed.
 */
export const COALESCE_MS = 500;

/**
 * The state of every agent for one person (CLEAN-285): a snapshot on demand
 * and a stream of changes. It composes what the hub and the conversation
 * index already know and stores nothing itself; see `activityKind.ts`.
 *
 * Cost follows what is happening, not how many agents exist: nothing is
 * asked of an idle agent, a frame is sent when a state changes and never per
 * frame of a stream, and the only timer runs while a turn is open.
 */
@Injectable()
export class ActivityService implements OnModuleInit, OnModuleDestroy {
  private readonly changes = new Subject<IActivityChange>();
  private subscriptions: Subscription[] = [];
  private silenceTimer: NodeJS.Timeout | null = null;
  /** Changes waiting out the coalescing window, by client and agent. */
  private waiting = new Map<string, NodeJS.Timeout>();
  private readonly exchanges = new Subject<IExchangeChange>();
  /**
   * Questions between agents that are open right now, by id (RANCH-3). In
   * memory on purpose: a restart forgets them, and a line that goes dark a
   * little early is the cheaper mistake than one lit for ever by a row
   * nobody finished.
   */
  private open = new Map<string, { exchange: IHubExchange; until: number }>();

  constructor(
    private readonly hub: IBridleGateway,
    private readonly chats: IChatGateway,
  ) {}

  get changes$(): Observable<IActivityChange> {
    return this.changes.asObservable();
  }

  /** Every question between agents: once when asked, once when it ends. */
  get exchanges$(): Observable<IExchangeChange> {
    return this.exchanges.asObservable();
  }

  onModuleInit(): void {
    this.subscriptions.push(
      this.hub.turnChanges$.subscribe((change) => {
        this.watchSilence();
        // A question never outlives the turn it was asked in.
        if (change.phase === null) {
          this.closeExchangesOf(change.clientId, change.agentId);
        }
        this.schedule(change.clientId, change.agentId);
      }),
      this.hub.exchangeChanges$.subscribe((exchange) =>
        this.noteExchange(exchange),
      ),
      this.chats.chatChanges$.subscribe((change) =>
        this.schedule(change.externalUserId, change.agentId),
      ),
    );
  }

  onModuleDestroy(): void {
    for (const subscription of this.subscriptions) subscription.unsubscribe();
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    for (const timer of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
  }

  /**
   * Everything there is to report to one chat identity, across the agents it
   * may see. Agents with nothing to report are not listed: an idle fleet
   * answers with an empty list.
   */
  async snapshot(
    clientId: string,
    reaches: (agentId: string) => boolean,
  ): Promise<IAgentActivity[]> {
    const now = Date.now();
    const turns = new Map(
      this.hub.openTurnsOf(clientId).map((turn) => [turn.agentId, turn]),
    );
    const unseen = new Map(
      (await this.chats.unseenFor(clientId)).map((row) => [row.agentId, row]),
    );
    const asking = new Set(
      this.openExchanges()
        .filter((exchange) => exchange.clientId === clientId)
        .map((exchange) => exchange.from),
    );
    const out: IAgentActivity[] = [];
    for (const agentId of new Set([...turns.keys(), ...unseen.keys()])) {
      if (!reaches(agentId)) continue;
      const turn = turns.get(agentId) ?? null;
      const row = unseen.get(agentId) ?? null;
      const activity = activityOf({
        agentId,
        turn: turn ? { phase: turn.phase, since: turn.since } : null,
        asking: asking.has(agentId),
        unseen: row
          ? {
              lastRole: row.lastRole,
              lastMessageAt: row.lastMessageAt.getTime(),
            }
          : null,
        now,
      });
      if (activity) out.push(activity);
    }
    return out;
  }

  /** The state of one agent for one identity, right now. */
  async one(clientId: string, agentId: string): Promise<IAgentActivity | null> {
    const turn = this.hub.turnOf(agentId, clientId);
    const [row] = await this.chats.unseenFor(clientId, [agentId]);
    return activityOf({
      agentId,
      turn: turn ? { phase: turn.phase, since: turn.since } : null,
      asking: this.openExchanges().some(
        (exchange) =>
          exchange.clientId === clientId && exchange.from === agentId,
      ),
      unseen: row
        ? { lastRole: row.lastRole, lastMessageAt: row.lastMessageAt.getTime() }
        : null,
      now: Date.now(),
    });
  }

  /** The questions open now. One past its longest life is dropped here. */
  openExchanges(): IHubExchange[] {
    const now = Date.now();
    const out: IHubExchange[] = [];
    for (const [id, held] of this.open) {
      if (held.until <= now) this.open.delete(id);
      else out.push(held.exchange);
    }
    return out;
  }

  /** The open questions one viewer may see, each as far as they may see it. */
  async exchangesFor(viewer: IExchangeViewer): Promise<IExchangeView[]> {
    const out: IExchangeView[] = [];
    for (const exchange of this.openExchanges()) {
      const view = await exchangeViewOf(exchange, viewer);
      if (view) out.push(view);
    }
    return out;
  }

  private noteExchange(exchange: IHubExchange): void {
    if (exchange.status === 'open') {
      this.open.set(exchange.id, {
        exchange,
        until: Date.now() + (exchange.lastsMs ?? EXCHANGE_LASTS_MS),
      });
    } else if (!this.open.delete(exchange.id)) {
      // Already closed with its turn: said once, not twice.
      return;
    }
    this.exchanges.next(exchange);
    // The asking agent reads `asking` while it is open, and stops when not.
    if (exchange.clientId !== null) {
      this.schedule(exchange.clientId, exchange.from);
    }
  }

  /** The turn is over: whatever it had asked is no longer shown as open. */
  private closeExchangesOf(clientId: string, agentId: string): void {
    for (const [id, held] of this.open) {
      const { exchange } = held;
      if (exchange.clientId !== clientId || exchange.from !== agentId) continue;
      this.open.delete(id);
      this.exchanges.next({ ...exchange, status: 'closed' });
    }
  }

  /** Say the state of this agent for this identity once the window closes. */
  private schedule(clientId: string, agentId: string): void {
    const key = JSON.stringify([clientId, agentId]);
    if (this.waiting.has(key)) return;
    const timer = setTimeout(() => {
      this.waiting.delete(key);
      void this.one(clientId, agentId)
        .then((activity) => this.changes.next({ clientId, agentId, activity }))
        .catch(() => undefined);
    }, COALESCE_MS);
    timer.unref?.();
    this.waiting.set(key, timer);
  }

  /** Run the silence check while, and only while, a turn is open. */
  private watchSilence(): void {
    if (this.silenceTimer || !this.hub.hasOpenTurns()) return;
    this.silenceTimer = setInterval(() => {
      // Each turn closed here comes back through `turnChanges$`.
      this.hub.expireSilentTurns();
      if (!this.hub.hasOpenTurns() && this.silenceTimer) {
        clearInterval(this.silenceTimer);
        this.silenceTimer = null;
      }
    }, SILENCE_CHECK_MS);
    this.silenceTimer.unref?.();
  }
}
