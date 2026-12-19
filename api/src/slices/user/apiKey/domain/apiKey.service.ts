import { createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { IApiKeyGateway } from './apiKey.gateway';
import {
  AGENT_ISSUER_PREFIX,
  API_KEY_ISSUE_REFUSALS,
  ApiKeyIssueError,
  ApiKeyIssueErrorCodes,
  ApiKeyIssuerStandingTypes,
  ApiKeyScopeTypes,
  OWNER_ONLY_API_KEY_SCOPES,
  IApiKeyData,
  IApiKeyOutsideRule,
  IApiKeyIssuer,
  ICreateApiKeyData,
  ICreatedApiKey,
  IIssueApiKeyData,
} from './apiKey.types';

const KEY_PREFIX = 'rk_';
const KEY_BYTES = 32;

function hasOwnerOnlyScope(scopes: readonly ApiKeyScopeTypes[]): boolean {
  return scopes.some((scope) => OWNER_ONLY_API_KEY_SCOPES.includes(scope));
}

@Injectable()
export class ApiKeyService {
  constructor(
    private gateway: IApiKeyGateway,
    private access: AgentAccessService,
  ) {}

  async list(): Promise<IApiKeyData[]> {
    return this.gateway.findAll();
  }

  /**
   * Issue a key for `issuer`, or refuse with an `ApiKeyIssueError`
   * (RANCH-79). The one door to a new key: the route and `create_api_key`
   * both come through here, so the rule is asked once.
   *
   * A key is not held to the agents of the account that issued it: it mints
   * embed tokens for any agent and posts events for any agent id. So:
   *
   * - a key exists only for an issuer no agent is hidden from. An Admin
   *   with an allowed list, with one agent closed, or with the assistant
   *   switched off is issued none and is told the Owner can;
   * - the scopes of `OWNER_ONLY_API_KEY_SCOPES` are the Owner's, whatever
   *   the Admin reaches;
   * - the account is read now (`liveAccount`): a token that outlived a
   *   demotion or a disabled account issues nothing.
   *
   * Keys that exist are left as they are: nothing here is asked when a key
   * is used. `ApiKeyStartCheckService` names at start the ones this rule
   * would not issue today.
   */
  async issue(
    issuer: IApiKeyIssuer,
    data: IIssueApiKeyData,
  ): Promise<ICreatedApiKey> {
    const createdBy = await this.issuerOf(issuer, data.scopes);
    return this.create({ ...data, createdBy });
  }

  /** What goes into "created by" when the issuer may have this key. */
  private async issuerOf(
    issuer: IApiKeyIssuer,
    scopes: readonly ApiKeyScopeTypes[],
  ): Promise<string> {
    if (issuer.kind === 'trusted') return issuer.as;
    const standing = await this.standingOf(issuer.userId);
    if (standing === 'none') {
      throw new ApiKeyIssueError(
        ApiKeyIssueErrorCodes.IssuerNotOperator,
        API_KEY_ISSUE_REFUSALS.issuerNotOperator,
      );
    }
    if (standing === 'limited') {
      throw new ApiKeyIssueError(
        ApiKeyIssueErrorCodes.IssuerLimited,
        API_KEY_ISSUE_REFUSALS.issuerLimited,
      );
    }
    if (standing !== 'owner' && hasOwnerOnlyScope(scopes)) {
      throw new ApiKeyIssueError(
        ApiKeyIssueErrorCodes.ScopeOwnerOnly,
        API_KEY_ISSUE_REFUSALS.scopeOwnerOnly,
      );
    }
    return issuer.userId;
  }

  /**
   * Where the account stands as an issuer today, read from the database:
   * its role and whether it is enabled (`liveAccount`), and for an Admin
   * whether any agent is hidden from it, the assistant included.
   */
  async standingOf(userId: string): Promise<ApiKeyIssuerStandingTypes> {
    const account = await this.access.liveAccount(userId);
    if (account?.role === UserRoleTypes.Owner) return 'owner';
    if (account?.role !== UserRoleTypes.Admin) return 'none';
    const reach = await this.access.reachableIds({
      userId: account.id,
      role: account.role,
    });
    return reach.unrestricted ? 'admin' : 'limited';
  }

  /**
   * The keys that exist and that `issue` would refuse today (RANCH-79),
   * for the start report: nothing here changes or stops a key.
   *
   * `scope`: an administrator scope on a key the Owner did not issue.
   * `issuer`: any other key whose issuer is gone, disabled, below Admin
   * or does not reach every agent. A key recorded under an agent's id was
   * issued by the assistant, which only an operator could ask, and counts
   * as the Owner's. An expired key opens nothing and is left out.
   */
  async outsideTheRule(now = new Date()): Promise<IApiKeyOutsideRule[]> {
    const found: IApiKeyOutsideRule[] = [];
    const standings = new Map<string, ApiKeyIssuerStandingTypes>();
    for (const key of await this.gateway.findAll()) {
      if (key.expiresAt && key.expiresAt.getTime() < now.getTime()) continue;
      if (key.createdBy.startsWith(AGENT_ISSUER_PREFIX)) continue;
      let standing = standings.get(key.createdBy);
      if (!standing) {
        standing = await this.standingOf(key.createdBy);
        standings.set(key.createdBy, standing);
      }
      if (standing === 'owner') continue;
      if (hasOwnerOnlyScope(key.scopes)) found.push({ key, why: 'scope' });
      else if (standing !== 'admin') found.push({ key, why: 'issuer' });
    }
    return found;
  }

  private async create(data: ICreateApiKeyData): Promise<ICreatedApiKey> {
    const key = `${KEY_PREFIX}${randomBytes(KEY_BYTES).toString('base64url')}`;
    const keyHash = this.hash(key);
    const prefix = key.slice(-4);
    const apiKey = await this.gateway.create({ ...data, keyHash, prefix });
    return { apiKey, key };
  }

  async revoke(id: string): Promise<void> {
    await this.gateway.delete(id);
  }

  /** Verifies a plaintext key, returns the row, and fire-and-forget updates lastUsedAt.
   *  Returns null if not found, revoked, or expired. */
  async verify(rawKey: string): Promise<IApiKeyData | null> {
    if (!rawKey.startsWith(KEY_PREFIX)) return null;
    const found = await this.gateway.findByHash(this.hash(rawKey));
    if (!found) return null;
    if (found.expiresAt && found.expiresAt.getTime() < Date.now()) return null;
    void this.gateway.touchLastUsed(found.id).catch(() => undefined);
    return found;
  }

  hasScope(apiKey: IApiKeyData, scope: ApiKeyScopeTypes): boolean {
    return (
      apiKey.scopes.includes(scope) ||
      apiKey.scopes.includes(ApiKeyScopeTypes.Admin)
    );
  }

  private hash(rawKey: string): string {
    return createHash('sha256').update(rawKey).digest('hex');
  }
}
