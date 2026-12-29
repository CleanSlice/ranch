import { describe, expect, test } from 'bun:test';
import { toTemplateCard } from './templateCard.mapper';

const FULL = {
  id: 'docs-helper',
  name: 'Docs Helper',
  description: 'Answers from your documents.',
  useCase: 'documents' as const,
  longDescription: 'Reads the attached documents.\nNames the page it used.',
  needs: ['A knowledge base with your documents.'],
  exampleQuestions: ['How do I return an order?'],
  skills: 2,
  mcpServers: 1,
  knowledgeBases: 3,
  cpu: '1000m',
  memory: '2Gi',
};

describe('toTemplateCard', () => {
  test('reads a full card', () => {
    expect(toTemplateCard(FULL)).toEqual(FULL);
  });

  // An API of before these texts sends none of them; the card still opens.
  test('what is missing is empty', () => {
    expect(toTemplateCard({ id: 'bare', name: 'Bare' })).toEqual({
      id: 'bare',
      name: 'Bare',
      description: '',
      useCase: null,
      longDescription: '',
      needs: [],
      exampleQuestions: [],
      skills: 0,
      mcpServers: 0,
      knowledgeBases: 0,
      cpu: '',
      memory: '',
    });
  });

  test('a use case this console does not know reads as none', () => {
    expect(toTemplateCard({ ...FULL, useCase: 'cooking' })?.useCase).toBe(null);
  });

  test('without an id or a name it is no card', () => {
    expect(toTemplateCard({ name: 'Docs Helper' })).toBe(null);
    expect(toTemplateCard({ id: 'docs-helper' })).toBe(null);
    expect(toTemplateCard(null)).toBe(null);
  });
});
