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

/** An empty chat offers this many questions, each this long at most (RANCH-108). */
export const EXAMPLE_QUESTIONS_MAX = 4;
export const EXAMPLE_QUESTION_LENGTH_MAX = 200;

/**
 * What a template is for (RANCH-117). The DTOs validate against this tuple
 * and Swagger publishes it as the enum.
 */
export const TEMPLATE_USE_CASES = [
  'support',
  'research',
  'documents',
  'data',
  'marketing',
  'commerce',
  'website',
  'development',
  'testing',
  'general',
] as const;

export type TemplateUseCaseTypes = (typeof TEMPLATE_USE_CASES)[number];

export function isTemplateUseCase(v: unknown): v is TemplateUseCaseTypes {
  return (
    typeof v === 'string' &&
    (TEMPLATE_USE_CASES as readonly string[]).includes(v)
  );
}

/** About 300 words, and about 500 tokens for each template a tool lists. */
export const LONG_DESCRIPTION_MAX = 2000;
/** A knowledge base, a key, a tool server, a website permission, plus two. */
export const NEEDS_MAX = 6;
/** One sentence, as long as an example question may be. */
export const NEED_LENGTH_MAX = 200;

export interface ITemplateData {
  id: string;
  name: string;
  description: string;
  image: string;
  defaultConfig: Record<string, unknown>;
  defaultResources: { cpu: string; memory: string };
  paddockConfig: Record<string, unknown>;
  defaultKnowledgeIds: string[];
  /** What an empty chat with one of its agents offers to ask (RANCH-108). */
  exampleQuestions: string[];
  /** What people choosing a template read (RANCH-117); a null use case is "not set". */
  useCase: TemplateUseCaseTypes | null;
  longDescription: string;
  needs: string[];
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
  exampleQuestions?: string[];
  useCase?: TemplateUseCaseTypes | null;
  longDescription?: string | null;
  needs?: string[] | null;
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
  /** null and '' clear it, as null, '' and [] clear the texts below (RANCH-117). */
  description?: string | null;
  image?: string;
  defaultConfig?: Record<string, unknown>;
  defaultResources?: { cpu: string; memory: string };
  paddockConfig?: Record<string, unknown>;
  defaultKnowledgeIds?: string[];
  exampleQuestions?: string[] | null;
  useCase?: TemplateUseCaseTypes | null;
  longDescription?: string | null;
  needs?: string[] | null;
  sourceUrl?: string | null;
  sourceType?: string | null;
  manifestJson?: Record<string, unknown> | null;
  version?: string | null;
  /** null clears it: the creation picks the model again (RANCH-64). */
  llmCredentialId?: string | null;
}
