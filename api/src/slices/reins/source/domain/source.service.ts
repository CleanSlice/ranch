import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { promises as fs } from 'fs';
import { Writable } from 'stream';
import { ISourceGateway } from './source.gateway';
import { ImportJobRegistry } from './importJob.registry';
import { TextExtractionService } from '../../extraction/domain/textExtraction.service';
import {
  IArchiveImportResult,
  IFilesImportResult,
  IImportJob,
  ISourceContent,
  ISourceCounts,
  ISourceData,
  ISourceFilter,
  ISourceIndexOutcome,
  ISourcePage,
  ISourceRetryOutcome,
  ISourceSelection,
  ISourceBreakdown,
} from './source.types';
import {
  OutsideAddressRefused,
  OutsideAddressService,
  outsideAddressRefusal,
} from '#/setup/outsideAddress';
import {
  fetchSitemapUrls,
  SITEMAP_REFUSED_PREFIX,
  SitemapError,
  type ISitemapPages,
} from '../data/sitemap.fetcher';
import { writeSourceArchive } from '../data/sourceArchive.writer';
import {
  ArchiveEntry,
  contentTypeForEntry,
  displayNameForEntry,
  listIngestableEntries,
} from '../data/archive.extractor';
import { captureBackgroundError } from '#/setup/sentry';
import { IIndexDeleteResult } from '../../lightrag/domain/lightrag.types';
import {
  assertMayForceDelete,
  IDeleteKnowledgeOptions,
  IDeleteKnowledgeOutcome,
  indexDeleteUnconfirmed,
  unconfirmedBecause,
} from './indexDeletion';

export interface IAddFromSitemapResult {
  added: number;
  discovered: number;
  /**
   * Pages the sitemap lists that are not accepted as a source (not https,
   * credentials in the address, a host inside the installation). They are
   * not stored and not counted in `discovered`.
   */
  skipped: number;
}

/** What a refused url source is told, before the rule's own sentence. */
export const URL_SOURCE_REFUSED_PREFIX =
  'This address cannot be added as a source. ';

export interface IUploadedFile {
  name: string;
  buffer: Buffer;
  mimeType: string;
  size: number;
}

// A base this size is a migration, not a click. Refuse instead of streaming
// something nobody will wait for; the filter is there to narrow it.
const MAX_EXPORT_SOURCES = 2000;
const MAX_EXPORT_BYTES = 2 * 1024 * 1024 * 1024;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

@Injectable()
export class SourceService {
  private readonly logger = new Logger(SourceService.name);

  constructor(
    private readonly gateway: ISourceGateway,
    private readonly imports: ImportJobRegistry,
    @Inject(forwardRef(() => TextExtractionService))
    private readonly extraction: TextExtractionService,
    private readonly outside: OutsideAddressService,
  ) {}

  findByKnowledge(knowledgeId: string): Promise<ISourceData[]> {
    return this.gateway.findByKnowledgeId(knowledgeId);
  }

  findPage(knowledgeId: string, filter: ISourceFilter): Promise<ISourcePage> {
    return this.gateway.findPage(knowledgeId, filter);
  }

  countByKnowledgeIds(
    knowledgeIds: string[],
  ): Promise<Map<string, ISourceCounts>> {
    return this.gateway.countByKnowledgeIds(knowledgeIds);
  }

  breakdown(knowledgeId: string): Promise<ISourceBreakdown> {
    return this.gateway.breakdown(knowledgeId);
  }

  async readContent(
    knowledgeId: string,
    sourceId: string,
  ): Promise<ISourceContent> {
    const source = await this.gateway.findById(sourceId);
    if (!source || source.knowledgeId !== knowledgeId) {
      throw new NotFoundException(`Source ${sourceId} not found`);
    }
    return this.gateway.readContent(source);
  }

  listImports(knowledgeId: string): IImportJob[] {
    return this.imports.listByKnowledge(knowledgeId);
  }

  async addFile(
    knowledgeId: string,
    file: IUploadedFile,
  ): Promise<ISourceData> {
    const created = await this.addFileRow(knowledgeId, file);
    // Ignored for anything but a PDF. A single upload gets no progress job;
    // its own row says "extracting".
    await this.scheduleExtraction(
      () => this.extraction.schedule(created),
      created.name,
    );
    return created;
  }

  /**
   * Extraction is best-effort at this point: the upload has landed and must
   * not fail because of it. A missed schedule is covered by the boot-time
   * requeue and by "Re-extract text".
   */
  private async scheduleExtraction(
    run: () => Promise<unknown>,
    what: string,
  ): Promise<void> {
    try {
      await run();
    } catch (err) {
      this.logger.warn(
        `text extraction not scheduled for ${what}: ${errorMessage(err)}`,
      );
    }
  }

  /**
   * Upload a hand-picked batch of files in one request. Unlike the archive
   * import this runs inline rather than in the background: a manual selection
   * is small enough that the caller wants the outcome (and a refreshed list)
   * straight away. Names already on the knowledge are skipped, matching the
   * archive importer, so re-submitting a selection can't duplicate sources.
   * One bad file fails only itself - the rest of the batch still lands.
   */
  async addFiles(
    knowledgeId: string,
    files: IUploadedFile[],
  ): Promise<IFilesImportResult> {
    const existing = await this.gateway.findByKnowledgeId(knowledgeId);
    const takenNames = new Set(
      existing.filter((s) => s.type === 'file').map((s) => s.name),
    );

    const result: IFilesImportResult = {
      added: 0,
      skipped: 0,
      failed: 0,
      errors: [],
    };

    const created: ISourceData[] = [];
    for (const file of files) {
      if (takenNames.has(file.name)) {
        result.skipped += 1;
        continue;
      }
      takenNames.add(file.name);
      try {
        created.push(await this.addFileRow(knowledgeId, file));
        result.added += 1;
      } catch (err) {
        result.failed += 1;
        result.errors.push(`${file.name}: ${errorMessage(err)}`);
        this.logger.warn(
          `addFiles entry failed ${file.name}: ${errorMessage(err)}`,
        );
      }
    }

    this.logger.log(
      `file batch for ${knowledgeId}: added=${result.added} skipped=${result.skipped} failed=${result.failed}`,
    );
    // One progress strip for the whole batch, opened only if it held a PDF.
    await this.scheduleExtraction(
      () => this.extraction.scheduleBatch(knowledgeId, created),
      `${created.length} file(s) in ${knowledgeId}`,
    );
    return result;
  }

  /** addFile without the single-source extraction schedule; batches schedule once. */
  private async addFileRow(
    knowledgeId: string,
    file: IUploadedFile,
  ): Promise<ISourceData> {
    const stored = await this.gateway.uploadFile({
      knowledgeId,
      filename: file.name,
      body: file.buffer,
      contentType: file.mimeType,
    });
    return this.gateway.create({
      knowledgeId,
      type: 'file',
      name: file.name,
      url: stored.url,
      mimeType: file.mimeType,
      sizeBytes: file.size,
    });
  }

  /** Re-run text extraction for a PDF row that already exists. */
  async reextractSource(knowledgeId: string, sourceId: string): Promise<void> {
    const source = await this.gateway.findById(sourceId);
    if (!source || source.knowledgeId !== knowledgeId) {
      throw new NotFoundException(`Source ${sourceId} not found`);
    }
    if (source.type !== 'file' || source.mimeType !== 'application/pdf') {
      throw new BadRequestException(
        'Only PDF file sources can be re-extracted',
      );
    }
    await this.extraction.schedule(source);
  }

  /**
   * A url source is an address this API fetches and quotes from, so it is
   * held to the outside-address rule before it is stored (RANCH-79): https,
   * no credentials, not a host inside the installation unless the Owner
   * listed it. This is what can be told without the network; the page is
   * held to the whole rule at every fetch
   * (`LightragHttpClient.fetchAsCleanText`). The route and the tool both
   * come through here.
   */
  async addUrl(
    knowledgeId: string,
    data: { name: string; url: string },
  ): Promise<ISourceData> {
    try {
      await this.outside.assertSaveable(data.url);
    } catch (e) {
      if (e instanceof OutsideAddressRefused) {
        throw outsideAddressRefusal(e, URL_SOURCE_REFUSED_PREFIX);
      }
      throw e;
    }
    return this.gateway.create({
      knowledgeId,
      type: 'url',
      name: data.name,
      url: data.url,
    });
  }

  addText(
    knowledgeId: string,
    data: { name: string; content: string },
  ): Promise<ISourceData> {
    return this.gateway.create({
      knowledgeId,
      type: 'text',
      name: data.name,
      content: data.content,
    });
  }

  /**
   * `delete`, for a caller that named the base: a source of another base
   * is not found. The route names the base in its path and the access rule
   * is asked about that base (CLEAN-271), so the two must agree.
   */
  async deleteIn(
    knowledgeId: string,
    sourceId: string,
    options: IDeleteKnowledgeOptions = {},
  ): Promise<IDeleteKnowledgeOutcome> {
    assertMayForceDelete(options);
    const source = await this.gateway.findById(sourceId);
    if (!source || source.knowledgeId !== knowledgeId) {
      throw new NotFoundException(`Source ${sourceId} not found`);
    }
    return this.delete(sourceId, options);
  }

  /**
   * The index first, and the row only when the index confirmed (RANCH-79).
   * A failed removal used to be a log line under a row that was deleted
   * anyway, which left text agents could still find and nothing in the
   * console to delete it by. Now the row and its file stay, and the refusal
   * says why and what to do. Asking again later finishes the deletion: a
   * handle the index no longer knows counts as confirmed.
   *
   * `force` is the Owner's way out for an index that will never answer
   * again. The index is still asked, since it may have answered this time;
   * the row then goes whatever it said, and the outcome and the log say
   * that the index was not cleaned.
   */
  async delete(
    id: string,
    options: IDeleteKnowledgeOptions = {},
  ): Promise<IDeleteKnowledgeOutcome> {
    assertMayForceDelete(options);
    const source = await this.gateway.findById(id);
    if (!source) throw new NotFoundException(`Source ${id} not found`);
    // Held from before the index is asked until the row is gone: an index
    // run or a retry that picked the source up in between would put back
    // what the index had just confirmed removing. A refused deletion lets
    // go of it again.
    const release = this.gateway.holdSourceForRemoval(id);
    try {
      const removed = await this.removeFromIndex(source);
      if (!removed.confirmed) {
        if (options.force !== true) {
          throw indexDeleteUnconfirmed(
            `The source «${source.name}»`,
            removed.reason,
          );
        }
        this.logger.warn(
          `Source ${id} («${source.name}», knowledge ${source.knowledgeId}) deleted by the Owner without the index's confirmation: ${removed.reason ?? 'no reason given'}. What the index still holds of it stays there.`,
        );
      }
      // The row before its files: a file that could not be removed is a log
      // line, a row pointing at a removed file is a broken source.
      await this.gateway.delete(id);
      if (source.type === 'file' && source.url) {
        await this.deleteStoredFiles(source);
      }
      return { indexConfirmed: removed.confirmed, reason: removed.reason };
    } finally {
      release();
    }
  }

  /** The gateway's answer; a call that threw is an answer too, never "done". */
  private async removeFromIndex(
    source: ISourceData,
  ): Promise<IIndexDeleteResult> {
    try {
      return await this.gateway.removeFromIndex(source);
    } catch (err) {
      return unconfirmedBecause(
        `the index could not be asked (${errorMessage(err)})`,
      );
    }
  }

  /** The file and, for a scanned PDF, the recognised text stored next to it. */
  private async deleteStoredFiles(source: ISourceData): Promise<void> {
    const urls = [source.url, source.textUrl].filter(
      (u): u is string => typeof u === 'string' && u.length > 0,
    );
    for (const url of urls) {
      try {
        await this.gateway.deleteFile(url);
      } catch (err) {
        this.logger.warn(`deleteFile(${url}) failed: ${errorMessage(err)}`);
      }
    }
  }

  /**
   * Accepts an already-saved zip on disk, lists its ingestable entries, and
   * kicks off a background import (one file-source per entry, streamed to
   * S3). Returns immediately with the detected count and a job id so the
   * HTTP request doesn't hang for the minutes a large archive takes; the
   * sources page polls the job for progress. The caller-owned zip at zipPath
   * is deleted once the background pass finishes. Indexing into LightRAG is
   * NOT triggered here - that stays the explicit Index action.
   */
  async addFromArchive(
    knowledgeId: string,
    zipPath: string,
  ): Promise<IArchiveImportResult> {
    let entries: ArchiveEntry[];
    try {
      entries = await listIngestableEntries(zipPath);
    } catch (err) {
      await this.safeUnlink(zipPath);
      throw new BadRequestException(
        `Could not read archive: ${errorMessage(err)}`,
      );
    }
    if (entries.length === 0) {
      await this.safeUnlink(zipPath);
      throw new BadRequestException(
        'Archive contains no ingestable files (pdf, docx, xlsx, txt, html, ...).',
      );
    }
    const job = this.imports.create(knowledgeId, 'archive', entries.length);
    void this.runArchiveImport(job.id, knowledgeId, zipPath, entries);
    return { detected: entries.length, started: true, jobId: job.id };
  }

  private async runArchiveImport(
    jobId: string,
    knowledgeId: string,
    zipPath: string,
    entries: ArchiveEntry[],
  ): Promise<void> {
    let added = 0;
    let skipped = 0;
    let failed = 0;
    let crashed: string | null = null;
    const createdRows: ISourceData[] = [];
    try {
      const existing = await this.gateway.findByKnowledgeId(knowledgeId);
      const existingNames = new Set(
        existing.filter((s) => s.type === 'file').map((s) => s.name),
      );
      const seenPaths = new Set<string>();

      for (const entry of entries) {
        const name = displayNameForEntry(entry.path);
        if (seenPaths.has(entry.path) || existingNames.has(name)) {
          skipped += 1;
          this.imports.progress(jobId, { skipped: 1 });
          continue;
        }
        seenPaths.add(entry.path);
        const contentType = contentTypeForEntry(entry.path);
        try {
          const stored = await this.gateway.uploadFileStream({
            knowledgeId,
            filename: name,
            body: entry.openStream(),
            contentType,
          });
          const row = await this.gateway.create({
            knowledgeId,
            type: 'file',
            name,
            url: stored.url,
            mimeType: contentType,
            sizeBytes: entry.size,
          });
          createdRows.push(row);
          added += 1;
          this.imports.progress(jobId, { added: 1 });
        } catch (err) {
          failed += 1;
          this.imports.progress(jobId, {
            failed: 1,
            error: `${name}: ${errorMessage(err)}`,
          });
          this.logger.warn(
            `archive entry failed ${entry.path}: ${errorMessage(err)}`,
          );
        }
      }
      this.logger.log(
        `archive import for ${knowledgeId}: added=${added} skipped=${skipped} failed=${failed}`,
      );
      // After the upload strip, an OCR strip for whatever PDFs came in.
      await this.scheduleExtraction(
        () => this.extraction.scheduleBatch(knowledgeId, createdRows),
        `archive into ${knowledgeId}`,
      );
    } catch (err) {
      crashed = errorMessage(err);
      this.logger.error(
        `archive import crashed for ${knowledgeId}: ${crashed}`,
      );
      captureBackgroundError(err, 'reins.archive-import');
    } finally {
      await this.safeUnlink(zipPath);
      if (crashed === null) {
        this.imports.finish(jobId, 'done');
      } else {
        this.imports.finish(
          jobId,
          'failed',
          `archive import crashed: ${crashed}`,
        );
      }
    }
  }

  private async safeUnlink(filePath: string): Promise<void> {
    try {
      await fs.unlink(filePath);
    } catch (err) {
      this.logger.warn(
        `failed to remove temp archive ${filePath}: ${errorMessage(err)}`,
      );
    }
  }

  /**
   * Resolve what an export request selected, and refuse rather than truncate
   * when it is too big. Separate from the writing step so a rejection is a
   * clean 400 - once the first zip byte is on the wire the status line is
   * already sent and the client gets a corrupt download instead of an error.
   */
  async prepareExport(
    knowledgeId: string,
    selection: ISourceSelection,
  ): Promise<ISourceData[]> {
    const sources = await this.gateway.findForExport(knowledgeId, selection);
    if (sources.length === 0) {
      throw new BadRequestException('No sources matched the selection.');
    }
    if (sources.length > MAX_EXPORT_SOURCES) {
      throw new BadRequestException(
        `Selection is ${sources.length} sources; the export is capped at ${MAX_EXPORT_SOURCES}. Narrow it with the filter.`,
      );
    }
    const bytes = sources.reduce((sum, s) => sum + (s.sizeBytes ?? 0), 0);
    if (bytes > MAX_EXPORT_BYTES) {
      throw new BadRequestException(
        `Selection is ${Math.round(bytes / 1024 / 1024)} MB; the export is capped at ${Math.round(MAX_EXPORT_BYTES / 1024 / 1024)} MB.`,
      );
    }
    return sources;
  }

  /**
   * Stream the selected sources into `out` as a zip, one source at a time.
   * `url` sources have no bytes and are recorded in the manifest instead, so
   * they never reach the reader.
   */
  writeExport(
    knowledgeId: string,
    sources: ISourceData[],
    out: Writable,
  ): Promise<void> {
    return writeSourceArchive(
      knowledgeId,
      sources,
      async (source) => ({
        body: (await this.gateway.readContent(source)).body,
      }),
      out,
    );
  }

  indexSources(
    sources: ISourceData[],
    signal?: AbortSignal,
  ): Promise<ISourceIndexOutcome[]> {
    return this.gateway.indexSources(sources, signal);
  }

  /**
   * Keep every source of the base out of the index until the returned
   * function is called. The deletion of a base holds it for its whole
   * length (RANCH-79).
   */
  holdBaseForRemoval(knowledgeId: string): () => void {
    return this.gateway.holdBaseForRemoval(knowledgeId);
  }

  findUnconfirmed(): Promise<ISourceData[]> {
    return this.gateway.findUnconfirmed();
  }

  confirmProcessed(sources: ISourceData[]): Promise<ISourceIndexOutcome[]> {
    return this.gateway.confirmProcessed(sources);
  }

  findDueForRetry(now: Date): Promise<ISourceData[]> {
    return this.gateway.findDueForRetry(now);
  }

  retryFailed(sources: ISourceData[]): Promise<ISourceRetryOutcome[]> {
    return this.gateway.retryFailed(sources);
  }

  /**
   * Hand the source over AND wait until the retrieval service reports it
   * processed — "indexed" means searchable, not merely submitted. Returns
   * the source with its terminal state recorded.
   */
  async indexSourceAndWait(source: ISourceData): Promise<ISourceData> {
    await this.gateway.indexSource(source);
    return this.gateway.waitForSourceIndexed(source.id);
  }

  /**
   * `requeueSource` for a base that begins to move off the shared pool.
   * The handle of the copy in the shared pool is put aside first: the
   * re-ingest overwrites the row's handle, and a deletion during the move
   * has to reach both copies (RANCH-79).
   */
  async requeueForMove(sourceId: string): Promise<void> {
    await this.gateway.keepSharedPoolHandle(sourceId);
    await this.requeueSource(sourceId);
  }

  requeueSource(sourceId: string): Promise<void> {
    return this.gateway.updateIndexState(sourceId, {
      indexState: 'queued',
      indexError: null,
      indexAttempts: 0,
      indexRetryAt: null,
    });
  }

  /**
   * Retry a single failed source without touching the rest of the batch
   * (FR-032). Runs in the background; per-source state reports the outcome.
   *
   * A document LightRAG still holds as failed cannot be re-sent (the upload
   * is refused as a duplicate of that copy) and cannot be deleted while the
   * pipeline is busy, so for those the row is handed to the reconciler with
   * a fresh attempt count: its next pass reprocesses the copy LightRAG has.
   * The row reads `retrying` straight away.
   */
  async reindexSource(knowledgeId: string, sourceId: string): Promise<void> {
    const source = await this.gateway.findById(sourceId);
    if (!source || source.knowledgeId !== knowledgeId) {
      throw new NotFoundException(`Source ${sourceId} not found`);
    }
    if (await this.gateway.requestRetry(source)) return;
    if (source.indexStatus === 'failed') {
      // A failure that will not pass by itself. The copy LightRAG holds is
      // what refuses a re-upload as a duplicate, so it goes first; best
      // effort, since a busy pipeline refuses the delete and the upload path
      // copes with the refusal on its own.
      try {
        await this.gateway.resetIndexClaim(source);
      } catch (err) {
        this.logger.warn(
          `resetIndexClaim(${sourceId}) before retry failed: ${errorMessage(err)}`,
        );
      }
    } else {
      await this.requeueSource(sourceId);
    }
    void this.indexSourceAndWait({ ...source, indexState: 'queued' }).catch(
      (err) => {
        this.logger.warn(`reindex of ${sourceId} failed: ${errorMessage(err)}`);
      },
    );
  }

  /**
   * Walk a sitemap, optionally filter by URL prefix, then create one
   * url-type Source per discovered page. Indexing into LightRAG happens
   * later through the normal reindex flow - this method only enqueues the
   * sources. Existing url sources with the same URL are skipped so calling
   * this twice doesn't duplicate them (useful as a manual refresh until
   * scheduled refresh lands).
   *
   * The sitemap is fetched under the outside-address rule, and the pages it
   * lists are held to it as the sitemap's word, not the person's
   * (RANCH-79, `sitemap.fetcher.ts`): the ones that fail are left out and
   * counted in `skipped`, so the person sees why fewer rows arrived.
   */
  async addFromSitemap(
    knowledgeId: string,
    sitemapUrl: string,
    urlPrefix?: string,
  ): Promise<IAddFromSitemapResult> {
    let pages: ISitemapPages;
    try {
      pages = await fetchSitemapUrls(sitemapUrl, {
        urlPrefix,
        outside: this.outside,
      });
    } catch (e) {
      if (e instanceof SitemapError) {
        throw e.refused
          ? outsideAddressRefusal(e.refused, SITEMAP_REFUSED_PREFIX)
          : new BadRequestException(e.message);
      }
      throw e;
    }

    const { urls, skipped } = pages;
    const ownPages = new Set(pages.ownPages);

    const existing = await this.gateway.findByKnowledgeId(knowledgeId);
    const existingUrls = new Set(
      existing
        .filter((s) => s.type === 'url' && s.url !== null)
        .map((s) => s.url),
    );

    // Sitemaps occasionally list the same <loc> twice (mirrored sections,
    // paginated archives) - dedup within the batch before checking against
    // existing rows so a single duplicate can't trip a unique-index error.
    const uniqueUrls = Array.from(new Set(urls));

    const toCreate = uniqueUrls
      .filter((url) => !existingUrls.has(url))
      .map((url) => ({
        knowledgeId,
        type: 'url' as const,
        name: url,
        url,
        // The row keeps who named it: the page is fetched later under the
        // judgement it is stored under, never a wider one.
        announcedBy: sitemapUrl,
      }));

    if (toCreate.length > 0) {
      await this.gateway.createMany(toCreate);
    }

    // Rows that exist already are not created twice. The ones this sitemap
    // may speak for (it is on a listed host, and so are they, the same
    // one) are now named by it: that is how a person vouches again for
    // pages stored before the rule. A sitemap on any other host changes
    // nothing about a row that exists.
    const again = uniqueUrls.filter(
      (url) => existingUrls.has(url) && ownPages.has(url),
    );
    if (again.length > 0) {
      await this.gateway.vouchAnnounced(knowledgeId, again, sitemapUrl);
    }

    return { added: toCreate.length, discovered: urls.length, skipped };
  }

  /**
   * Ask the index to remove every source of a base, and hand back what it
   * said (RANCH-79). It used to log a failure, remove the stored files and
   * return as if done. Nothing else is touched here: the caller removes the
   * base only when this is confirmed, and the stored files after it
   * (`deleteStoredFilesOf`).
   */
  async removeAllByKnowledge(knowledgeId: string): Promise<IIndexDeleteResult> {
    try {
      return await this.gateway.removeAllByKnowledge(knowledgeId);
    } catch (err) {
      return unconfirmedBecause(
        `the index could not be asked (${errorMessage(err)})`,
      );
    }
  }

  /** The stored files of sources whose rows are gone. Best effort, logged. */
  async deleteStoredFilesOf(sources: ISourceData[]): Promise<void> {
    for (const source of sources) {
      if (source.type === 'file' && source.url) {
        await this.deleteStoredFiles(source);
      }
    }
  }
}
