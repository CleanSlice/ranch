import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Observable, Subject, Subscription } from 'rxjs';
import { IChatGateway } from '#/chat/domain';
import { IBridleGateway } from '../domain/bridle.gateway';
import { activityOf, type IAgentActivity } from './activityKind';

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

  constructor(
    private readonly hub: IBridleGateway,
    private readonly chats: IChatGateway,
  ) {}

  get changes$(): Observable<IActivityChange> {
    return this.changes.asObservable();
  }

  onModuleInit(): void {
    this.subscriptions.push(
      this.hub.turnChanges$.subscribe((change) => {
        this.watchSilence();
        this.schedule(change.clientId, change.agentId);
      }),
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
    const out: IAgentActivity[] = [];
    for (const agentId of new Set([...turns.keys(), ...unseen.keys()])) {
      if (!reaches(agentId)) continue;
      const turn = turns.get(agentId) ?? null;
      const row = unseen.get(agentId) ?? null;
      const activity = activityOf({
        agentId,
        turn: turn ? { phase: turn.phase, since: turn.since } : null,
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
      unseen: row
        ? { lastRole: row.lastRole, lastMessageAt: row.lastMessageAt.getTime() }
        : null,
      now: Date.now(),
    });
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
