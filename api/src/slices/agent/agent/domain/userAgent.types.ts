/** An agent's name, trimmed, is at most this long (specs/049, R4). */
export const AGENT_NAME_MAX = 64;

export type AgentOfferReasonTypes =
  | 'quota_zero'
  | 'quota_reached'
  | 'no_templates';

export interface IAgentOfferTemplate {
  id: string;
  name: string;
  description: string;
  cpu: string;
  memory: string;
  skills: number;
  mcpServers: number;
  knowledgeBases: number;
}

/** What `GET /me/agent-offer` answers (contracts/api.md). */
export interface IAgentOffer {
  canCreate: boolean;
  reason: AgentOfferReasonTypes | null;
  /** Null for an operator: Owner and Admin agents are not counted. */
  quota: { quota: number; owned: number } | null;
  templates: IAgentOfferTemplate[];
}

export interface ICreateMyAgentInput {
  templateId: string;
  name: string;
}

export const UserAgentErrorCodes = {
  TemplateNotFound: 'TEMPLATE_NOT_FOUND',
  QuotaReached: 'QUOTA_REACHED',
  NameTaken: 'NAME_TAKEN',
  NoRoom: 'NO_ROOM',
  NameInvalid: 'NAME_INVALID',
} as const;

export type UserAgentErrorCodeTypes =
  (typeof UserAgentErrorCodes)[keyof typeof UserAgentErrorCodes];

/** A refusal of `POST /me/agents`, mapped to its status by the controller. */
export class UserAgentError extends Error {
  constructor(
    readonly code: UserAgentErrorCodeTypes,
    message: string,
  ) {
    super(message);
  }
}
