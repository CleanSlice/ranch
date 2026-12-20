import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Readable } from 'stream';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { S3Repository } from '#/aws/s3';
import { IKnowledgeConfigGateway } from '../../config/domain/knowledgeConfig.gateway';
import { ILightragClient } from '../../lightrag/domain/lightrag.client';
import {
  IDocumentProcessingStatus,
  IDocumentRecord,
  IIndexDeleteResult,
  LightragTimeoutError,
} from '../../lightrag/domain/lightrag.types';
import { ISourceGateway } from '../domain/source.gateway';
import { rankByUsage, usageByIdSource } from '../domain/sourceUsage';
import {
  ISourceData,
  ICreateSourceData,
  ISourceContent,
  ISourceCounts,
  ISourceFilter,
  ISourceIndexStatePatch,
  ISourcePage,
  ISourceSelection,
  IUploadSourceFileInput,
  IUploadSourceStreamInput,
  IUploadedSourceFile,
  ISourceIndexOutcome,
  ISourceRetryOutcome,
  ISourceTextStatePatch,
  SourceTextStateTypes,
  ISourceBreakdown,
  SourceTypes,
} from '../domain/source.types';
import { indexBudgetMs, pollIntervalMs } from '../domain/indexBudget';
import {
  DELETION_WAIT_MS,
  STILL_BEING_SENT,
  settledWithin,
  unconfirmedBecause,
} from '../domain/indexDeletion';
import { classifyIndexFailure, nextRetryAt } from '../domain/indexFailure';
import { isTabularSource, tabularRowsText } from '../domain/tabularText';
import { SourceMapper } from './source.mapper';

// LightRAG processes ingested documents in a background pipeline. How long one
// index run waits for it comes from indexBudgetMs, which scales with the
// batch's content volume: see the note there on why neither a constant nor a
// per-document figure can work.
// The per-source wait (waitForSourceIndexed) has no batch to size a budget
// from, so it keeps a flat deadline. Generous: a large PDF through entity
// extraction takes minutes, and an expired deadline leaves the source in
// flight for the reconciler to confirm, never silently indexed.
const TRACK_POLL_INTERVAL_MS = 3_000;
/** Failed rows one reconcile pass retries at most; see findDueForRetry. */
const RETRY_BATCH = 50;
/** Addresses named in one statement when a sitemap vouches for its rows. */
const VOUCH_CHUNK = 500;
const TRACK_POLL_TIMEOUT_MS = 15 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A sleep that a stopped run does not sit out. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal === undefined) return sleep(ms);
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * A write that found no row: the source was deleted while something still
 * held it in memory. Not a failure of the index, and there is nowhere left
 * to record one.
 */
function isRowGone(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 'P2025'
  );
}

/** An upload that has been sent and has not been answered yet. */
interface IUploadInFlight {
  sourceId: string;
  knowledgeId: string;
  /** Resolves when the upload ended, either way, and its handle is stored. */
  settled: Promise<void>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface ITextExtractionBlock {
  /** true: come back later; false: give up with the reason. */
  wait: boolean;
  reason: string;
}

/** Why a PDF cannot be sent to LightRAG yet, or null when it can. */
function textExtractionBlock(
  source: Pick<ISourceData, 'textState' | 'textError'>,
): ITextExtractionBlock | null {
  if (source.textState === 'pending') {
    return { wait: true, reason: 'text extraction in progress' };
  }
  if (source.textState === 'failed') {
    return {
      wait: false,
      reason: `text extraction failed: ${source.textError ?? 'unknown reason'}`,
    };
  }
  return null;
}

type IExistingIndexCheck =
  // `docId` is the handle LightRAG confirmed as processed. The caller needs it
  // to stamp rows that never got one: a run that stopped waiting leaves the
  // row pending with a handle, and this is where it finally becomes indexed.
  | { kind: 'indexed'; docId: string }
  | { kind: 'inFlight'; trackId: string }
  // The row was deleted since the run read its list: nothing to do for it.
  | { kind: 'gone' }
  // LightRAG holds the document and gave up on it. `failedAt` is LightRAG's
  // own timestamp for that verdict, so a caller can tell a fresh failure from
  // one the row was already re-queued over.
  | {
      kind: 'failed';
      docId: string;
      error: string | null;
      failedAt: Date | null;
    }
  | { kind: 'stale' }
  | { kind: 'unknown'; error: string };

// "Identical content already exists under another filename. Original doc_id:
// doc-abc123, Status: processed" - only worth adopting when that original is
// itself processed; a failed original has nothing to offer.
// Deliberately lenient about the id itself: a stricter pattern would silently
// stop adopting the day LightRAG changes its id format, putting the duplicate
// loop back.
const DUPLICATE_OF = /Original doc_id:\s*(\S+?),?\s*Status:\s*(\w+)/i;

// "Document storage already contains 'some-file.md' (Status: processed)" -
// this refusal names the file but never the doc id, so the id has to come from
// the document listing.
const ALREADY_STORED = /Document storage already contains ['"]([^'"]+)['"]/i;

interface IDocumentSnapshot {
  byId: Map<string, IDocumentRecord>;
  byName: Map<string, IDocumentRecord>;
  /**
   * Set when LightRAG took the request and never answered: what to report for
   * every source of that base instead of talking to it further. A LightRAG in
   * that state answers nothing that touches its database, so each upload or
   * status read would only run into its own timeout, one after another - a
   * run over a few hundred sources would take a day to fail.
   */
  hung: string | null;
}

/** A deletion with nothing to ask the index about: confirmed as it stands. */
const NOTHING_IN_THE_INDEX: IIndexDeleteResult = {
  confirmed: true,
  reason: null,
  pools: [],
};

/** A base that answers from the shared pool and has no instance of its own. */
const SHARED_POOL_ALONE: Prisma.KnowledgeWhereInput = {
  migrationState: { not: 'done' },
  instanceState: 'absent',
};

/** A base that has not finished moving: the shared pool still holds its copy. */
const STILL_IN_THE_SHARED_POOL: Prisma.KnowledgeWhereInput = {
  migrationState: { not: 'done' },
};

/** Every handle a row holds: its current one and the shared pool's. */
function handlesOf(
  rows: Array<{
    lightragDocId: string | null;
    sharedPoolHandle: string | null;
  }>,
): string[] {
  const handles = rows
    .flatMap((r) => [r.lightragDocId, r.sharedPoolHandle])
    .filter((v): v is string => v !== null && v.length > 0);
  return [...new Set(handles)];
}

/** The shared pool was asked and holds nothing of what was named any more. */
function sharedPoolConfirmed(result: IIndexDeleteResult): boolean {
  return result.pools.some((p) => p.pool === 'shared' && p.confirmed);
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function adoptableDocId(message: string | null): string | null {
  if (message === null) return null;
  const match = DUPLICATE_OF.exec(message);
  if (match === null) return null;
  return match[2].toLowerCase() === 'processed' ? match[1] : null;
}

/**
 * Status filters in Prisma terms. `indexed` and `failed` are the two states
 * with a recorded fact (confirmation timestamp / error); `pending` is
 * everything else, including a document still moving through the pipeline.
 * Kept in sync with deriveIndexStatus in the mapper.
 */
const SOURCE_TYPES: readonly SourceTypes[] = ['file', 'url', 'text'];

function isSourceType(value: string): value is SourceTypes {
  return (SOURCE_TYPES as readonly string[]).includes(value);
}

function whereForStatus(
  status: ISourceFilter['status'],
): Prisma.SourceWhereInput {
  switch (status) {
    case 'indexed':
      return { indexedAt: { not: null } };
    case 'retrying':
      return {
        indexedAt: null,
        indexError: { not: null },
        indexRetryAt: { not: null },
      };
    case 'failed':
      return { indexedAt: null, indexError: { not: null }, indexRetryAt: null };
    case 'pending':
      return { indexedAt: null, indexError: null };
    case undefined:
      return {};
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

/**
 * The list's filter as a Prisma clause. Shared by the paginated list and the
 * export so "everything matching what I am looking at" means the same rows in
 * both - the export is driven by the filter, not by 356 ids in a query string.
 */
function whereForFilter(
  knowledgeId: string,
  filter: Pick<ISourceFilter, 'search' | 'status' | 'type'>,
): Prisma.SourceWhereInput {
  const search = filter.search?.trim();
  return {
    knowledgeId,
    ...whereForStatus(filter.status),
    ...(filter.type ? { type: filter.type } : {}),
    ...(search
      ? { name: { contains: search, mode: 'insensitive' as const } }
      : {}),
  };
}

@Injectable()
export class SourceGateway extends ISourceGateway {
  private readonly logger = new Logger(SourceGateway.name);
  private lastLoggedBucket = '';
  /**
   * What is on its way into the index right now, and what a deletion has
   * asked to keep out of it (RANCH-79). In memory, which is enough: uploads
   * and deletions both run in this one API process.
   */
  private readonly uploads = new Set<IUploadInFlight>();
  private readonly heldSources = new Map<string, number>();
  private readonly heldBases = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mapper: SourceMapper,
    private readonly lightrag: ILightragClient,
    private readonly s3: S3Repository,
    private readonly knowledgeConfig: IKnowledgeConfigGateway,
  ) {
    super();
  }

  /**
   * Keys live under a shared `knowledges/` prefix, mirroring the
   * `agents/{agent-id}` layout, so the knowledge bucket can be shared with
   * agent data without either scattering folders across the bucket root.
   */
  holdSourceForRemoval(sourceId: string): () => void {
    return SourceGateway.hold(this.heldSources, sourceId);
  }

  holdBaseForRemoval(knowledgeId: string): () => void {
    return SourceGateway.hold(this.heldBases, knowledgeId);
  }

  /** Counted, so two deletions of one item do not release each other's hold. */
  private static hold(held: Map<string, number>, key: string): () => void {
    held.set(key, (held.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (held.get(key) ?? 1) - 1;
      if (left > 0) held.set(key, left);
      else held.delete(key);
    };
  }

  private isHeld(source: ISourceData): boolean {
    return (
      this.heldSources.has(source.id) || this.heldBases.has(source.knowledgeId)
    );
  }

  /**
   * The one way a source goes into the index. Null when nothing is left to
   * wait for: the source is held for removal and was not sent, or its row
   * was deleted while it was being sent.
   *
   * The held check and the registration are one synchronous step. A deletion
   * that holds the source after it finds this upload in the registry and
   * waits for it; one that held it before stops the upload here. Without
   * that, a deletion read "no handle" off a row whose upload had not been
   * answered yet, deleted the row, and the document arrived in the index
   * under no source.
   */
  private async upload(source: ISourceData): Promise<string | null> {
    if (this.isHeld(source)) return null;
    let done: () => void = () => undefined;
    const entry: IUploadInFlight = {
      sourceId: source.id,
      knowledgeId: source.knowledgeId,
      settled: new Promise<void>((resolve) => {
        done = resolve;
      }),
    };
    this.uploads.add(entry);
    try {
      const handle = await this.ingestByType(source);
      try {
        // Persist the handle before waiting on it. If this run dies (deploy,
        // crash, budget) the next one resumes from here instead of uploading
        // the same file again.
        await this.rememberHandle(source.id, handle);
      } catch (err) {
        if (!isRowGone(err)) throw err;
        await this.takeBack(source, handle);
        return null;
      }
      return handle;
    } finally {
      this.uploads.delete(entry);
      done();
    }
  }

  /**
   * The row went while its document was being sent, which only the Owner's
   * forced delete does: it does not wait for an upload. The document is
   * asked back at once; an index still busy with it will refuse, and then
   * the log is the only place that names what stayed.
   */
  private async takeBack(source: ISourceData, handle: string): Promise<void> {
    let reason: string | null;
    try {
      const removed = await this.lightrag.deleteDocuments(source.knowledgeId, [
        handle,
      ]);
      if (removed.confirmed) return;
      reason = removed.reason;
    } catch (err) {
      reason = errorMessage(err);
    }
    this.logger.warn(
      `Source ${source.id} («${source.name}») was deleted while it was being sent to the index, and the index did not confirm taking it back (${reason ?? 'no reason given'}): ${handle} of knowledge ${source.knowledgeId} stays in the index under no source`,
    );
  }

  /** False when an upload this deletion has to wait for outlasted the bound. */
  private uploadsSettled(
    of: (upload: IUploadInFlight) => boolean,
  ): Promise<boolean> {
    const pending = [...this.uploads].filter(of).map((u) => u.settled);
    if (pending.length === 0) return Promise.resolve(true);
    return settledWithin(Promise.all(pending), DELETION_WAIT_MS);
  }

  private static keyFor(knowledgeId: string, filename: string): string {
    return `knowledges/${knowledgeId}/${crypto.randomUUID()}-${filename}`;
  }

  private async requireBucket(): Promise<string> {
    const cfg = await this.knowledgeConfig.resolve();
    if (!cfg.bucket) {
      this.logger.error(
        'knowledge/s3_bucket is not set — cannot upload source files',
      );
      throw new ServiceUnavailableException(
        'Knowledge S3 bucket is not configured',
      );
    }
    // Only on change, so a busy import doesn't repeat one constant per file.
    // Worth logging at all because this bucket comes from knowledge/s3_bucket
    // while its region/endpoint come from the integrations/* group - the two
    // are edited on different settings pages and drift apart easily.
    if (cfg.bucket !== this.lastLoggedBucket) {
      this.logger.log(`knowledge sources bucket resolved: ${cfg.bucket}`);
      this.lastLoggedBucket = cfg.bucket;
    }
    return cfg.bucket;
  }

  async findByKnowledgeId(knowledgeId: string): Promise<ISourceData[]> {
    const records = await this.prisma.source.findMany({
      where: { knowledgeId },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async findPage(
    knowledgeId: string,
    filter: ISourceFilter,
  ): Promise<ISourcePage> {
    const where = whereForFilter(knowledgeId, filter);
    const sort = filter.sort ?? 'createdAt';
    const order = filter.order ?? 'asc';
    const skip = (filter.page - 1) * filter.perPage;

    if (sort === 'likes' || sort === 'dislikes') {
      // Prisma orders by a relation count but not by a filtered one, and a
      // like and a dislike are the same relation with different rows. So:
      // the filtered base's ids in creation order, the rating groups for
      // them, a rank in memory, then the page's rows (sourceUsage.ts).
      const ids = (
        await this.prisma.source.findMany({
          where,
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        })
      ).map((r) => r.id);
      const usage = await this.usageFor(ids);
      const pageIds = rankByUsage(ids, usage, sort, order).slice(
        skip,
        skip + filter.perPage,
      );
      const records = await this.prisma.source.findMany({
        where: { id: { in: pageIds } },
      });
      const byId = new Map(records.map((r) => [r.id, r]));
      return {
        items: pageIds
          .map((id) => byId.get(id))
          .filter((r): r is NonNullable<typeof r> => r !== undefined)
          .map((r) => this.mapper.toEntity(r, usage.get(r.id))),
        total: ids.length,
        page: filter.page,
        perPage: filter.perPage,
      };
    }

    // Oldest first by default, same as findByKnowledgeId: an import appends
    // at the end, so page 1 keeps showing the same rows while a bulk import
    // is running. "Most cited" is the one usage order the database can do.
    const [records, total] = await this.prisma.$transaction([
      this.prisma.source.findMany({
        where,
        orderBy:
          sort === 'cited'
            ? [{ citations: { _count: order } }, { createdAt: 'asc' }]
            : { createdAt: order },
        skip,
        take: filter.perPage,
      }),
      this.prisma.source.count({ where }),
    ]);
    const usage = await this.usageFor(records.map((r) => r.id));
    return {
      items: records.map((r) => this.mapper.toEntity(r, usage.get(r.id))),
      total,
      page: filter.page,
      perPage: filter.perPage,
    };
  }

  /** Citation and rating counts for these sources (CLEAN-138); two grouped queries, no stored numbers. */
  private async usageFor(ids: string[]) {
    if (ids.length === 0) return usageByIdSource(new Map(), []);
    const [cited, ratings] = await Promise.all([
      this.prisma.chatMessageSource.groupBy({
        by: ['sourceId'],
        where: { sourceId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.sourceRating.groupBy({
        by: ['sourceId', 'rating'],
        where: { sourceId: { in: ids } },
        _count: { _all: true },
      }),
    ]);
    return usageByIdSource(
      new Map(
        cited
          .filter((c) => c.sourceId !== null)
          .map((c) => [c.sourceId as string, c._count._all]),
      ),
      ratings.map((r) => ({
        sourceId: r.sourceId,
        rating: r.rating,
        count: r._count._all,
      })),
    );
  }

  async findForExport(
    knowledgeId: string,
    selection: ISourceSelection,
  ): Promise<ISourceData[]> {
    // An explicit id list wins over the filter: the caller ticked specific
    // rows, and re-deriving them from a filter that has since changed would
    // export something else.
    const where: Prisma.SourceWhereInput =
      selection.ids && selection.ids.length > 0
        ? { knowledgeId, id: { in: selection.ids } }
        : whereForFilter(knowledgeId, selection);
    const records = await this.prisma.source.findMany({
      where,
      orderBy: { createdAt: 'asc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async breakdown(knowledgeId: string): Promise<ISourceBreakdown> {
    const rows = await this.prisma.source.groupBy({
      by: ['type'],
      where: { knowledgeId },
      _count: { _all: true },
      _sum: { sizeBytes: true },
    });
    const byType: Record<SourceTypes, number> = { file: 0, url: 0, text: 0 };
    let totalSizeBytes = 0;
    for (const row of rows) {
      if (isSourceType(row.type)) byType[row.type] = row._count._all;
      totalSizeBytes += row._sum.sizeBytes ?? 0;
    }
    return { byType, totalSizeBytes };
  }

  async countByKnowledgeIds(
    knowledgeIds: string[],
  ): Promise<Map<string, ISourceCounts>> {
    const counts = new Map<string, ISourceCounts>();
    if (knowledgeIds.length === 0) return counts;

    const groupCount = async (
      extra: Prisma.SourceWhereInput,
    ): Promise<Map<string, number>> => {
      const rows = await this.prisma.source.groupBy({
        by: ['knowledgeId'],
        where: { knowledgeId: { in: knowledgeIds }, ...extra },
        _count: { _all: true },
      });
      return new Map(rows.map((r) => [r.knowledgeId, r._count._all]));
    };

    const [total, indexed, failed, retrying, processing] = await Promise.all([
      groupCount({}),
      groupCount(whereForStatus('indexed')),
      groupCount(whereForStatus('failed')),
      groupCount(whereForStatus('retrying')),
      // A stored handle with no `indexedAt` yet is the one state that means
      // "LightRAG has it and is working on it". Rows never submitted have no
      // handle, so they stay plain pending.
      groupCount({
        ...whereForStatus('pending'),
        lightragDocId: { not: null },
      }),
    ]);

    for (const [knowledgeId, count] of total) {
      counts.set(knowledgeId, {
        total: count,
        indexed: indexed.get(knowledgeId) ?? 0,
        failed: failed.get(knowledgeId) ?? 0,
        retrying: retrying.get(knowledgeId) ?? 0,
        processing: processing.get(knowledgeId) ?? 0,
      });
    }
    return counts;
  }

  async findById(id: string): Promise<ISourceData | null> {
    const record = await this.prisma.source.findUnique({ where: { id } });
    return record ? this.mapper.toEntity(record) : null;
  }

  async create(data: ICreateSourceData): Promise<ISourceData> {
    const knowledge = await this.prisma.knowledge.findUnique({
      where: { id: data.knowledgeId },
      select: { id: true },
    });
    if (!knowledge) {
      throw new NotFoundException(`Knowledge ${data.knowledgeId} not found`);
    }
    const record = await this.prisma.source.create({
      data: this.mapper.toCreate(data),
    });
    return this.mapper.toEntity(record);
  }

  /**
   * Bulk insert. Used by the sitemap importer where N sequential round
   * trips to a remote Postgres (Neon, us-east-1) would otherwise blow past
   * any reasonable HTTP timeout. All items must belong to the same
   * knowledge - the existence check runs once for that knowledge. The
   * caller only ever needs the count back, so we skip the re-fetch that a
   * full ISourceData[] would require.
   */
  async createMany(data: ICreateSourceData[]): Promise<ISourceData[]> {
    if (data.length === 0) return [];
    const knowledgeId = data[0].knowledgeId;
    if (!data.every((d) => d.knowledgeId === knowledgeId)) {
      throw new BadRequestException(
        'createMany requires all items to share the same knowledgeId',
      );
    }
    const knowledge = await this.prisma.knowledge.findUnique({
      where: { id: knowledgeId },
      select: { id: true },
    });
    if (!knowledge) {
      throw new NotFoundException(`Knowledge ${knowledgeId} not found`);
    }
    const rows = data.map((d) => this.mapper.toCreate(d));
    await this.prisma.source.createMany({ data: rows });
    return [];
  }

  /**
   * A sitemap a person added again vouches for the rows it names
   * (RANCH-79): they are judged by this sitemap from now on. Only rows a
   * sitemap created; a url a person typed is theirs and stays so.
   */
  async vouchAnnounced(
    knowledgeId: string,
    urls: string[],
    sitemapUrl: string,
  ): Promise<number> {
    let vouched = 0;
    for (let at = 0; at < urls.length; at += VOUCH_CHUNK) {
      const res = await this.prisma.source.updateMany({
        where: {
          knowledgeId,
          type: 'url',
          url: { in: urls.slice(at, at + VOUCH_CHUNK) },
          announcedBy: { not: null },
        },
        data: { announcedBy: sitemapUrl },
      });
      vouched += res.count;
    }
    return vouched;
  }

  async delete(id: string): Promise<void> {
    await this.prisma.source.delete({ where: { id } });
  }

  async uploadFile(
    input: IUploadSourceFileInput,
  ): Promise<IUploadedSourceFile> {
    const bucket = await this.requireBucket();
    const key = SourceGateway.keyFor(input.knowledgeId, input.filename);
    const stored = await this.s3.upload({
      bucket,
      key,
      body: input.body,
      contentType: input.contentType,
    });
    return { url: stored.uri };
  }

  async uploadFileStream(
    input: IUploadSourceStreamInput,
  ): Promise<IUploadedSourceFile> {
    const bucket = await this.requireBucket();
    const key = SourceGateway.keyFor(input.knowledgeId, input.filename);
    // S3Repository uploads buffers via PutObject; the custom/MinIO endpoint
    // doesn't accept unbounded streaming bodies. Archive entries are
    // processed one at a time, so materializing a single entry keeps peak
    // memory bounded to that one file - the same profile as uploadFile.
    const chunks: Buffer[] = [];
    for await (const chunk of input.body) {
      if (!(chunk instanceof Uint8Array)) {
        throw new BadRequestException(
          'archive entry stream emitted a non-binary chunk',
        );
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const stored = await this.s3.upload({
      bucket,
      key,
      body: Buffer.concat(chunks),
      contentType: input.contentType,
    });
    return { url: stored.uri };
  }

  async deleteFile(url: string): Promise<void> {
    const location = S3Repository.parseUri(url);
    await this.s3.delete(location);
  }

  async readContent(source: ISourceData): Promise<ISourceContent> {
    if (source.type === 'text') {
      const text = source.content ?? '';
      const body = Buffer.from(text, 'utf8');
      return {
        filename: source.name.endsWith('.txt')
          ? source.name
          : `${source.name}.txt`,
        contentType: 'text/plain; charset=utf-8',
        contentLength: body.length,
        body: Readable.from([body]),
      };
    }
    if (source.type === 'file') {
      if (!source.url) {
        throw new NotFoundException(`Source ${source.id} has no stored file`);
      }
      const location = S3Repository.parseUri(source.url);
      const object = await this.s3.getObjectStream(location);
      return {
        filename: source.name,
        // The row's mime type was captured at upload time and is what the
        // browser needs to pick a viewer; the S3 header is a fallback.
        contentType:
          source.mimeType ?? object.contentType ?? 'application/octet-stream',
        contentLength: object.contentLength,
        body: object.body,
      };
    }
    if (source.type === 'url') {
      throw new BadRequestException(
        'url sources have no stored content; open the url directly',
      );
    }
    const exhaustive: never = source.type;
    throw new BadRequestException(`Unknown source type: ${String(exhaustive)}`);
  }

  /**
   * Ingest only enqueues: LightRAG hands back a track id and builds chunks,
   * embeddings and the graph in a background pipeline afterwards. Storing that
   * track id as proof of indexing is what let a knowledge base report `ready`
   * while its graph stayed empty and every query came back without context.
   *
   * So submit everything first, then wait for the pipeline to reach a terminal
   * state, and persist a doc id only for documents LightRAG reports as
   * processed. Anything that fails or never finishes keeps `lightragDocId`
   * null, which leaves `indexed` false so the next run retries it. Re-ingest
   * is safe: LightRAG addresses documents by content hash, so resubmitting the
   * same source converges on the same document instead of duplicating it.
   */
  async indexSources(
    sources: ISourceData[],
    signal?: AbortSignal,
  ): Promise<ISourceIndexOutcome[]> {
    const outcomes = new Map<string, ISourceIndexOutcome>();
    const inFlight = new Map<string, ISourceData>();

    // One snapshot per base of everything its instance holds, indexed both
    // ways: a rejected upload names either the original doc id or just the
    // filename, and both have to lead back to a document. A batch is one
    // base's in practice, but the cache keeps mixed batches correct.
    const snapshots = new Map<string, IDocumentSnapshot>();
    const snapshotFor = async (
      knowledgeId: string,
    ): Promise<IDocumentSnapshot> => {
      const cached = snapshots.get(knowledgeId);
      if (cached) return cached;
      const snapshot = await this.snapshotDocuments(knowledgeId);
      snapshots.set(knowledgeId, snapshot);
      return snapshot;
    };

    // Sources this run has nothing to say about: held for a deletion,
    // deleted under the run, or not reached before it was stopped. Nothing
    // failed there and there may be no row left to write to, so they get no
    // outcome at all (RANCH-79).
    const dropped = new Set<string>();

    for (const source of sources) {
      if (signal?.aborted) break;
      if (this.isHeld(source)) {
        dropped.add(source.id);
        continue;
      }
      try {
        await this.startOne(
          source,
          await snapshotFor(source.knowledgeId),
          outcomes,
          inFlight,
          dropped,
        );
      } catch (err) {
        if (!isRowGone(err)) throw err;
        outcomes.delete(source.id);
        dropped.add(source.id);
      }
    }

    await this.awaitProcessing(inFlight, outcomes, dropped, signal);

    const results: ISourceIndexOutcome[] = [];
    for (const s of sources) {
      const outcome = outcomes.get(s.id);
      if (outcome && !dropped.has(s.id)) {
        results.push(outcome);
        continue;
      }
      if (dropped.has(s.id) || signal?.aborted) continue;
      try {
        results.push(
          await this.recordFailure(
            s,
            'LightRAG reported no state for this document',
          ),
        );
      } catch (err) {
        if (!isRowGone(err)) throw err;
      }
    }
    return results;
  }

  /**
   * One source of a batch run, up to the point where it either has an
   * outcome or is in flight. A write that finds no row throws through to the
   * run, which drops the source.
   */
  private async startOne(
    source: ISourceData,
    known: IDocumentSnapshot,
    outcomes: Map<string, ISourceIndexOutcome>,
    inFlight: Map<string, ISourceData>,
    dropped: Set<string>,
  ): Promise<void> {
    if (known.hung !== null) {
      // Reported for this run only; the rows keep whatever they held.
      outcomes.set(source.id, this.failed(source, known.hung));
      return;
    }
    const existing = await this.checkExistingIndex(source, known.byId);
    if (existing.kind === 'gone') {
      dropped.add(source.id);
      return;
    }

    if (existing.kind === 'indexed') {
      // A row that never got its stamp is the whole reason this branch
      // writes at all. When a run stops waiting it leaves the source pending
      // with a handle; LightRAG finishes minutes later; and every run after
      // that recognised the document as processed but recorded nothing, so
      // the source sat at `pending` forever and the base never reached
      // "N of N". Stamping here is what makes the count converge.
      // A row that is already stamped and clean needs no write - on a base
      // of a few hundred sources that would be a few hundred pointless
      // updates per run.
      const needsStamp =
        source.indexedAt === null || source.indexError !== null;
      outcomes.set(
        source.id,
        needsStamp
          ? await this.succeed(source, existing.docId)
          : this.indexed(source),
      );
      return;
    }
    if (existing.kind === 'inFlight') {
      // Already moving through the pipeline. Re-uploading here is what made
      // LightRAG answer 409 "Document storage already contains ..." for
      // every source when an index run overlapped a reprocess.
      inFlight.set(existing.trackId, source);
      return;
    }
    if (existing.kind === 'unknown') {
      // Could not reach LightRAG to verify a claim we still hold. The row
      // keeps its doc id (it may well be fine), so writing an error here
      // would be invisible behind an "indexed" status; report it for this
      // run's summary only.
      outcomes.set(source.id, this.failed(source, existing.error));
      return;
    }
    if (existing.kind === 'failed') {
      // LightRAG gave up on the copy it holds. If the reconciler already
      // owes this row a retry, uploading now would only collect the
      // duplicate refusal and spend one of its attempts: report and leave
      // it. Otherwise drop the claim and send it again, as for a document
      // LightRAG lost.
      if (source.indexRetryAt !== null) {
        outcomes.set(
          source.id,
          this.failed(
            source,
            existing.error ?? 'LightRAG failed to process it',
            source.indexRetryAt,
          ),
        );
        return;
      }
      await this.forgetDocId(source.id);
    }

    // A scanned PDF is only worth sending once its text exists. Sending the
    // file itself would fail inside LightRAG with "only whitespace", which
    // is the message this whole slice exists to replace.
    const block = textExtractionBlock(source);
    if (block !== null) {
      outcomes.set(
        source.id,
        block.wait
          ? this.stillProcessing(source, block.reason)
          : await this.recordFailure(source, block.reason),
      );
      return;
    }

    try {
      const trackId = await this.upload(source);
      if (trackId === null) {
        dropped.add(source.id);
        return;
      }
      inFlight.set(trackId, source);
    } catch (err) {
      const message = errorMessage(err);

      // LightRAG refuses an upload whose filename it already stores, and
      // says so with the filename only. Whether that is good news depends on
      // the stored document: processed means the content is searchable and
      // Ranch merely lost the id, still-moving means we should wait for it
      // rather than call the source broken.
      const stored = this.resolveStoredByName(message, known.byName);
      if (stored?.status === 'processed') {
        outcomes.set(source.id, await this.succeed(source, stored.id));
        return;
      }
      if (stored !== null && stored.status !== 'failed') {
        inFlight.set(stored.id, source);
        return;
      }

      outcomes.set(source.id, await this.recordFailure(source, message));
    }
  }

  async findUnconfirmed(): Promise<ISourceData[]> {
    const records = await this.prisma.source.findMany({
      where: {
        lightragDocId: { not: null },
        indexedAt: null,
        indexError: null,
      },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  /**
   * One pass over documents LightRAG already holds. Deliberately narrower than
   * `indexSources`: it never uploads and never waits, so it is safe to run on a
   * timer. Anything still moving is left for the next pass; anything LightRAG
   * has lost keeps its row untouched and waits for a real index run to re-send
   * it.
   */
  async confirmProcessed(
    sources: ISourceData[],
  ): Promise<ISourceIndexOutcome[]> {
    if (sources.length === 0) return [];
    // The reconcile pass sweeps across every knowledge, so snapshot each
    // base's instance once and reuse it for that base's sources.
    const snapshots = new Map<string, IDocumentSnapshot>();
    const outcomes: ISourceIndexOutcome[] = [];

    for (const source of sources) {
      let known = snapshots.get(source.knowledgeId);
      if (!known) {
        known = await this.snapshotDocuments(source.knowledgeId);
        snapshots.set(source.knowledgeId, known);
      }
      if (known.hung !== null) {
        outcomes.push(this.failed(source, known.hung));
        continue;
      }
      const existing = await this.checkExistingIndex(source, known.byId);
      if (existing.kind === 'indexed') {
        outcomes.push(await this.succeed(source, existing.docId));
        continue;
      }
      if (existing.kind === 'inFlight') {
        outcomes.push(
          this.stillProcessing(source, 'still in LightRAG pipeline'),
        );
        continue;
      }
      if (existing.kind === 'failed') {
        outcomes.push(await this.recordHeldFailure(source, existing));
        continue;
      }
      // 'stale' or 'unknown'. Neither is this pass's business: re-sending a
      // document is what the Index action is for, and an unreachable LightRAG
      // resolves itself. Report without writing.
      outcomes.push(
        this.failed(
          source,
          existing.kind === 'unknown'
            ? existing.error
            : 'LightRAG no longer holds this document',
        ),
      );
    }
    return outcomes;
  }

  /**
   * LightRAG holds the row's document as failed. Three readings, in order: the
   * refusal names a processed original (adopt it, the content is searchable);
   * the verdict is the very one the row was re-queued over, so the pipeline
   * has not reached the document yet (still in flight); or a fresh failure,
   * recorded with the retry it earns. Before this the failure was never
   * written at all: the handle was dropped and the row sat at `processing`
   * with nothing to confirm, which is how a base read "indexing" for four
   * days over one document.
   */
  private async recordHeldFailure(
    source: ISourceData,
    held: { docId: string; error: string | null; failedAt: Date | null },
  ): Promise<ISourceIndexOutcome> {
    const adopted = adoptableDocId(held.error);
    if (adopted !== null) return this.succeed(source, adopted);
    const row = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { indexRequeuedOverAt: true },
    });
    const requeuedOver = row?.indexRequeuedOverAt ?? null;
    if (
      requeuedOver !== null &&
      held.failedAt !== null &&
      held.failedAt.getTime() === requeuedOver.getTime()
    ) {
      return this.stillProcessing(source, 'queued for reprocessing');
    }
    return this.recordFailure(
      source,
      held.error ?? 'LightRAG failed to process it',
    );
  }

  async requestRetry(source: ISourceData): Promise<boolean> {
    const record = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { lightragDocId: true, indexError: true, indexedAt: true },
    });
    if (!record || record.indexError === null || record.indexedAt !== null) {
      return false;
    }
    // Reprocessing a document that failed for what it is (no text layer, say)
    // fails the same way; the caller has to send something different.
    if (classifyIndexFailure(record.indexError) !== 'transient') return false;
    const heldByLightrag =
      record.lightragDocId !== null ||
      DUPLICATE_OF.test(record.indexError) ||
      ALREADY_STORED.test(record.indexError);
    if (!heldByLightrag) return false;
    await this.prisma.source.update({
      where: { id: source.id },
      data: {
        indexState: 'failed',
        indexAttempts: 0,
        indexRetryAt: new Date(),
      },
    });
    return true;
  }

  /**
   * Bounded per pass: after a wide outage every row comes due at once, and a
   * pass that re-uploads hundreds of documents in one go would hold the
   * reconcile lock for as long as that takes. The rest is due next minute.
   */
  async findDueForRetry(now: Date): Promise<ISourceData[]> {
    const records = await this.prisma.source.findMany({
      where: { indexState: 'failed', indexRetryAt: { lte: now } },
      orderBy: { indexRetryAt: 'asc' },
      take: RETRY_BATCH,
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  async retryFailed(sources: ISourceData[]): Promise<ISourceRetryOutcome[]> {
    const outcomes: ISourceRetryOutcome[] = [];
    const byBase = new Map<string, ISourceData[]>();
    for (const source of sources) {
      const group = byBase.get(source.knowledgeId);
      if (group) group.push(source);
      else byBase.set(source.knowledgeId, [source]);
    }
    for (const [knowledgeId, rows] of byBase) {
      const known = await this.snapshotDocuments(knowledgeId);
      if (known.hung !== null) {
        // Nothing to retry against; the rows stay due for the next pass.
        for (const source of rows) {
          outcomes.push(this.retried(source, 'failed', known.hung));
        }
        continue;
      }
      const handles = await this.prisma.source.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        select: { id: true, lightragDocId: true },
      });
      const handleOf = new Map(handles.map((h) => [h.id, h.lightragDocId]));
      for (const source of rows) {
        outcomes.push(
          await this.retryOne(source, known, handleOf.get(source.id) ?? null),
        );
      }
    }
    return outcomes;
  }

  private async retryOne(
    source: ISourceData,
    known: IDocumentSnapshot,
    stored: string | null,
  ): Promise<ISourceRetryOutcome> {
    // A refused re-upload names the copy LightRAG really holds. That copy is
    // what a reprocess finishes, so it becomes the handle; the rejected
    // upload's own id leads nowhere.
    const handle =
      this.documentNamedByRefusal(source.indexError, known) ?? stored;
    const held = handle === null ? undefined : known.byId.get(handle);
    if (handle === null || held === undefined) {
      // Nothing to reprocess: the failure happened before LightRAG kept
      // anything (it was restarting, the upload bounced). Send it again.
      try {
        await this.indexSource(source);
        return this.retried(source, 'resent', null);
      } catch (err) {
        // indexSource recorded it on the row already.
        return this.retried(source, 'failed', errorMessage(err));
      }
    }
    if (held.status === 'processed') {
      await this.succeed(source, handle);
      return this.retried(source, 'indexed', null);
    }
    // The verdict being re-queued over travels with the row, so the confirm
    // pass can tell it from the next one.
    await this.markInFlight(
      source,
      handle,
      'queued for reprocessing',
      held.updatedAt,
    );
    return this.retried(source, 'reprocess', null);
  }

  private documentNamedByRefusal(
    message: string | null,
    known: IDocumentSnapshot,
  ): string | null {
    if (message === null) return null;
    const duplicate = DUPLICATE_OF.exec(message);
    if (duplicate !== null) return duplicate[1];
    return this.resolveStoredByName(message, known.byName)?.id ?? null;
  }

  private retried(
    source: ISourceData,
    action: ISourceRetryOutcome['action'],
    error: string | null,
  ): ISourceRetryOutcome {
    return { sourceId: source.id, name: source.name, action, error };
  }

  private failed(
    source: ISourceData,
    error: string,
    retryAt: Date | null = null,
  ): ISourceIndexOutcome {
    return {
      sourceId: source.id,
      name: source.name,
      status: 'failed',
      indexed: false,
      error,
      retryAt,
    };
  }

  private stillProcessing(
    source: ISourceData,
    reason: string,
  ): ISourceIndexOutcome {
    return {
      sourceId: source.id,
      name: source.name,
      status: 'pending',
      indexed: false,
      error: reason,
      retryAt: null,
    };
  }

  private indexed(source: ISourceData): ISourceIndexOutcome {
    return {
      sourceId: source.id,
      name: source.name,
      status: 'indexed',
      indexed: true,
      error: null,
      retryAt: null,
    };
  }

  /**
   * Records the outcome on the row so the sources table can show what
   * happened to each document, then returns the outcome for the run summary.
   * `succeed` also stores the doc id, which is what flips `indexed`.
   */
  private async succeed(
    source: ISourceData,
    docId: string,
  ): Promise<ISourceIndexOutcome> {
    await this.prisma.source.update({
      where: { id: source.id },
      data: {
        lightragDocId: docId,
        indexState: 'indexed',
        indexedAt: new Date(),
        indexError: null,
        indexAttempts: 0,
        indexRetryAt: null,
        indexRequeuedOverAt: null,
      },
    });
    return this.indexed(source);
  }

  /**
   * Hands one source to the retrieval service and marks it processing. The
   * per-source path (migration, single-source retry); batch runs go through
   * `indexSources`, which additionally reconciles duplicates and budgets its
   * wait.
   */
  async indexSource(source: ISourceData): Promise<void> {
    // Before the row is touched: a source on its way out is not claimed.
    if (this.isHeld(source)) {
      throw new ConflictException(
        `Source ${source.id} is being deleted; it was not sent to the index.`,
      );
    }
    const block = textExtractionBlock(source);
    if (block?.wait) {
      // Not a fault of the row: the run after the extraction picks it up.
      await this.updateIndexState(source.id, {
        indexState: 'queued',
        indexError: null,
      });
      throw new Error(block.reason);
    }
    await this.updateIndexState(source.id, {
      indexState: 'processing',
      indexError: null,
      indexRetryAt: null,
    });
    let handle: string | null;
    try {
      handle = await this.upload(source);
    } catch (err) {
      await this.recordFailure(source, errorMessage(err));
      throw err;
    }
    if (handle !== null) return;
    // Not sent after all: a deletion took hold of it between the check above
    // and the upload, or its row went meanwhile. A row that is still there
    // (the deletion may yet be refused) goes back to waiting for a run.
    try {
      await this.updateIndexState(source.id, {
        indexState: 'queued',
        indexError: null,
      });
    } catch (err) {
      if (!isRowGone(err)) throw err;
    }
  }

  /**
   * The one place a failure lands on a row. Besides the state and the message
   * it decides whether the reconciler gets to try again: a transient reason
   * (see indexFailure.ts) earns a retry after a pause that grows with each
   * attempt; a permanent one, or a spent budget, leaves `indexRetryAt` null
   * and the row honestly `failed`.
   */
  private async recordFailure(
    source: ISourceData,
    error: string,
  ): Promise<ISourceIndexOutcome> {
    const now = new Date();
    const current = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { indexError: true, indexRetryAt: true },
    });
    // The same failure seen twice (an index run and a reconcile pass can
    // overlap on one row) is one failure, not two attempts.
    if (
      current !== null &&
      current.indexError === error &&
      current.indexRetryAt !== null &&
      current.indexRetryAt > now
    ) {
      return this.failed(source, error, current.indexRetryAt);
    }
    // The increment happens in the database, so two writers cannot both read
    // 1 and both write 2.
    const updated = await this.prisma.source.update({
      where: { id: source.id },
      data: {
        indexState: 'failed',
        indexError: error,
        indexAttempts: { increment: 1 },
        indexRequeuedOverAt: null,
      },
      select: { indexAttempts: true },
    });
    const retryAt = nextRetryAt(error, updated.indexAttempts, now);
    await this.prisma.source.update({
      where: { id: source.id },
      data: { indexRetryAt: retryAt },
    });
    return this.failed(source, error, retryAt);
  }

  /**
   * The document is in LightRAG's pipeline and this run stopped waiting for
   * it. Storing the handle is what makes the next run resume the wait instead
   * of re-uploading the file and colliding with the copy already in there; the
   * row stays `pending` because `indexedAt` is untouched, and any error from
   * an earlier attempt goes away since nothing is wrong with it right now.
   */
  private async markInFlight(
    source: ISourceData,
    handle: string,
    reason: string,
    requeuedOverAt: Date | null = null,
  ): Promise<ISourceIndexOutcome> {
    await this.prisma.source.update({
      where: { id: source.id },
      data: {
        lightragDocId: handle,
        indexState: 'processing',
        indexError: null,
        indexRetryAt: null,
        indexRequeuedOverAt: requeuedOverAt,
      },
    });
    return this.stillProcessing(source, reason);
  }

  private async clearError(sourceId: string): Promise<void> {
    await this.prisma.source.update({
      where: { id: sourceId },
      data: { indexError: null },
    });
  }

  private async snapshotDocuments(
    knowledgeId: string,
  ): Promise<IDocumentSnapshot> {
    const empty: IDocumentSnapshot = {
      byId: new Map(),
      byName: new Map(),
      hung: null,
    };
    try {
      const documents = await this.lightrag.listDocuments(knowledgeId);
      const snapshot: IDocumentSnapshot = {
        byId: new Map(),
        byName: new Map(),
        hung: null,
      };
      for (const doc of documents) {
        snapshot.byId.set(doc.id, doc);
        if (doc.filePath !== null) {
          snapshot.byName.set(normalizeName(doc.filePath), doc);
        }
      }
      return snapshot;
    } catch (err) {
      // Not fatal: the per-source track lookups still work, the snapshot only
      // helps reconcile documents Ranch has lost the id for.
      if (err instanceof LightragTimeoutError) {
        await this.reportHung(knowledgeId, err);
        return { ...empty, hung: `LightRAG is not answering (${err.message})` };
      }
      this.logger.warn(`listDocuments failed: ${errorMessage(err)}`);
      return empty;
    }
  }

  /**
   * The one log line to alert on. A timeout on a data call while /health still
   * answers is the signature of LightRAG holding a pool of dead database
   * connections (its Postgres was restarted or moved): it never recovers by
   * itself, and until its pod is restarted every knowledge query hangs.
   */
  private async reportHung(
    knowledgeId: string,
    err: LightragTimeoutError,
  ): Promise<void> {
    let healthy = false;
    try {
      healthy = (await this.lightrag.health()).ok;
    } catch {
      healthy = false;
    }
    this.logger.error(
      healthy
        ? `LightRAG for ${knowledgeId} answers /health but ${err.path} timed out after ${err.waitedMs / 1000} s: its database connections are most likely stuck (a restarted Postgres leaves the pool dead). Restart the LightRAG pod; nothing recovers until then.`
        : `LightRAG for ${knowledgeId} is not answering: ${err.message}`,
    );
  }

  /**
   * Pulls the filename out of LightRAG's refusal and returns the document it
   * refers to, status included. The caller decides what that status is worth:
   * a processed document can be adopted outright, one still in the pipeline is
   * worth waiting for, and a failed one is left to be reported.
   */
  private resolveStoredByName(
    message: string,
    byName: Map<string, IDocumentRecord>,
  ): IDocumentRecord | null {
    const match = ALREADY_STORED.exec(message);
    if (match === null) return null;
    return byName.get(normalizeName(match[1])) ?? null;
  }

  /** Stores the resume handle without claiming the document is searchable. */
  private async rememberHandle(
    sourceId: string,
    handle: string,
  ): Promise<void> {
    await this.prisma.source.update({
      where: { id: sourceId },
      data: {
        lightragDocId: handle,
        indexState: 'processing',
        indexRequeuedOverAt: null,
      },
    });
  }

  /**
   * Classifies what LightRAG currently knows about a source that claims to be
   * indexed. The distinction that matters is between "gone or failed" (re-send
   * it) and "still in the pipeline" (wait for it) - conflating the two made an
   * index run fight an in-progress reprocess.
   */
  private async checkExistingIndex(
    source: ISourceData,
    known: Map<string, IDocumentRecord>,
  ): Promise<IExistingIndexCheck> {
    // Ask about any source that carries a handle, not only ones we call
    // indexed: the handle is written at ingest time, so a source left pending
    // by an earlier run has one too, and that is exactly the case where
    // re-uploading would collide with the copy already in the pipeline.
    const record = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { lightragDocId: true },
    });
    if (record === null) return { kind: 'gone' };
    const storedId = record.lightragDocId ?? null;
    if (storedId === null) return { kind: 'stale' };

    try {
      // The snapshot already answers for any handle that is a doc id, which
      // is every source a previous run confirmed. Asking LightRAG about each
      // of those again was one HTTP round-trip per source before the run
      // waited on anything: on a 651-source base that is 651 calls to a
      // service busy indexing, minutes of "Indexing…" with nothing to show
      // for it, and a real share of the load that made it slow. Only a
      // handle the snapshot does not know - a track id from an ingest - is
      // worth a call.
      const fromSnapshot = known.get(storedId);
      const documents: IDocumentProcessingStatus[] = fromSnapshot
        ? [fromSnapshot]
        : (await this.lightrag.getTrackStatus(source.knowledgeId, storedId))
            .documents;

      if (documents.length === 0) {
        await this.forgetDocId(source.id);
        return { kind: 'stale' };
      }
      if (documents.every((d) => d.status === 'processed')) {
        return { kind: 'indexed', docId: storedId };
      }
      if (
        documents.some(
          (d) => d.status === 'pending' || d.status === 'processing',
        )
      ) {
        return { kind: 'inFlight', trackId: storedId };
      }
      const failure = documents.find((d) => d.status === 'failed');
      if (failure) {
        return {
          kind: 'failed',
          docId: storedId,
          error: failure.errorMessage,
          failedAt: failure.updatedAt,
        };
      }
    } catch (err) {
      // Cannot tell either way, so keep the existing claim and report the
      // source as unverified for this run rather than re-ingesting blindly.
      return { kind: 'unknown', error: errorMessage(err) };
    }

    // Every status LightRAG has is answered above; this guards a value a
    // newer LightRAG might add. Drop the claim so this run re-sends it.
    await this.forgetDocId(source.id);
    return { kind: 'stale' };
  }

  private async forgetDocId(sourceId: string): Promise<void> {
    await this.prisma.source.update({
      where: { id: sourceId },
      data: { lightragDocId: null },
    });
  }

  private async awaitProcessing(
    inFlight: Map<string, ISourceData>,
    outcomes: Map<string, ISourceIndexOutcome>,
    dropped: Set<string>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (inFlight.size === 0) return;

    const budgetMs = indexBudgetMs([...inFlight.values()]);
    const deadline = Date.now() + budgetMs;

    while (inFlight.size > 0 && Date.now() < deadline && !signal?.aborted) {
      // Recomputed each tick: the batch shrinks as documents land, so a run
      // speeds back up towards the 3 s floor as it nears the end.
      await pause(pollIntervalMs(inFlight.size), signal);
      if (signal?.aborted) break;

      for (const [trackId, source] of [...inFlight]) {
        try {
          const status = await this.lightrag.getTrackStatus(
            source.knowledgeId,
            trackId,
          );
          if (status.documents.length === 0) continue;

          const failure = status.documents.find((d) => d.status === 'failed');
          if (failure) {
            inFlight.delete(trackId);

            // LightRAG deduplicates by content hash. When the same text is
            // already stored under another filename it refuses the upload and
            // names the original. If that original is processed the content is
            // searchable, so adopt its id rather than reporting a failure the
            // next run would only reproduce.
            const adopted = adoptableDocId(failure.errorMessage);
            if (adopted !== null) {
              outcomes.set(source.id, await this.succeed(source, adopted));
              continue;
            }

            outcomes.set(
              source.id,
              await this.recordFailure(
                source,
                failure.errorMessage ?? 'LightRAG failed to process it',
              ),
            );
            continue;
          }

          if (status.documents.every((d) => d.status === 'processed')) {
            inFlight.delete(trackId);
            outcomes.set(source.id, await this.succeed(source, trackId));
          }
        } catch (err) {
          if (isRowGone(err)) {
            // Deleted while the run waited for it: nothing left to wait for.
            inFlight.delete(trackId);
            outcomes.delete(source.id);
            dropped.add(source.id);
            continue;
          }
          // Transient read failure. Leave it in flight and retry next tick;
          // the deadline is what stops an endlessly unreachable LightRAG.
          this.logger.warn(
            `track_status(${trackId}) failed: ${errorMessage(err)}`,
          );
        }
      }
    }

    if (signal?.aborted) {
      // A stopped run leaves the rows as they are. Each keeps its handle,
      // which is what the deletion that stopped the run asks the index about.
      for (const source of inFlight.values()) dropped.add(source.id);
      return;
    }

    const waitedMinutes = Math.round(budgetMs / 60000);
    for (const [handle, source] of inFlight) {
      try {
        outcomes.set(
          source.id,
          await this.markInFlight(
            source,
            handle,
            `still processing after ${waitedMinutes} min - the next index run will pick it up`,
          ),
        );
      } catch (err) {
        if (!isRowGone(err)) throw err;
        dropped.add(source.id);
      }
    }
  }

  async waitForSourceIndexed(sourceId: string): Promise<ISourceData> {
    const record = await this.prisma.source.findUnique({
      where: { id: sourceId },
    });
    if (!record) throw new NotFoundException(`Source ${sourceId} not found`);
    const handle = record.lightragDocId;
    if (!handle) {
      return this.mapper.toEntity(record);
    }

    const deadline = Date.now() + TRACK_POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const track = await this.lightrag.getTrackStatus(
        record.knowledgeId,
        handle,
      );
      // One track id can cover several documents (an archive upload); the
      // source is indexed only when every one of them is processed, failed as
      // soon as any is. An empty answer means LightRAG has not registered the
      // track yet - keep waiting.
      const failure = track.documents.find((d) => d.status === 'failed');
      if (failure) {
        // Same reading as the batch path: a refusal naming a processed
        // original means the content is searchable under that id.
        const adopted = adoptableDocId(failure.errorMessage);
        if (adopted !== null) {
          await this.succeed(this.mapper.toEntity(record), adopted);
          return this.requireEntity(sourceId);
        }
        await this.recordFailure(
          this.mapper.toEntity(record),
          failure.errorMessage ?? 'LightRAG failed to process it',
        );
        return this.requireEntity(sourceId);
      }
      if (
        track.documents.length > 0 &&
        track.documents.every((d) => d.status === 'processed')
      ) {
        await this.succeed(this.mapper.toEntity(record), handle);
        return this.requireEntity(sourceId);
      }
      await sleep(TRACK_POLL_INTERVAL_MS);
    }
    // Not a fault of the row: LightRAG is still working on it, the way a batch
    // run leaves a slow document. Keeping the handle is what lets the
    // reconciler confirm it when it lands.
    await this.markInFlight(
      this.mapper.toEntity(record),
      handle,
      `still processing after ${TRACK_POLL_TIMEOUT_MS / 60000} min - the reconciler will confirm it`,
    );
    return this.requireEntity(sourceId);
  }

  async updateIndexState(
    id: string,
    patch: ISourceIndexStatePatch,
  ): Promise<void> {
    await this.prisma.source.update({
      where: { id },
      data: {
        indexState: patch.indexState,
        ...(patch.indexError !== undefined && { indexError: patch.indexError }),
        ...(patch.indexedAt !== undefined && { indexedAt: patch.indexedAt }),
        ...(patch.indexAttempts !== undefined && {
          indexAttempts: patch.indexAttempts,
        }),
        ...(patch.indexRetryAt !== undefined && {
          indexRetryAt: patch.indexRetryAt,
        }),
        ...(patch.indexRequeuedOverAt !== undefined && {
          indexRequeuedOverAt: patch.indexRequeuedOverAt,
        }),
      },
    });
  }

  async updateTextState(
    id: string,
    patch: ISourceTextStatePatch,
  ): Promise<void> {
    await this.prisma.source.update({
      where: { id },
      data: {
        textState: patch.textState,
        ...(patch.textUrl !== undefined && { textUrl: patch.textUrl }),
        ...(patch.textError !== undefined && { textError: patch.textError }),
      },
    });
  }

  async findByTextState(state: SourceTextStateTypes): Promise<ISourceData[]> {
    const records = await this.prisma.source.findMany({
      where: { textState: state },
      orderBy: { createdAt: 'asc' },
    });
    return records.map((r) => this.mapper.toEntity(r));
  }

  private async requireEntity(id: string): Promise<ISourceData> {
    const record = await this.prisma.source.findUnique({ where: { id } });
    if (!record) throw new NotFoundException(`Source ${id} not found`);
    return this.mapper.toEntity(record);
  }

  async removeFromIndex(source: ISourceData): Promise<IIndexDeleteResult> {
    // The handle below is only the whole truth once nothing is on its way.
    if (!(await this.uploadsSettled((u) => u.sourceId === source.id))) {
      return unconfirmedBecause(STILL_BEING_SENT);
    }
    const record = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { lightragDocId: true, sharedPoolHandle: true },
    });
    // Both handles, to every pool that still answers for the base: during
    // the move off the shared pool the row's own handle names the copy in
    // the base's instance, and the copy the base still answers from is the
    // other one.
    const held = record === null ? [] : handlesOf([record]);
    // Never handed over: there is nothing to ask the index about.
    if (held.length === 0) return NOTHING_IN_THE_INDEX;
    const handles = await this.claimedByNoOther(
      held,
      source.knowledgeId,
      source.id,
    );
    // Another source answers from the same document: it stays.
    if (handles.length === 0) return NOTHING_IN_THE_INDEX;
    const result = await this.lightrag.deleteDocuments(
      source.knowledgeId,
      handles,
    );
    if (
      !result.confirmed &&
      record?.sharedPoolHandle &&
      sharedPoolConfirmed(result)
    ) {
      // The row stays, the shared copy is gone: nothing to name there now.
      try {
        await this.prisma.source.update({
          where: { id: source.id },
          data: { sharedPoolHandle: null },
        });
      } catch (err) {
        if (!isRowGone(err)) throw err;
      }
    }
    return result;
  }

  /**
   * The handles no other row holds: only these leave the index.
   *
   * The index keeps one document for a text it was handed twice and answers
   * the second hand-over with the first one's handle, so two sources with
   * the same content hold the same handle. Deleting it for one of them
   * would leave the other listed as indexed over nothing. The document goes
   * with the last source that holds it.
   *
   * Only a source that can share the document counts. In the same base it
   * always can: the same pools. In another base it can only in the shared
   * pool, so another base counts only while this one answers from the
   * shared pool and from nothing else: then leaving the document is safe
   * here. The other source holds it there by either handle while its base
   * has no instance of its own, and by the handle kept for the shared pool
   * while its base is moving. A handle in a base's own instance is never
   * counted: an equal one there (a document id is made from the text) is
   * another copy, and counting it would leave this base's copy in its index
   * with no row to show it.
   *
   * A base that has an instance of its own counts no other base, and its
   * deletion removes its documents from the shared pool as it always did.
   *
   * `exceptSourceId` is the source being deleted; null when the whole base
   * goes, and then no source of the base counts.
   */
  private async claimedByNoOther(
    handles: string[],
    knowledgeId: string,
    exceptSourceId: string | null,
  ): Promise<string[]> {
    if (handles.length === 0) return handles;
    const holders: Prisma.SourceWhereInput[] = [];
    if (exceptSourceId !== null) {
      holders.push({ knowledgeId, id: { not: exceptSourceId } });
    }
    const base = await this.prisma.knowledge.findUnique({
      where: { id: knowledgeId },
      select: { migrationState: true, instanceState: true },
    });
    if (
      base !== null &&
      base.migrationState !== 'done' &&
      base.instanceState === 'absent'
    ) {
      holders.push({
        knowledgeId: { not: knowledgeId },
        OR: [
          { knowledge: { is: SHARED_POOL_ALONE } },
          {
            knowledge: { is: STILL_IN_THE_SHARED_POOL },
            sharedPoolHandle: { in: handles },
          },
        ],
      });
    }
    if (holders.length === 0) return handles;
    const rows = await this.prisma.source.findMany({
      where: {
        AND: [
          { OR: holders },
          {
            OR: [
              { lightragDocId: { in: handles } },
              { sharedPoolHandle: { in: handles } },
            ],
          },
        ],
      },
      select: {
        knowledgeId: true,
        lightragDocId: true,
        sharedPoolHandle: true,
        knowledge: { select: { migrationState: true, instanceState: true } },
      },
    });
    // Which of a row's handles name a document this base can share with it:
    // both in the same base and in a base alone in the shared pool; of a
    // moving base, the one kept for the shared pool and not the one in its
    // own instance.
    const claimed = new Set(
      rows.flatMap((row) =>
        row.knowledgeId === knowledgeId ||
        (row.knowledge.migrationState !== 'done' &&
          row.knowledge.instanceState === 'absent')
          ? handlesOf([row])
          : handlesOf([
              { lightragDocId: null, sharedPoolHandle: row.sharedPoolHandle },
            ]),
      ),
    );
    return handles.filter((handle) => !claimed.has(handle));
  }

  async keepSharedPoolHandle(sourceId: string): Promise<void> {
    const record = await this.prisma.source.findUnique({
      where: { id: sourceId },
      select: { lightragDocId: true, sharedPoolHandle: true },
    });
    // Kept once. A move that restarts after some sources were re-ingested
    // must not take the own instance's handle for the shared pool's.
    if (!record?.lightragDocId || record.sharedPoolHandle) return;
    await this.prisma.source.update({
      where: { id: sourceId },
      data: { sharedPoolHandle: record.lightragDocId },
    });
  }

  async resetIndexClaim(source: ISourceData): Promise<void> {
    const record = await this.prisma.source.findUnique({
      where: { id: source.id },
      select: { lightragDocId: true },
    });
    const docId = record?.lightragDocId ?? null;
    // Row first, LightRAG second: if the delete fails the row is still sent
    // again next run, which is the outcome that matters. The old document
    // lingering is the lesser problem.
    await this.forgetDocId(source.id);
    await this.updateIndexState(source.id, {
      indexState: 'queued',
      indexError: null,
      indexedAt: null,
      indexAttempts: 0,
      indexRetryAt: null,
      indexRequeuedOverAt: null,
    });
    const unshared =
      docId === null
        ? []
        : await this.claimedByNoOther([docId], source.knowledgeId, source.id);
    if (docId !== null && unshared.length > 0) {
      // Where the writes go, and nowhere else: the claim is being replaced,
      // not removed. During a move the copy in the shared pool is what the
      // base still answers from, and the row keeps that handle
      // (sharedPoolHandle is not touched here) for the deletion that comes.
      const removed = await this.lightrag.deleteDocuments(
        source.knowledgeId,
        [docId],
        { only: 'writes' },
      );
      if (!removed.confirmed) {
        // The row is already back in the queue, which is what this is for.
        // What the index kept is said here, since no row points at it now.
        this.logger.warn(
          `resetIndexClaim(${source.id}): the index did not confirm removing ${docId} of knowledge ${source.knowledgeId}: ${removed.reason ?? 'no reason given'}`,
        );
      }
    }
  }

  async removeAllByKnowledge(knowledgeId: string): Promise<IIndexDeleteResult> {
    if (!(await this.uploadsSettled((u) => u.knowledgeId === knowledgeId))) {
      return unconfirmedBecause(STILL_BEING_SENT);
    }
    const records = await this.prisma.source.findMany({
      where: {
        knowledgeId,
        OR: [
          { lightragDocId: { not: null } },
          { sharedPoolHandle: { not: null } },
        ],
      },
      select: { lightragDocId: true, sharedPoolHandle: true },
    });
    const held = handlesOf(records);
    if (held.length === 0) return NOTHING_IN_THE_INDEX;
    // What a source of another base also holds stays for that source.
    const handles = await this.claimedByNoOther(held, knowledgeId, null);
    if (handles.length === 0) return NOTHING_IN_THE_INDEX;
    const result = await this.lightrag.deleteDocuments(knowledgeId, handles);
    if (!result.confirmed && sharedPoolConfirmed(result)) {
      await this.prisma.source.updateMany({
        where: { knowledgeId, sharedPoolHandle: { not: null } },
        data: { sharedPoolHandle: null },
      });
    }
    return result;
  }

  private async ingestByType(source: ISourceData): Promise<string> {
    const knowledgeId = source.knowledgeId;
    // file_source carries the source id so a returned reference resolves to
    // a Source row deterministically — names and URLs are not unique
    // (research R4). File uploads keep the filename: upstream's upload
    // endpoint has no file_source, and file names are deduped per base.
    if (source.type === 'text') {
      if (!source.content) {
        throw new Error(`Source ${source.id} has no content`);
      }
      const res = await this.lightrag.ingestText({
        knowledgeId,
        text: source.content,
        fileSource: source.id,
      });
      return res.docId;
    }
    if (source.type === 'url') {
      if (!source.url) {
        throw new Error(`Source ${source.id} has no url`);
      }
      const res = await this.lightrag.ingestUrl({
        knowledgeId,
        url: source.url,
        fileSource: source.id,
        // The page is fetched under the judgement the row was stored
        // under: a url a sitemap named is not one a person typed.
        announcedBy: source.announcedBy ?? null,
      });
      return res.docId;
    }
    if (source.type === 'file') {
      if (!source.url) {
        throw new Error(`Source ${source.id} has no url`);
      }
      // The batch path checks this before it gets here; the single-row path
      // (Reindex) relies on it.
      const block = textExtractionBlock(source);
      if (block !== null) throw new Error(block.reason);
      // A PDF without a text layer goes in as the text OCR produced, under
      // the source id: LightRAG then cites the row rather than a filename,
      // and never sees a file it could only read as whitespace.
      if (source.textState === 'ready' && source.textUrl) {
        const text = await this.s3.download(
          S3Repository.parseUri(source.textUrl),
        );
        const res = await this.lightrag.ingestText({
          knowledgeId,
          text: text.toString('utf8'),
          fileSource: source.id,
        });
        return res.docId;
      }
      const location = S3Repository.parseUri(source.url);
      const buffer = await this.s3.download(location);
      // A table's rows name no document, so a question that names one never
      // lands on them. Each row goes in with the document's name and its
      // column labels, under the source id like any text ingest (CLEAN-195).
      // A file that does not parse as a table takes the upload path below.
      if (isTabularSource(source)) {
        const text = tabularRowsText(source.name, buffer.toString('utf8'));
        if (text !== null) {
          const res = await this.lightrag.ingestText({
            knowledgeId,
            text,
            fileSource: source.id,
          });
          return res.docId;
        }
      }
      const res = await this.lightrag.ingestFile({
        knowledgeId,
        filename: source.name,
        mimeType: source.mimeType ?? 'application/octet-stream',
        content: buffer,
      });
      return res.docId;
    }
    const exhaustive: never = source.type;
    throw new Error(`Unknown source type: ${String(exhaustive)}`);
  }
}
