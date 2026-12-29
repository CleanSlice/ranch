import type { TemplateUseCase } from '../utils/templateCover';

/**
 * A template as a person choosing one gets it (RANCH-117). The texts are the
 * operator's own words, shown as received; what a template brings is counts
 * only.
 */
export interface ITemplateCard {
  id: string;
  name: string;
  /** One line, for the card. */
  description: string;
  useCase: TemplateUseCase | null;
  /** Plain text with its line breaks. */
  longDescription: string;
  /** What must be prepared before an agent made from it is useful. */
  needs: string[];
  exampleQuestions: string[];
  skills: number;
  mcpServers: number;
  knowledgeBases: number;
  /** Kubernetes quantities, as stored. */
  cpu: string;
  memory: string;
}
