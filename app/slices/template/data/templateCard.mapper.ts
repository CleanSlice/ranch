import type { ITemplateCard } from '../domain/templateCard.types';
import { TEMPLATE_USE_CASES } from '../utils/templateCover';

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const count = (value: unknown) => (typeof value === 'number' ? value : 0);
const texts = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** Null without an id or a name; anything else that is missing reads as empty. */
export function toTemplateCard(raw: unknown): ITemplateCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== 'string' || typeof t.name !== 'string') return null;
  return {
    id: t.id,
    name: t.name,
    description: text(t.description),
    useCase: TEMPLATE_USE_CASES.find((known) => known === t.useCase) ?? null,
    longDescription: text(t.longDescription),
    needs: texts(t.needs),
    exampleQuestions: texts(t.exampleQuestions),
    skills: count(t.skills),
    mcpServers: count(t.mcpServers),
    knowledgeBases: count(t.knowledgeBases),
    cpu: text(t.cpu),
    memory: text(t.memory),
  };
}
