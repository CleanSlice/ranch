// SC-001 executable: an answer comes only from the base that was asked.
// Two simulated retrieval instances with disjoint content; the real client
// and the real routing policy sit between the service and the fake network,
// so what is asserted is the actual read path — which endpoint a query hits,
// and that a base with no coverage says so instead of borrowing.

import { ServiceUnavailableException } from '@nestjs/common';
import {
  KnowledgeService,
  isNoRelevantContentAnswer,
  isPartialRefusal,
  resolveReference,
  resolveAdoptedReferences,
} from './domain/knowledge.service';
import { IKnowledgeGateway } from './domain/knowledge.gateway';
import { IKnowledgeData } from './domain/knowledge.types';
import {
  LightragHttpClient,
  LightragRequestConfig,
} from '../lightrag/data/lightragHttp.client';
import {
  poolsThatStillAnswer,
  routeLightragConfig,
} from '../lightrag/data/lightragRouting';
import { SourceService } from '../../reins/source/domain/source.service';
import { ISourceData } from '../../reins/source/domain/source.types';
import { IInstanceGateway } from '../instance/domain/instance.gateway';
import { IKnowledgeConfigGateway } from '../config/domain/knowledgeConfig.gateway';

const K1_ENDPOINT = 'http://lightrag-kb-k1.agents.svc:9621';
const K2_ENDPOINT = 'http://lightrag-kb-k2.agents.svc:9621';
const SHARED_ENDPOINT = 'http://lightrag.platform.svc:9621';
const FALKIRK_FACT = 'The Falkirk relay uses port 7731';
const NO_CONTEXT_ANSWER =
  "Sorry, I'm not able to provide an answer to that question.[no-context]";

function base(p: Partial<IKnowledgeData> & { id: string }): IKnowledgeData {
  return {
    name: p.id,
    description: null,
    workspace: `knowledge_${p.id}`,
    indexStatus: 'ready',
    indexError: null,
    indexedAt: null,
    indexStartedAt: null,
    instanceState: 'ready',
    instanceError: null,
    instanceEndpoint: null,
    migrationState: 'done',
    readerAccess: 'closed',
    sourceCount: 0,
    indexedCount: 0,
    failedCount: 0,
    retryingCount: 0,
    processingCount: 0,
    indexRunAlive: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...p,
  };
}

function source(
  p: Partial<ISourceData> & { id: string; knowledgeId: string },
): ISourceData {
  return {
    cited: 0,
    likes: 0,
    dislikes: 0,
    type: 'text',
    name: p.id,
    url: null,
    mimeType: null,
    content: 'text',
    sizeBytes: null,
    indexed: true,
    indexStatus: 'indexed',
    indexState: 'indexed',
    indexError: null,
    indexedAt: new Date(0),
    indexAttempts: 0,
    indexRetryAt: null,
    textState: 'none',
    textUrl: null,
    textError: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...p,
  };
}

interface Harness {
  service: KnowledgeService;
  fetchedUrls: string[];
  /** Every read of a graph that reached the gateway. */
  graphReads: string[];
}

/** What the shared pool answers with, when a case says so. */
interface IPoolAnswer {
  chunks?: object[];
  relationships?: object[];
  answer?: string;
  answerReferences?: string[];
}

function makeHarness(
  bases: IKnowledgeData[],
  sources: ISourceData[],
  k1ConsoleAnswer = `${FALKIRK_FACT}, per the commissioning record.`,
  pool: IPoolAnswer | null = null,
): Harness {
  const fetchedUrls: string[] = [];
  const graphReads: string[] = [];

  // Two isolated "instances": K1's holds the Falkirk fact, K2's holds
  // nothing relevant. The shared endpoint must never be hit by a migrated
  // base, so it answers with a poisoned marker that would fail the test.
  const fakeFetch = (async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    fetchedUrls.push(url);
    // The passages route (CLEAN-184): K1's instance holds the fact as a
    // chunk, K2's holds nothing, the shared pool holds the poison.
    if (url.startsWith(K1_ENDPOINT) && url.endsWith('/query/data')) {
      return jsonResponse({
        status: 'success',
        message: 'ok',
        data: {
          entities: [],
          relationships: [],
          chunks: [
            {
              content: `${FALKIRK_FACT}, per the commissioning record.`,
              file_path: 'src-k1',
              chunk_id: 'chunk-k1',
              reference_id: '1',
            },
          ],
          references: [{ reference_id: '1', file_path: 'src-k1' }],
        },
        metadata: {},
      });
    }
    if (url.startsWith(K2_ENDPOINT) && url.endsWith('/query/data')) {
      return jsonResponse({
        status: 'failure',
        message: 'No relevant context found for the query.',
        data: {},
        metadata: { failure_reason: 'no_results' },
      });
    }
    if (pool && url.startsWith(SHARED_ENDPOINT)) {
      const referenced = (paths: string[]) =>
        paths.map((file_path, i) => ({
          reference_id: String(i + 1),
          file_path,
        }));
      if (!url.endsWith('/query/data')) {
        return jsonResponse({
          response: pool.answer ?? NO_CONTEXT_ANSWER,
          references: referenced(pool.answerReferences ?? []),
        });
      }
      const chunks = (pool.chunks ?? []) as { file_path: string }[];
      return jsonResponse({
        status: 'success',
        message: 'ok',
        data: {
          entities: [],
          relationships: pool.relationships ?? [],
          chunks,
          references: referenced([...new Set(chunks.map((c) => c.file_path))]),
        },
        metadata: {},
      });
    }
    if (url.startsWith(SHARED_ENDPOINT) && url.endsWith('/query/data')) {
      return jsonResponse({
        status: 'success',
        message: 'ok',
        data: {
          entities: [],
          relationships: [],
          chunks: [
            {
              content: `POISON: shared pool answered — isolation broken. ${FALKIRK_FACT}`,
              file_path: 'shared.txt',
              chunk_id: 'chunk-shared',
              reference_id: '1',
            },
          ],
          references: [{ reference_id: '1', file_path: 'shared.txt' }],
        },
        metadata: {},
      });
    }
    if (url.startsWith(K1_ENDPOINT) && url.endsWith('/query')) {
      return jsonResponse({
        response: k1ConsoleAnswer,
        references: [{ reference_id: '1', file_path: 'src-k1' }],
      });
    }
    if (url.startsWith(K2_ENDPOINT) && url.endsWith('/query')) {
      return jsonResponse({ response: NO_CONTEXT_ANSWER, references: [] });
    }
    if (url.startsWith(SHARED_ENDPOINT)) {
      return jsonResponse({
        response: `POISON: shared pool answered — isolation broken. ${FALKIRK_FACT}`,
        references: [],
      });
    }
    throw new Error(`connection refused: ${url}`);
  }) as typeof fetch;

  const byId = new Map(bases.map((b) => [b.id, b]));
  const client = new LightragHttpClient({
    fetchImpl: fakeFetch,
    resolveConfig: async (ctx) => {
      const shared: LightragRequestConfig = {
        url: SHARED_ENDPOINT,
        apiKey: 'k',
        enabled: true,
      };
      const row = ctx ? (byId.get(ctx.knowledgeId) ?? null) : null;
      return routeLightragConfig(shared, row, ctx);
    },
  });

  const gateway = {
    findById: jest.fn(async (id: string) => byId.get(id) ?? null),
    searchKnowledge: jest.fn(async (knowledgeId: string, query: string) =>
      client.query({ knowledgeId, query }),
    ),
    retrieveKnowledgeContext: jest.fn(
      async (knowledgeId: string, query: string) =>
        client.retrieveContext({ knowledgeId, query }),
    ),
    listDocuments: jest.fn(async () => []),
    getGraphLabels: jest.fn(async (knowledgeId: string) => {
      graphReads.push(`labels ${knowledgeId}`);
      return ['Falkirk relay'];
    }),
    getGraph: jest.fn(async (knowledgeId: string) => {
      graphReads.push(`graph ${knowledgeId}`);
      return { nodes: [], edges: [], isTruncated: false };
    }),
  } as unknown as IKnowledgeGateway;

  const sourceService = {
    findByKnowledge: jest.fn(async (knowledgeId: string) =>
      sources.filter((s) => s.knowledgeId === knowledgeId),
    ),
    countByKnowledgeIds: jest.fn(async (knowledgeIds: string[]) => {
      const counts = new Map();
      for (const id of knowledgeIds) {
        const own = sources.filter((s) => s.knowledgeId === id);
        counts.set(id, {
          total: own.length,
          indexed: own.filter((s) => s.indexStatus === 'indexed').length,
          failed: own.filter((s) => s.indexStatus === 'failed').length,
          retrying: 0,
          processing: 0,
        });
      }
      return counts;
    }),
  } as unknown as SourceService;

  const instances = {} as IInstanceGateway;
  const config = {
    isEnabled: jest.fn(async () => true),
  } as unknown as IKnowledgeConfigGateway;

  return {
    service: new KnowledgeService(gateway, sourceService, instances, config),
    fetchedUrls,
    graphReads,
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('SC-001 — an answer comes only from the base that was asked', () => {
  const k1 = base({
    id: 'k1',
    name: 'Relays',
    instanceEndpoint: K1_ENDPOINT,
  });
  const k2 = base({
    id: 'k2',
    name: 'Botany',
    instanceEndpoint: K2_ENDPOINT,
  });
  const srcK1 = source({ id: 'src-k1', knowledgeId: 'k1', name: 'relays.txt' });
  const srcK2 = source({ id: 'src-k2', knowledgeId: 'k2', name: 'plants.txt' });

  test('the base that holds the fact answers it, with references inside itself', async () => {
    const { service } = makeHarness([k1, k2], [srcK1, srcK2]);
    const result = await service.query(
      'k1',
      'What port does the Falkirk relay use?',
    );
    expect(result.answer).toContain('7731');
    expect(result.knowledgeId).toBe('k1');
    expect(result.references).toHaveLength(1);
    expect(result.references[0].sourceId).toBe('src-k1');
    expect(result.references[0].sourceName).toBe('relays.txt');
  });

  test('the base without the fact says no_relevant_content — no generated answer, no borrowing', async () => {
    const { service, fetchedUrls } = makeHarness([k1, k2], [srcK1, srcK2]);
    const result = await service.query(
      'k2',
      'What port does the Falkirk relay use?',
    );
    expect(result.answer).toBeNull();
    expect(result.reason).toBe('no_relevant_content');
    expect(result.references).toEqual([]);
    // The other base's instance and the shared pool were never contacted.
    expect(fetchedUrls.every((u) => u.startsWith(K2_ENDPOINT))).toBe(true);
  });

  test('an empty base answers nothing and the retrieval service is not even asked', async () => {
    const empty = base({ id: 'k3', instanceEndpoint: K2_ENDPOINT });
    const { service, fetchedUrls } = makeHarness([empty], []);
    const result = await service.query('k3', 'anything');
    expect(result.answer).toBeNull();
    expect(result.reason).toBe('no_relevant_content');
    expect(fetchedUrls).toHaveLength(0);
  });

  test('a migrated base with its instance down fails loudly — never falls back to the shared pool', async () => {
    const down = base({
      id: 'k4',
      instanceState: 'failed',
      instanceError: 'CrashLoopBackOff',
      instanceEndpoint: K1_ENDPOINT,
    });
    const { service, fetchedUrls } = makeHarness(
      [down],
      [source({ id: 'src-k4', knowledgeId: 'k4' })],
    );
    await expect(service.query('k4', 'anything')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchedUrls).toHaveLength(0);
  });

  test('deleting one base leaves the other answering as before (US1 scenario 6)', async () => {
    const { service } = makeHarness([k1], [srcK1]);
    const result = await service.query('k1', 'Falkirk port?');
    expect(result.answer).toContain('7731');
  });
});

// CLEAN-184: the agent path no longer asks for an answer; it asks for the
// passages. Every guarantee above holds there too, through the real client
// and the real routing against the same fake network.
describe('SC-001 on the passages path — a passage comes only from the base that was asked', () => {
  const k1 = base({ id: 'k1', name: 'Relays', instanceEndpoint: K1_ENDPOINT });
  const k2 = base({ id: 'k2', name: 'Botany', instanceEndpoint: K2_ENDPOINT });
  const srcK1 = source({ id: 'src-k1', knowledgeId: 'k1', name: 'relays.txt' });
  const srcK2 = source({ id: 'src-k2', knowledgeId: 'k2', name: 'plants.txt' });
  const QUESTION = 'What port does the Falkirk relay use?';

  test('the base that holds the fact hands over its passage, verbatim and bound to its own row', async () => {
    const { service, fetchedUrls } = makeHarness([k1, k2], [srcK1, srcK2]);
    const result = await service.retrieveContext('k1', QUESTION);

    expect(result.via).toBe('query_data');
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0].text).toBe(
      `${FALKIRK_FACT}, per the commissioning record.`,
    );
    expect(result.passages[0].sourceId).toBe('src-k1');
    expect(result.passages[0].sourceName).toBe('relays.txt');
    expect(result.references).toEqual([
      {
        referenceId: '1',
        filePath: 'src-k1',
        sourceId: 'src-k1',
        sourceName: 'relays.txt',
      },
    ]);
    expect(result.reason).toBeUndefined();
    expect(fetchedUrls.every((u) => u.startsWith(K1_ENDPOINT))).toBe(true);
    expect(JSON.stringify(result)).not.toContain('POISON');
  });

  test('the base without the fact says no_relevant_content — no passage borrowed from anywhere', async () => {
    const { service, fetchedUrls } = makeHarness([k1, k2], [srcK1, srcK2]);
    const result = await service.retrieveContext('k2', QUESTION);

    expect(result.reason).toBe('no_relevant_content');
    expect(result.passages).toEqual([]);
    expect(result.facts).toEqual([]);
    expect(result.via).toBe('query_data');
    expect(fetchedUrls.every((u) => u.startsWith(K2_ENDPOINT))).toBe(true);
  });

  test('an empty isolated base answers nothing and the retrieval service is not even asked', async () => {
    const empty = base({ id: 'k3', instanceEndpoint: K2_ENDPOINT });
    const { service, fetchedUrls } = makeHarness([empty], []);
    const result = await service.retrieveContext('k3', 'anything');

    expect(result.reason).toBe('no_relevant_content');
    expect(result.via).toBeNull();
    expect(fetchedUrls).toHaveLength(0);
  });

  test('a migrated base with its instance down fails loudly — never falls back to the shared pool', async () => {
    const down = base({
      id: 'k4',
      instanceState: 'failed',
      instanceError: 'CrashLoopBackOff',
      instanceEndpoint: K1_ENDPOINT,
    });
    const { service, fetchedUrls } = makeHarness(
      [down],
      [source({ id: 'src-k4', knowledgeId: 'k4' })],
    );
    await expect(service.retrieveContext('k4', 'anything')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(fetchedUrls).toHaveLength(0);
  });

  test('a base still on the shared pool reads the shared pool, and says it is not complete', async () => {
    const pooled = base({
      id: 'k5',
      migrationState: 'notStarted',
      instanceState: 'absent',
      instanceEndpoint: null,
    });
    const { service, fetchedUrls } = makeHarness(
      [pooled],
      [source({ id: 'shared.txt', knowledgeId: 'k5', name: 'shared.txt' })],
    );
    const result = await service.retrieveContext('k5', QUESTION);

    expect(fetchedUrls[0].startsWith(SHARED_ENDPOINT)).toBe(true);
    expect(result.complete).toBe(false);
    expect(result.passages[0].sourceId).toBe('shared.txt');
  });
});

// RANCH-79: bases that have not moved to their own instance read ONE index.
// The request to it names no base, so it answers with whatever matched, of
// any base on it. What tells a passage's base is its file path, which is the
// Source row's id for a text or a URL and the file name for an upload; so
// the answer is filtered here, by the sources of the base that was asked.
describe('RANCH-79 — a base on the shared pool answers only with its own sources', () => {
  const QUESTION = 'What is the override code?';
  const pooled = (id: string) =>
    base({
      id,
      migrationState: 'notStarted',
      instanceState: 'absent',
      instanceEndpoint: null,
    });
  const k5 = pooled('k5');
  const k6 = pooled('k6');
  const ownNote = source({ id: 'src-k5', knowledgeId: 'k5', name: 'Relays' });
  const othersNote = source({
    id: 'src-k6',
    knowledgeId: 'k6',
    name: 'Overrides',
  });
  const chunk = (file_path: string, content: string) => ({
    content,
    file_path,
    chunk_id: `chunk-${file_path}`,
    reference_id: '1',
  });
  const OWN = chunk('src-k5', FALKIRK_FACT);
  const OTHERS = chunk('src-k6', 'The Grangemouth override code is 9944');
  const NOBODYS = chunk('vanished.txt', 'A passage of a row that is gone');
  const RELATION = {
    src_id: 'Grangemouth',
    tgt_id: 'override code',
    description: 'is 9944',
  };

  test('a passage of a base that was not asked is not returned, nor one that belongs to no source, nor a fact', async () => {
    const { service } = makeHarness(
      [k5, k6],
      [ownNote, othersNote],
      undefined,
      {
        chunks: [OTHERS, OWN, NOBODYS],
        relationships: [RELATION],
      },
    );
    const result = await service.retrieveContext('k5', QUESTION);

    expect(result.passages.map((p) => p.sourceId)).toEqual(['src-k5']);
    expect(result.references.map((r) => r.sourceId)).toEqual(['src-k5']);
    // A relation carries no source that could be checked.
    expect(result.facts).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('9944');
    expect(JSON.stringify(result)).not.toContain('vanished');
    expect(result.complete).toBe(false);
  });

  test('when everything the pool found is another base’s, the asked base has nothing relevant', async () => {
    const { service } = makeHarness(
      [k5, k6],
      [ownNote, othersNote],
      undefined,
      {
        chunks: [OTHERS],
        relationships: [RELATION],
      },
    );
    const result = await service.retrieveContext('k5', QUESTION);

    expect(result.reason).toBe('no_relevant_content');
    expect(result.passages).toEqual([]);
    expect(result.facts).toEqual([]);
    expect(result.references).toEqual([]);
  });

  test('the base that owns the passage still gets it: the filter hides nothing of the base that was asked', async () => {
    const { service } = makeHarness(
      [k5, k6],
      [ownNote, othersNote],
      undefined,
      {
        chunks: [OTHERS, OWN],
        relationships: [],
      },
    );
    const result = await service.retrieveContext('k6', QUESTION);

    expect(result.passages.map((p) => p.text)).toEqual([
      'The Grangemouth override code is 9944',
    ]);
  });

  test('a base on its own instance is not filtered: what its instance holds is its own, resolved or not', async () => {
    const k1 = base({ id: 'k1', instanceEndpoint: K1_ENDPOINT });
    // No row is named like the chunk's path (`src-k1`).
    const { service } = makeHarness(
      [k1],
      [source({ id: 'another-row', knowledgeId: 'k1' })],
    );
    const result = await service.retrieveContext('k1', QUESTION);

    expect(result.passages).toHaveLength(1);
    expect(result.passages[0].sourceId).toBeNull();
  });

  // The residual, on purpose and written in docs/guides/knowledge-shared-pool.md:
  // an upload is known to the pool by its file name, so two pooled bases
  // that each hold a file of one name cannot be told apart.
  test('residual: an upload of the same file name in two pooled bases is returned to both', async () => {
    const upload = (id: string, knowledgeId: string) =>
      source({ id, knowledgeId, type: 'file', name: 'manual.pdf' });
    const { service } = makeHarness(
      [k5, k6],
      [upload('file-k5', 'k5'), upload('file-k6', 'k6')],
      undefined,
      { chunks: [chunk('manual.pdf', 'A page of one of them')] },
    );
    for (const id of ['k5', 'k6']) {
      const result = await service.retrieveContext(id, QUESTION);
      expect(result.passages).toHaveLength(1);
    }
  });

  describe('the written answer of the console', () => {
    test('an answer the pool wrote from another base’s document is not shown', async () => {
      const { service } = makeHarness(
        [k5, k6],
        [ownNote, othersNote],
        undefined,
        {
          answer: 'The override code is 9944.',
          answerReferences: ['src-k5', 'src-k6'],
        },
      );
      const result = await service.query('k5', QUESTION);

      expect(result.answer).toBeNull();
      expect(result.reason).toBe('shared_pool');
      expect(result.references).toEqual([]);
    });

    test('nor one that names no document at all', async () => {
      const { service } = makeHarness(
        [k5, k6],
        [ownNote, othersNote],
        undefined,
        {
          answer: 'The override code is 9944.',
          answerReferences: [],
        },
      );
      const result = await service.query('k5', QUESTION);

      expect(result.answer).toBeNull();
      expect(result.reason).toBe('shared_pool');
    });

    test('an answer written from this base’s documents alone is shown', async () => {
      const { service } = makeHarness(
        [k5, k6],
        [ownNote, othersNote],
        undefined,
        {
          answer: `${FALKIRK_FACT}.`,
          answerReferences: ['src-k5'],
        },
      );
      const result = await service.query('k5', QUESTION);

      expect(result.answer).toContain('7731');
      expect(result.references.map((r) => r.sourceId)).toEqual(['src-k5']);
    });
  });

  describe('the graph', () => {
    const REFUSED = {
      status: 409,
      response: { code: 'KNOWLEDGE_SHARED_POOL_GRAPH' },
    };

    test('of a pooled base is not read: its entities cannot be told from another base’s', async () => {
      const { service, graphReads } = makeHarness([k5, k6], [ownNote]);

      await expect(service.getGraphLabels('k5')).rejects.toMatchObject(REFUSED);
      await expect(
        service.getGraph('k5', { label: '*' }),
      ).rejects.toMatchObject(REFUSED);
      expect(graphReads).toEqual([]);
      await expect(service.getGraphLabels('k5')).rejects.toThrow(
        /shares its search index with other knowledge bases/,
      );
    });

    test('of a base on its own instance is read as before', async () => {
      const k1 = base({ id: 'k1', instanceEndpoint: K1_ENDPOINT });
      const { service, graphReads } = makeHarness([k1], []);

      expect(await service.getGraphLabels('k1')).toEqual({
        labels: ['Falkirk relay'],
        total: 1,
        truncated: false,
      });
      await service.getGraph('k1', { label: '*' });
      expect(graphReads).toEqual(['labels k1', 'graph k1']);
    });
  });
});

describe('routing policy — the transition never leaks', () => {
  const shared: LightragRequestConfig = {
    url: SHARED_ENDPOINT,
    apiKey: 'k',
    enabled: true,
  };

  test('a migrated base routes reads and writes to its own instance', () => {
    const row = {
      migrationState: 'done',
      readerAccess: 'closed',
      instanceState: 'ready',
      instanceEndpoint: K1_ENDPOINT,
    };
    for (const intent of ['read', 'write'] as const) {
      const cfg = routeLightragConfig(shared, row, {
        knowledgeId: 'k1',
        intent,
      });
      expect(cfg.url).toBe(K1_ENDPOINT);
      expect(cfg.enabled).toBe(true);
    }
  });

  test('a migrated base whose instance is down is disabled — not redirected to the shared pool', () => {
    const row = {
      migrationState: 'done',
      readerAccess: 'closed',
      instanceState: 'failed',
      instanceEndpoint: K1_ENDPOINT,
    };
    const cfg = routeLightragConfig(shared, row, {
      knowledgeId: 'k1',
      intent: 'read',
    });
    expect(cfg.enabled).toBe(false);
    expect(cfg.url).not.toBe(SHARED_ENDPOINT);
  });

  test('an unmigrated base still reads the shared pool, but writes target its own instance once ready', () => {
    const row = {
      migrationState: 'inProgress',
      readerAccess: 'closed',
      instanceState: 'ready',
      instanceEndpoint: K1_ENDPOINT,
    };
    const read = routeLightragConfig(shared, row, {
      knowledgeId: 'k1',
      intent: 'read',
    });
    const write = routeLightragConfig(shared, row, {
      knowledgeId: 'k1',
      intent: 'write',
    });
    expect(read.url).toBe(SHARED_ENDPOINT);
    expect(write.url).toBe(K1_ENDPOINT);
  });

  test('no context means the shared/legacy endpoint', () => {
    expect(routeLightragConfig(shared, null, undefined).url).toBe(
      SHARED_ENDPOINT,
    );
  });
});

describe('no-relevant-content detection', () => {
  test('recognises the retrieval service fail responses', () => {
    expect(isNoRelevantContentAnswer(NO_CONTEXT_ANSWER)).toBe(true);
    expect(
      isNoRelevantContentAnswer(
        "Sorry, I'm not able to provide an answer to that question.",
      ),
    ).toBe(true);
  });

  test('does not swallow real answers', () => {
    expect(isNoRelevantContentAnswer(`${FALKIRK_FACT}.`)).toBe(false);
  });
});

// CLEAN-184, console path: the retrieval model's partial refusals used to
// come back as the base's answer. The agent no longer sees generated text;
// the console still does, so it marks these for what they are.
describe('partial-refusal detection on the console path (CLEAN-184)', () => {
  const REFUSALS = [
    // production, Marlo3 AFS, 2026-10
    'I do not have sufficient information in the provided knowledge base to generate a comprehensive list of 2026 Marlo3 Hatchback trim levels.',
    // production, DX-30 trims and pricing, 2026-10-28
    'I do not have complete information about the full 2026 Client-1 DX-30 trim lineup specifications in the provided context.',
    'I do not have sufficient information in the provided context to answer your query about the 2026 DX-30 Aire Edition Turbo pricing and trim details.',
    // production, 2025 DX-30, 2026-10-28
    "I don't have access to the 2025 Client-1 DX-30 specification document.",
    // wordings from the ticket's root-cause note and the server's own literal
    'The documents do not have enough information to answer that.',
    'The provided knowledge base does not contain enough information about pricing.',
    'The context does not provide a complete list of trims.',
    'I am not able to provide a complete breakdown by trim.',
    'There is insufficient information in the provided knowledge base to answer.',
    'No relevant context found for the query.',
  ];

  test.each(REFUSALS)('recognises: %s', (text) => {
    expect(isPartialRefusal(text)).toBe(true);
  });

  test('does not flag a real answer, nor the canned no-context answer (that one is no_relevant_content)', () => {
    expect(isPartialRefusal(`${FALKIRK_FACT}.`)).toBe(false);
    expect(
      isPartialRefusal(
        'AFS is standard on 2.5 S Premium and 2.5 Turbo Premium Plus; the 2.5 S does not have it and the Preferred does not provide it either.',
      ),
    ).toBe(false);
    expect(isPartialRefusal(NO_CONTEXT_ANSWER)).toBe(false);
  });

  const k1 = base({ id: 'k1', name: 'Relays', instanceEndpoint: K1_ENDPOINT });
  const srcK1 = source({ id: 'src-k1', knowledgeId: 'k1', name: 'relays.txt' });

  test("the console query reports a partial refusal as such, not as the base's answer", async () => {
    const { service } = makeHarness(
      [k1],
      [srcK1],
      'I do not have sufficient information in the provided context to answer that.',
    );
    const result = await service.query('k1', 'Falkirk port?');

    expect(result.answer).toBeNull();
    expect(result.reason).toBe('partial_refusal');
    expect(result.references).toEqual([]);
  });

  test('the console query still returns a written answer, unchanged and unflagged', async () => {
    const { service } = makeHarness([k1], [srcK1]);
    const result = await service.query('k1', 'Falkirk port?');

    expect(result.answer).toContain('7731');
    expect(result.reason).toBeUndefined();
    expect(result.references[0].sourceId).toBe('src-k1');
  });
});

describe('reference resolution', () => {
  const sources = [
    source({ id: 'src-a', knowledgeId: 'k1', name: 'doc.txt' }),
    source({
      id: 'src-b',
      knowledgeId: 'k1',
      name: 'site',
      url: 'https://example.org/page',
    }),
  ];

  test('resolves by source id (new ingests carry it in file_source)', () => {
    const ref = resolveReference(
      { referenceId: '1', filePath: 'src-a' },
      sources,
    );
    expect(ref.sourceId).toBe('src-a');
    expect(ref.sourceName).toBe('doc.txt');
  });

  test('falls back to name and url for pre-migration content', () => {
    expect(
      resolveReference({ referenceId: '1', filePath: 'doc.txt' }, sources)
        .sourceId,
    ).toBe('src-a');
    expect(
      resolveReference(
        { referenceId: '1', filePath: 'https://example.org/page' },
        sources,
      ).sourceId,
    ).toBe('src-b');
  });

  test('an unresolvable reference keeps sourceId null instead of being dropped', () => {
    const ref = resolveReference(
      { referenceId: '1', filePath: 'ghost.pdf' },
      sources,
    );
    expect(ref.sourceId).toBeNull();
    expect(ref.filePath).toBe('ghost.pdf');
  });
});

describe('resolveAdoptedReferences (CLEAN-138)', () => {
  const sources = [
    source({
      id: 'src-new',
      knowledgeId: 'k1',
      name: 'Регламент',
      lightragDocId: 'doc-1',
    }),
  ];

  test('maps a reference named after a vanished row to the row that adopted its document', () => {
    const unresolved = resolveReference(
      { referenceId: '1', filePath: 'src-old' },
      sources,
    );
    expect(unresolved.sourceId).toBeNull();
    const [fixed] = resolveAdoptedReferences([unresolved], sources, [
      { id: 'doc-1', filePath: 'src-old' },
    ]);
    expect(fixed).toMatchObject({
      sourceId: 'src-new',
      sourceName: 'Регламент',
    });
  });

  test('leaves resolved references alone and unknown ones unresolved', () => {
    const resolved = resolveReference(
      { referenceId: '1', filePath: 'src-new' },
      sources,
    );
    const [same, still] = resolveAdoptedReferences(
      [
        resolved,
        {
          referenceId: '2',
          filePath: 'ghost',
          sourceId: null,
          sourceName: null,
        },
      ],
      sources,
      [{ id: 'doc-9', filePath: 'ghost' }],
    );
    expect(same).toBe(resolved);
    expect(still.sourceId).toBeNull();
  });
});

/**
 * A deletion during the move off the shared pool (RANCH-79). It went to one
 * pool, the one that takes writes. A source already copied into the base's
 * own instance kept its copy in the shared pool, which is the pool the base
 * still answers from until the move is done.
 */
describe('a deletion reaches every pool that still answers for the base', () => {
  const shared: LightragRequestConfig = {
    url: SHARED_ENDPOINT,
    apiKey: 'k',
    enabled: true,
  };
  const own = { url: K1_ENDPOINT, apiKey: 'k', enabled: true };
  const midMove = {
    migrationState: 'inProgress',
    instanceState: 'ready',
    instanceEndpoint: K1_ENDPOINT,
  };

  test('mid-move with its instance ready: the shared pool and its own, which takes the writes', () => {
    expect(poolsThatStillAnswer(shared, midMove)).toEqual([
      { pool: 'shared', takesWrites: false, config: shared },
      { pool: 'own', takesWrites: true, config: own },
    ]);
  });

  test('an instance that exists and is not ready is still asked, and cannot confirm', () => {
    const pools = poolsThatStillAnswer(shared, {
      ...midMove,
      instanceState: 'failed',
    });

    expect(pools.map((p) => [p.pool, p.config.enabled, p.takesWrites])).toEqual(
      [
        ['shared', true, true],
        ['own', false, false],
      ],
    );
  });

  test('a base that never had an instance: the shared pool alone', () => {
    expect(
      poolsThatStillAnswer(shared, {
        migrationState: 'notStarted',
        instanceState: 'absent',
        instanceEndpoint: null,
      }),
    ).toEqual([{ pool: 'shared', takesWrites: true, config: shared }]);
  });

  test('a moved base: its own instance alone', () => {
    expect(
      poolsThatStillAnswer(shared, { ...midMove, migrationState: 'done' }),
    ).toEqual([{ pool: 'own', takesWrites: true, config: own }]);
  });

  test('a base with no row has no pool, and nothing is routed for it', () => {
    expect(poolsThatStillAnswer(shared, null)).toEqual([]);
    // It used to fall through to the shared pool: an upload for a base
    // deleted a moment ago landed there under no base at all.
    for (const intent of ['read', 'write'] as const) {
      expect(
        routeLightragConfig(shared, null, { knowledgeId: 'gone', intent })
          .enabled,
      ).toBe(false);
    }
  });

  test('one source indexed in both pools: each pool is asked to delete its own copy', async () => {
    const held = new Map<string, Map<string, string[]>>([
      [SHARED_ENDPOINT, new Map([['track-shared', ['doc-shared-copy']]])],
      [K1_ENDPOINT, new Map([['track-own', ['doc-own-copy']]])],
    ]);
    const deleted: Array<[string, string[]]> = [];
    const answer = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const fetchImpl = jest.fn((url: string, init?: RequestInit) => {
      const { origin, pathname } = new URL(url);
      const tracks = held.get(origin) ?? new Map<string, string[]>();
      if (pathname.startsWith('/documents/track_status/')) {
        const track = decodeURIComponent(pathname.split('/').pop() ?? '');
        return Promise.resolve(
          answer({
            documents: (tracks.get(track) ?? []).map((id) => ({
              id,
              status: 'processed',
            })),
          }),
        );
      }
      if (pathname === '/documents/delete_document') {
        const ids = (JSON.parse(init?.body as string) as { doc_ids: string[] })
          .doc_ids;
        deleted.push([origin, ids]);
        for (const [track, docs] of tracks) {
          tracks.set(
            track,
            docs.filter((d) => !ids.includes(d)),
          );
        }
        return Promise.resolve(answer({ status: 'deletion_started' }));
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    });
    const client = new LightragHttpClient({
      resolveConfig: () => Promise.resolve(shared),
      resolvePools: () =>
        Promise.resolve(poolsThatStillAnswer(shared, midMove)),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.deleteDocuments('k1', [
      'track-own',
      'track-shared',
    ]);

    expect(result.confirmed).toBe(true);
    expect(deleted.sort(([a], [b]) => a.localeCompare(b))).toEqual([
      [K1_ENDPOINT, ['doc-own-copy']],
      [SHARED_ENDPOINT, ['doc-shared-copy']],
    ]);
  });
});
