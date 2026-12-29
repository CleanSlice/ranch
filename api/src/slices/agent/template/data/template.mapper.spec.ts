import type { Template } from '@prisma/client';
import { TemplateMapper } from './template.mapper';

/**
 * Every answer about a template is built from the entity this mapper makes
 * of a row, so this is where a stored manifest stops carrying a credential
 * (RANCH-79, write-only since CLEAN-275): a literal a manifest spelled out
 * is not in the entity, whichever route or tool reads it and whenever the
 * row was stored.
 */
const LITERAL = 'sk-live-do-not-leak-me';

const row = (over: Record<string, unknown>): Template =>
  ({
    id: 'docs-helper',
    name: 'Docs Helper',
    description: 'Answers from the documentation.',
    image: 'registry.example.com/runtime:1',
    defaultConfig: {},
    defaultResources: { cpu: '2000m', memory: '2Gi' },
    paddockConfig: {},
    defaultKnowledgeIds: [],
    exampleQuestions: [],
    useCase: null,
    longDescription: '',
    needs: [],
    sourceUrl: null,
    sourceType: 'git',
    manifestJson: null,
    version: '1.0.0',
    toolAllowlist: null,
    createdById: null,
    audience: 'private',
    llmCredentialId: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  }) as unknown as Template;

const manifest = (mcp: unknown[], extra: Record<string, unknown> = {}) => ({
  apiVersion: 'ranch/v1',
  kind: 'AgentTemplate',
  metadata: { id: 'docs-helper', name: 'Docs Helper', version: '1.0.0' },
  files: { agent: '.agent' },
  mcp,
  secrets: [{ name: 'MCP_TOOLS_AUTH', required: true }],
  ...extra,
});

describe('TemplateMapper.toEntity: a manifest as it is read', () => {
  const mapper = new TemplateMapper();

  it('carries no credential a manifest spelled out, and says one was written', () => {
    const entity = mapper.toEntity(
      row({
        manifestJson: manifest([
          {
            id: 'mcp-tools',
            url: 'https://tools.example.com/mcp',
            authType: 'bearer',
            authValue: LITERAL,
          },
        ]),
      }),
    );

    expect(JSON.stringify(entity)).not.toContain(LITERAL);
    expect(entity.manifestJson?.mcp).toEqual([
      {
        id: 'mcp-tools',
        url: 'https://tools.example.com/mcp',
        authType: 'bearer',
        authValueSet: true,
      },
    ]);
  });

  it('keeps a reference to a secret: it is a name, not a value', () => {
    const entity = mapper.toEntity(
      row({
        manifestJson: manifest([
          { id: 'mcp-tools', authValue: '$secret:MCP_TOOLS_AUTH' },
        ]),
      }),
    );

    expect(entity.manifestJson?.mcp).toEqual([
      { id: 'mcp-tools', authValue: '$secret:MCP_TOOLS_AUTH' },
    ]);
    expect(entity.manifestJson?.secrets).toEqual([
      { name: 'MCP_TOOLS_AUTH', required: true },
    ]);
  });

  it('leaves out any other secret-named field, at any depth', () => {
    const entity = mapper.toEntity(
      row({
        manifestJson: manifest(
          [{ id: 'mcp-tools', config: { token: LITERAL, region: 'eu' } }],
          { permissions: { apiKey: LITERAL, network: ['example.com'] } },
        ),
      }),
    );

    expect(JSON.stringify(entity)).not.toContain(LITERAL);
    expect(entity.manifestJson?.mcp).toEqual([
      { id: 'mcp-tools', config: { region: 'eu' }, authValueSet: false },
    ]);
    expect(entity.manifestJson?.permissions).toEqual({
      network: ['example.com'],
    });
  });

  it('leaves out a literal written under the credential name outside a tool server entry', () => {
    const entity = mapper.toEntity(
      row({
        manifestJson: manifest(
          [
            {
              id: 'mcp-tools',
              authValue: '$secret:MCP_TOOLS_AUTH',
              config: { authValue: LITERAL, region: 'eu' },
            },
          ],
          {
            permissions: { authValue: LITERAL, network: ['example.com'] },
            // A reference is a name only where an install resolves one.
            defaults: { authValue: '$secret:MCP_TOOLS_AUTH' },
          },
        ),
      }),
    );

    expect(JSON.stringify(entity)).not.toContain(LITERAL);
    expect(entity.manifestJson?.mcp).toEqual([
      {
        id: 'mcp-tools',
        authValue: '$secret:MCP_TOOLS_AUTH',
        config: { region: 'eu' },
      },
    ]);
    expect(entity.manifestJson?.permissions).toEqual({
      network: ['example.com'],
    });
    expect(entity.manifestJson?.defaults).toEqual({});
  });

  it('reads a manifest stored in its read form as it is: the flag stays', () => {
    const stored = manifest([
      { id: 'mcp-tools', authType: 'bearer', authValueSet: true },
      { id: 'mcp-other', authValue: '$secret:MCP_OTHER_AUTH' },
    ]);
    const once = mapper.toEntity(row({ manifestJson: stored }));

    expect(once.manifestJson).toEqual(stored);
    // And again, as a row read back and mapped a second time would be.
    expect(
      mapper.toEntity(row({ manifestJson: once.manifestJson })).manifestJson,
    ).toEqual(stored);
  });

  it('answers null for a template that has no manifest', () => {
    expect(
      mapper.toEntity(row({ manifestJson: null })).manifestJson,
    ).toBeNull();
  });
});

describe('TemplateMapper.toEntity: where a template came from', () => {
  const mapper = new TemplateMapper();

  it.each([
    [
      'a token as the user',
      `https://${LITERAL}@git.example.com/templates/docs-helper.git`,
      'https://git.example.com/templates/docs-helper.git',
    ],
    [
      'a user and a password',
      `https://deploy:${LITERAL}@git.example.com/templates/docs-helper.git`,
      'https://git.example.com/templates/docs-helper.git',
    ],
    [
      'a token in the query',
      `https://git.example.com/templates/docs-helper.git?private_token=${LITERAL}`,
      'https://git.example.com/templates/docs-helper.git',
    ],
    [
      'a token after the hash, beside one as the user',
      `https://${LITERAL}@git.example.com/templates/docs-helper.git#${LITERAL}`,
      'https://git.example.com/templates/docs-helper.git',
    ],
    [
      'a password in an ssh address',
      `ssh://git:${LITERAL}@git.example.com/templates/docs-helper.git`,
      'ssh://git@git.example.com/templates/docs-helper.git',
    ],
  ])('carries no credential from %s', (_what, stored, read) => {
    const entity = mapper.toEntity(row({ sourceUrl: stored }));
    expect(entity.sourceUrl).toBe(read);
    expect(JSON.stringify(entity)).not.toContain(LITERAL);
  });

  it.each([
    'https://git.example.com/templates/docs-helper.git',
    'git@git.example.com:templates/docs-helper.git',
    'ssh://git@git.example.com/templates/docs-helper.git',
  ])('leaves %s as it is', (url) => {
    expect(mapper.toEntity(row({ sourceUrl: url })).sourceUrl).toBe(url);
  });

  it('answers null when none is recorded', () => {
    expect(mapper.toEntity(row({ sourceUrl: null })).sourceUrl).toBeNull();
  });
});

describe('TemplateMapper: the texts of a template (RANCH-117)', () => {
  const mapper = new TemplateMapper();

  it('reads the three columns', () => {
    const texts = {
      useCase: 'documents',
      longDescription: 'First line.\nSecond line.',
      needs: ['A knowledge base with your documents.'],
    };
    expect(mapper.toEntity(row(texts))).toMatchObject(texts);
  });

  it('reads an unknown stored use case as not set', () => {
    expect(mapper.toEntity(row({ useCase: 'sales' })).useCase).toBeNull();
  });

  it('fills the texts a new template came without', () => {
    expect(
      mapper.toCreate({
        name: 'Docs Helper',
        description: 'Answers from the documentation.',
        image: 'registry.example.com/runtime:1',
      }),
    ).toMatchObject({ useCase: null, longDescription: '', needs: [] });
  });
});
