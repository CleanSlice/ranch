// Domain types for the admin agent slice. Envelope-free; the data layer maps
// the (loosely-typed `unknown`) API responses onto these and converts domain
// input payloads to the wire DTOs.

import type { AgentBuiltFromDto } from '#api/data';
import type { IAgentLimits } from './agentLimit.types';

/**
 * What an agent is built from, as the Owner reads it before promoting it
 * (RANCH-79). The API's own shape: the dialog shows it and sends its
 * `fingerprint` back.
 */
export type IAgentBuiltFrom = AgentBuiltFromDto;

export type AgentStatusTypes =
  | 'pending'
  | 'deploying'
  | 'running'
  | 'failed'
  | 'stopped'
  // Pod is healthy but the runtime never registered on the bridle hub —
  // the agent cannot serve chat until settings are fixed and it restarts.
  | 'unreachable';

/** Why the current/last deploy ran — server-derived, so the UI can tell a
 *  first start from a restart even after a page reload. */
export type LaunchContextTypes = 'initial' | 'start' | 'restart';

export interface IAgentResources {
  cpu: string;
  memory: string;
}

export interface IAgentMetrics {
  pod: {
    cpuMilli: number;
    memBytes: number;
    cpuLimitMilli: number;
    memLimitBytes: number;
  };
  node: {
    name: string;
    diskAvailBytes: number;
    diskCapacityBytes: number;
  };
}

/** Cluster headroom for new agents. `totalAgentSlots === 0` means the cluster
 *  has no schedulable agent nodes at all (e.g. local dev without the
 *  node-role=agents label) — distinct from "full". `null` end-to-end when the
 *  Kubernetes API is unreachable.
 *
 *  `maxNodeFree*` is the largest free CPU/memory chunk on a single agent node
 *  — the realistic ceiling for one agent's burst limits, since a pod lives on
 *  one node. `slot*` is the fixed request every agent pod reserves. */
export interface IClusterCapacityData {
  freeAgentSlots: number;
  usedAgentSlots: number;
  totalAgentSlots: number;
  slotCpuMilli: number;
  slotMemBytes: number;
  maxNodeFreeCpuMilli: number;
  maxNodeFreeMemBytes: number;
}

/**
 * What the collapsed Logs bar renders, as the api already worked it out
 * (CLEAN-233): the newest line raw, and the two figures beside it. Counted
 * over the window the api read, not the pod's whole history.
 */
export interface IAgentLogSummary {
  logs: string;
  total: number;
  alerts: number;
}

export interface IAgentEnvVar {
  name: string;
  /** The value; null when it is withheld. */
  value: string | null;
  /**
   * A secret (or a name not filed as shown): its value is not returned, to
   * anybody, the Owner included (CLEAN-275). The pod still receives it.
   */
  withheld: boolean;
}

export interface IAgentData {
  id: string;
  name: string;
  templateId: string;
  llmCredentialId: string | null;
  status: AgentStatusTypes;
  /** Human-readable cause; non-null while status is 'failed' or
   *  'unreachable', and during 'deploying' when bridle settings are empty. */
  statusReason: string | null;
  workflowId: string | null;
  /** Null ⇒ the agent has never been deployed. */
  firstDeployedAt: string | null;
  /** When the current/last deploy was started — every start/restart stamps
   *  it. Pair with launchContext to render "restarted N ago". */
  lastDeployStartedAt: string | null;
  launchContext: LaunchContextTypes | null;
  /** When the running pod last pulled its file working copy from S3 (at
   *  boot). Null ⇒ not restarted since the field shipped. */
  lastPullAt: string | null;
  /** When the last successful Sync push completed. */
  lastSyncAt: string | null;
  config: Record<string, unknown>;
  resources: IAgentResources;
  isPublic: boolean;
  /** The landing page's demo agent (RANCH-53): at most one, public only. */
  isFeatured: boolean;
  allowedOrigins: string[];
  knowledgeIds: string[];
  isAdmin: boolean;
  debugEnabled: boolean;
  /** The signed-in account's own pin (CLEAN-216, personal since CLEAN-231):
   *  the rail lists the agents this account pinned right after Rancher.
   *  Toggled from the header by anyone who reaches the agent; the app
   *  console shows the same flag for the same account. Changes nothing about
   *  the pod, the status, access, or anybody else's list. */
  pinned: boolean;
  /** Who created the agent (CLEAN-232), as the API resolves it for an Owner
   *  or Admin. `null` ⇒ nobody is recorded: the agent is older than the
   *  field, or the Ranch admin agent created it on its own. `undefined` only
   *  on a record decoded from a payload that does not say (the status stream
   *  is anonymous and never does); the store keeps what it already knew, so
   *  a record read from the store has a creator or `null`. */
  createdBy?: IAgentCreator | null;
  /** The signed-in account created this agent (CLEAN-259): the API's own
   *  answer, in every response that carries an agent. It marks the agent as
   *  the viewer's in the rail and the header. `undefined` only where
   *  `createdBy` may be: on a record decoded from a status-stream frame,
   *  which the store completes from what it already holds. */
  createdByMe?: boolean;
  /** What the agent's runtime said it can do when it last connected to the
   *  hub (RANCH-126), out of the API's closed list: `messenger_access` is
   *  the one name. Kept while the agent is stopped; empty for a runtime
   *  that names nothing. */
  runtimeCapabilities: string[];
  createdAt: string;
  updatedAt: string;
}

/** The account that created an agent. `name` and `email` are both `null`
 *  when that account has since been removed; the id stays. */
export interface IAgentCreator {
  id: string;
  name: string | null;
  email: string | null;
}

export interface ICreateAgentData {
  name: string;
  templateId: string;
  llmCredentialId?: string | null;
  config?: Record<string, unknown>;
  resources?: IAgentResources;
  // No `isPublic` / `allowedOrigins`: an agent is created private, and both —
  // with the request limits a public agent must have — are set afterwards in
  // the Access and Request limit blocks of its Overview (CLEAN-224, CLEAN-228).
  knowledgeIds?: string[];
  isAdmin?: boolean;
}

export interface IUpdateAgentData {
  name?: string;
  templateId?: string;
  llmCredentialId?: string | null;
  config?: Record<string, unknown>;
  resources?: IAgentResources;
  isPublic?: boolean;
  /** true takes the landing from the agent that has it; the server refuses a
   *  private agent and clears the flag of one made private (RANCH-53). */
  isFeatured?: boolean;
  allowedOrigins?: string[];
  /** Request limits, applied in the same save as the two fields above
   *  (CLEAN-224). `null` switches them off; absent leaves them as they are.
   *  The server refuses a save that would leave a public agent without one. */
  limits?: IAgentLimits | null;
  knowledgeIds?: string[];
  debugEnabled?: boolean;
  // No `pinned`: the pin is the account's, not the agent's, and has routes
  // of its own (`setPinned`); the API refuses an update that carries it
  // (CLEAN-231).
}
