import type {
  CreateAgentDto,
  CreateMyAgentDto,
  UpdateAgentDto,
} from '#api/data/repositories/api/types.gen';
import type {
  IAgentCreateInput,
  IAgentCreateMineInput,
  IAgentCreator,
  IAgentData,
  IAgentOffer,
  IAgentOfferTemplate,
  IAgentLinkData,
  IAgentToolServer,
  IAgentToolState,
  IAgentUpdateInput,
} from '../domain/agent.types';

/**
 * Maps the agents API onto domain shapes. The endpoints are typed as `unknown`
 * (no response DTO), so `toEntity` reads defensively and drops anything without
 * a string `id`. Input payloads are structurally identical to the wire DTOs, so
 * the `to*Dto` converters are thin — they exist to keep `#api` types out of the
 * domain and to be the one place that breaks if the DTOs drift.
 */
export class AgentMapper {
  toEntity(raw: unknown): IAgentData | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') return null;
    const resources =
      o.resources && typeof o.resources === 'object'
        ? (o.resources as Record<string, unknown>)
        : {};
    return {
      id: o.id,
      name: typeof o.name === 'string' ? o.name : '',
      status: typeof o.status === 'string' ? o.status : '',
      templateId: typeof o.templateId === 'string' ? o.templateId : '',
      workflowId: typeof o.workflowId === 'string' ? o.workflowId : null,
      config:
        o.config && typeof o.config === 'object'
          ? (o.config as Record<string, unknown>)
          : {},
      resources: {
        cpu: typeof resources.cpu === 'string' ? resources.cpu : '',
        memory: typeof resources.memory === 'string' ? resources.memory : '',
      },
      isPublic: o.isPublic === true,
      isFeatured: o.isFeatured === true,
      allowedOrigins: Array.isArray(o.allowedOrigins)
        ? o.allowedOrigins.filter((v): v is string => typeof v === 'string')
        : [],
      isAdmin: o.isAdmin === true,
      // Never the Ranch assistant: it is first in every list as it is, so a
      // pin on it is not shown, ordered by or counted (CLEAN-269).
      pinned: o.pinned === true && o.isAdmin !== true,
      createdByMe: o.createdByMe === true,
      createdBy: this.toCreator(o.createdBy),
      // Absent from an older API and from a ready agent alike: no mark.
      toolState:
        o.toolState === 'connecting' || o.toolState === 'limited'
          ? o.toolState
          : null,
      launchContext:
        o.launchContext === 'initial' ||
        o.launchContext === 'start' ||
        o.launchContext === 'restart'
          ? o.launchContext
          : null,
      statusReason: typeof o.statusReason === 'string' ? o.statusReason : null,
      firstDeployedAt:
        typeof o.firstDeployedAt === 'string' ? o.firstDeployedAt : null,
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : '',
      updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
    };
  }

  /** A name and an email, or null: nobody is recorded, or the reader is
   *  not told. The creator's id stays out of the console: nothing uses it. */
  private toCreator(raw: unknown): IAgentCreator | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    return {
      name: typeof o.name === 'string' ? o.name : null,
      email: typeof o.email === 'string' ? o.email : null,
    };
  }

  toList(raw: unknown): IAgentData[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toEntity(item))
      .filter((a): a is IAgentData => a !== null);
  }

  /** `null` when the API gave no answer, or one this console cannot read. */
  toToolState(raw: unknown): IAgentToolState | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (o.phase !== 'connecting' && o.phase !== 'limited' && o.phase !== 'ready') {
      return null;
    }
    const servers: IAgentToolServer[] = [];
    for (const item of Array.isArray(o.servers) ? o.servers : []) {
      const s = item as Record<string, unknown> | null;
      if (!s || typeof s.name !== 'string') continue;
      if (s.state !== 'connected' && s.state !== 'retrying' && s.state !== 'refused') {
        continue;
      }
      servers.push({
        id: typeof s.id === 'string' ? s.id : null,
        name: s.name,
        state: s.state,
        since: typeof s.since === 'string' ? s.since : '',
        attempts: typeof s.attempts === 'number' ? s.attempts : 0,
        lastError: typeof s.lastError === 'string' ? s.lastError : null,
      });
    }
    return {
      phase: o.phase,
      since: typeof o.since === 'string' ? o.since : '',
      servers,
    };
  }

  /**
   * The offer (RANCH-64), strictly: an answer without `canCreate` or a
   * template list is not an offer, and null tells the store so. A template
   * without an id or a name is dropped; a reason this console does not know
   * reads as none, and `canCreate` still says whether the form opens.
   */
  toOffer(raw: unknown): IAgentOffer | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.canCreate !== 'boolean' || !Array.isArray(o.templates)) return null;
    const reason =
      o.reason === 'quota_zero' ||
      o.reason === 'quota_reached' ||
      o.reason === 'no_templates'
        ? o.reason
        : null;
    const q = o.quota as Record<string, unknown> | null | undefined;
    const quota =
      q && typeof q.quota === 'number' && typeof q.owned === 'number'
        ? { quota: q.quota, owned: q.owned }
        : null;
    const templates: IAgentOfferTemplate[] = [];
    for (const item of o.templates) {
      const t = item as Record<string, unknown> | null;
      if (!t || typeof t.id !== 'string' || typeof t.name !== 'string') continue;
      templates.push({
        id: t.id,
        name: t.name,
        description: typeof t.description === 'string' ? t.description : '',
        cpu: typeof t.cpu === 'string' ? t.cpu : '',
        memory: typeof t.memory === 'string' ? t.memory : '',
        skills: typeof t.skills === 'number' ? t.skills : 0,
        mcpServers: typeof t.mcpServers === 'number' ? t.mcpServers : 0,
        knowledgeBases: typeof t.knowledgeBases === 'number' ? t.knowledgeBases : 0,
      });
    }
    return { canCreate: o.canCreate, reason, quota, templates };
  }

  toCreateMineDto(input: IAgentCreateMineInput): CreateMyAgentDto {
    return { templateId: input.templateId, name: input.name };
  }

  toCreateDto(input: IAgentCreateInput): CreateAgentDto {
    return { ...input };
  }

  toUpdateDto(input: IAgentUpdateInput): UpdateAgentDto {
    return { ...input };
  }

  /** Pairs with both ids present; anything else is dropped. */
  toLinks(raw: unknown): IAgentLinkData[] {
    if (!Array.isArray(raw)) return [];
    const out: IAgentLinkData[] = [];
    for (const item of raw) {
      const o = item as Record<string, unknown> | null;
      if (o && typeof o.agentId === 'string' && typeof o.peerAgentId === 'string') {
        out.push({ agentId: o.agentId, peerAgentId: o.peerAgentId });
      }
    }
    return out;
  }
}
