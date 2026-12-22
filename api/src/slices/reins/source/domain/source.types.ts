import { Readable } from 'stream';

export type SourceTypes = 'file' | 'url' | 'text';

/**
 * Per-source view of the last index run. `indexed` = LightRAG confirmed the
 * document as processed; `failed` = the last run reported an error for it,
 * nothing has succeeded since and nothing will be tried without a person;
 * `retrying` = it failed for a reason that passes (a model outage, a lost
 * connection) and the reconciler will try again at `indexRetryAt`;
 * `pending` = never sent, or sent and still waiting for a verdict.
 */
export type SourceIndexStatusTypes =
  | 'indexed'
  | 'pending'
  | 'retrying'
  | 'failed';

/**
 * Stored per-source ingestion state, the migration's resume marker:
 * queued -> processing -> indexed | failed; failed -> queued on retry.
 * "indexed" means the retrieval service reports the document processed and
 * searchable — not merely handed over.
 */
export type SourceIndexStateTypes =
  | 'queued'
  | 'processing'
  | 'indexed'
  | 'failed';

/**
 * Text extracted for a PDF without a text layer (reins/extraction). `none`
 * is both "not a PDF" and "the PDF has its own text"; only `ready` carries a
 * textUrl, and that text - not the file - is what goes to LightRAG.
 */
export type SourceTextStateTypes = 'none' | 'pending' | 'ready' | 'failed';

export interface ISourceData {
  id: string;
  knowledgeId: string;
  // Usage in agent answers (CLEAN-138); counted on listed pages, zero elsewhere.
  cited: number;
  likes: number;
  dislikes: number;
  /** The retrieval service's document this row stands for, once handed over. */
  lightragDocId?: string | null;
  type: SourceTypes;
  name: string;
  url: string | null;
  /**
   * Who named `url` (RANCH-79): the address of the sitemap that listed it,
   * `SOURCE_ANNOUNCED_BY_UNKNOWN` for a sitemap row older than the column,
   * null for a url a person typed. The page is fetched under the judgement
   * that follows from it (`OutsideAddressService.announced`).
   */
  announcedBy?: string | null;
  mimeType: string | null;
  content: string | null;
  sizeBytes: number | null;
  /** Kept for callers that only care about searchable-or-not. */
  indexed: boolean;
  indexStatus: SourceIndexStatusTypes;
  indexState: SourceIndexStateTypes;
  indexError: string | null;
  indexedAt: Date | null;
  /** Failed attempts since the last success or manual retry. */
  indexAttempts: number;
  /** When the reconciler may retry a failed row; null when it never will. */
  indexRetryAt: Date | null;
  textState: SourceTextStateTypes;
  textUrl: string | null;
  textError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ISourceTextStatePatch {
  textState: SourceTextStateTypes;
  textUrl?: string | null;
  textError?: string | null;
}

export interface ISourceIndexStatePatch {
  indexState: SourceIndexStateTypes;
  indexError?: string | null;
  indexedAt?: Date | null;
  indexAttempts?: number;
  indexRetryAt?: Date | null;
  indexRequeuedOverAt?: Date | null;
}

/** How a source page is ordered (CLEAN-138): by age, or by the numbers the chat collected. */
export const SOURCE_SORTS = [
  'createdAt',
  'cited',
  'likes',
  'dislikes',
] as const;
export type SourceSortTypes = (typeof SOURCE_SORTS)[number];

export interface ISourceFilter {
  page: number;
  perPage: number;
  search?: string;
  status?: SourceIndexStatusTypes;
  type?: SourceTypes;
  sort?: SourceSortTypes;
  order?: 'asc' | 'desc';
}

/** How often a source was cited in answers and how those citations were rated. Counted, never stored. */
export interface ISourceUsage {
  cited: number;
  likes: number;
  dislikes: number;
}

/**
 * What to export. `ids` is an explicit tick-list; without it the same filter
 * the list uses selects the rows, so "select all" can travel as three query
 * params instead of every id the user can see.
 */
export interface ISourceSelection {
  ids?: string[];
  search?: string;
  status?: SourceIndexStatusTypes;
  type?: SourceTypes;
}

export interface ISourcePage {
  items: ISourceData[];
  total: number;
  page: number;
  perPage: number;
}

export interface ISourceCounts {
  total: number;
  indexed: number;
  /** Terminal failures: nothing will touch them without a person. */
  failed: number;
  /** Failed for a reason that passes; the reconciler owes them another go. */
  retrying: number;
  /**
   * Handed to LightRAG and still moving through its pipeline: the run that
   * submitted them stopped waiting, but nothing is wrong with them. Counted
   * apart from the rest of `pending` so a base cannot report itself finished
   * while a document is still being chunked.
   */
  processing: number;
}

/**
 * Bytes of a source ready to stream to an HTTP response. `body` is consumed
 * exactly once by the caller.
 */
export interface ISourceContent {
  filename: string;
  contentType: string;
  contentLength: number | null;
  body: Readable;
}

/**
 * Result of pushing one source through LightRAG's ingest-then-process
 * pipeline.
 *
 * Three states, not two. `failed` means LightRAG rejected the document or the
 * pipeline gave up on it, and a human should look. `pending` means the run
 * stopped waiting before LightRAG finished - the document is still being
 * processed and the next run will pick it up. Collapsing the two is what
 * painted a healthy re-index of a large base red: on a base of 200 documents
 * the wait budget expires long before the pipeline does.
 */
export type SourceIndexOutcomeStatus = 'indexed' | 'pending' | 'failed';

export interface ISourceIndexOutcome {
  sourceId: string;
  name: string;
  status: SourceIndexOutcomeStatus;
  /** Kept for callers that only care about searchable-or-not. */
  indexed: boolean;
  /** Set for `failed`, and for `pending` as the reason the wait ended. */
  error: string | null;
  /** For `failed`: when the reconciler will try again, null when it will not. */
  retryAt: Date | null;
}

/**
 * What a retry did with one failed row. `reprocess`: LightRAG still holds the
 * document, the row is back in flight and the caller has to nudge the
 * pipeline; `resent`: LightRAG had nothing, so the document went up again;
 * `indexed`: it had finished after all and the row is stamped; `failed`: the
 * re-upload itself failed, recorded on the row with whatever retry it earns.
 */
export type SourceRetryActionTypes =
  | 'reprocess'
  | 'resent'
  | 'indexed'
  | 'failed';

export interface ISourceRetryOutcome {
  sourceId: string;
  name: string;
  action: SourceRetryActionTypes;
  error: string | null;
}

/**
 * What `announcedBy` holds on a sitemap row stored before the column
 * existed: a sitemap that is no longer known, so no host vouches for it.
 */
export const SOURCE_ANNOUNCED_BY_UNKNOWN = 'unknown';

export interface ICreateSourceData {
  knowledgeId: string;
  type: SourceTypes;
  name: string;
  url?: string;
  /**
   * The sitemap that named `url`. Left out for a url a person typed: only
   * that one is judged with the Owner's internal host list (RANCH-79).
   */
  announcedBy?: string;
  mimeType?: string;
  content?: string;
  sizeBytes?: number;
}

export interface IUploadSourceFileInput {
  knowledgeId: string;
  filename: string;
  body: Buffer;
  contentType: string;
}

export interface IUploadSourceStreamInput {
  knowledgeId: string;
  filename: string;
  body: Readable;
  contentType: string;
}

export interface IUploadedSourceFile {
  url: string;
}

export type ImportJobStatusTypes = 'running' | 'done' | 'failed';

/**
 * Progress of one background bulk import (archive today). Lives in memory
 * only: an import cannot outlive the process anyway, so there is nothing to
 * persist that would still be true after a restart.
 */
/** What a background job is doing: importing an archive, or extracting text from scanned PDFs. */
export type ImportJobKindTypes = 'archive' | 'extraction';

export interface IImportJob {
  id: string;
  knowledgeId: string;
  kind: ImportJobKindTypes;
  status: ImportJobStatusTypes;
  detected: number;
  added: number;
  skipped: number;
  failed: number;
  /** First N `"<name>: <reason>"` lines, capped by the registry. */
  errors: string[];
  startedAt: Date;
  finishedAt: Date | null;
}

export interface IArchiveImportResult {
  detected: number;
  started: boolean;
  jobId: string;
}

export interface IFilesImportResult {
  added: number;
  skipped: number;
  failed: number;
  /** One `"<filename>: <reason>"` line per failed upload. */
  errors: string[];
}

/** A knowledge's sources by what they are, plus what they weigh in the bucket. */
export interface ISourceBreakdown {
  byType: Record<SourceTypes, number>;
  totalSizeBytes: number;
}

// ── Ratings (CLEAN-138) ──────────────────────────────────────

/** One reader's verdict on one source as used in one answer. */
export interface ISourceRatingData {
  id: string;
  sourceId: string;
  messageId: string;
  authorId: string;
  rating: 1 | -1;
  createdAt: Date;
  updatedAt: Date;
}

export interface IRateSourceInput {
  sourceId: string;
  messageId: string;
  authorId: string;
  rating: 1 | -1;
}
