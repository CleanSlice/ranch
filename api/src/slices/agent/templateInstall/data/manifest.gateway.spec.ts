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
}): string =>
  YAML.stringify({
    apiVersion: 'ranch/v1',
    kind: 'AgentTemplate',
    metadata: {
      id: 'id' in over ? over.id : 'docs-helper',
      name: 'Docs Helper',
      version: '1.0.0',
      description: 'Answers from the documentation.',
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
