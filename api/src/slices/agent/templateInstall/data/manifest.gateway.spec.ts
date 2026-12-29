import { BadRequestException } from '@nestjs/common';
import * as YAML from 'yaml';
import { ManifestGateway } from './manifest.gateway';

/**
 * A manifest is somebody else's file: what it names is checked before
 * anything is read or written on its word (RANCH-79).
 */
const manifest = (over: {
  id?: unknown;
  files?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}): string =>
  YAML.stringify({
    apiVersion: 'ranch/v1',
    kind: 'AgentTemplate',
    metadata: {
      id: 'id' in over ? over.id : 'docs-helper',
      name: 'Docs Helper',
      version: '1.0.0',
      description: 'Answers from the documentation.',
      ...over.metadata,
    },
    files: over.files ?? { agent: '.agent' },
  });

const refusal = (source: string): BadRequestException => {
  try {
    new ManifestGateway().parse(source);
  } catch (err) {
    if (err instanceof BadRequestException) return err;
    throw err;
  }
  throw new Error('the manifest was accepted');
};

const messageOf = (err: BadRequestException): string => {
  const body = err.getResponse();
  return typeof body === 'string'
    ? body
    : String((body as { message?: unknown }).message);
};

const codeOf = (err: BadRequestException): unknown => {
  const body = err.getResponse();
  return typeof body === 'string'
    ? undefined
    : (body as { code?: unknown }).code;
};

describe('ManifestGateway: metadata.id is one path segment', () => {
  it.each([
    ['a separator', 'support/skills'],
    ['a backslash', 'support\\skills'],
    ['a parent segment', '../support'],
    ['a leading dot', '.support'],
    ['a dot alone', '.'],
    ['two dots', '..'],
    ['a space', 'support bot'],
    ['a percent escape', 'support%2Fskills'],
    ['a null byte', 'support\u0000'],
    ['a trailing newline', 'support\n'],
    ['more than 64 characters', 'a'.repeat(65)],
  ])('refuses an id with %s', (_what, id) => {
    const err = refusal(manifest({ id }));
    expect(err.getStatus()).toBe(400);
    expect(codeOf(err)).toBe('TEMPLATE_ID_SHAPE');
    expect(messageOf(err)).toContain('metadata.id');
    expect(messageOf(err)).toContain('64 characters at most');
  });

  it.each([
    ['a generated id', 'template-0b9f6a3e-6c1d-4f0e-9d7a-2f1c3b4a5d6e'],
    ['a slug', 'docs-helper'],
    ['dots and underscores inside', 'docs_helper.v2'],
    ['64 characters', 'a'.repeat(64)],
  ])('accepts %s', (_what, id) => {
    expect(new ManifestGateway().parse(manifest({ id })).metadata.id).toBe(id);
  });

  it('still says a missing id is required, with the other faults', () => {
    const err = refusal(manifest({ id: '' }));
    expect(messageOf(err)).toContain('metadata.id: required');
  });
});

describe('ManifestGateway: the texts in metadata (RANCH-117)', () => {
  const parse = (metadata: Record<string, unknown>) =>
    new ManifestGateway().parse(manifest({ metadata })).metadata;

  it('accepts an empty description', () => {
    expect(parse({ description: '' }).description).toBe('');
  });

  it.each([
    ['missing', undefined],
    ['empty in YAML', null],
    ['a number', 7],
  ])('refuses a description that is %s', (_what, description) => {
    const err = refusal(manifest({ metadata: { description } }));
    expect(messageOf(err)).toContain('metadata.description');
  });

  it.each(['name', 'version'])('still refuses an empty %s', (key) => {
    const err = refusal(manifest({ metadata: { [key]: '' } }));
    expect(messageOf(err)).toContain(`metadata.${key}: required`);
  });

  it('is not refused for a use case no template can have', () => {
    expect(parse({ useCase: 'sales' }).useCase).toBe('sales');
  });

  it('refuses a value that holds itself, which no row or answer can keep', () => {
    const source = manifest({}).replace(
      'metadata:',
      'metadata:\n  needs: &all [*all]',
    );
    expect(refusal(source).getStatus()).toBe(400);
  });
});

describe('ManifestGateway: files.agent and files.paddock are paths inside the archive', () => {
  const OUTSIDE: [string, string][] = [
    ['an absolute path', '/var/lib/ranch'],
    ['a drive path', 'C:\\ranch\\data'],
    ['a drive path with slashes', 'c:/ranch/data'],
    ['a share path', '\\\\host\\share'],
    ['a parent path', '../other'],
    ['a parent path with backslashes', '..\\other'],
    ['a parent segment further in', '.agent/../../other'],
    ['a null byte', '.agent\u0000'],
  ];

  it.each(OUTSIDE)('refuses files.agent with %s', (_what, agent) => {
    const err = refusal(manifest({ files: { agent } }));
    expect(err.getStatus()).toBe(400);
    expect(codeOf(err)).toBe('TEMPLATE_PATH_OUTSIDE_ARCHIVE');
    expect(messageOf(err)).toContain('files.agent');
  });

  it.each(OUTSIDE)('refuses files.paddock with %s', (_what, paddock) => {
    const err = refusal(manifest({ files: { agent: '.agent', paddock } }));
    expect(err.getStatus()).toBe(400);
    expect(codeOf(err)).toBe('TEMPLATE_PATH_OUTSIDE_ARCHIVE');
    expect(messageOf(err)).toContain('files.paddock');
  });

  it('does not repeat the path it refused', () => {
    const err = refusal(manifest({ files: { agent: '/var/lib/ranch' } }));
    expect(JSON.stringify(err.getResponse())).not.toContain('/var/lib/ranch');
  });

  it('refuses a paddock that is not a path at all', () => {
    const err = refusal(manifest({ files: { agent: '.agent', paddock: 5 } }));
    expect(messageOf(err)).toContain('files.paddock');
  });

  it.each([
    ['the usual names', { agent: '.agent', paddock: '.paddock' }],
    ['a nested directory', { agent: 'template/agent' }],
    ['a leading ./', { agent: './.agent', paddock: './.paddock' }],
    ['the archive root itself', { agent: '.' }],
    ['a name that only starts with two dots', { agent: '..agent' }],
    ['no paddock', { agent: '.agent', paddock: null }],
  ])('accepts %s', (_what, files) => {
    expect(new ManifestGateway().parse(manifest({ files })).files.agent).toBe(
      files.agent,
    );
  });
});
