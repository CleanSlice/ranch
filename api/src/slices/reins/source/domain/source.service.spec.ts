import {
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import {
  OUTSIDE_ADDRESS_REFUSED,
  outsideAddressServiceFor,
} from '#/setup/outsideAddress';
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
    outsideAddressServiceFor({}),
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

/**
 * RANCH-79, A15. A url source is an address this API will fetch and quote
 * from. It is held to the outside-address rule when it is stored, by the
 * service, which the route and the tool both call. (It is held to the whole
 * rule again at every fetch: `lightragHttp.client.spec.ts`.)
 */
describe('SourceService — the address of a url source (RANCH-79)', () => {
  function urlHarness(
    policy: { internalHosts?: string[] } = {},
    sitemap: string | null = null,
  ) {
    const create = jest.fn((data: Record<string, unknown>) =>
      Promise.resolve(
        source({ ...data, id: 'src-new' } as Partial<ISourceData>),
      ),
    );
    const createMany = jest.fn((_rows: unknown[]) => Promise.resolve());
    const gateway = {
      create,
      createMany,
      findByKnowledgeId: jest.fn(() => Promise.resolve([])),
    } as unknown as ISourceGateway;
    const outside = outsideAddressServiceFor(policy, {
      lookup: (host) =>
        Promise.resolve([
          {
            address: host.endsWith('.internal') ? '10.0.0.8' : '93.184.216.34',
            family: 4,
          },
        ]),
      transport: () =>
        Promise.resolve({
          status: sitemap === null ? 404 : 200,
          statusText: '',
          headers: [['content-type', 'application/xml']] as [string, string][],
          body: Readable.from([Buffer.from(sitemap ?? '')]),
        }),
    });
    const service = new SourceService(
      gateway,
      {} as ImportJobRegistry,
      {} as TextExtractionService,
      outside,
    );
    return { service, create, createMany };
  }

  it.each([
    ['a file', 'file:///etc/passwd'],
    ['plain http', 'http://docs.example.com/page'],
    ['a loopback address', 'http://127.0.0.1:8080/admin'],
    [
      'the metadata address of a cloud',
      'http://169.254.169.254/latest/meta-data/',
    ],
    ['a private address', 'https://10.0.0.8/wiki'],
    ['a host inside that nobody listed', 'http://wiki.internal/page'],
    [
      'an address with credentials',
      'https://someone:word@docs.example.com/page',
    ],
    ['something that is not an address', 'docs'],
  ])('refuses %s and stores nothing', async (_what, url) => {
    const { service, create } = urlHarness();

    const refusal = await refusalOf(
      service.addUrl('kb-1', { name: 'Page', url }),
    );

    expect(refusal.getStatus()).toBe(400);
    expect(refusal.getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
    });
    expect(refusal.message).toMatch(
      /^This address cannot be added as a source\. /,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('stores a public https page', async () => {
    const { service, create } = urlHarness();

    await service.addUrl('kb-1', {
      name: 'Returns',
      url: 'https://docs.example.com/returns',
    });

    expect(create).toHaveBeenCalledWith({
      knowledgeId: 'kb-1',
      type: 'url',
      name: 'Returns',
      url: 'https://docs.example.com/returns',
    });
  });

  it('stores a page on a host the Owner listed, over plain http', async () => {
    const { service, create } = urlHarness({
      internalHosts: ['wiki.internal'],
    });

    await service.addUrl('kb-1', {
      name: 'Notes',
      url: 'http://wiki.internal/notes',
    });

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('adds the pages of a sitemap that pass, and says how many did not', async () => {
    const { service, createMany } = urlHarness(
      { internalHosts: ['wiki.internal'] },
      '<urlset>' +
        '<url><loc>https://docs.example.com/a</loc></url>' +
        '<url><loc>http://docs.example.com/plain</loc></url>' +
        '<url><loc>http://wiki.internal/secret</loc></url>' +
        '<url><loc>https://docs.example.com/a</loc></url>' +
        '</urlset>',
    );

    const result = await service.addFromSitemap(
      'kb-1',
      'https://docs.example.com/sitemap.xml',
    );

    // Two entries name the same page; two are not accepted as a source.
    expect(result).toEqual({ added: 1, discovered: 2, skipped: 2 });
    expect(createMany).toHaveBeenCalledWith([
      {
        knowledgeId: 'kb-1',
        type: 'url',
        name: 'https://docs.example.com/a',
        url: 'https://docs.example.com/a',
        announcedBy: 'https://docs.example.com/sitemap.xml',
      },
    ]);
  });

  it('refuses a sitemap address the rule does not accept, in words', async () => {
    const { service, createMany } = urlHarness();

    const refusal = await refusalOf(
      service.addFromSitemap(
        'kb-1',
        'http://169.254.169.254/latest/meta-data/',
      ),
    );

    expect(refusal.getStatus()).toBe(400);
    expect(refusal.getResponse()).toMatchObject({
      code: OUTSIDE_ADDRESS_REFUSED,
    });
    expect(refusal.message).toMatch(/^This sitemap cannot be fetched: /);
    expect(createMany).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79, A15. A row a sitemap created keeps the sitemap that named it,
 * so the page is fetched later under the judgement it was stored under
 * (`LightragHttpClient.ingestUrl`). A url a person typed keeps none.
 */
describe('SourceService — who named a url source (RANCH-79)', () => {
  const urlset = (...locs: string[]) =>
    `<urlset>${locs.map((loc) => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`;

  function harness(
    internalHosts: string[],
    sitemap: string,
    existing: Array<Partial<ISourceData>> = [],
  ) {
    const create = jest.fn((data: Record<string, unknown>) =>
      Promise.resolve(
        source({ ...data, id: 'src-new' } as Partial<ISourceData>),
      ),
    );
    const createMany = jest.fn((_rows: unknown[]) => Promise.resolve());
    const vouchAnnounced = jest.fn(
      (_knowledgeId: string, _urls: string[], _sitemapUrl: string) =>
        Promise.resolve(0),
    );
    const gateway = {
      create,
      createMany,
      vouchAnnounced,
      findByKnowledgeId: jest.fn(() =>
        Promise.resolve(existing.map((row) => source(row))),
      ),
    } as unknown as ISourceGateway;
    const outside = outsideAddressServiceFor(
      { internalHosts },
      {
        lookup: (host) =>
          Promise.resolve([
            {
              address: host.endsWith('.internal')
                ? '10.0.0.8'
                : '93.184.216.34',
              family: 4,
            },
          ]),
        transport: () =>
          Promise.resolve({
            status: 200,
            statusText: '',
            headers: [['content-type', 'application/xml']] as [
              string,
              string,
            ][],
            body: Readable.from([Buffer.from(sitemap)]),
          }),
      },
    );
    const service = new SourceService(
      gateway,
      {} as ImportJobRegistry,
      {} as TextExtractionService,
      outside,
    );
    return { service, create, createMany, vouchAnnounced };
  }

  it('stores nothing of a listed address that a sitemap on another host names', async () => {
    const { service, createMany } = harness(
      ['wiki.internal', '10.0.0.8'],
      urlset(
        'http://wiki.internal/secret',
        'https://wiki.internal/secret',
        'https://10.0.0.8/secret',
      ),
    );

    const result = await service.addFromSitemap(
      'kb-1',
      'https://docs.example.com/sitemap.xml',
    );

    expect(result).toEqual({ added: 0, discovered: 0, skipped: 3 });
    expect(createMany).not.toHaveBeenCalled();
  });

  it('stores each page with the sitemap that named it', async () => {
    const { service, createMany } = harness(
      [],
      urlset('https://docs.example.com/a', 'https://www.example.com/b'),
    );

    await service.addFromSitemap(
      'kb-1',
      'https://docs.example.com/sitemap.xml',
    );

    expect(createMany).toHaveBeenCalledWith([
      {
        knowledgeId: 'kb-1',
        type: 'url',
        name: 'https://docs.example.com/a',
        url: 'https://docs.example.com/a',
        announcedBy: 'https://docs.example.com/sitemap.xml',
      },
      {
        knowledgeId: 'kb-1',
        type: 'url',
        name: 'https://www.example.com/b',
        url: 'https://www.example.com/b',
        announcedBy: 'https://docs.example.com/sitemap.xml',
      },
    ]);
  });

  it('stores the own pages of a sitemap on a listed host, named by it', async () => {
    const { service, createMany } = harness(
      ['wiki.internal'],
      urlset('http://wiki.internal/notes'),
    );

    const result = await service.addFromSitemap(
      'kb-1',
      'http://wiki.internal/sitemap.xml',
    );

    expect(result).toEqual({ added: 1, discovered: 1, skipped: 0 });
    expect(createMany).toHaveBeenCalledWith([
      {
        knowledgeId: 'kb-1',
        type: 'url',
        name: 'http://wiki.internal/notes',
        url: 'http://wiki.internal/notes',
        announcedBy: 'http://wiki.internal/sitemap.xml',
      },
    ]);
  });

  it('stores a url a person typed with no sitemap behind it', async () => {
    const { service, create } = harness(['wiki.internal'], '');

    await service.addUrl('kb-1', {
      name: 'Notes',
      url: 'http://wiki.internal/notes',
    });

    const [row] = create.mock.calls[0];
    expect(row).not.toHaveProperty('announcedBy');
  });

  it('lets a listed sitemap vouch again for its own pages stored earlier', async () => {
    // Rows stored before the rule carry no sitemap they can be judged by.
    // Adding the sitemap again, from the listed host, is how they are
    // vouched for; it creates no second row.
    const { service, createMany, vouchAnnounced } = harness(
      ['wiki.internal'],
      urlset('http://wiki.internal/notes', 'http://wiki.internal/new'),
      [{ id: 'src-old', type: 'url', url: 'http://wiki.internal/notes' }],
    );

    const result = await service.addFromSitemap(
      'kb-1',
      'http://wiki.internal/sitemap.xml',
    );

    expect(result).toEqual({ added: 1, discovered: 2, skipped: 0 });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(vouchAnnounced).toHaveBeenCalledWith(
      'kb-1',
      ['http://wiki.internal/notes'],
      'http://wiki.internal/sitemap.xml',
    );
  });

  it('does not let a sitemap on another host vouch for a row that exists', async () => {
    const { service, vouchAnnounced } = harness(
      ['wiki.internal'],
      urlset('https://docs.example.com/a'),
      [{ id: 'src-old', type: 'url', url: 'https://docs.example.com/a' }],
    );

    await service.addFromSitemap(
      'kb-1',
      'https://docs.example.com/sitemap.xml',
    );

    expect(vouchAnnounced).not.toHaveBeenCalled();
  });
});
