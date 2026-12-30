import {
  IAgentData,
  ICreateAgentData,
  IUpdateAgentData,
  AgentStatusTypes,
  LaunchContextTypes,
} from './agent.types';

export abstract class IAgentGateway {
  abstract findAll(): Promise<IAgentData[]>;
  abstract findPublic(): Promise<IAgentData[]>;
  abstract findAdmin(): Promise<IAgentData | null>;
  abstract findById(id: string): Promise<IAgentData | null>;
  abstract findByTemplateId(templateId: string): Promise<IAgentData[]>;
  // Whether this account created at least one agent that still exists. Asked
  // when deciding if a person below Admin is shown the manage-agent tools.
  abstract hasCreatedBy(userId: string): Promise<boolean>;
  /** How many agents the account created: what its agent quota counts (RANCH-62). */
  abstract countOwnedBy(userId: string): Promise<number>;
  abstract create(data: ICreateAgentData): Promise<IAgentData>;
  abstract update(id: string, data: IUpdateAgentData): Promise<IAgentData>;
  abstract updateStatus(
    id: string,
    status: AgentStatusTypes,
    workflowId?: string | null,
    statusReason?: string,
  ): Promise<IAgentData>;
  // Reason-only write: status untouched. Used by the deploy path to flag
  // empty bridle settings while the row is still 'deploying'.
  abstract setStatusReason(id: string, reason: string): Promise<void>;
  // Atomic deploy-start write: status='deploying', statusReason cleared,
  // lastDeployStartedAt=now, lastLaunchContext=<given>.
  abstract markDeployStarted(
    id: string,
    launchContext: LaunchContextTypes,
  ): Promise<IAgentData>;
  // Sets firstDeployedAt=now only if it is still null (set-once semantics).
  abstract setFirstDeployedAt(id: string): Promise<void>;
  // Sync-conflict markers: pod's boot pull (recorded at bridle connect) and
  // last completed Sync push. Non-throwing on missing agents — both fire from
  // async event paths that must not fail the surrounding flow.
  // `at` overrides "now" when the actual boot moment is known (pod startedAt).
  abstract setLastPullAt(id: string, at?: Date): Promise<void>;
  abstract setLastSyncAt(id: string): Promise<void>;
  // What the runtime said it can do at a hub connect (RANCH-126): the names
  // replace the stored ones. Fired from the socket's admission, so a missing
  // agent is not an error here either.
  abstract setRuntimeCapabilities(id: string, names: string[]): Promise<void>;
  // null detaches the current workflow (used by restart before cancelling
  // the old one, so status pollers can't resolve its terminal phase).
  abstract setWorkflowId(
    id: string,
    workflowId: string | null,
  ): Promise<IAgentData>;
  /**
   * `since` is the moment written with the flag (RANCH-79): now, to the
   * second, unless the caller puts a flag back where it was and passes the
   * moment that row had.
   */
  abstract setAdmin(
    id: string,
    enabled: boolean,
    since?: Date | null,
  ): Promise<IAgentData>;
  abstract delete(id: string): Promise<void>;
}

/**
 * The moment a promotion writes, floored to the second: a token says when
 * it was issued in whole seconds, and the token the restart mints right
 * after must not read as older than the promotion that caused it.
 */
export const adminSinceNow = (): Date =>
  new Date(Math.floor(Date.now() / 1000) * 1000);
