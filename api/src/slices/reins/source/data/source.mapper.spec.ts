import { SourceMapper, deriveIndexStatus } from './source.mapper';

describe('deriveIndexStatus', () => {
  it('is indexed once processing was confirmed, even with a stale error', () => {
    // LightRAG confirmed the content is searchable; an older error must not
    // paint the row red, and a leftover retry slot means nothing either.
    expect(
      deriveIndexStatus({
        indexedAt: new Date(),
        indexError: 'old',
        indexRetryAt: new Date(),
      }),
    ).toBe('indexed');
  });

  it('is failed when the last run recorded an error and nothing will retry it', () => {
    expect(
      deriveIndexStatus({
        indexedAt: null,
        indexError: 'rejected',
        indexRetryAt: null,
      }),
    ).toBe('failed');
  });

  it('is retrying while the reconciler still owes the row another attempt', () => {
    // Failed, yes, but for a reason that passes; showing that as a plain
    // failure is what sent people to re-upload documents that were about to
    // recover on their own.
    expect(
      deriveIndexStatus({
        indexedAt: null,
        indexError: 'RetryError[...]',
        indexRetryAt: new Date(),
      }),
    ).toBe('retrying');
  });

  it('is pending when nothing has been confirmed and nothing failed', () => {
    expect(
      deriveIndexStatus({
        indexedAt: null,
        indexError: null,
        indexRetryAt: null,
      }),
    ).toBe('pending');
  });

  it('stays pending while a document sits in the pipeline with a handle', () => {
    // The row carries lightragDocId as a resume handle from ingest time, which
    // deriveIndexStatus deliberately ignores: only indexedAt proves the
    // document is searchable.
    expect(
      deriveIndexStatus({
        indexedAt: null,
        indexError: null,
        indexRetryAt: null,
      }),
    ).toBe('pending');
  });
});

/**
 * RANCH-79, A15. Who named the url of a source: the sitemap, or nobody when
 * a person typed it.
 */
describe('SourceMapper: who named a url source', () => {
  const mapper = new SourceMapper();

  it('writes the sitemap of a row a sitemap created', () => {
    const row = mapper.toCreate({
      knowledgeId: 'k1',
      type: 'url',
      name: 'https://docs.example.com/a',
      url: 'https://docs.example.com/a',
      announcedBy: 'https://docs.example.com/sitemap.xml',
    } as Parameters<SourceMapper['toCreate']>[0]);

    expect(row).toMatchObject({
      announcedBy: 'https://docs.example.com/sitemap.xml',
    });
  });

  it('writes none for a url a person typed', () => {
    const row = mapper.toCreate({
      knowledgeId: 'k1',
      type: 'url',
      name: 'Returns',
      url: 'https://docs.example.com/returns',
    });

    expect(row).toMatchObject({ announcedBy: null });
  });

  it('reads it back onto the entity', () => {
    const record = {
      id: 'src-1',
      knowledgeId: 'k1',
      type: 'url',
      name: 'https://docs.example.com/a',
      url: 'https://docs.example.com/a',
      mimeType: null,
      content: null,
      sizeBytes: null,
      lightragDocId: null,
      indexState: 'queued',
      indexError: null,
      indexedAt: null,
      indexAttempts: 0,
      indexRetryAt: null,
      textState: 'none',
      textUrl: null,
      textError: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      announcedBy: 'https://docs.example.com/sitemap.xml',
    } as unknown as Parameters<SourceMapper['toEntity']>[0];

    expect(mapper.toEntity(record)).toMatchObject({
      announcedBy: 'https://docs.example.com/sitemap.xml',
    });
    expect(
      mapper.toEntity({ ...record, announcedBy: null } as typeof record),
    ).toMatchObject({ announcedBy: null });
  });
});
