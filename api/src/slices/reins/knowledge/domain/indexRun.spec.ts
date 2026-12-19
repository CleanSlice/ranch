import { ConflictException, HttpException } from '@nestjs/common';
import { KnowledgeService } from './knowledge.service';
import { IKnowledgeGateway } from './knowledge.gateway';
import { IKnowledgeRecord } from './knowledge.types';
import { SourceService } from '../../source/domain/source.service';
import {
  DELETION_WAIT_MS,
  INDEX_DELETE_UNCONFIRMED_CODE,
} from '../../source/domain/indexDeletion';
import { IInstanceGateway } from '../../instance/domain/instance.gateway';
import { IKnowledgeConfigGateway } from '../../config/domain/knowledgeConfig.gateway';

/**
 * Whether a base marked `indexing` can be indexed again. The row cannot tell
 * a running task from a dead one; the process can, because it holds the task.
 */

function record(overrides: Partial<IKnowledgeRecord> = {}): IKnowledgeRecord {
  return {
    id: 'k1',
    name: 'Client-1',
    description: null,
    workspace: 'k1',
    indexStatus: 'indexing',
    indexError: '17 source(s) failed: old.pdf (only whitespace)',
    indexedAt: new Date(0),
    // A minute ago: far inside any wait budget, so age alone would refuse.
    indexStartedAt: new Date(Date.now() - 60_000),
    instanceState: 'absent',
    instanceError: null,
    instanceEndpoint: null,
    migrationState: 'notStarted',
    readerAccess: 'closed',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

interface Harness {
  service: KnowledgeService;
  updateIndexState: jest.Mock;
  /** Resolves the in-flight run's indexSources when called. */
  releaseRun: () => void;
}

function makeHarness(row: IKnowledgeRecord): Harness {
  let current = row;
  const updateIndexState = jest.fn(
    async (_id: string, patch: Partial<IKnowledgeRecord>) => {
      current = { ...current, ...patch };
      return current;
    },
  );
  const gateway = {
    findById: jest.fn(async () => current),
    findAll: jest.fn(async () => [current]),
    updateIndexState,
  } as unknown as IKnowledgeGateway;

  let releaseRun: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseRun = resolve;
  });
  const sourceService = {
    findByKnowledge: jest.fn(async () => []),
    // The run blocks here until the test lets it go, which is what "a task
    // exists in this process" means.
    indexSources: jest.fn(async () => {
      await gate;
      return [];
    }),
    countByKnowledgeIds: jest.fn(async () => new Map()),
  } as unknown as SourceService;

  const service = new KnowledgeService(
    gateway,
    sourceService,
    {} as IInstanceGateway,
    {} as unknown as IKnowledgeConfigGateway,
  );
  return { service, updateIndexState, releaseRun };
}

describe('KnowledgeService.startIndex on a base already marked indexing', () => {
  it('restarts at once when no run exists in this process, whatever the age', async () => {
    const h = makeHarness(record());

    await expect(h.service.startIndex('k1')).resolves.toBeUndefined();

    // The dead run's leftovers go: status re-asserted, error cleared.
    expect(h.updateIndexState).toHaveBeenCalledWith(
      'k1',
      expect.objectContaining({ indexStatus: 'indexing', indexError: null }),
    );
    h.releaseRun();
  });

  it('refuses while the run it started is still executing', async () => {
    const h = makeHarness(record({ indexStatus: 'idle', indexError: null }));

    await h.service.startIndex('k1');
    // Second press while the first is blocked inside indexSources.
    await expect(h.service.startIndex('k1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    h.releaseRun();
  });

  it('reports the run as alive only while its task exists', async () => {
    const h = makeHarness(record({ indexStatus: 'idle', indexError: null }));

    await h.service.startIndex('k1');
    expect((await h.service.get('k1')).indexRunAlive).toBe(true);

    h.releaseRun();
    await h.service.waitForIndex('k1');
    // The finished run wrote a terminal status, so the flag is moot and
    // false, and a stale `indexing` row would read false too.
    expect((await h.service.get('k1')).indexRunAlive).toBe(false);
  });
});

/**
 * Deleting a base whose index run is going (RANCH-79). The run kept
 * uploading while the deletion removed what the rows named: what it sent
 * after that stayed in the index under no row, and its last write went to a
 * base that no longer existed.
 */
describe('KnowledgeService.delete while an index run of the base is going', () => {
  function deletionHarness(run: { heedsStop: boolean }) {
    let current: IKnowledgeRecord | null = record({
      indexStatus: 'idle',
      indexError: null,
    });
    const order: string[] = [];
    const updateIndexState = jest.fn(
      (_id: string, patch: Partial<IKnowledgeRecord>) => {
        if (current === null) {
          return Promise.reject(new Error('Record to update not found.'));
        }
        current = { ...current, ...patch };
        return Promise.resolve(current);
      },
    );
    const deleteBase = jest.fn(() => {
      order.push('base deleted');
      current = null;
      return Promise.resolve();
    });
    const gateway = {
      findById: jest.fn(() => Promise.resolve(current)),
      updateIndexState,
      delete: deleteBase,
    } as unknown as IKnowledgeGateway;

    let releaseRun: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    const indexSources = jest.fn(
      async (_sources: unknown[], signal?: AbortSignal) => {
        await new Promise<void>((resolve) => {
          void gate.then(resolve);
          if (run.heedsStop) {
            signal?.addEventListener('abort', () => resolve());
          }
        });
        order.push('run ended');
        return [];
      },
    );
    const release = jest.fn(() => {
      order.push('released');
    });
    const removeAllByKnowledge = jest.fn(() => {
      order.push('index asked');
      return Promise.resolve({ confirmed: true, reason: null, pools: [] });
    });
    const sourceService = {
      findByKnowledge: jest.fn(() => Promise.resolve([])),
      indexSources,
      holdBaseForRemoval: jest.fn(() => {
        order.push('held');
        return release;
      }),
      removeAllByKnowledge,
      deleteStoredFilesOf: jest.fn(() => Promise.resolve()),
    } as unknown as SourceService;

    const service = new KnowledgeService(
      gateway,
      sourceService,
      {
        terminate: jest.fn(() => Promise.resolve()),
      } as unknown as IInstanceGateway,
      {
        isInstanceIsolationEnabled: () => Promise.resolve(false),
      } as unknown as IKnowledgeConfigGateway,
    );
    return {
      service,
      order,
      updateIndexState,
      deleteBase,
      removeAllByKnowledge,
      release,
      releaseRun: () => releaseRun(),
    };
  }

  async function refusalOf(work: Promise<unknown>): Promise<HttpException> {
    try {
      await work;
    } catch (e) {
      if (e instanceof HttpException) return e;
      throw e;
    }
    throw new Error('expected a refusal');
  }

  it('stops the run and waits for it before the index is asked and the base goes', async () => {
    const h = deletionHarness({ heedsStop: true });
    await h.service.startIndex('k1');

    await h.service.delete('k1');

    expect(h.order).toEqual([
      'held',
      'run ended',
      'index asked',
      'base deleted',
      'released',
    ]);
    // The stopped run said so on the base while the base still existed.
    const last = h.updateIndexState.mock.calls.at(-1)?.[1];
    expect(last?.indexStatus).not.toBe('indexing');
    expect(last?.indexError).toContain('stopped');
  });

  it('refuses to index a base while it is being deleted', async () => {
    const h = deletionHarness({ heedsStop: false });
    await h.service.startIndex('k1');
    jest.useFakeTimers();
    try {
      const refusal = refusalOf(h.service.delete('k1'));
      await jest.advanceTimersByTimeAsync(1);
      await expect(h.service.startIndex('k1')).rejects.toThrow('being deleted');
      await jest.advanceTimersByTimeAsync(DELETION_WAIT_MS + 1);
      await refusal;
    } finally {
      jest.useRealTimers();
      h.releaseRun();
    }
  });

  it('says so and keeps the base when the run does not stop within the bound', async () => {
    const h = deletionHarness({ heedsStop: false });
    await h.service.startIndex('k1');
    jest.useFakeTimers();
    try {
      const refusal = refusalOf(h.service.delete('k1'));
      await jest.advanceTimersByTimeAsync(DELETION_WAIT_MS + 1);
      const e = await refusal;

      expect(e.getStatus()).toBe(503);
      expect((e.getResponse() as { code?: string }).code).toBe(
        INDEX_DELETE_UNCONFIRMED_CODE,
      );
      expect(e.message).toContain('index run');
      expect(e.message).toContain('Try again');
      expect(h.removeAllByKnowledge).not.toHaveBeenCalled();
      expect(h.deleteBase).not.toHaveBeenCalled();
      // Let go of, so the base can be indexed and deleted again.
      expect(h.release).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      h.releaseRun();
    }
  });

  it('the forced delete goes on past the bound, and the late run writes nothing to the base that is gone', async () => {
    const h = deletionHarness({ heedsStop: false });
    await h.service.startIndex('k1');
    jest.useFakeTimers();
    try {
      const deletion = h.service.delete('k1', { force: true, byOwner: true });
      await jest.advanceTimersByTimeAsync(DELETION_WAIT_MS + 1);
      await deletion;
    } finally {
      jest.useRealTimers();
    }
    expect(h.deleteBase).toHaveBeenCalledTimes(1);
    const writes = h.updateIndexState.mock.calls.length;

    h.releaseRun();
    await h.service.waitForIndex('k1');

    expect(h.updateIndexState).toHaveBeenCalledTimes(writes);
  });
});
