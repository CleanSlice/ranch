import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subscription } from 'rxjs';
import {
  AgentJobFailures,
  AgentStatusChanges,
  IAgentGateway,
  IAgentStatusChange,
  AgentToolStateService,
  IToolAlert,
} from '#/agent/agent/domain';
import { IApiKeyData } from '#/user/apiKey/domain/apiKey.types';
import { IAgentEventGateway } from './agentEvent.gateway';
import {
  AgentEventOutcomeTypes,
  ExternalEventStatusTypes,
  FLOOD_LIMIT_PER_MINUTE,
  FLOOD_WINDOW_MS,
  IAgentEventData,
  IAgentIncidentView,
  IEventListFilter,
  IIncidentListFilter,
  IIncidentRange,
  IIncidentRangeQuery,
  IPage,
  RANCH_SENDER_NAME,
  AgentTroubleStatusTypes,
} from './agentEvent.types';
import { AgentIncidentService } from './agentIncident.service';
import { AgentNotificationWorker } from './agentNotification.worker';
import { decideDisposition } from './outcome';

export interface IExternalEventInput {
  agentId: string;
  status: ExternalEventStatusTypes;
  datetime?: string;
  reason?: string;
  source?: string;
  eventId?: string;
}

export interface IAcceptedEvent {
  event: IAgentEventData;
  duplicate: boolean;
}

// An install has a handful of sender keys; past this many the map is swept
// for ones that went quiet.
const SLOT_KEYS_BEFORE_PRUNE = 100;

/** 429 with the delay a sender should wait before trying again. */
export class TooManyEventsException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: `Too many events from this key — at most ${FLOOD_LIMIT_PER_MINUTE} a minute`,
        error: 'Too Many Requests',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Takes an event in — from an outside sender, or from Ranch's own watch —
 * decides once what it does, and stores it. An event informs: nothing here
 * writes an agent's status. That stays with AgentStatusService, which knows
 * about restarts, stale pods and grace windows an outside sender does not.
 */
@Injectable()
export class AgentEventService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentEventService.name);
  private statusSub: Subscription | null = null;
  private toolSub: Subscription | null = null;
  private jobSub: Subscription | null = null;
  // When each key's recent requests arrived, oldest first (takeSlot).
  private readonly slots = new Map<string, number[]>();

  constructor(
    private readonly gateway: IAgentEventGateway,
    private readonly incidents: AgentIncidentService,
    private readonly agents: IAgentGateway,
    private readonly statusChanges: AgentStatusChanges,
    private readonly worker: AgentNotificationWorker,
    private readonly toolState: AgentToolStateService,
    private readonly jobFailures: AgentJobFailures,
  ) {}

  onModuleInit(): void {
    // An agent that has been without some of its tools for too long, or has
    // them back (CLEAN-245). Same care as below: one alert, never the
    // subscription.
    this.toolSub = this.toolState.alerts$().subscribe((alert) => {
      void this.onToolAlert(alert).catch((err) =>
        this.logger.warn(
          `Could not record tool alert of agent ${alert.agentId}: ${(err as Error).message}`,
        ),
      );
    });
    // A scheduled job that did not run (RANCH-105). Same care.
    this.jobSub = this.jobFailures.failures$().subscribe((failure) => {
      void this.recordRanchTrouble(failure.agentId, 'job_failed', {
        reason: failure.reason,
        at: failure.at,
        ranchStatus: null,
      }).catch((err) =>
        this.logger.warn(
          `Could not record a missed job of agent ${failure.agentId}: ${(err as Error).message}`,
        ),
      );
    });
    this.statusSub = this.statusChanges.changes$().subscribe((change) => {
      // An error here must cost this one change, never the subscription:
      // a rejected handler inside `subscribe` would otherwise end it for
      // every later transition.
      void this.onStatusChange(change).catch((err) =>
        this.logger.warn(
          `Could not record status change of agent ${change.agentId}: ${(err as Error).message}`,
        ),
      );
    });
  }

  onModuleDestroy(): void {
    this.toolSub?.unsubscribe();
    this.jobSub?.unsubscribe();
    this.statusSub?.unsubscribe();
  }

  async acceptExternal(
    apiKey: IApiKeyData,
    input: IExternalEventInput,
  ): Promise<IAcceptedEvent> {
    const receivedAt = new Date();

    // Two gates, because each covers what the other cannot.
    //
    // The first is in this process and synchronous: the slot is taken before
    // anything is awaited, so a burst of parallel requests cannot all read
    // "59 so far" and all pass — which is exactly what a count followed by an
    // insert allows. It bounds one replica at the limit, whatever the
    // concurrency.
    const wait = this.takeSlot(apiKey.id, receivedAt.getTime());
    if (wait !== null) throw new TooManyEventsException(wait);

    // The second is counted in the database: a per-process counter alone
    // would allow the limit once per API replica and forget it on every
    // deploy. It is not atomic across replicas — two of them can both pass at
    // 59 — so the worst case is the limit times the replica count, and the
    // usual case is the limit.
    const windowStart = new Date(receivedAt.getTime() - FLOOD_WINDOW_MS);
    const recent = await this.gateway.countEventsByKeySince(
      apiKey.id,
      windowStart,
    );
    if (recent >= FLOOD_LIMIT_PER_MINUTE) {
      const oldest = await this.gateway.oldestEventAtByKeySince(
        apiKey.id,
        windowStart,
      );
      const freesAt = (oldest ?? receivedAt).getTime() + FLOOD_WINDOW_MS;
      throw new TooManyEventsException(
        Math.max(1, Math.ceil((freesAt - receivedAt.getTime()) / 1000)),
      );
    }

    const dedupeKey = this.dedupeKeyOf(apiKey.id, input);
    if (dedupeKey) {
      const first = await this.gateway.findEventByDedupeKey(dedupeKey);
      if (first) return { event: first, duplicate: true };
    }

    const agent = await this.agents.findById(input.agentId);
    const occurredAt = input.datetime ? new Date(input.datetime) : receivedAt;
    const reason = input.reason?.trim() ? input.reason : null;
    const tool = input.source?.trim() ? input.source.trim() : null;

    const disposition = decideDisposition({
      status: input.status,
      witness: 'external',
      agentFound: agent !== null,
      ranchStatus: agent?.status ?? null,
    });

    let outcome: AgentEventOutcomeTypes;
    let incidentId: string | null = null;
    if (disposition === 'incident' && agent) {
      const attached = await this.incidents.attachFailure({
        agentId: agent.id,
        agentName: agent.name,
        status: 'failed',
        reason,
        witness: 'external',
        senderName: apiKey.name,
        tool,
        ranchStatus: agent.status,
        occurredAt,
        receivedAt,
      });
      outcome = attached.outcome;
      incidentId = attached.incidentId;
    } else {
      outcome = disposition as AgentEventOutcomeTypes;
      // A recovery report is filed with the incident it speaks about, if one
      // is open — it changes nothing there.
      if (disposition === 'evidence' && agent) {
        incidentId =
          (await this.gateway.findOpenIncident(agent.id))?.id ?? null;
        if (incidentId) {
          await this.gateway.noteIncidentReport(incidentId, apiKey.name);
        }
      }
    }

    const event = await this.gateway.createEvent({
      agentId: agent?.id ?? null,
      agentRef: input.agentId,
      agentName: agent?.name ?? null,
      status: input.status,
      reason,
      witness: 'external',
      apiKeyId: apiKey.id,
      // Who sent it is the key, never what the body says about itself.
      senderName: apiKey.name,
      tool,
      ranchStatus: agent?.status ?? null,
      outcome,
      incidentId,
      occurredAt,
      receivedAt,
      dedupeKey,
    });
    if (outcome === 'opened') this.worker.kick();

    if (!event) {
      // The same event arrived twice at once and the other copy won.
      const first = dedupeKey
        ? await this.gateway.findEventByDedupeKey(dedupeKey)
        : null;
      if (!first) throw new Error('event was neither stored nor found');
      return { event: first, duplicate: true };
    }
    return { event, duplicate: false };
  }

  /**
   * A failure Ranch noticed itself. Its transitions to 'failed' and
   * 'unreachable' are already filtered for restarts, stops and stale pods, so
   * every one of them is a real failure as far as the product knows.
   */
  async recordRanchFailure(change: IAgentStatusChange): Promise<void> {
    if (change.status !== 'failed' && change.status !== 'unreachable') return;
    await this.recordRanchTrouble(change.agentId, change.status, {
      reason: change.reason,
      at: change.at,
      ranchStatus: change.status,
    });
  }

  /**
   * The agent runs without some of its tool servers and has for longer than
   * the threshold. It is up, so its Ranch status stays what it is; the
   * incident carries 'limited' and the names of the servers.
   */
  private async onToolAlert(alert: IToolAlert): Promise<void> {
    if (alert.kind === 'recovered') {
      await this.incidents.noteRunning(alert.agentId, alert.at);
      return;
    }
    await this.recordRanchTrouble(alert.agentId, 'limited', {
      reason: alert.reason,
      at: alert.at,
      ranchStatus: null,
    });
  }

  private async recordRanchTrouble(
    agentId: string,
    status: AgentTroubleStatusTypes,
    change: { reason: string | null; at: Date; ranchStatus: string | null },
  ): Promise<void> {
    const agent = await this.agents.findById(agentId);
    if (!agent) return;
    const ranchStatus = change.ranchStatus ?? agent.status;

    const attached = await this.incidents.attachFailure({
      agentId: agent.id,
      agentName: agent.name,
      status,
      reason: change.reason,
      witness: 'ranch',
      senderName: RANCH_SENDER_NAME,
      tool: null,
      ranchStatus,
      occurredAt: change.at,
      receivedAt: change.at,
    });
    await this.gateway.createEvent({
      agentId: agent.id,
      agentRef: agent.id,
      agentName: agent.name,
      status,
      reason: change.reason,
      witness: 'ranch',
      apiKeyId: null,
      senderName: RANCH_SENDER_NAME,
      tool: null,
      ranchStatus,
      outcome: attached.outcome,
      incidentId: attached.incidentId,
      occurredAt: change.at,
      receivedAt: change.at,
      dedupeKey: null,
    });
    if (attached.outcome === 'opened') this.worker.kick();
  }

  listEvents(filter: IEventListFilter): Promise<IPage<IAgentEventData>> {
    return this.gateway.listEvents(filter);
  }

  listIncidents(
    filter: IIncidentListFilter,
  ): Promise<IPage<IAgentIncidentView>> {
    return this.gateway.listIncidents(filter);
  }

  /**
   * The incidents of a period, for a statistics view (CLEAN-265): opened in
   * `[from, to]` or still open from before, newest first, at most `limit`,
   * with how many there are in all. The caller passes its reach as
   * `agentScope`, as it does to `listIncidents`.
   */
  incidentsInRange(query: IIncidentRangeQuery): Promise<IIncidentRange> {
    return this.gateway.findIncidentsInRange(query);
  }

  private async onStatusChange(change: IAgentStatusChange): Promise<void> {
    if (change.status === 'failed' || change.status === 'unreachable') {
      await this.recordRanchFailure(change);
    } else if (change.status === 'running') {
      await this.incidents.noteRunning(change.agentId, change.at);
    }
    // 'stopped' and 'deleted' need nothing here: the sweep reads the agent
    // as it is and closes the incident quietly.
  }

  /**
   * Takes one of this key's slots in the current window, or says how many
   * seconds until one frees up. Synchronous on purpose — see acceptExternal.
   * A request that is later answered as a duplicate has still used a slot:
   * the limit is on what a key sends, not on what ends up stored.
   */
  private takeSlot(apiKeyId: string, now: number): number | null {
    const windowStart = now - FLOOD_WINDOW_MS;
    const taken = (this.slots.get(apiKeyId) ?? []).filter(
      (t) => t > windowStart,
    );
    if (taken.length >= FLOOD_LIMIT_PER_MINUTE) {
      this.slots.set(apiKeyId, taken);
      return Math.max(1, Math.ceil((taken[0] + FLOOD_WINDOW_MS - now) / 1000));
    }
    taken.push(now);
    this.slots.set(apiKeyId, taken);
    // Keys that went quiet are dropped, so the map holds only senders of the
    // last minute — a revoked key does not stay here for the life of the pod.
    if (this.slots.size > SLOT_KEYS_BEFORE_PRUNE) {
      for (const [key, times] of this.slots) {
        if (times[times.length - 1] <= windowStart) this.slots.delete(key);
      }
    }
    return null;
  }

  /**
   * What makes a retry the same event. With an `eventId` the sender says so;
   * with a `datetime` the same agent, status and moment from the same key is
   * the same event. With neither, two identical bodies cannot be told from
   * two failures, so they are two events.
   */
  private dedupeKeyOf(
    apiKeyId: string,
    input: IExternalEventInput,
  ): string | null {
    if (input.eventId?.trim()) return `${apiKeyId}:id:${input.eventId.trim()}`;
    if (input.datetime) {
      const at = new Date(input.datetime).toISOString();
      return `${apiKeyId}:at:${input.agentId}:${input.status}:${at}`;
    }
    return null;
  }
}
