import type { ICreateTemplateData, ITemplateData } from '../domain/template.types';

/**
 * What a saved template hands to the edit form and to its copy: everything a
 * save writes. `Required` makes a new field a type error here until it is
 * added, because a field left out is wiped by the next save of any other.
 * Who sees it is not among them: that is changed on its own, and a copy
 * starts private.
 */
export function templateInput(t: ITemplateData): Required<Omit<ICreateTemplateData, 'audience'>> {
  return {
    name: t.name,
    description: t.description,
    image: t.image,
    defaultConfig: t.defaultConfig,
    defaultResources: t.defaultResources,
    defaultKnowledgeIds: t.defaultKnowledgeIds,
    exampleQuestions: t.exampleQuestions,
    useCase: t.useCase,
    longDescription: t.longDescription,
    needs: t.needs,
    llmCredentialId: t.llmCredentialId,
  };
}

/** Fills a field that takes one per line: the API lets an entry hold a line break, the field would split it. */
export function linesText(entries: string[]): string {
  return entries.map((entry) => entry.replace(/\s*[\r\n]\s*/g, ' ')).join('\n');
}

/** The entries of a field that takes one per line. */
export function textLines(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** The API's limit for one example question and one need. */
const LINE_LENGTH_MAX = 200;

export function linesProblem(lines: string[], max: number, noun: string): string | undefined {
  if (lines.length > max) return `At most ${max} ${noun}s, one per line`;
  if (lines.some((line) => line.length > LINE_LENGTH_MAX)) {
    return `A ${noun} can have up to ${LINE_LENGTH_MAX} characters`;
  }
}
