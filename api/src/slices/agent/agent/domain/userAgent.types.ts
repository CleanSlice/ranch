import type { ITemplateCard } from '#/agent/template/domain/templateCard';

/** An agent's name, trimmed, is at most this long (specs/049, R4). */
export const AGENT_NAME_MAX = 64;

export type AgentOfferReasonTypes =
  | 'quota_zero'
  | 'quota_reached'
  | 'no_templates';

/** What `GET /me/agent-offer` answers (contracts/api.md). */
export interface IAgentOffer {
  canCreate: boolean;
  reason: AgentOfferReasonTypes | null;
  /** Null for an operator: Owner and Admin agents are not counted. */
  quota: { quota: number; owned: number } | null;
  /** False only when the cluster is known to have no free slot (RANCH-156). */
  hasRoom: boolean;
  templates: ITemplateCard[];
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
