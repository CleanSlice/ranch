import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

export interface IAgentJobFailure {
  agentId: string;
  reason: string;
  at: Date;
}

const NAME_MAX = 200;

/**
 * Scheduled jobs that did not run, as the agents' runtimes report them over
 * the hub (`job_failed`, RANCH-105). The hub writes, the incident machinery
 * listens, the way it does for `AgentStatusChanges`.
 */
@Injectable()
export class AgentJobFailures {
  private readonly subject = new Subject<IAgentJobFailure>();

  /** Takes a runtime's report. False when it is not one; nothing is announced. */
  accept(agentId: string, raw: unknown): boolean {
    const report = (raw ?? {}) as Record<string, unknown>;
    const name = shortText(report.jobName);
    const channel = shortText(report.channel);
    if (!name || !channel) return false;
    this.subject.next({
      agentId,
      reason: `Scheduled job "${name}" did not run: its channel ${channel} is not connected`,
      // Our clock: a report that waited for a reconnect is news now.
      at: new Date(),
    });
    return true;
  }

  failures$(): Observable<IAgentJobFailure> {
    return this.subject.asObservable();
  }
}

function shortText(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, NAME_MAX) : '';
}
