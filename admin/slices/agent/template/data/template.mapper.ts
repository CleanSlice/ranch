import type {
  CreateTemplateDto,
  UpdateTemplateDto,
} from '#api/data/repositories/api/types.gen';
import type {
  ICreateTemplateData,
  IRestartAgentsResult,
  ITemplateCreator,
  ITemplateData,
  ITemplateResources,
  ITemplateUserAgent,
  IUpdateTemplateData,
  TemplateAudienceTypes,
} from '../domain/template.types';
import { TEMPLATE_USE_CASES, type TemplateUseCase } from '../utils/templateCover';

const AUDIENCES: readonly TemplateAudienceTypes[] = ['private', 'admins', 'users'];

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

function strList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string')
    : [];
}

/** Maps the templates API onto domain shapes; reads responses defensively. */
export class TemplateMapper {
  toEntity(raw: unknown): ITemplateData | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') return null;
    return {
      id: o.id,
      name: str(o.name),
      description: str(o.description),
      image: str(o.image),
      defaultConfig:
        o.defaultConfig && typeof o.defaultConfig === 'object'
          ? (o.defaultConfig as Record<string, unknown>)
          : {},
      defaultResources: this.toResources(o.defaultResources),
      defaultKnowledgeIds: strList(o.defaultKnowledgeIds),
      exampleQuestions: strList(o.exampleQuestions),
      useCase: TEMPLATE_USE_CASES.includes(o.useCase as TemplateUseCase)
        ? (o.useCase as TemplateUseCase)
        : null,
      longDescription: str(o.longDescription),
      needs: strList(o.needs),
      skillIds: strList(o.skillIds),
      mcpServerIds: strList(o.mcpServerIds),
      // An older API build sends none → every tool (CLEAN-209).
      toolAllowlist: Array.isArray(o.toolAllowlist) ? strList(o.toolAllowlist) : null,
      // An older API build sends none: nothing is locked.
      assistantDependency: o.assistantDependency === true,
      official: o.official === true,
      assistantOwn: o.assistantOwn === true,
      // An unknown value reads as the narrowest audience (RANCH-61).
      audience: AUDIENCES.includes(o.audience as TemplateAudienceTypes)
        ? (o.audience as TemplateAudienceTypes)
        : 'private',
      // An older API build sends none: the creation picks the model.
      llmCredentialId: typeof o.llmCredentialId === 'string' ? o.llmCredentialId : null,
      createdBy: 'createdBy' in o ? this.toCreator(o.createdBy) : undefined,
      createdByMe: 'createdByMe' in o ? o.createdByMe === true : undefined,
      createdByOwner: o.createdByOwner === true,
      // An older API build sends none: every operator could change it.
      canManage: 'canManage' in o ? o.canManage === true : true,
      createdAt: str(o.createdAt),
      updatedAt: str(o.updatedAt),
    };
  }

  toList(raw: unknown): ITemplateData[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toEntity(item))
      .filter((t): t is ITemplateData => t !== null);
  }

  toRestartResult(raw: unknown): IRestartAgentsResult {
    if (!raw || typeof raw !== 'object') {
      return { restarted: 0, failed: 0, total: 0 };
    }
    const o = raw as Record<string, unknown>;
    return {
      restarted: num(o.restarted),
      failed: num(o.failed),
      total: num(o.total),
    };
  }

  toCreateDto(input: ICreateTemplateData): CreateTemplateDto {
    return {
      name: input.name,
      description: input.description,
      image: input.image,
      defaultConfig: input.defaultConfig,
      defaultResources: this.toResourcesDto(input.defaultResources),
      defaultKnowledgeIds: input.defaultKnowledgeIds,
      exampleQuestions: input.exampleQuestions,
      // The SDK has an enum whose values are these words.
      useCase: input.useCase as CreateTemplateDto['useCase'],
      longDescription: input.longDescription,
      needs: input.needs,
      audience: input.audience,
      llmCredentialId: input.llmCredentialId,
    };
  }

  /** The agents a 409 TEMPLATE_AUDIENCE_HAS_USER_AGENTS names. */
  toUserAgents(raw: unknown): ITemplateUserAgent[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const a = item as Record<string, unknown>;
      if (typeof a.id !== 'string' || typeof a.ownerId !== 'string') return [];
      return [
        {
          id: a.id,
          name: str(a.name),
          ownerId: a.ownerId,
          ownerName: typeof a.ownerName === 'string' ? a.ownerName : null,
        },
      ];
    });
  }

  toUpdateDto(input: IUpdateTemplateData): UpdateTemplateDto {
    return {
      name: input.name,
      description: input.description,
      image: input.image,
      defaultConfig: input.defaultConfig,
      defaultResources: this.toResourcesDto(input.defaultResources),
      defaultKnowledgeIds: input.defaultKnowledgeIds,
      exampleQuestions: input.exampleQuestions,
      useCase: input.useCase as UpdateTemplateDto['useCase'],
      longDescription: input.longDescription,
      needs: input.needs,
      llmCredentialId: input.llmCredentialId,
    };
  }

  /** Anything but a creator object with an id reads as "not recorded". */
  private toCreator(raw: unknown): ITemplateCreator | null {
    if (!raw || typeof raw !== 'object') return null;
    const c = raw as Record<string, unknown>;
    if (typeof c.id !== 'string') return null;
    return {
      id: c.id,
      name: typeof c.name === 'string' ? c.name : null,
      email: typeof c.email === 'string' ? c.email : null,
    };
  }

  private toResources(raw: unknown): ITemplateResources {
    const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return { cpu: str(r.cpu), memory: str(r.memory) };
  }

  // `ITemplateResources` is an interface, which TS won't assign to the DTO's
  // index-signature type; a plain object literal satisfies it.
  private toResourcesDto(
    r: ITemplateResources | undefined,
  ): Record<string, unknown> | undefined {
    return r ? { cpu: r.cpu, memory: r.memory } : undefined;
  }
}
