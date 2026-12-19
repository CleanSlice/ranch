export enum ApiKeyScopeTypes {
  /** Mint short-lived browser embed JWTs via POST /auth/embed/token. */
  EmbedMint = 'embed:mint',
  /**
   * Lets POST /auth/embed/token keep Owner/Admin roles in minted tokens
   * (normally stripped). A key with this scope is effectively admin access
   * to every agent's chat — treat it like the `admin` scope.
   */
  EmbedMintAdmin = 'embed:mint-admin',
  /** Post agent events via POST /agent-events. Nothing else. */
  EventsWrite = 'events:write',
  /** Full API surface (escape hatch). */
  Admin = 'admin',
}

export const ALL_API_KEY_SCOPES: ApiKeyScopeTypes[] = [
  ApiKeyScopeTypes.EmbedMint,
  ApiKeyScopeTypes.EmbedMintAdmin,
  ApiKeyScopeTypes.EventsWrite,
  ApiKeyScopeTypes.Admin,
];

export interface IApiKeyData {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScopeTypes[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdBy: string;
  createdAt: Date;
}

export interface ICreateApiKeyData {
  name: string;
  scopes: ApiKeyScopeTypes[];
  expiresAt?: Date | null;
  createdBy: string;
}

/** Returned exactly once on creation — `key` is the plaintext value the
 *  caller must store; we keep only its hash. */
export interface ICreatedApiKey {
  apiKey: IApiKeyData;
  key: string;
}

/**
 * The scopes whose holder acts as an administrator of every agent
 * (RANCH-79): `admin` is the whole API, and `embed:mint-admin` mints
 * browser tokens that keep the Owner and Admin roles, which the chat hub
 * reads as an administrator of any agent's conversations. Issued by the
 * Owner only.
 */
export const OWNER_ONLY_API_KEY_SCOPES: readonly ApiKeyScopeTypes[] = [
  ApiKeyScopeTypes.Admin,
  ApiKeyScopeTypes.EmbedMintAdmin,
];

/**
 * Who a key is being issued for. A person is named by id alone: the role
 * and the access lists are read from the database when the key is asked
 * for, never taken from a token. `trusted` is the Ranch assistant acting
 * on its own (a schedule, an administrator it names): it counts as the
 * Owner, and `as` is what goes into the "created by" column, its own
 * `agent:<id>`.
 */
export type IApiKeyIssuer =
  | { kind: 'person'; userId: string }
  | { kind: 'trusted'; as: string };

/** What an issuer asks for; who created the key is decided by the rule. */
export type IIssueApiKeyData = Omit<ICreateApiKeyData, 'createdBy'>;

export const ApiKeyIssueErrorCodes = {
  /** The issuer does not reach every agent, and a key would. */
  IssuerLimited: 'KEY_ISSUER_LIMITED',
  /** An administrator scope, asked for by anybody but the Owner. */
  ScopeOwnerOnly: 'KEY_SCOPE_OWNER_ONLY',
  /** The account is gone, disabled or below Admin today. */
  IssuerNotOperator: 'KEY_ISSUER_NOT_OPERATOR',
} as const;

export type ApiKeyIssueErrorCodeTypes =
  (typeof ApiKeyIssueErrorCodes)[keyof typeof ApiKeyIssueErrorCodes];

/** Each refusal in a sentence the person can act on. */
export const API_KEY_ISSUE_REFUSALS = {
  issuerLimited:
    'Your account does not reach every agent of this Ranch, and an API key ' +
    'is not held to the agents of the account that issued it. No key was ' +
    'created. Ask the Owner to issue it.',
  scopeOwnerOnly:
    'A key with the scope admin or embed:mint-admin acts as an ' +
    'administrator of every agent, so the Owner issues it. No key was ' +
    'created. Ask the Owner for this key, or leave those scopes out.',
  issuerNotOperator:
    'An API key is issued by an Owner or Admin account that is enabled ' +
    'today. No key was created.',
} as const;

/** A key that was refused, with the code the route answers. */
export class ApiKeyIssueError extends Error {
  constructor(
    readonly code: ApiKeyIssueErrorCodeTypes,
    message: string,
  ) {
    super(message);
    this.name = 'ApiKeyIssueError';
  }
}

/**
 * Where an account stands as an issuer today: the Owner is issued any key,
 * an Admin no agent is hidden from every scope but the Owner's, and
 * anybody else none (`limited`: an Admin who does not reach every agent;
 * `none`: gone, disabled or below Admin).
 */
export type ApiKeyIssuerStandingTypes = 'owner' | 'admin' | 'limited' | 'none';

/** Why a key that exists would not be issued today. */
export type ApiKeyOutsideRuleTypes = 'scope' | 'issuer';

/** A stored key the rule would not issue today, and why. */
export interface IApiKeyOutsideRule {
  key: IApiKeyData;
  why: ApiKeyOutsideRuleTypes;
}

/**
 * How "created by" reads for a key the Ranch assistant issued on its own:
 * its token's subject. Such a key counts as the Owner's.
 */
export const AGENT_ISSUER_PREFIX = 'agent:';
