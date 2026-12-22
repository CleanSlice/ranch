import type {
  IAgentQuotaData,
  IRoleOffer,
  IRoleOfferUser,
  ISetAgentQuotaInput,
} from '../domain/agentQuota.types';

const record = (raw: unknown): Record<string, unknown> | null =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;

const text = (raw: unknown): string => (typeof raw === 'string' ? raw : '');

const isCount = (raw: unknown): raw is number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= 0;

const count = (raw: unknown): number => (isCount(raw) ? raw : 0);

const version = (raw: unknown): string | null =>
  typeof raw === 'string' && raw ? raw : null;

/**
 * Maps the agent quota API onto domain shapes, strictly.
 *
 * The quota itself is the fact these cards are about: an answer without a
 * readable one (a whole number, 0 or more) is not an answer, and the gateway
 * says it could not be read rather than showing a number that was guessed.
 * The counts around it read as 0 when missing.
 */
export class AgentQuotaMapper {
  toQuota(userId: string, raw: unknown): IAgentQuotaData | null {
    const o = record(raw);
    if (!o || !userId || !isCount(o.quota)) return null;
    const owned = count(o.owned);
    return {
      userId,
      quota: o.quota,
      source: o.source === 'user' ? 'user' : 'role',
      roleQuota: count(o.roleQuota),
      owned,
      // The API sends it; owned over quota is the same fact when it does not.
      over: isCount(o.over) ? o.over : Math.max(0, owned - o.quota),
      version: version(o.version),
    };
  }

  toRoleOffer(raw: unknown): IRoleOffer | null {
    const o = record(raw);
    if (!o || !isCount(o.quota)) return null;
    return {
      quota: o.quota,
      version: version(o.version),
      templatesForUsers: count(o.templatesForUsers),
      differing: (Array.isArray(o.differing) ? o.differing : [])
        .map((item) => this.toDiffering(item))
        .filter((item): item is IRoleOfferUser => item !== null),
    };
  }

  toSetDto(input: ISetAgentQuotaInput) {
    return { quota: input.quota, version: input.version };
  }

  private toDiffering(raw: unknown): IRoleOfferUser | null {
    const o = record(raw);
    if (!o || typeof o.id !== 'string' || !o.id) return null;
    return {
      id: o.id,
      name: text(o.name),
      email: text(o.email),
      quota: isCount(o.quota) ? o.quota : null,
      added: count(o.added),
      removed: count(o.removed),
    };
  }
}
