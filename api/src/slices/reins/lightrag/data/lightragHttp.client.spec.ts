import { Readable } from 'node:stream';
import {
  outsideAddressServiceFor,
  type IOutsideRequest,
} from '#/setup/outsideAddress';
import { classifyIndexFailure } from '../../source/domain/indexFailure';
import { LightragHttpClient } from './lightragHttp.client';
import {
  LightragClientError,
  LightragTimeoutError,
} from '../domain/lightrag.types';

type FetchImpl = typeof fetch;

type FetchMock = jest.Mock<Promise<Response>, [string, RequestInit?]>;

/** A LightRAG that takes the connection and never answers, until aborted. */
function hangingFetch(): FetchMock {
  return jest.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(
            Object.assign(new Error('This operation was aborted'), {
              name: 'AbortError',
            }),
          );
        });
      }),
  );
}

function makeClient(fetchImpl: FetchMock): LightragHttpClient {
  return new LightragHttpClient({
    resolveConfig: () =>
      Promise.resolve({
        url: 'http://lightrag:9621',
        apiKey: 'k',
        enabled: true,
      }),
    fetchImpl: fetchImpl as unknown as FetchImpl,
  });
}

describe('LightragHttpClient: a LightRAG that never answers', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('gives up on a query before the MCP client does, and says what it waited for', async () => {
    // The MCP client stops at 60 s with a transport error that reads as "MCP
    // is broken". Stopping first is what lets the tool answer in words.
    const client = makeClient(hangingFetch());

    const pending = client.query({ knowledgeId: 'k1', query: 'anything' });
    const outcome = expect(pending).rejects.toThrow(
      'LightRAG /query timed out after 50 s',
    );
    await jest.advanceTimersByTimeAsync(50_000);

    await outcome;
    await expect(pending).rejects.toBeInstanceOf(LightragTimeoutError);
  });

  it('does not give up on a query a second early', async () => {
    const client = makeClient(hangingFetch());
    let settled = false;

    const pending = client
      .query({ knowledgeId: 'k1', query: 'anything' })
      .catch(() => undefined)
      .finally(() => {
        settled = true;
      });
    await jest.advanceTimersByTimeAsync(49_000);
    expect(settled).toBe(false);

    await jest.advanceTimersByTimeAsync(1_000);
    await pending;
    expect(settled).toBe(true);
  });

  it('bounds the status reads the reconciler makes inside its lock', async () => {
    // One unbounded listDocuments and no reconcile pass ever runs again.
    const client = makeClient(hangingFetch());

    const documents = expect(client.listDocuments('k1')).rejects.toThrow(
      'LightRAG /documents timed out after 30 s',
    );
    const pipeline = expect(client.getPipelineStatus('k1')).rejects.toThrow(
      'LightRAG /documents/pipeline_status timed out after 30 s',
    );
    const track = expect(
      client.getTrackStatus('k1', 'track-9'),
    ).rejects.toBeInstanceOf(LightragTimeoutError);
    await jest.advanceTimersByTimeAsync(30_000);

    await Promise.all([documents, pipeline, track]);
  });

  it('hands the abort signal to fetch so the socket is released too', async () => {
    const fetchImpl = hangingFetch();
    const client = makeClient(fetchImpl);

    const pending = client.listDocuments('k1').catch(() => undefined);
    await jest.advanceTimersByTimeAsync(30_000);
    await pending;

    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.signal?.aborted).toBe(true);
  });
});

describe('LightragHttpClient: a LightRAG that answers', () => {
  it('returns the answer and leaves no timer behind', async () => {
    jest.useFakeTimers();
    try {
      const fetchImpl: FetchMock = jest.fn((_url: string) =>
        Promise.resolve(
          new Response(JSON.stringify({ statuses: {} }), { status: 200 }),
        ),
      );
      const client = makeClient(fetchImpl);

      expect(await client.listDocuments('k1')).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('passes any other failure through untouched', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string) =>
      Promise.reject<Response>(new TypeError('fetch failed')),
    );
    const client = makeClient(fetchImpl);

    const failure = client.listDocuments('k1');

    await expect(failure).rejects.toThrow('fetch failed');
    await expect(failure).rejects.not.toBeInstanceOf(LightragTimeoutError);
  });
});

// CLEAN-184: the agent path asks for what LightRAG found, never for what its
// model wrote. The structured route is preferred; the text-context route is
// the fallback for a deployment that predates it.
describe('LightragHttpClient.retrieveContext: passages, not prose (CLEAN-184)', () => {
  const AFS_ROW =
    'Headlights - adaptive Front-Lighting System (AFS) | - | - | - | Std | - | Std';

  const DATA_BODY = {
    status: 'success',
    message: 'Query processed successfully',
    data: {
      entities: [
        {
          entity_name: 'AFS',
          entity_type: 'feature',
          description: 'model-written summary, never forwarded',
          file_path: 'deck.docx',
          reference_id: '1',
        },
      ],
      relationships: [
        {
          src_id: 'AFS',
          tgt_id: '2.5 S Premium',
          description: 'standard on',
          keywords: 'lighting',
          weight: 1,
          file_path: 'deck.docx',
          reference_id: '1',
        },
      ],
      chunks: [
        {
          content: AFS_ROW,
          file_path: 'deck.docx',
          chunk_id: 'chunk-1',
          reference_id: '1',
        },
        { content: 'a chunk the server forgot to label' },
        {
          content: 'second',
          file_path: 'guide.md',
          chunk_id: 'chunk-2',
          reference_id: '2',
        },
      ],
      references: [
        { reference_id: '1', file_path: 'deck.docx' },
        { reference_id: '2', file_path: 'guide.md' },
      ],
    },
    metadata: { query_mode: 'naive' },
  };

  const CONTEXT_TEXT = [
    '-----Knowledge Graph Data (Entity):-----',
    '```json',
    '[{"entity":"AFS","type":"feature","description":"d","created_at":"x","file_path":"deck.docx"}]',
    '```',
    '',
    '-----Knowledge Graph Data (Relationship):-----',
    '```json',
    '[{"entity1":"AFS","entity2":"2.5 S Premium","description":"standard on","created_at":"x","file_path":"deck.docx"}]',
    '```',
    '',
    '-----Document Chunks (Each entry has a reference_id refer to the `Reference Document List`):-----',
    '```json',
    `[{"reference_id":"1","file_path":"deck.docx","content":${JSON.stringify(AFS_ROW)}},{"reference_id":"2","file_path":"guide.md","content":"second"}]`,
    '```',
    '',
    '-----Reference Document List (Each entry starts with a [reference_id]):-----',
    '```',
    '[1] deck.docx',
    '[2] guide.md',
    '```',
  ].join('\n');

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status });
  }

  function sentBody(
    fetchImpl: FetchMock,
    call: number,
  ): Record<string, unknown> {
    const init = fetchImpl.mock.calls[call][1];
    const body = init?.body;
    if (typeof body !== 'string')
      throw new Error('request body is not a string');
    return JSON.parse(body) as Record<string, unknown>;
  }

  it('asks /query/data for retrieval only and maps chunks, relations and references in order', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string) =>
      Promise.resolve(jsonResponse(DATA_BODY)),
    );
    const client = makeClient(fetchImpl);

    const result = await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'adaptive headlights trims',
    });

    expect(fetchImpl.mock.calls[0][0]).toBe('http://lightrag:9621/query/data');
    expect(sentBody(fetchImpl, 0)).toEqual({
      query: 'adaptive headlights trims',
      mode: 'naive',
      top_k: 20,
      chunk_top_k: 12,
      include_references: true,
    });
    expect(result.via).toBe('query_data');
    // The unlabelled chunk is dropped; the order of the rest is the server's.
    expect(result.chunks).toEqual([
      { text: AFS_ROW, filePath: 'deck.docx', chunkId: 'chunk-1' },
      { text: 'second', filePath: 'guide.md', chunkId: 'chunk-2' },
    ]);
    expect(result.relations).toEqual([
      { source: 'AFS', target: '2.5 S Premium', description: 'standard on' },
    ]);
    expect(result.references).toEqual([
      { referenceId: '1', filePath: 'deck.docx' },
      { referenceId: '2', filePath: 'guide.md' },
    ]);
    expect(JSON.stringify(result)).not.toContain('model-written summary');
  });

  it('treats status "failure" (nothing matched) as an empty result, not an error', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string) =>
      Promise.resolve(
        jsonResponse({
          status: 'failure',
          message: 'No relevant context found for the query.',
          data: {},
          metadata: { failure_reason: 'no_results' },
        }),
      ),
    );
    const client = makeClient(fetchImpl);

    const result = await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'nothing',
    });

    expect(result).toEqual({
      chunks: [],
      relations: [],
      references: [],
      via: 'query_data',
    });
  });

  // CLEAN-203. A Source stores LightRAG's track id; the `ids` filter wants
  // the document id behind it. Sending the track id matched nothing, and the
  // agent told a person the 2026 manual had no tire-pressure section.
  it('resolves a track id to the document ids LightRAG filters on, and passes a doc id through', async () => {
    const fetchImpl: FetchMock = jest.fn((url: string) => {
      if (url.endsWith('/documents/track_status/insert_1')) {
        return Promise.resolve(
          jsonResponse({
            documents: [{ id: 'doc-aaa', status: 'processed' }],
          }),
        );
      }
      return Promise.resolve(jsonResponse(DATA_BODY));
    });
    const client = makeClient(fetchImpl);

    await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'AFS row',
      docIds: ['insert_1', 'doc-bbb'],
    });

    const urls = fetchImpl.mock.calls.map((c) => c[0]);
    expect(urls.filter((u) => u.includes('/documents/track_status/'))).toEqual([
      'http://lightrag:9621/documents/track_status/insert_1',
    ]);
    const data = urls.findIndex((u) => u.endsWith('/query/data'));
    expect(sentBody(fetchImpl, data)).toMatchObject({
      ids: ['doc-aaa', 'doc-bbb'],
    });
  });

  it('returns nothing, without asking LightRAG, when no named document resolves', async () => {
    const fetchImpl: FetchMock = jest.fn((url: string) =>
      Promise.resolve(
        url.includes('/documents/track_status/')
          ? new Response('not found', { status: 404 })
          : jsonResponse(DATA_BODY),
      ),
    );
    const client = makeClient(fetchImpl);

    const result = await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'AFS row',
      docIds: ['upload_gone'],
    });

    expect(result).toEqual({
      chunks: [],
      relations: [],
      references: [],
      via: 'query_data',
    });
    expect(fetchImpl.mock.calls.some((c) => c[0].endsWith('/query/data'))).toBe(
      false,
    );
  });

  it('sends no `ids` and looks up no track status when no filter was asked for', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string) =>
      Promise.resolve(jsonResponse(DATA_BODY)),
    );
    const client = makeClient(fetchImpl);

    await client.retrieveContext({ knowledgeId: 'k1', query: 'AFS row' });
    await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'AFS row',
      docIds: [],
    });

    expect(fetchImpl.mock.calls.map((c) => c[0])).toEqual([
      'http://lightrag:9621/query/data',
      'http://lightrag:9621/query/data',
    ]);
    expect(sentBody(fetchImpl, 0)).not.toHaveProperty('ids');
    expect(sentBody(fetchImpl, 1)).not.toHaveProperty('ids');
  });

  it('falls back to /query with only_need_context when /query/data is missing (404)', async () => {
    const fetchImpl: FetchMock = jest.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/query/data')
          ? new Response('Not Found', { status: 404 })
          : jsonResponse({ response: CONTEXT_TEXT, references: [] }),
      ),
    );
    const client = makeClient(fetchImpl);

    const result = await client.retrieveContext({
      knowledgeId: 'k1',
      query: 'adaptive headlights',
    });

    expect(fetchImpl.mock.calls[1][0]).toBe('http://lightrag:9621/query');
    expect(sentBody(fetchImpl, 1)).toMatchObject({
      query: 'adaptive headlights',
      mode: 'naive',
      only_need_context: true,
    });
    expect(result.via).toBe('only_need_context');
    expect(result.chunks).toEqual([
      { text: AFS_ROW, filePath: 'deck.docx', chunkId: null },
      { text: 'second', filePath: 'guide.md', chunkId: null },
    ]);
    expect(result.relations).toEqual([
      { source: 'AFS', target: '2.5 S Premium', description: 'standard on' },
    ]);
    expect(result.references).toEqual([
      { referenceId: '1', filePath: 'deck.docx' },
      { referenceId: '2', filePath: 'guide.md' },
    ]);
  });

  it('fails loudly when the fallback text has no Document Chunks block', async () => {
    const fetchImpl: FetchMock = jest.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/query/data')
          ? new Response('Not Found', { status: 404 })
          : jsonResponse({
              response:
                "Sorry, I'm not able to provide an answer to that question.[no-context]",
            }),
      ),
    );
    const client = makeClient(fetchImpl);

    const failure = client.retrieveContext({ knowledgeId: 'k1', query: 'x' });

    await expect(failure).rejects.toBeInstanceOf(LightragClientError);
    await expect(failure).rejects.toThrow('Document Chunks');
  });

  it('passes any other HTTP failure through as a client error', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string) =>
      Promise.resolve(new Response('boom', { status: 500 })),
    );
    const client = makeClient(fetchImpl);

    const failure = client.retrieveContext({ knowledgeId: 'k1', query: 'x' });

    await expect(failure).rejects.toThrow(
      'LightRAG /query/data failed: 500 boom',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('under the 30 s bound', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('gives up on /query/data after 30 s with a timeout the tool can name', async () => {
      // Generation is gone; what is left is the same class of work as the
      // 30 s status reads, and it must stay under the MCP client's 60 s.
      const client = makeClient(hangingFetch());

      const pending = client.retrieveContext({
        knowledgeId: 'k1',
        query: 'anything',
      });
      const outcome = expect(pending).rejects.toThrow(
        'LightRAG /query/data timed out after 30 s',
      );
      await jest.advanceTimersByTimeAsync(30_000);

      await outcome;
      await expect(pending).rejects.toBeInstanceOf(LightragTimeoutError);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

/**
 * Deleting from the index (RANCH-79). The index answers a deletion at once
 * and does the work afterwards, and it answers 200 when it refuses: "busy"
 * is a word in the body. The client used to check the HTTP status only, and
 * returned without a word when a handle resolved to nothing, so a row was
 * removed over text that agents could still find.
 *
 * Now the client says whether the index holds nothing of the handles any
 * more, and why not when it cannot say so.
 */
describe('LightragHttpClient.deleteDocuments: confirmed, or not and why', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  interface IFakeIndex {
    fetchImpl: FetchMock;
    /** Document ids the index holds, by the track id that brought them. */
    tracks: Map<string, string[]>;
    /** Document ids the index holds that no track id leads to. */
    loose: Set<string>;
    /** The `doc_ids` of every deletion it was asked for. */
    deletions: string[][];
  }

  /**
   * An index that holds documents and does what `onDelete` says when asked
   * to remove some; by default it accepts and removes them at once.
   */
  function fakeIndex(
    held: { tracks?: Record<string, string[]>; loose?: string[] },
    onDelete?: (ids: string[], index: IFakeIndex) => Response,
  ): IFakeIndex {
    const index: IFakeIndex = {
      tracks: new Map(Object.entries(held.tracks ?? {})),
      loose: new Set(held.loose ?? []),
      deletions: [],
      fetchImpl: jest.fn(),
    };
    const drop = (ids: string[]) => {
      for (const [track, docs] of index.tracks) {
        index.tracks.set(
          track,
          docs.filter((d) => !ids.includes(d)),
        );
      }
      for (const id of ids) index.loose.delete(id);
    };
    index.fetchImpl.mockImplementation((url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.startsWith('/documents/track_status/')) {
        const track = decodeURIComponent(path.split('/').pop() ?? '');
        return Promise.resolve(
          json({
            documents: (index.tracks.get(track) ?? []).map((id) => ({
              id,
              status: 'processed',
            })),
          }),
        );
      }
      if (path === '/documents' && init?.method === 'GET') {
        const all = [...index.tracks.values()].flat().concat([...index.loose]);
        return Promise.resolve(
          json({ statuses: { processed: all.map((id) => ({ id })) } }),
        );
      }
      if (path === '/documents/delete_document') {
        const body = JSON.parse(init?.body as string) as { doc_ids: string[] };
        index.deletions.push(body.doc_ids);
        if (onDelete) return Promise.resolve(onDelete(body.doc_ids, index));
        drop(body.doc_ids);
        return Promise.resolve(json({ status: 'deletion_started' }));
      }
      return Promise.resolve(json({}, 404));
    });
    return index;
  }

  it('confirms once the index no longer holds the document', async () => {
    const index = fakeIndex({ tracks: { 'upload-1': ['doc-a'] } });
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(index.deletions).toEqual([['doc-a']]);
    expect(result.confirmed).toBe(true);
    expect(result.reason).toBeNull();
  });

  it('is not confirmed when the index says it is busy, though it answered 200', async () => {
    const index = fakeIndex({ tracks: { 'upload-1': ['doc-a'] } }, () =>
      json({
        status: 'busy',
        message: 'Cannot delete documents while pipeline is busy',
      }),
    );
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('busy');
    expect(index.tracks.get('upload-1')).toEqual(['doc-a']);
  });

  it('is not confirmed when the index fails the deletion, and does not throw', async () => {
    const index = fakeIndex(
      { tracks: { 'upload-1': ['doc-a'] } },
      () => new Response('storage is down', { status: 500 }),
    );
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('500');
  });

  it('does not read a failed status call as "the index holds nothing"', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(new Response('bad gateway', { status: 502 })),
    );
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('502');
    // Nothing was asked to be deleted on a guess.
    expect(
      fetchImpl.mock.calls.some(([url]) => url.includes('delete_document')),
    ).toBe(false);
  });

  it('does not read a missing status route as "the index holds nothing"', async () => {
    // The index answers an unknown track id with 200 and an empty list. A
    // 404 is a route that is not there.
    const fetchImpl: FetchMock = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(new Response('Not Found', { status: 404 })),
    );
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('404');
  });

  it('does not read a status answer without a document list as "nothing"', async () => {
    const fetchImpl: FetchMock = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(json({ detail: 'something else' })),
    );
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'upload-1',
    ]);

    expect(result.confirmed).toBe(false);
  });

  /** An index with the paged listing, `size` documents to a page. */
  function pagedIndex(ids: string[], size: number): FetchMock {
    return jest.fn((url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === '/documents/paginated') {
        const { page } = JSON.parse(init?.body as string) as { page: number };
        const start = (page - 1) * size;
        return Promise.resolve(
          json({
            documents: ids.slice(start, start + size).map((id) => ({ id })),
            pagination: { has_next: start + size < ids.length },
          }),
        );
      }
      if (path === '/documents/delete_document') {
        return Promise.resolve(json({ status: 'busy', message: 'busy' }));
      }
      return Promise.resolve(json({}, 404));
    });
  }

  it('finds a document on a later page of the listing', async () => {
    const fetchImpl = pagedIndex(['doc-a', 'doc-b', 'doc-c', 'doc-held'], 2);
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'doc-held',
    ]);

    // It is held, so the index is asked to delete it; this one says busy.
    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('busy');
    expect(
      fetchImpl.mock.calls.filter(([url]) => url.includes('/paginated')),
    ).toHaveLength(2);
  });

  it('confirms a document that is on no page of the listing', async () => {
    const fetchImpl = pagedIndex(['doc-a', 'doc-b', 'doc-c'], 2);
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'doc-gone',
    ]);

    expect(result.confirmed).toBe(true);
    expect(
      fetchImpl.mock.calls.some(([url]) => url.includes('delete_document')),
    ).toBe(false);
  });

  it('does not take a listing page without its paging for the last one', async () => {
    const fetchImpl: FetchMock = jest.fn((url: string, _init?: RequestInit) =>
      Promise.resolve(
        new URL(url).pathname === '/documents/paginated'
          ? json({ documents: [] })
          : json({}, 404),
      ),
    );
    const result = await makeClient(fetchImpl).deleteDocuments('k1', ['doc-a']);

    expect(result.confirmed).toBe(false);
  });

  it('does not believe the capped listing of an older index about a missing document', async () => {
    // No paged listing here, and the plain one stops at 1,000 records.
    const thousand = Array.from({ length: 1000 }, (_, i) => ({
      id: `doc-${i}`,
    }));
    const fetchImpl: FetchMock = jest.fn((url: string, init?: RequestInit) =>
      Promise.resolve(
        new URL(url).pathname === '/documents' && init?.method === 'GET'
          ? json({ statuses: { processed: thousand } })
          : json({}, 404),
      ),
    );
    const result = await makeClient(fetchImpl).deleteDocuments('k1', [
      'doc-beyond-the-cap',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('not proven gone');
  });

  it('confirms a handle the index no longer knows, without asking it to delete: a second delete finishes the first', async () => {
    const index = fakeIndex({ tracks: {} });
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'upload-gone',
    ]);

    expect(result.confirmed).toBe(true);
    expect(index.deletions).toEqual([]);
  });

  it('sends a handle that is already a document id to the deletion', async () => {
    // It used to be resolved as a track id, found nothing, and the function
    // returned as if it had deleted.
    const index = fakeIndex({ loose: ['doc-adopted'] });
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'doc-adopted',
    ]);

    expect(index.deletions).toEqual([['doc-adopted']]);
    expect(result.confirmed).toBe(true);
  });

  it('asks for every document of several handles in one deletion', async () => {
    const index = fakeIndex({
      tracks: { 'upload-1': ['doc-a', 'doc-b'], 'insert-2': ['doc-c'] },
      loose: ['doc-d'],
    });
    const result = await makeClient(index.fetchImpl).deleteDocuments('k1', [
      'upload-1',
      'insert-2',
      'doc-d',
      'upload-unknown',
    ]);

    expect(index.deletions).toHaveLength(1);
    expect([...index.deletions[0]].sort()).toEqual([
      'doc-a',
      'doc-b',
      'doc-c',
      'doc-d',
    ]);
    expect(result.confirmed).toBe(true);
  });

  it('has nothing to ask for no handles at all', async () => {
    const fetchImpl: FetchMock = jest.fn();
    const result = await makeClient(fetchImpl).deleteDocuments('k1', []);

    expect(result).toEqual({ confirmed: true, reason: null, pools: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('is not confirmed, and does not throw, when retrieval is switched off', async () => {
    const fetchImpl: FetchMock = jest.fn();
    const client = new LightragHttpClient({
      resolveConfig: () =>
        Promise.resolve({ url: '', apiKey: '', enabled: false }),
      fetchImpl: fetchImpl as unknown as FetchImpl,
    });
    const result = await client.deleteDocuments('k1', ['upload-1']);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('not available');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe('an index that accepts and takes its time', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('waits for the document to go, and confirms when it does', async () => {
      // Accepted now, removed a few seconds later, as the index does it.
      const index = fakeIndex({ tracks: { 'upload-1': ['doc-a'] } }, () =>
        json({ status: 'deletion_started' }),
      );
      const pending = makeClient(index.fetchImpl).deleteDocuments('k1', [
        'upload-1',
      ]);
      await jest.advanceTimersByTimeAsync(5_000);
      index.tracks.set('upload-1', []);
      await jest.advanceTimersByTimeAsync(5_000);

      await expect(pending).resolves.toMatchObject({ confirmed: true });
      expect(jest.getTimerCount()).toBe(0);
    });

    it('stops waiting inside the time a person waits, and says the deletion is still going', async () => {
      const index = fakeIndex({ tracks: { 'upload-1': ['doc-a'] } }, () =>
        json({ status: 'deletion_started' }),
      );
      const pending = makeClient(index.fetchImpl).deleteDocuments('k1', [
        'upload-1',
      ]);
      // Well under the 60 s at which the MCP client cuts a tool call.
      await jest.advanceTimersByTimeAsync(45_000);

      const result = await pending;
      expect(result.confirmed).toBe(false);
      expect(result.reason).toContain('accepted');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not wait past its time for an index that never answers', async () => {
      const pending = makeClient(hangingFetch()).deleteDocuments('k1', [
        'upload-1',
      ]);
      await jest.advanceTimersByTimeAsync(45_000);

      const result = await pending;
      expect(result.confirmed).toBe(false);
      expect(result.reason).toContain('timed out');
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

describe('LightragHttpClient.deleteDocuments: more than one pool', () => {
  const SHARED = 'http://lightrag-shared:9621';
  const OWN = 'http://lightrag-own:9621';
  const cfg = (url: string, enabled = true) => ({ url, apiKey: 'k', enabled });
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  /** Two pools on two hosts; `down` names the hosts that answer 502. */
  function twoPools(down: string[] = []) {
    const held = new Map<string, Map<string, string[]>>([
      [SHARED, new Map([['track-shared', ['doc-s']]])],
      [OWN, new Map([['track-own', ['doc-o']]])],
    ]);
    const deleted: Array<[string, string[]]> = [];
    const fetchImpl: FetchMock = jest.fn((url: string, init?: RequestInit) => {
      const { origin, pathname } = new URL(url);
      if (down.includes(origin)) {
        return Promise.resolve(new Response('bad gateway', { status: 502 }));
      }
      const tracks = held.get(origin) ?? new Map<string, string[]>();
      if (pathname.startsWith('/documents/track_status/')) {
        const track = decodeURIComponent(pathname.split('/').pop() ?? '');
        return Promise.resolve(
          json({
            documents: (tracks.get(track) ?? []).map((id) => ({
              id,
              status: 'processed',
            })),
          }),
        );
      }
      const ids = (JSON.parse(init?.body as string) as { doc_ids: string[] })
        .doc_ids;
      deleted.push([origin, ids]);
      for (const [track, docs] of tracks) {
        tracks.set(
          track,
          docs.filter((d) => !ids.includes(d)),
        );
      }
      return Promise.resolve(json({ status: 'deletion_started' }));
    });
    const client = new LightragHttpClient({
      resolveConfig: () => Promise.resolve(cfg(OWN)),
      resolvePools: () =>
        Promise.resolve([
          { pool: 'shared', takesWrites: false, config: cfg(SHARED) },
          { pool: 'own', takesWrites: true, config: cfg(OWN) },
        ]),
      fetchImpl: fetchImpl as unknown as FetchImpl,
    });
    return { client, deleted, held };
  }

  it('asks every pool about every handle and is confirmed when all confirmed', async () => {
    const { client, deleted } = twoPools();

    const result = await client.deleteDocuments('k1', [
      'track-own',
      'track-shared',
    ]);

    expect(result.confirmed).toBe(true);
    expect(result.pools.map((p) => [p.pool, p.confirmed])).toEqual([
      ['shared', true],
      ['own', true],
    ]);
    expect(deleted.sort(([a], [b]) => a.localeCompare(b))).toEqual([
      [OWN, ['doc-o']],
      [SHARED, ['doc-s']],
    ]);
  });

  it('a pool that is down does not keep the other from deleting, and is named', async () => {
    const { client, deleted } = twoPools([OWN]);

    const result = await client.deleteDocuments('k1', [
      'track-own',
      'track-shared',
    ]);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain("the base's own index");
    expect(result.reason).not.toContain('the shared index');
    expect(result.pools.map((p) => [p.pool, p.confirmed])).toEqual([
      ['shared', true],
      ['own', false],
    ]);
    expect(deleted).toEqual([[SHARED, ['doc-s']]]);
  });

  it('asked for the pool that takes writes, leaves the other alone', async () => {
    const { client, deleted, held } = twoPools();

    const result = await client.deleteDocuments(
      'k1',
      ['track-own', 'track-shared'],
      { only: 'writes' },
    );

    expect(result.confirmed).toBe(true);
    expect(deleted).toEqual([[OWN, ['doc-o']]]);
    expect(held.get(SHARED)?.get('track-shared')).toEqual(['doc-s']);
  });

  it('is not confirmed for a base that no pool answers for', async () => {
    const client = new LightragHttpClient({
      resolveConfig: () => Promise.resolve(cfg(SHARED)),
      resolvePools: () => Promise.resolve([]),
      fetchImpl: jest.fn() as unknown as FetchImpl,
    });

    const result = await client.deleteDocuments('gone', ['track-1']);

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('no index answers');
  });
});

/**
 * RANCH-79, A15. The address of a url source is a string somebody stored.
 * The page behind it is fetched by this API, and what comes back is indexed
 * and then quoted to whoever asks the knowledge base: a fetch of an address
 * inside the installation is a read of it. The page goes through the
 * outside-address rule's fetch; the knowledge index itself, whose address
 * the Owner set, keeps the plain one.
 *
 * Nothing here reaches a network: names resolve from a table and the
 * transport answers by URL.
 */
describe('LightragHttpClient.ingestUrl: the page is fetched under the address rule', () => {
  const PUBLIC = '93.184.216.34';
  type Page = { status: number; body?: string; location?: string };

  function wired(
    pages: Record<string, Page>,
    policy: { internalHosts?: string[] } = {},
  ) {
    // The knowledge index: takes the text, answers with a handle.
    const index: FetchMock = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ track_id: 'track-1' }), { status: 200 }),
      ),
    );
    const asked: string[] = [];
    const transport = jest.fn((request: IOutsideRequest) => {
      const url = request.url.toString();
      asked.push(url);
      const page = pages[url] ?? { status: 404 };
      return Promise.resolve({
        status: page.status,
        statusText: '',
        headers: [
          ['content-type', 'text/html'],
          ...(page.location ? [['location', page.location]] : []),
        ] as [string, string][],
        body: Readable.from([Buffer.from(page.body ?? '')]),
      });
    });
    const outside = outsideAddressServiceFor(policy, {
      lookup: (host) =>
        host === 'nowhere.example.com'
          ? Promise.reject(new Error('ENOTFOUND'))
          : Promise.resolve([
              {
                address:
                  host.endsWith('.internal') || host === 'inside.example.com'
                    ? '10.0.0.8'
                    : PUBLIC,
                family: 4,
              },
            ]),
      transport,
    });
    const client = new LightragHttpClient({
      resolveConfig: () =>
        Promise.resolve({
          url: 'http://lightrag:9621',
          apiKey: 'k',
          enabled: true,
        }),
      fetchImpl: index as unknown as FetchImpl,
      outsideFetch: outside.fetch,
    });
    const ingest = (url: string) =>
      client.ingestUrl({ knowledgeId: 'k1', url, fileSource: 'src-1' });
    return { ingest, index, transport, asked };
  }

  it.each([
    ['a file', 'file:///etc/passwd'],
    ['a loopback address', 'http://127.0.0.1:8080/admin'],
    [
      'the metadata address of a cloud',
      'http://169.254.169.254/latest/meta-data/',
    ],
    ['a private address over https', 'https://10.0.0.8/wiki'],
    ['plain http to a public host', 'http://docs.example.com/page'],
    [
      'a name that answers with an address inside',
      'https://inside.example.com/page',
    ],
    ['a host inside that nobody listed', 'http://wiki.internal/page'],
    [
      'an address with credentials',
      'https://someone:word@docs.example.com/page',
    ],
  ])('does not fetch %s, and indexes nothing', async (_what, url) => {
    const { ingest, index, transport } = wired({});

    const error = await ingest(url).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LightragClientError);
    expect((error as Error).message).toMatch(
      /^This address cannot be fetched: /,
    );
    expect(transport).not.toHaveBeenCalled();
    // Neither the plain fetch: it is for the knowledge index alone.
    expect(index).not.toHaveBeenCalled();
  });

  it('says the same sentence whatever a name resolved to, and never the address it saw', async () => {
    const { ingest } = wired({});
    const said = (url: string) =>
      ingest(url).then(
        () => '',
        (e: Error) => e.message,
      );

    const inside = await said('https://inside.example.com/page');
    const nowhere = await said('https://nowhere.example.com/page');

    expect(inside).toMatch(/^This address cannot be fetched: /);
    expect(inside).not.toContain('10.0.0.8');
    expect(inside.replace(/inside/g, 'nowhere')).toBe(nowhere);
  });

  it('does not follow a public page that redirects to an address inside', async () => {
    const { ingest, index, asked } = wired({
      'https://docs.example.com/page': {
        status: 302,
        location: 'http://169.254.169.254/latest/meta-data/',
      },
    });

    const error = await ingest('https://docs.example.com/page').catch(
      (e: unknown) => e,
    );

    expect((error as Error).message).toMatch(
      /^This address cannot be fetched: /,
    );
    expect((error as Error).message).not.toContain('169.254');
    expect(asked).toEqual(['https://docs.example.com/page']);
    expect(index).not.toHaveBeenCalled();
  });

  it('does not let a redirect reach a listed host: the list is for the address that was stored', async () => {
    const { ingest, asked } = wired(
      {
        'https://docs.example.com/page': {
          status: 302,
          location: 'http://wiki.internal/secret',
        },
      },
      { internalHosts: ['wiki.internal'] },
    );

    await expect(ingest('https://docs.example.com/page')).rejects.toThrow(
      /^This address cannot be fetched: /,
    );
    expect(asked).toEqual(['https://docs.example.com/page']);
  });

  it('follows a redirect to another public page and indexes its text', async () => {
    const { ingest, index, transport, asked } = wired({
      'https://docs.example.com/page': {
        status: 301,
        location: 'https://www.example.com/page',
      },
      'https://www.example.com/page': {
        status: 200,
        body: '<html><body><h1>Returns</h1><p>Thirty days.</p></body></html>',
      },
    });

    await expect(ingest('https://docs.example.com/page')).resolves.toEqual({
      docId: 'track-1',
    });

    expect(asked).toEqual([
      'https://docs.example.com/page',
      'https://www.example.com/page',
    ]);
    // Each hop went to the address that was checked for it.
    for (const [request] of transport.mock.calls) {
      expect(request.addresses).toEqual([{ address: PUBLIC, family: 4 }]);
    }
    // The text went to the knowledge index, over the plain fetch.
    expect(index).toHaveBeenCalledTimes(1);
    const [target, init] = index.mock.calls[0];
    expect(target).toBe('http://lightrag:9621/documents/text');
    const sent = typeof init?.body === 'string' ? init.body : '';
    expect(sent).toContain('Thirty days.');
  });

  it('gives up on a page that keeps redirecting', async () => {
    const pages: Record<string, Page> = {};
    for (let i = 0; i < 6; i++) {
      pages[`https://docs.example.com/${i}`] = {
        status: 302,
        location: `https://docs.example.com/${i + 1}`,
      };
    }
    const { ingest, asked } = wired(pages);

    await expect(ingest('https://docs.example.com/0')).rejects.toThrow(
      /^This address cannot be fetched: /,
    );
    expect(asked.length).toBeLessThanOrEqual(4);
  });

  it('fetches a page on a host the Owner listed, over plain http', async () => {
    const { ingest, index } = wired(
      {
        'http://wiki.internal/page': {
          status: 200,
          body: '<p>Inside notes</p>',
        },
      },
      { internalHosts: ['wiki.internal'] },
    );

    await expect(ingest('http://wiki.internal/page')).resolves.toEqual({
      docId: 'track-1',
    });
    expect(index).toHaveBeenCalledTimes(1);
  });

  it('stops reading a page that is larger than a page is', async () => {
    const { ingest, index } = wired({
      'https://docs.example.com/huge': {
        status: 200,
        body: 'x'.repeat(11 * 1024 * 1024),
      },
    });

    await expect(ingest('https://docs.example.com/huge')).rejects.toThrow(
      /^This address cannot be fetched: /,
    );
    expect(index).not.toHaveBeenCalled();
  });

  it('words every refusal so that it is not retried as an outage', async () => {
    const { ingest } = wired({
      'https://docs.example.com/page': {
        status: 302,
        location: 'http://10.0.0.8/',
      },
    });
    const messages = await Promise.all(
      [
        'file:///etc/passwd',
        'http://docs.example.com/page',
        'https://inside.example.com/page',
        'https://nowhere.example.com/page',
        'https://docs.example.com/page',
      ].map((url) => ingest(url).catch((e: Error) => e.message)),
    );

    for (const message of messages) {
      expect(message).toEqual(
        expect.stringMatching(/^This address cannot be fetched: /),
      );
      expect(classifyIndexFailure(message as string)).toBe('permanent');
    }
  });

  it('holds the page to the strict rule when no outside fetch was wired', async () => {
    const index: FetchMock = jest.fn();
    const client = new LightragHttpClient({
      resolveConfig: () =>
        Promise.resolve({
          url: 'http://lightrag:9621',
          apiKey: 'k',
          enabled: true,
        }),
      fetchImpl: index as unknown as FetchImpl,
    });

    await expect(
      client.ingestUrl({
        knowledgeId: 'k1',
        url: 'http://127.0.0.1:8080/admin',
      }),
    ).rejects.toThrow(/^This address cannot be fetched: /);
    expect(index).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79, A15. A url a sitemap named is not a url a person typed: the
 * Owner's internal host list says which hosts inside the installation a
 * person here may name, and a sitemap served by somebody else is not a
 * person here. The row keeps the sitemap that named it (`announcedBy`), and
 * the page is fetched under the judgement it was stored under: without the
 * list, unless that sitemap is itself on a listed host and the page is on
 * that same host.
 */
describe('LightragHttpClient.ingestUrl: a page a sitemap named', () => {
  const PUBLIC = '93.184.216.34';
  const OUTSIDE_SITEMAP = 'https://docs.example.com/sitemap.xml';

  function wired(internalHosts: string[]) {
    const index: FetchMock = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ track_id: 'track-1' }), { status: 200 }),
      ),
    );
    const transport = jest.fn((_request: IOutsideRequest) =>
      Promise.resolve({
        status: 200,
        statusText: '',
        headers: [['content-type', 'text/html']] as [string, string][],
        body: Readable.from([Buffer.from('<p>Thirty days.</p>')]),
      }),
    );
    const outside = outsideAddressServiceFor(
      { internalHosts },
      {
        lookup: (host) =>
          Promise.resolve([
            {
              address:
                host.endsWith('.internal') || host === 'inside.example.com'
                  ? '10.0.0.8'
                  : PUBLIC,
              family: 4,
            },
          ]),
        transport,
      },
    );
    const client = new LightragHttpClient({
      resolveConfig: () =>
        Promise.resolve({
          url: 'http://lightrag:9621',
          apiKey: 'k',
          enabled: true,
        }),
      fetchImpl: index as unknown as FetchImpl,
      outsideFetch: outside.fetch,
      announced: (source: string, url: string) =>
        outside.announced(source, url),
    } as ConstructorParameters<typeof LightragHttpClient>[0]);
    const ingest = (url: string, announcedBy?: string | null) =>
      client.ingestUrl({
        knowledgeId: 'k1',
        url,
        fileSource: 'src-1',
        announcedBy,
      } as Parameters<LightragHttpClient['ingestUrl']>[0]);
    return { ingest, index, transport };
  }

  it.each([
    [
      'a listed host over http',
      ['wiki.internal'],
      'http://wiki.internal/secret',
    ],
    [
      'a listed name that answers inside',
      ['inside.example.com'],
      'https://inside.example.com/secret',
    ],
    ['a listed address', ['10.0.0.8'], 'https://10.0.0.8/secret'],
  ])(
    'does not fetch %s that a sitemap on another host named',
    async (_what, listed, url) => {
      const { ingest, index, transport } = wired(listed);

      const error = await ingest(url, OUTSIDE_SITEMAP).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(LightragClientError);
      expect((error as Error).message).toMatch(
        /^This address cannot be fetched: /,
      );
      // The person is told why the Owner's list did not help.
      expect((error as Error).message).toMatch(/named by a sitemap/);
      expect((error as Error).message).not.toContain('10.0.0.8/');
      expect(transport).not.toHaveBeenCalled();
      expect(index).not.toHaveBeenCalled();
      // A refusal of this kind does not pass with time.
      expect(classifyIndexFailure((error as Error).message)).toBe('permanent');
    },
  );

  it('does not fetch a listed host that a sitemap on another listed host named', async () => {
    const { ingest, transport } = wired(['wiki.internal', 'docs.internal']);

    await expect(
      ingest('http://wiki.internal/secret', 'http://docs.internal/sitemap.xml'),
    ).rejects.toThrow(/^This address cannot be fetched: /);
    expect(transport).not.toHaveBeenCalled();
  });

  it('does not fetch a listed host for a row whose sitemap is no longer known', async () => {
    // What the migration writes on a row stored before the column existed.
    const { ingest, transport } = wired(['wiki.internal']);

    await expect(
      ingest('http://wiki.internal/secret', 'unknown'),
    ).rejects.toThrow(/^This address cannot be fetched: /);
    expect(transport).not.toHaveBeenCalled();
  });

  it('fetches the own pages of a sitemap that is on a listed host', async () => {
    const { ingest, transport } = wired(['wiki.internal']);

    await expect(
      ingest('http://wiki.internal/notes', 'http://wiki.internal/sitemap.xml'),
    ).resolves.toEqual({ docId: 'track-1' });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('keeps the list for a url a person typed', async () => {
    const { ingest, transport } = wired(['wiki.internal']);

    await expect(ingest('http://wiki.internal/notes')).resolves.toEqual({
      docId: 'track-1',
    });
    await expect(ingest('http://wiki.internal/notes', null)).resolves.toEqual({
      docId: 'track-1',
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('fetches a public page a sitemap named, as before', async () => {
    const { ingest, transport } = wired(['wiki.internal']);

    await expect(
      ingest('https://docs.example.com/returns', OUTSIDE_SITEMAP),
    ).resolves.toEqual({ docId: 'track-1' });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
