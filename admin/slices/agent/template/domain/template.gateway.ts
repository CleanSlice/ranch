import type {
  ICreateTemplateData,
  IRestartAgentsResult,
  ITemplateData,
  IUpdateTemplateData,
  TemplateAudienceTypes,
} from './template.types';

/**
 * Contract for the templates API. Implemented by `TemplateGateway`.
 * `restartAgents` hits the agent controller (to avoid a Template↔Agent module
 * cycle server-side) but lives here so the store stays SDK-free.
 */
export abstract class ITemplateGateway {
  abstract findAll(): Promise<ITemplateData[]>;
  abstract findById(id: string): Promise<ITemplateData | null>;
  abstract create(input: ICreateTemplateData): Promise<ITemplateData>;
  abstract update(id: string, input: IUpdateTemplateData): Promise<ITemplateData>;
  abstract remove(id: string): Promise<void>;
  abstract setSkills(id: string, skillIds: string[]): Promise<ITemplateData>;
  abstract setMcps(id: string, mcpServerIds: string[]): Promise<ITemplateData>;
  /** Limit the Documents MCP tools the template's agents get; null = every tool (CLEAN-209). */
  abstract setTools(id: string, toolNames: string[] | null): Promise<ITemplateData>;
  abstract restartAgents(templateId: string): Promise<IRestartAgentsResult>;
  /**
   * Change who sees it (RANCH-61). Throws TemplateAudienceHasUserAgents when
   * lowering it from users would leave Users' agents and `agents` is absent.
   */
  abstract setAudience(
    id: string,
    audience: TemplateAudienceTypes,
    opts?: { agents?: 'keep' | 'deny'; version?: string },
  ): Promise<ITemplateData>;
}
