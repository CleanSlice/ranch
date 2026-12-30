import { Injectable, Logger } from '@nestjs/common';
import type { ICallerParty } from '#/user/auth/domain/auth.types';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { isAssistantOwnTemplate } from '#/agent/template/domain/officialTemplate';
import { ITemplateGateway } from '#/agent/template/domain/template.gateway';
import type { ITemplateData } from '#/agent/template/domain/template.types';
import { templateCardOf } from '#/agent/template/domain/templateCard';
import { TemplateVisibilityService } from '#/agent/template/domain/templateVisibility.service';
import { TemplateAccessService } from '#/user/templateAccess/domain/templateAccess.service';
import { AgentQuotaService } from '#/user/agentQuota/domain/agentQuota.service';
import { ILlmGateway } from '#/llm/domain/llm.gateway';
import type { ILlmCredentialData } from '#/llm/domain/llm.types';
import { IAgentGateway } from './agent.gateway';
import type { IAgentData } from './agent.types';
import { AgentDeployService } from './agentDeploy.service';
import { AgentStatusService } from './agentStatus.service';
import {
  AGENT_NAME_MAX,
  UserAgentError,
  UserAgentErrorCodes,
  type IAgentOffer,
  type ICreateMyAgentInput,
} from './userAgent.types';

/** The signed-in person a `/me` route acts for. */
export interface IAgentCreator {
  userId: string;
  role: UserRoleTypes;
}

const TEMPLATE_NOT_FOUND = 'Template not found';

/**
 * A person creates an agent of their own (RANCH-64, specs/049).
 *
 * A User gets the templates offered to them (RANCH-62) and creates within
 * their quota; an Owner or Admin gets the templates they can see (RANCH-61)
 * and is not counted. Either way the request carries a template and a name
 * only: the model, size, config and knowledge come from here, the agent is
 * private and its creator is the caller (FR-002).
 *
 * The Ranch assistant's own template is nobody's choice here (RANCH-117); the
 * Owner makes the assistant again through `POST /agents`.
 */
@Injectable()
export class UserAgentService {
  private readonly logger = new Logger(UserAgentService.name);

  /**
   * One promise chain per account: count → compare → create run one request
   * at a time for one person, so two submits at quota − 1 cannot both pass
   * (FR-003, research R2).
   *
   * In-process is enough because the API runs as ONE process (`replicas: 1`,
   * guarded since CLEAN-140: the chat hub and MCP sessions live in memory).
   * If the API ever runs replicas, this becomes a Postgres advisory lock
   * (`pg_advisory_xact_lock` on the user id) held across the create.
   */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly templates: ITemplateGateway,
    private readonly visibility: TemplateVisibilityService,
    private readonly templateAccess: TemplateAccessService,
    private readonly quotas: AgentQuotaService,
    private readonly agents: IAgentGateway,
    private readonly deploy: AgentDeployService,
    private readonly status: AgentStatusService,
    private readonly llms: ILlmGateway,
  ) {}

  /** Whether this person can create, and from which templates (R5). */
  async offer(caller: IAgentCreator): Promise<IAgentOffer> {
    const room = this.hasRoom();
    if (isOperator(caller)) {
      const templates = (await this.visibility.listFor(party(caller)))
        .filter((t) => !isAssistantOwnTemplate(t))
        .map((t) => templateCardOf(t));
      return {
        canCreate: templates.length > 0,
        reason: templates.length > 0 ? null : 'no_templates',
        quota: null,
        hasRoom: await room,
        templates,
      };
    }
    const [quota, templates] = await Promise.all([
      this.quotas.quotaOf(caller.userId),
      this.offeredTemplates(caller.userId),
    ]);
    const reason =
      quota.quota === 0
        ? 'quota_zero'
        : quota.owned >= quota.quota
          ? 'quota_reached'
          : templates.length === 0
            ? 'no_templates'
            : null;
    return {
      canCreate: reason === null,
      reason,
      quota: { quota: quota.quota, owned: quota.owned },
      hasRoom: await room,
      templates: templates.map((t) => templateCardOf(t)),
    };
  }

  /** Creates the caller's agent, or refuses with a `UserAgentError`. */
  create(
    caller: IAgentCreator,
    input: ICreateMyAgentInput,
  ): Promise<IAgentData | null> {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > AGENT_NAME_MAX) {
      return Promise.reject(
        new UserAgentError(
          UserAgentErrorCodes.NameInvalid,
          `The name must be 1 to ${AGENT_NAME_MAX} characters.`,
        ),
      );
    }
    return this.serialized(caller.userId, () =>
      this.createLocked(caller, input.templateId, name),
    );
  }

  private async createLocked(
    caller: IAgentCreator,
    templateId: string,
    name: string,
  ): Promise<IAgentData | null> {
    // Read under the lock: a template taken away after the offer was shown
    // is refused like one that never existed (FR-004).
    const template = await this.templateFor(caller, templateId);
    if (!template) {
      throw new UserAgentError(
        UserAgentErrorCodes.TemplateNotFound,
        TEMPLATE_NOT_FOUND,
      );
    }

    const all = await this.agents.findAll();
    const wanted = name.toLowerCase();
    if (
      all.some(
        (a) =>
          a.createdById === caller.userId &&
          a.name.trim().toLowerCase() === wanted,
      )
    ) {
      throw new UserAgentError(
        UserAgentErrorCodes.NameTaken,
        'You already have an agent with this name.',
      );
    }

    if (!isOperator(caller)) {
      const quota = await this.quotas.quotaOf(caller.userId);
      if (quota.owned >= quota.quota) {
        throw new UserAgentError(
          UserAgentErrorCodes.QuotaReached,
          `You have ${quota.owned} of ${quota.quota} agents.`,
        );
      }
    }

    if (!(await this.hasRoom())) {
      throw new UserAgentError(
        UserAgentErrorCodes.NoRoom,
        'No room on the cluster right now. Try again in a while.',
      );
    }

    const agent = await this.deploy.createAgent({
      name,
      templateId: template.id,
      llmCredentialId: await this.modelFor(template),
      config: { ...(template.defaultConfig ?? {}) },
      resources: { ...template.defaultResources },
      knowledgeIds: [...(template.defaultKnowledgeIds ?? [])],
      isPublic: false,
      allowedOrigins: [],
      createdById: caller.userId,
    });
    this.logger.log(
      `Agent ${agent?.id ?? '?'} created by ${caller.userId} from template ${template.id}`,
    );
    return agent;
  }

  /**
   * Whether one more agent fits. Unknown capacity (cluster unreachable) does
   * not refuse: the deploy path already reports a pod that cannot start
   * (research R3).
   */
  private async hasRoom(): Promise<boolean> {
    const capacity = await this.status.getCapacity().catch(() => null);
    return !capacity || capacity.freeAgentSlots > 0;
  }

  /** The template as this caller may build from it, or null. */
  private async templateFor(
    caller: IAgentCreator,
    templateId: string,
  ): Promise<ITemplateData | null> {
    if (!templateId || isAssistantOwnTemplate({ id: templateId })) return null;
    if (isOperator(caller)) {
      const found = await this.visibility.find(
        party(caller),
        templateId,
        'see',
      );
      return found.ok ? found.template : null;
    }
    const offered = await this.templateAccess.offered(caller.userId);
    if (!offered.has(templateId)) return null;
    return this.templates.findById(templateId);
  }

  private async offeredTemplates(userId: string): Promise<ITemplateData[]> {
    const [offered, all] = await Promise.all([
      this.templateAccess.offered(userId),
      this.templates.findAll(),
    ]);
    return all.filter((t) => offered.has(t.id) && !isAssistantOwnTemplate(t));
  }

  /**
   * The template's model when it names one that is active and can chat
   * (RANCH-64, "model from the template"). Otherwise the one an operator's
   * New agent form starts on (RANCH-31, admin `defaultLlm`): the Rancher's
   * when it is active and can chat, else the earliest such credential. None
   * connected: none, as the form would.
   */
  private async modelFor(template: ITemplateData): Promise<string | null> {
    const [credentials, rancher] = await Promise.all([
      this.llms.findAll(),
      this.agents.findAdmin(),
    ]);
    const wanted = template.llmCredentialId ?? null;
    const picked = pickTemplateModel(
      credentials,
      wanted,
      rancher?.llmCredentialId ?? null,
    );
    if (wanted && picked !== wanted) {
      this.logger.warn(
        `Template ${template.id} names model ${wanted}, which is not active or cannot chat; the agent gets ${picked ?? 'none'}`,
      );
    }
    return picked;
  }

  private serialized<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const result = previous.then(run);
    const settled = result.then(
      () => undefined,
      () => undefined,
    );
    this.chains.set(key, settled);
    void settled.then(() => {
      if (this.chains.get(key) === settled) this.chains.delete(key);
    });
    return result;
  }
}

/** Owner and Admin build from what they see, uncounted (FR-014). */
function isOperator(caller: IAgentCreator): boolean {
  return (
    caller.role === UserRoleTypes.Owner || caller.role === UserRoleTypes.Admin
  );
}

function party(caller: IAgentCreator): ICallerParty {
  return { kind: 'person', userId: caller.userId, role: caller.role };
}

/**
 * The template's credential when it is active and can chat; otherwise
 * `pickModel`'s choice. A template's model is checked when it is saved, but
 * a credential can stop working afterwards, and an agent that cannot answer
 * is worse than one on another model.
 */
export function pickTemplateModel(
  credentials: Pick<
    ILlmCredentialData,
    'id' | 'status' | 'supportsChat' | 'createdAt'
  >[],
  templateLlmId: string | null,
  rancherLlmId: string | null,
): string | null {
  if (
    templateLlmId &&
    credentials.some(
      (c) => c.id === templateLlmId && c.status === 'active' && c.supportsChat,
    )
  ) {
    return templateLlmId;
  }
  return pickModel(credentials, rancherLlmId);
}

export function pickModel(
  credentials: Pick<
    ILlmCredentialData,
    'id' | 'status' | 'supportsChat' | 'createdAt'
  >[],
  rancherLlmId: string | null,
): string | null {
  const usable = credentials.filter(
    (c) => c.status === 'active' && c.supportsChat,
  );
  if (rancherLlmId && usable.some((c) => c.id === rancherLlmId)) {
    return rancherLlmId;
  }
  let earliest: (typeof usable)[number] | null = null;
  for (const c of usable) {
    if (!earliest || c.createdAt.getTime() < earliest.createdAt.getTime()) {
      earliest = c;
    }
  }
  return earliest?.id ?? null;
}
