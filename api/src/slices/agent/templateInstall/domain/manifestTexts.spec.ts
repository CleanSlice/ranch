import { textsFromManifest } from './manifestTexts';
import type { IManifestMetadata } from './templateInstall.types';

const metadata = (texts: Record<string, unknown> = {}): IManifestMetadata => ({
  id: 'docs-helper',
  name: 'Docs Helper',
  version: '1.0.0',
  description: 'Answers from the documentation.',
  ...texts,
});

const ACCEPTED = {
  useCase: 'documents',
  longDescription: 'Reads your documents.\n\n  Answers with the page.\n',
  needs: ['A knowledge base with your documents.'],
  exampleQuestions: ['How do I install it?'],
};

/** RANCH-117: the texts of a template travel in its file. */
describe('textsFromManifest', () => {
  it('returns the texts the file has, as they are', () => {
    expect(textsFromManifest(metadata(ACCEPTED))).toEqual({
      texts: ACCEPTED,
      warnings: [],
    });
  });

  it('returns only the keys the file has', () => {
    const { texts, warnings } = textsFromManifest(
      metadata({ needs: ACCEPTED.needs }),
    );
    expect(Object.keys(texts)).toEqual(['needs']);
    expect(warnings).toEqual([]);
  });

  it('says nothing about a file made before the texts', () => {
    expect(textsFromManifest(metadata())).toEqual({ texts: {}, warnings: [] });
  });

  it('keeps the empty values, because they clear', () => {
    const empty = {
      useCase: null,
      longDescription: '',
      needs: [],
      exampleQuestions: [],
    };
    expect(textsFromManifest(metadata(empty))).toEqual({
      texts: empty,
      warnings: [],
    });
  });

  it.each([
    ['useCase', 'marker-sales'],
    ['longDescription', 'marker'.repeat(334)],
    ['needs', ['A key.', 'marker'.repeat(34)]],
    ['needs', ['marker', ' ']],
    ['needs', Array(7).fill('marker')],
    ['exampleQuestions', Array(5).fill('marker')],
    // What the database cannot store: a NUL, half of an emoji.
    ['longDescription', 'marker\0'],
    ['needs', ['A key.', 'marker\ud83d']],
  ])(
    'leaves out %s no template can hold whole, and keeps the rest',
    (key, value) => {
      const { texts, warnings } = textsFromManifest(
        metadata({ ...ACCEPTED, [key]: value }),
      );
      const rest: Record<string, unknown> = { ...ACCEPTED };
      delete rest[key];
      expect(texts).toEqual(rest);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(`metadata.${key}`);
      expect(warnings[0]).not.toContain('marker');
    },
  );

  // What the YAML parser can hand over for a key, by type.
  const circular: unknown[] = [];
  circular.push(circular);
  it.each([
    ['a number', 7],
    ['a boolean', true],
    ['a map', { marker: 'marker' }],
    ['a list of maps', [{ marker: 'marker' }]],
    ['a list of nothing', [null]],
    ['a list that holds itself', circular],
    ['a date', new Date(0)],
    ['a set', new Set(['marker'])],
    ['bytes', Buffer.from('marker')],
  ])('never throws on %s, and warns once for each key', (_what, value) => {
    const keys = Object.keys(ACCEPTED);
    const { texts, warnings } = textsFromManifest(
      metadata(Object.fromEntries(keys.map((key) => [key, value]))),
    );
    expect(texts).toEqual({});
    expect(warnings).toHaveLength(keys.length);
    expect(warnings.join()).not.toContain('marker');
  });
});
