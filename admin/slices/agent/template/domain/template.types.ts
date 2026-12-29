// Domain types for agent templates.
import type { TemplateUseCase } from '../utils/templateCover';

export interface ITemplateResources {
  cpu: string;
  memory: string;
}

/** Who sees a template (RANCH-61). */
export type TemplateAudienceTypes = 'private' | 'admins' | 'users';

/** Who created a template, as the API names them to an operator. */
export interface ITemplateCreator {
  id: string;
  /** Null for an account that has since been removed. */
  name: string | null;
  email: string | null;
}

/** An agent a User built from the template, named when its audience is lowered. */
export interface ITemplateUserAgent {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string | null;
}

export interface ITemplateData {
  id: string;
  name: string;
  description: string;
  image: string;
  defaultConfig: Record<string, unknown>;
  defaultResources: ITemplateResources;
  defaultKnowledgeIds: string[];
  /** What an empty chat with one of its agents offers to ask (RANCH-108). */
  exampleQuestions: string[];
  /** What it is for, on its card; null when not set (RANCH-117). */
  useCase: TemplateUseCase | null;
  /** Plain text with its line breaks, never markdown. */
  longDescription: string;
  /** What must be prepared before an agent made from it is useful. */
  needs: string[];
  skillIds: string[];
  mcpServerIds: string[];
  /** Documents MCP tool names agents of this template get; null = every tool (CLEAN-209). */
  toolAllowlist: string[] | null;
  /** The Ranch assistant is built from it: read-only to anybody but the Owner (CLEAN-271). */
  assistantDependency: boolean;
  /** Offered to Users, and not the assistant's own (RANCH-117). */
  official: boolean;
  /** The Ranch assistant itself is made from it: never a choice for another agent. */
  assistantOwn: boolean;
  /** Who sees it (RANCH-61). */
  audience: TemplateAudienceTypes;
  /** The LLM credential its agents run on; null when each creation picks one (RANCH-64). */
  llmCredentialId: string | null;
  /** Null when no creator is recorded; undefined from an older API build. */
  createdBy?: ITemplateCreator | null;
  /** The reader created it. */
  createdByMe?: boolean;
  /** Its creator is the Owner: the installation's own, with no mark. */
  createdByOwner?: boolean;
  /** The reader may change it: its creator or the Owner. */
  canManage: boolean;
  version?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ICreateTemplateData {
  name: string;
  description: string;
  image: string;
  defaultConfig?: Record<string, unknown>;
  defaultResources?: ITemplateResources;
  defaultKnowledgeIds?: string[];
  exampleQuestions?: string[];
  useCase?: TemplateUseCase | null;
  longDescription?: string;
  needs?: string[];
  /** Default private (RANCH-61). */
  audience?: TemplateAudienceTypes;
  /** Null: each creation picks one (RANCH-64). */
  llmCredentialId?: string | null;
}

export interface IUpdateTemplateData {
  name?: string;
  description?: string;
  image?: string;
  defaultConfig?: Record<string, unknown>;
  defaultResources?: ITemplateResources;
  defaultKnowledgeIds?: string[];
  exampleQuestions?: string[];
  useCase?: TemplateUseCase | null;
  longDescription?: string;
  needs?: string[];
  /** Null clears it: each creation picks one again (RANCH-64). */
  llmCredentialId?: string | null;
}

/** Result of restarting every agent that uses a template. */
export interface IRestartAgentsResult {
  restarted: number;
  failed: number;
  total: number;
}

/**
 * Lowering a template from Users while Users own agents built from it: the
 * API saved nothing and names the agents, so the person decides (RANCH-61).
 */
export class TemplateAudienceHasUserAgents extends Error {
  constructor(readonly agents: ITemplateUserAgent[]) {
    super('Users have agents built from this template.');
    this.name = 'TemplateAudienceHasUserAgents';
  }
}
