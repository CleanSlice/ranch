import {
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SourceService } from './source.service';
import type { ISourceGateway } from './source.gateway';
import type { ISourceData } from './source.types';
import type { ImportJobRegistry } from './importJob.registry';
import type { TextExtractionService } from '../../extraction/domain/textExtraction.service';
import type { IIndexDeleteResult } from '../../lightrag/domain/lightrag.types';
import {
  FORCED_DELETE_OWNER_ONLY_CODE,
  INDEX_DELETE_UNCONFIRMED_CODE,
} from './indexDeletion';

/**
 * Deleting a source (RANCH-79). The row used to go whatever the index said:
 * a failed deletion was a log line, and the text stayed findable by agents
 * under a source nobody could see or delete any more.
 *
 * Now the row goes only when the index confirmed. Otherwise it stays, with
 * its file, and the person is told why and what to do. The Owner has the
 * one way out for an index that will never answer again.
 */

const source = (overrides: Partial<ISourceData> = {}): ISourceData => ({
  id: 'src-1',
  knowledgeId: 'kb-1',
  cited: 0,
  likes: 0,
  dislikes: 0,
  type: 'file',
  name: 'handbook.pdf',
  url: 's3://bucket/knowledges/kb-1/handbook.pdf',
  mimeType: 'application/pdf',
  content: null,
  sizeBytes: 1024,
  indexed: true,
  indexStatus: 'indexed',
  indexState: 'indexed',
  indexError: null,
  indexedAt: new Date('2026-09-17T10:00:00.000Z'),
  indexAttempts: 0,
  indexRetryAt: null,
  textState: 'ready',
  textUrl: 's3://bucket/knowledges/kb-1/handbook.txt',
  textError: null,
  createdAt: new Date('2026-09-17T10:00:00.000Z'),
  updatedAt: new Date('2026-09-17T10:00:00.000Z'),
  ...overrides,
});

const CONFIRMED: IIndexDeleteResult = {
  confirmed: true,
  reason: null,
  pools: [{ pool: 'shared', confirmed: true, reason: null }],
};

const refusedBy = (reason: string): IIndexDeleteResult => ({
  confirmed: false,
  reason,
  pools: [{ pool: 'shared', confirmed: false, reason }],
});

function harness(index: IIndexDeleteResult | Error = CONFIRMED) {
  const row = source();
  const removeFromIndex = jest.fn(() =>
    index instanceof Error ? Promise.reject(index) : Promise.resolve(index),
  );
  const removeAllByKnowledge = jest.fn(() =>
    index instanceof Error ? Promise.reject(index) : Promise.resolve(index),
  );
  const deleteRow = jest.fn((_id: string) => Promise.resolve());
  const deleteFile = jest.fn((_url: string) => Promise.resolve());
  const findById = jest.fn((id: string) =>
    Promise.resolve(id === row.id ? row : null),
  );
  const order: string[] = [];
  const release = jest.fn(() => {
    order.push('released');
  });
  const holdSourceForRemoval = jest.fn((_id: string) => {
    order.push('held');
    return release;
  });
  const gateway = {
    findById,
    findByKnowledgeId: jest.fn(() => Promise.resolve([row])),
    removeFromIndex: () => {
      order.push('index asked');
      return removeFromIndex();
    },
    removeAllByKnowledge,
    delete: (id: string) => {
      order.push('row deleted');
      return deleteRow(id);
    },
    deleteFile,
    holdSourceForRemoval,
  } as unknown as ISourceGateway;
  const service = new SourceService(
    gateway,
    {} as ImportJobRegistry,
    {} as TextExtractionService,
  );
  return {
    service,
    row,
    order,
    release,
    removeFromIndex,
    removeAllByKnowledge,
    deleteRow,
    deleteFile,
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

describe('SourceService.delete: the index has to confirm', () => {
  it('removes the row and its stored files once the index confirmed', async () => {
    const h = harness();
    await expect(h.service.delete('src-1')).resolves.toEqual({
      indexConfirmed: true,
      reason: null,
    });

    expect(h.removeFromIndex).toHaveBeenCalledTimes(1);
    expect(h.deleteRow).toHaveBeenCalledWith('src-1');
    expect(h.deleteFile.mock.calls.map(([url]) => url)).toEqual([
      h.row.url,
      h.row.textUrl,
    ]);
  });

  it('keeps the row and the file when the index did not confirm, and says why and what to do', async () => {
    const h = harness(
      refusedBy('the shared index is busy and refused the deletion for now'),
    );
    const refusal = await refusalOf(h.service.delete('src-1'));

    expect(refusal).toBeInstanceOf(ServiceUnavailableException);
    expect(codeOf(refusal)).toBe(INDEX_DELETE_UNCONFIRMED_CODE);
    expect(refusal.message).toContain('«handbook.pdf»');
    expect(refusal.message).toContain('was not deleted');
    expect(refusal.message).toContain(
      'the shared index is busy and refused the deletion for now',
    );
    expect(refusal.message).toContain('Try again');
    expect(refusal.message).toContain('Owner');
    expect(h.deleteRow).not.toHaveBeenCalled();
    expect(h.deleteFile).not.toHaveBeenCalled();
  });

  it('reads an index call that threw as not confirmed, never as done', async () => {
    const h = harness(new Error('socket hang up'));
    const refusal = await refusalOf(h.service.delete('src-1'));

    expect(codeOf(refusal)).toBe(INDEX_DELETE_UNCONFIRMED_CODE);
    expect(refusal.message).toContain('socket hang up');
    expect(h.deleteRow).not.toHaveBeenCalled();
  });

  it('reports a source that is not there as not found', async () => {
    const h = harness();
    await expect(h.service.delete('src-9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(h.service.deleteIn('kb-2', 'src-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(h.removeFromIndex).not.toHaveBeenCalled();
  });
});

describe('SourceService.delete: the Owner’s way out', () => {
  const unreachable = refusedBy('the shared index is not available');

  it('deletes without the confirmation for the Owner, and says the index was not cleaned', async () => {
    const h = harness(unreachable);
    await expect(
      h.service.delete('src-1', { force: true, byOwner: true }),
    ).resolves.toEqual({
      indexConfirmed: false,
      reason: 'the shared index is not available',
    });

    // The index was still asked: it may have answered this time.
    expect(h.removeFromIndex).toHaveBeenCalledTimes(1);
    expect(h.deleteRow).toHaveBeenCalledWith('src-1');
    expect(h.deleteFile).toHaveBeenCalled();
  });

  it('refuses anybody else before anything is touched', async () => {
    const h = harness(unreachable);
    const refusal = await refusalOf(
      h.service.deleteIn('kb-1', 'src-1', { force: true, byOwner: false }),
    );

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect(codeOf(refusal)).toBe(FORCED_DELETE_OWNER_ONLY_CODE);
    expect(refusal.message).toContain('Owner');
    expect(h.removeFromIndex).not.toHaveBeenCalled();
    expect(h.deleteRow).not.toHaveBeenCalled();
  });

  it('is an ordinary delete when the index does confirm', async () => {
    const h = harness();
    await expect(
      h.service.delete('src-1', { force: true, byOwner: true }),
    ).resolves.toEqual({ indexConfirmed: true, reason: null });
  });
});

describe('SourceService.removeAllByKnowledge', () => {
  it('hands back what the index said instead of logging it away, and removes no file', async () => {
    const refused = refusedBy('the shared index is not available');
    const h = harness(refused);

    await expect(h.service.removeAllByKnowledge('kb-1')).resolves.toEqual(
      refused,
    );
    expect(h.deleteFile).not.toHaveBeenCalled();
  });

  it('reads a call that threw as not confirmed', async () => {
    const h = harness(new Error('socket hang up'));
    const result = await h.service.removeAllByKnowledge('kb-1');

    expect(result.confirmed).toBe(false);
    expect(result.reason).toContain('socket hang up');
  });
});

describe('SourceService.delete: nothing is sent to the index meanwhile', () => {
  it('holds the source from before the index is asked until its row is gone', async () => {
    const h = harness();
    await h.service.delete('src-1');

    expect(h.order).toEqual(['held', 'index asked', 'row deleted', 'released']);
  });

  it('lets go of a source whose deletion was refused', async () => {
    const h = harness(refusedBy('the shared index is busy'));
    await expect(h.service.delete('src-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(h.release).toHaveBeenCalledTimes(1);
  });
});
