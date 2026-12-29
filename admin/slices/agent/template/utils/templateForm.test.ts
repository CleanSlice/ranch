import { describe, expect, test } from 'bun:test';
import { TemplateMapper } from '../data/template.mapper';
import { linesProblem, linesText, templateInput, textLines } from './templateForm';

const saved = new TemplateMapper().toEntity({
  id: 'docs-helper',
  name: 'Docs Helper',
  description: 'Answers from your documents.',
  image: 'runtime:latest',
  defaultConfig: { maxTokens: 1500 },
  defaultResources: { cpu: '1000m', memory: '2Gi' },
  defaultKnowledgeIds: ['manuals'],
  exampleQuestions: ['Where is the price list?'],
  useCase: 'documents',
  longDescription: 'Reads the manuals.\n\nNames the page.',
  needs: ['A knowledge base with the manuals'],
  llmCredentialId: 'llm-1',
  audience: 'users',
  toolAllowlist: ['query_knowledge'],
})!;

describe('templateInput', () => {
  test('carries every field a save writes, so that saving one keeps the rest', () => {
    expect(templateInput(saved)).toEqual({
      name: 'Docs Helper',
      description: 'Answers from your documents.',
      image: 'runtime:latest',
      defaultConfig: { maxTokens: 1500 },
      defaultResources: { cpu: '1000m', memory: '2Gi' },
      defaultKnowledgeIds: ['manuals'],
      exampleQuestions: ['Where is the price list?'],
      useCase: 'documents',
      longDescription: 'Reads the manuals.\n\nNames the page.',
      needs: ['A knowledge base with the manuals'],
      llmCredentialId: 'llm-1',
    });
  });
});

describe('textLines', () => {
  test('one entry per line, without blank ones', () => {
    expect(textLines(' A model that can use tools \n\n   \nA knowledge base')).toEqual([
      'A model that can use tools',
      'A knowledge base',
    ]);
    expect(textLines('')).toEqual([]);
  });
});

describe('linesText', () => {
  test('an entry with a line break inside comes back from the form as one', () => {
    const needs = ['A calendar\nwith the holidays', 'A knowledge base \r\n\r\n with the manuals', 'A model'];
    expect(textLines(linesText(needs))).toEqual([
      'A calendar with the holidays',
      'A knowledge base with the manuals',
      'A model',
    ]);
    expect(linesText([])).toBe('');
  });
});

describe('linesProblem', () => {
  const line = (length: number) => 'a'.repeat(length);

  test('up to the limits there is none', () => {
    expect(linesProblem([], 6, 'need')).toBe(undefined);
    expect(linesProblem(Array(6).fill(line(200)), 6, 'need')).toBe(undefined);
  });

  test('says which limit is passed', () => {
    expect(linesProblem(Array(7).fill('One thing'), 6, 'need')).toBe('At most 6 needs, one per line');
    expect(linesProblem([line(201)], 6, 'need')).toBe('A need can have up to 200 characters');
    expect(linesProblem(Array(5).fill('One?'), 4, 'question')).toBe('At most 4 questions, one per line');
  });
});
