import { isOfficialTemplate } from './officialTemplate';
import type { ITemplateData, TemplateUseCaseTypes } from './template.types';

/** A template as a person choosing one sees it, a guest included (RANCH-117). */
export interface ITemplateCard {
  id: string;
  name: string;
  description: string;
  useCase: TemplateUseCaseTypes | null;
  longDescription: string;
  needs: string[];
  exampleQuestions: string[];
  /** Counts only: names and ids of what a template brings are for operators. */
  skills: number;
  mcpServers: number;
  knowledgeBases: number;
  cpu: string;
  memory: string;
  official: boolean;
}

/** Each field by name, never a spread: a new column must not reach a guest. */
export function templateCardOf(t: ITemplateData): ITemplateCard {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    useCase: t.useCase,
    longDescription: t.longDescription,
    needs: t.needs,
    exampleQuestions: t.exampleQuestions,
    skills: t.skillIds.length,
    mcpServers: t.mcpServerIds.length,
    knowledgeBases: t.defaultKnowledgeIds.length,
    cpu: t.defaultResources?.cpu ?? '',
    memory: t.defaultResources?.memory ?? '',
    official: isOfficialTemplate(t),
  };
}
