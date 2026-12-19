import {
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { KnowledgeService } from './knowledge.service';
import { IKnowledgeGateway } from './knowledge.gateway';
import { IKnowledgeRecord } from './knowledge.types';
import { SourceService } from '../../source/domain/source.service';
import { ISourceData } from '../../source/domain/source.types';
import {
  FORCED_DELETE_OWNER_ONLY_CODE,
  INDEX_DELETE_UNCONFIRMED_CODE,
} from '../../source/domain/indexDeletion';
import { IInstanceGateway } from '../../instance/domain/instance.gateway';
import { IKnowledgeConfigGateway } from '../../config/domain/knowledgeConfig.gateway';
import { IIndexDeleteResult } from '../../lightrag/domain/lightrag.types';

/**
 * Deleting a base (RANCH-79). The base, its instance and its stored files
 * used to go whatever the index said about the documents. They go now only
 * after the index confirmed for every source; the Owner has the one way out
 * for an index that will never answer again.
 */

function record(overrides: Partial<IKnowledgeRecord> = {}): IKnowledgeRecord {
  return {
    id: 'k1',
    name: 'Docs Helper',
    description: null,
    workspace: 'k1',
    indexStatus: 'ready',
    indexError: null,
    indexedAt: new Date(0),
    indexStartedAt: null,
    instanceState: 'ready',
    instanceError: null,
    instanceEndpoint: 'http://lightrag-k1:9621',
    migrationState: 'done',
    readerAccess: 'closed',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

const CONFIRMED: IIndexDeleteResult = {
  confirmed: true,
  reason: null,
  pools: [{ pool: 'own', confirmed: true, reason: null }],
};

const refusedBy = (reason: string): IIndexDeleteResult => ({
  confirmed: false,
  reason,
  pools: [{ pool: 'own', confirmed: false, reason }],
});

const FILE = { id: 's1', type: 'file', url: 's3://b/k1/a.pdf' } as ISourceData;

function harness(index: IIndexDeleteResult, row = record()) {
  const deleteBase = jest.fn(() => Promise.resolve());
  const terminate = jest.fn(() => Promise.resolve());
  const removeAllByKnowledge = jest.fn(() => Promise.resolve(index));
  const deleteStoredFilesOf = jest.fn(() => Promise.resolve());
  const gateway = {
    findById: jest.fn(() => Promise.resolve(row)),
    delete: deleteBase,
  } as unknown as IKnowledgeGateway;
  const sources = {
    findByKnowledge: jest.fn(() => Promise.resolve([FILE])),
    removeAllByKnowledge,
    deleteStoredFilesOf,
    holdBaseForRemoval: () => () => undefined,
  } as unknown as SourceService;
  const service = new KnowledgeService(
    gateway,
    sources,
    { terminate } as unknown as IInstanceGateway,
    {
      isInstanceIsolationEnabled: () => Promise.resolve(true),
    } as unknown as IKnowledgeConfigGateway,
  );
  return {
    service,
    deleteBase,
    terminate,
    removeAllByKnowledge,
    deleteStoredFilesOf,
  };
}

async function refusalOf(run: Promise<unknown>): Promise<HttpException> {
  try {
    await run;
  } catch (e) {
    if (e instanceof HttpException) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}

const codeOf = (e: HttpException) =>
  (e.getResponse() as { code?: string }).code;

describe('KnowledgeService.delete: the index has to confirm', () => {
  it('removes the base, its instance and its stored files once the index confirmed', async () => {
    const h = harness(CONFIRMED);
    await expect(h.service.delete('k1')).resolves.toEqual({
      indexConfirmed: true,
      reason: null,
    });

    expect(h.terminate).toHaveBeenCalledWith('k1');
    expect(h.deleteBase).toHaveBeenCalledWith('k1');
    expect(h.deleteStoredFilesOf).toHaveBeenCalledWith([FILE]);
    // The index is asked while the instance can still answer.
    expect(h.removeAllByKnowledge.mock.invocationCallOrder[0]).toBeLessThan(
      h.terminate.mock.invocationCallOrder[0],
    );
  });

  it('keeps the base, its instance and its files when the index did not confirm, and says why', async () => {
    const h = harness(
      refusedBy(
        "the base's own index accepted the deletion and has not finished it yet (212 document(s) left)",
      ),
    );
    const refusal = await refusalOf(h.service.delete('k1'));

    expect(refusal).toBeInstanceOf(ServiceUnavailableException);
    expect(codeOf(refusal)).toBe(INDEX_DELETE_UNCONFIRMED_CODE);
    expect(refusal.message).toContain('«Docs Helper»');
    expect(refusal.message).toContain('was not deleted');
    expect(refusal.message).toContain('212 document(s) left');
    expect(refusal.message).toContain('Try again');
    expect(h.terminate).not.toHaveBeenCalled();
    expect(h.deleteBase).not.toHaveBeenCalled();
    expect(h.deleteStoredFilesOf).not.toHaveBeenCalled();
  });

  it('deletes without the confirmation for the Owner, and says the index was not cleaned', async () => {
    const h = harness(refusedBy("the base's own index is not available"));
    await expect(
      h.service.delete('k1', { force: true, byOwner: true }),
    ).resolves.toEqual({
      indexConfirmed: false,
      reason: "the base's own index is not available",
    });

    expect(h.removeAllByKnowledge).toHaveBeenCalledTimes(1);
    expect(h.terminate).toHaveBeenCalledWith('k1');
    expect(h.deleteBase).toHaveBeenCalledWith('k1');
  });

  it('refuses the forced delete to anybody else before anything is touched', async () => {
    const h = harness(refusedBy("the base's own index is not available"));
    const refusal = await refusalOf(
      h.service.delete('k1', { force: true, byOwner: false }),
    );

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect(codeOf(refusal)).toBe(FORCED_DELETE_OWNER_ONLY_CODE);
    expect(h.removeAllByKnowledge).not.toHaveBeenCalled();
    expect(h.deleteBase).not.toHaveBeenCalled();
  });
});
