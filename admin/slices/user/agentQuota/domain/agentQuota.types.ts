// How many agents a User may own (RANCH-62, specs/048 Story 3): the User
// role's number, which one account may override. Envelope-free; the data
// layer maps the API's DTOs onto these.

/** One account's quota and how it stands. */
export interface IAgentQuotaData {
  userId: string;
  /** How many agents the account may own. */
  quota: number;
  /** From the User role, or set for this account. */
  source: 'role' | 'user';
  /** The User role's number. */
  roleQuota: number;
  /** How many agents the account created. */
  owned: number;
  /** How many more than the quota it owns; 0 within it. */
  over: number;
  /** Sent back with a change; a stale one is refused. */
  version: string | null;
}

/** An account whose quota or templates differ from the User role. */
export interface IRoleOfferUser {
  id: string;
  name: string;
  email: string;
  /** The account's own number; null when it follows the role's. */
  quota: number | null;
  /** Templates added for the account. */
  added: number;
  /** Templates taken away from it. */
  removed: number;
}

/** What the User role gets: the Owner's card in Settings → Agents. */
export interface IRoleOffer {
  quota: number;
  version: string | null;
  /** How many templates have the Users audience. */
  templatesForUsers: number;
  differing: IRoleOfferUser[];
}

export interface ISetAgentQuotaInput {
  quota: number;
  version: string | null;
}

/** The numbers a quota may take (contracts/api.md). */
export const AGENT_QUOTA_MIN = 0;
export const AGENT_QUOTA_MAX = 1000;

/** A refusal from the API, in its own words. */
export class AgentQuotaRefusal extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'AgentQuotaRefusal';
  }
}
