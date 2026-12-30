export type AgentStatusTypes =
  | 'pending'
  | 'deploying'
  | 'running'
  | 'failed'
  | 'stopped'
  // Pod is Running+Ready but the runtime never registered on the bridle hub
  // past the grace window — the agent looks alive to K8s yet can't serve chat.
  | 'unreachable';

// Why the current/last deploy ran: 'initial' = first-ever deploy of this
// agent, 'start' = a later deploy of an agent that held no instance (it was
// stopped or failed), 'restart' = a deploy that replaces a live instance
// (manual restart, config-change redeploy). Server-derived so the UI can tell
// the three apart even after a page reload, and for someone who did not press
// the button (CLEAN-247).
export type LaunchContextTypes = 'initial' | 'start' | 'restart';

export interface IAgentData {
  id: string;
  name: string;
  templateId: string;
  llmCredentialId: string | null;
  status: AgentStatusTypes;
  statusReason: string | null;
  workflowId: string | null;
  firstDeployedAt: Date | null;
  lastDeployStartedAt: Date | null;
  launchContext: LaunchContextTypes | null;
  lastPullAt: Date | null;
  lastSyncAt: Date | null;
  config: Record<string, unknown>;
  resources: IAgentResources;
  debugEnabled: boolean;
  isPublic: boolean;
  /**
   * The agent the landing page shows in its demo panel (RANCH-53). At most
   * one agent has it, and only a public one: see domain/featuredAgent.ts.
   */
  isFeatured: boolean;
  allowedOrigins: string[];
  knowledgeIds: string[];
  isAdmin: boolean;
  /**
   * When it became the Ranch assistant, to the second (RANCH-79). A token
   * issued before it has an ordinary agent's standing. Null on an assistant
   * promoted before the column: honoured with any token.
   */
  adminSince?: Date | null;
  /**
   * Pinned by the caller (CLEAN-231). Not a column: a pin is personal and
   * lives in AgentPin. The gateway reads every agent as not pinned; the
   * agent routes fill it in for the person asking.
   */
  pinned: boolean;
  /**
   * The console account that created the agent (CLEAN-232). Written once at
   * creation; null for a trusted party's agent and for agents older than the
   * column. A bare id: the account may be gone. Never sent to a client as is;
   * the controller resolves it into `createdBy` for Owner and Admin readers.
   */
  createdById: string | null;
  /**
   * What the agent's runtime said it can do when it last connected to the hub
   * with its own token, out of `RUNTIME_CAPABILITIES` (RANCH-126). Kept while
   * the agent is stopped. No secret: every reader of the agent gets it.
   */
  runtimeCapabilities: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface IAgentResources {
  cpu: string;
  memory: string;
}

export interface ICreateAgentData {
  name: string;
  templateId: string;
  llmCredentialId?: string | null;
  config?: Record<string, unknown>;
  resources?: IAgentResources;
  isPublic?: boolean;
  allowedOrigins?: string[];
  knowledgeIds?: string[];
  /**
   * Who is creating the agent: a console person's user id, never an
   * `agent:` subject. Null or absent for a trusted party. There is no
   * counterpart on `IUpdateAgentData`: the creator is never rewritten.
   */
  createdById?: string | null;
}

export interface IUpdateAgentData {
  name?: string;
  llmCredentialId?: string | null;
  config?: Record<string, unknown>;
  resources?: IAgentResources;
  isPublic?: boolean;
  allowedOrigins?: string[];
  knowledgeIds?: string[];
  debugEnabled?: boolean;
  /**
   * true makes this the landing page's demo agent and takes the flag off the
   * agent that had it, in one transaction; false takes it off this one. A
   * save that makes the agent private clears it whatever this says.
   */
  isFeatured?: boolean;
}
