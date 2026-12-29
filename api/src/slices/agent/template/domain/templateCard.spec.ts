import type { ITemplateData } from './template.types';
import { templateCardOf } from './templateCard';

/**
 * What a person choosing a template is told about it (RANCH-117): the offer
 * of a new agent today, and the catalogue anybody on the internet can read.
 */
const MARKER = 'not-for-guests';

const template: ITemplateData = {
  id: 'docs-helper',
  name: 'Docs Helper',
  description: 'Answers questions from your documents.',
  image: `registry.example.com/${MARKER}:1`,
  defaultConfig: { persona: MARKER },
  defaultResources: { cpu: '500m', memory: '1Gi' },
  paddockConfig: { judge: MARKER },
  defaultKnowledgeIds: [`kb-${MARKER}`],
  exampleQuestions: ['How do I install it?'],
  useCase: 'documents',
  longDescription: 'First line.\nSecond line.',
  needs: ['A knowledge base with your documents.'],
  sourceUrl: `https://git.example.com/${MARKER}.git`,
  sourceType: MARKER,
  manifestJson: { metadata: { author: MARKER } },
  version: MARKER,
  skillIds: [`skill-1-${MARKER}`, `skill-2-${MARKER}`],
  mcpServerIds: [`mcp-1-${MARKER}`, `mcp-2-${MARKER}`, `mcp-3-${MARKER}`],
  toolAllowlist: [MARKER],
  createdById: MARKER,
  audience: 'users',
  llmCredentialId: MARKER,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe('templateCardOf', () => {
  it('has exactly these fields', () => {
    const keys = Object.keys(templateCardOf(template, null)).sort();
    expect({
      'Guests will read every field of a card. The fields are': keys,
    }).toEqual({
      'Guests will read every field of a card. The fields are': [
        'cpu',
        'description',
        'exampleQuestions',
        'id',
        'knowledgeBases',
        'longDescription',
        'mcpServers',
        'memory',
        'name',
        'needs',
        'official',
        'pictureUrl',
        'skills',
        'useCase',
      ],
    });
  });

  it('carries the texts, and only counts what the template brings', () => {
    const url = '/templates/docs-helper/picture?v=0f3c';
    expect(templateCardOf(template, url)).toEqual({
      id: 'docs-helper',
      name: 'Docs Helper',
      description: 'Answers questions from your documents.',
      useCase: 'documents',
      longDescription: 'First line.\nSecond line.',
      needs: ['A knowledge base with your documents.'],
      exampleQuestions: ['How do I install it?'],
      skills: 2,
      mcpServers: 3,
      knowledgeBases: 1,
      cpu: '500m',
      memory: '1Gi',
      pictureUrl: url,
      official: true,
    });
  });

  it('tells nothing about who made the template or how it is built', () => {
    expect(JSON.stringify(templateCardOf(template, null))).not.toContain(
      MARKER,
    );
  });

  it('gives empty strings when no resources are stored', () => {
    const bare = {
      ...template,
      defaultResources: {} as ITemplateData['defaultResources'],
    };
    expect(templateCardOf(bare, null)).toMatchObject({ cpu: '', memory: '' });
  });
});
