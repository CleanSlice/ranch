// Domain types for the agent slice. Envelope-free; the data layer maps the
// SDK's (loosely-typed `unknown`) responses onto these and converts domain
// input payloads to the wire DTOs.

import type { ITemplateCard } from '#template/domain/templateCard.types';

export interface IAgentData {
  id: string;
  name: string;
  status: string;
  templateId: string;
  workflowId: string | null;
  config: Record<string, unknown>;
  resources: { cpu: string; memory: string };
  isPublic: boolean;
  /** The agent the landing page shows, chosen in the admin (RANCH-53). */
  isFeatured: boolean;
  /**
   * Page origins the hub lets an anonymous visitor chat from. The landing
   * page previews only agents that list its own origin (CLEAN-179); the
   * admin console is where the list is edited.
   */
  allowedOrigins: string[];
  /** The Ranch admin agent — the one that manages the install. Pinned first
   *  in the rail, as in the admin console (CLEAN-136). */
  isAdmin: boolean;
  /** The signed-in account's own pin (CLEAN-216, personal since CLEAN-231):
   *  every list in both consoles puts the agents this account pinned ahead
   *  of the rest, after the admin agent. Anyone who reaches the agent sets
   *  it; it changes nothing about the pod, the status, access, or anybody
   *  else's list. */
  pinned: boolean;
  /** The signed-in account created this agent (CLEAN-259): the API's own
   *  answer, for every role. It marks the agent as theirs in every list and
   *  is why a User gets its controls. False when nobody is recorded. */
  createdByMe: boolean;
  /** Who created it, as the API resolves it for an Owner or Admin. Always
   *  null for a User: the API does not send them anybody's name. Null for an
   *  operator too when nobody is recorded (the agent is older than the
   *  field); both fields null when that account has since been removed. */
  createdBy: IAgentCreator | null;
  /** How its tool servers stand (CLEAN-245): still being reached after a
   *  start, running without some of them, or null — all answer, or the agent
   *  is not running. The word only; which server is a manager's question
   *  (`IAgentToolState`). */
  toolState: ToolSummaryTypes;
  /** What the current or last launch was (CLEAN-247): the first ever, a
   *  start of an agent that held no instance, or a restart of a live one.
   *  The server's word, so everyone looking sees the same list of steps. */
  launchContext: LaunchContextTypes | null;
  /** The server's reason for a failure, shown as received. */
  statusReason: string | null;
  /** When its first deploy was submitted; null while it never was, and for
   *  a reader who may not manage it (the API empties it for them). With
   *  `launchContext` it tells the first launch apart (RANCH-64). */
  firstDeployedAt: string | null;
  /** What the agent's runtime said it can do when it last connected to the
   *  hub (RANCH-126), out of the API's closed list: `messenger_access` is
   *  the one name. Kept while the agent is stopped; empty for a runtime
   *  that names nothing. */
  runtimeCapabilities: string[];
  createdAt: string;
  updatedAt: string;
}

/** The account that created an agent, by what a person would call it. */
export interface IAgentCreator {
  name: string | null;
  email: string | null;
}

export type LaunchContextTypes = 'initial' | 'start' | 'restart';
export type ToolSummaryTypes = 'connecting' | 'limited' | null;
export type ToolServerStateTypes = 'connected' | 'retrying' | 'refused';

/** One tool server of an agent, as its runtime last reported it. */
export interface IAgentToolServer {
  id: string | null;
  /** The operator's own name for it: shown as received. */
  name: string;
  state: ToolServerStateTypes;
  since: string;
  attempts: number;
  /** Redacted by the runtime; shown as received. */
  lastError: string | null;
}

/** What a manager is told about an agent's tool servers (CLEAN-245). */
export interface IAgentToolState {
  phase: 'connecting' | 'limited' | 'ready';
  since: string;
  servers: IAgentToolServer[];
}

/** Payload to create an agent. Mirrors the fields the app sends; the mapper
 *  converts it to the generated `CreateAgentDto`. */
export interface IAgentCreateInput {
  name: string;
  templateId: string;
  llmCredentialId?: string;
  config?: Record<string, unknown>;
  resources?: { cpu: string; memory: string };
  isPublic?: boolean;
  allowedOrigins?: string[];
  knowledgeIds?: string[];
  isAdmin?: boolean;
}

/** Payload to update an agent — every create field optional, plus debug.
 *  Not the pin: it is the account's, not the agent's, and has routes of its
 *  own (`setPinned`); the API refuses an update that carries it. */
export interface IAgentUpdateInput extends Partial<IAgentCreateInput> {
  debugEnabled?: boolean;
}

/** One internal agent-to-agent connection: `agentId` can ask `peerAgentId`.
 *  Read for the orbit map, which draws it; operators only (CLEAN-215). */
export interface IAgentLinkData {
  agentId: string;
  peerAgentId: string;
}

/** Why the New agent form is closed (RANCH-64). */
export type AgentOfferReasonTypes = 'quota_zero' | 'quota_reached' | 'no_templates';

/**
 * Whether the signed-in person may create an agent now, and from what
 * (RANCH-64, `GET /me/agent-offer`). `quota` is null for an Owner or Admin:
 * their agents are not counted.
 */
export interface IAgentOffer {
  canCreate: boolean;
  reason: AgentOfferReasonTypes | null;
  quota: { quota: number; owned: number } | null;
  /** False only when the cluster is known to have no place for one more agent. */
  hasRoom: boolean;
  templates: ITemplateCard[];
}

/** A person's own agent: a template and a name, everything else from it. */
export interface IAgentCreateMineInput {
  templateId: string;
  name: string;
}

/**
 * Why `POST /me/agents` refused. The first three are the server's codes;
 * `TEMPLATE_GONE` is its 404 (the template is no longer offered),
 * `NAME_INVALID` its 400, `FAILED` anything else, a network failure included.
 */
export type CreateMineRefusalTypes =
  | 'QUOTA_REACHED'
  | 'NAME_TAKEN'
  | 'NO_ROOM'
  | 'TEMPLATE_GONE'
  | 'NAME_INVALID'
  | 'FAILED';

export class CreateMineRefused extends Error {
  constructor(
    readonly code: CreateMineRefusalTypes,
    message = '',
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'CreateMineRefused';
  }
}

/** The files a person may edit on an agent they manage (RANCH-71), in order. */
export const IDENTITY_FILE_NAMES = ['SOUL.md', 'USER.md', 'HEARTBEAT.md'] as const;
export type IdentityFileName = (typeof IDENTITY_FILE_NAMES)[number];

/**
 * One of them as the API shows the person: without its administrators'
 * blocks, which a save keeps. `limit` is the whole file's, `reserved` what
 * those blocks take of it; null `updatedAt` when there is no such file yet.
 */
export interface IIdentityFile {
  name: IdentityFileName;
  content: string;
  updatedAt: string | null;
  limit: number | null;
  reserved: number;
}
