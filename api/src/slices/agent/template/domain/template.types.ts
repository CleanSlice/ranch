/** Who sees a template (RANCH-61, specs/047). */
export type TemplateAudienceTypes = 'private' | 'admins' | 'users';

export const TEMPLATE_AUDIENCES: readonly TemplateAudienceTypes[] = [
  'private',
  'admins',
  'users',
];

export function isTemplateAudience(v: unknown): v is TemplateAudienceTypes {
  return (
    typeof v === 'string' &&
    (TEMPLATE_AUDIENCES as readonly string[]).includes(v)
  );
}

export interface ITemplateData {
  id: string;
  name: string;
  description: string;
  image: string;
  defaultConfig: Record<string, unknown>;
  defaultResources: { cpu: string; memory: string };
  paddockConfig: Record<string, unknown>;
  defaultKnowledgeIds: string[];
  sourceUrl: string | null;
  sourceType: string | null;
  manifestJson: Record<string, unknown> | null;
  version: string | null;
  skillIds: string[];
  mcpServerIds: string[];
  /** Documents MCP tool names the template's agents get; null = every tool (CLEAN-209). */
  toolAllowlist: string[] | null;
  /** Bare user id of whoever created or installed it; null when unknown. */
  createdById: string | null;
  audience: TemplateAudienceTypes;
  /** The model its agents run on (RANCH-64); null leaves it to the creation. */
  llmCredentialId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ICreateTemplateData {
  name: string;
  description: string;
  image: string;
  defaultConfig?: Record<string, unknown>;
  defaultResources?: { cpu: string; memory: string };
  paddockConfig?: Record<string, unknown>;
  defaultKnowledgeIds?: string[];
  sourceUrl?: string;
  sourceType?: string;
  manifestJson?: Record<string, unknown>;
  version?: string;
  /** Never from a request body: the caller (RANCH-61). */
  createdById?: string | null;
  /** Default 'private'. */
  audience?: TemplateAudienceTypes;
  /** The model its agents run on (RANCH-64). */
  llmCredentialId?: string | null;
}

export interface IUpdateTemplateData {
  name?: string;
  description?: string;
  image?: string;
  defaultConfig?: Record<string, unknown>;
  defaultResources?: { cpu: string; memory: string };
  paddockConfig?: Record<string, unknown>;
  defaultKnowledgeIds?: string[];
  sourceUrl?: string | null;
  sourceType?: string | null;
  manifestJson?: Record<string, unknown> | null;
  version?: string | null;
  /** null clears it: the creation picks the model again (RANCH-64). */
  llmCredentialId?: string | null;
}
