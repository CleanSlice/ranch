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
  ISourceBreakdown,
  ISourceTextStatePatch,
  SourceTextStateTypes,
} from './source.types';
import { IIndexDeleteResult } from '../../lightrag/domain/lightrag.types';

export abstract class ISourceGateway {
  abstract findByKnowledgeId(knowledgeId: string): Promise<ISourceData[]>;
  abstract findPage(
    knowledgeId: string,
    filter: ISourceFilter,
  ): Promise<ISourcePage>;
  /**
   * Index progress per knowledge. Knowledges with no sources are absent from
   * the map; callers treat that as all zeros.
   */
  abstract countByKnowledgeIds(
    knowledgeIds: string[],
  ): Promise<Map<string, ISourceCounts>>;
  /** Every source matching an explicit id list or the list's own filter. */
  abstract findForExport(
    knowledgeId: string,
    selection: ISourceSelection,
  ): Promise<ISourceData[]>;
  abstract findById(id: string): Promise<ISourceData | null>;
  /** Counts by type and total stored size, one query: what the Overview tab shows. */
  abstract breakdown(knowledgeId: string): Promise<ISourceBreakdown>;
  abstract create(data: ICreateSourceData): Promise<ISourceData>;
  abstract createMany(data: ICreateSourceData[]): Promise<ISourceData[]>;
  /**
   * Marks the url rows of a base that a sitemap created, among `urls`, as
   * named by `sitemapUrl` (RANCH-79). Never a url a person typed. Answers
   * with how many rows it marked.
   */
  abstract vouchAnnounced(
    knowledgeId: string,
    urls: string[],
    sitemapUrl: string,
  ): Promise<number>;
  abstract delete(id: string): Promise<void>;

  abstract uploadFile(
    input: IUploadSourceFileInput,
  ): Promise<IUploadedSourceFile>;
  abstract uploadFileStream(
    input: IUploadSourceStreamInput,
  ): Promise<IUploadedSourceFile>;
  abstract deleteFile(url: string): Promise<void>;
  /** Bytes of a file or text source. Throws for url sources. */
  abstract readContent(source: ISourceData): Promise<ISourceContent>;

  /**
   * `signal` stops the run: nothing more is uploaded, the wait for the
   * index ends, and the rows it did not finish keep what they hold. A
   * source that is held for removal, was deleted under the run, or was not
   * reached before the stop has no outcome in the answer.
   */
  abstract indexSources(
    sources: ISourceData[],
    signal?: AbortSignal,
  ): Promise<ISourceIndexOutcome[]>;
  /**
   * Keep this source out of the index until the returned function is
   * called: nothing uploads it meanwhile (RANCH-79). A deletion holds the
   * source from before it asks the index until the row is gone or the
   * deletion was refused; `removeFromIndex` waits for an upload that was
   * already in flight when the hold began.
   */
  abstract holdSourceForRemoval(sourceId: string): () => void;
  /** `holdSourceForRemoval` for every source of a base. */
  abstract holdBaseForRemoval(knowledgeId: string): () => void;
  /**
   * Sources handed to LightRAG that nothing has confirmed yet, across every
   * knowledge. These are what a reconcile pass has to look at.
   */
  abstract findUnconfirmed(): Promise<ISourceData[]>;
  /**
   * Ask LightRAG about each source's stored handle once and write down what it
   * says. Unlike `indexSources` this never uploads and never waits: a document
   * still in the pipeline is simply left for the next pass.
   */
  abstract confirmProcessed(
    sources: ISourceData[],
  ): Promise<ISourceIndexOutcome[]>;
  /** Failed rows whose scheduled retry is due, across every knowledge. */
  abstract findDueForRetry(now: Date): Promise<ISourceData[]>;
  /**
   * Give each failed row another go, the cheapest way that can work: adopt
   * the document a refusal named, put a row LightRAG still holds back in
   * flight for a reprocess (the caller nudges the pipeline), or upload again
   * when LightRAG has nothing. Never waits.
   */
  abstract retryFailed(sources: ISourceData[]): Promise<ISourceRetryOutcome[]>;
  /**
   * A person retrying a failed row. Returns true when the row was handed to
   * the reconciler with a fresh attempt count, due now, because LightRAG
   * still holds its document (the only path that can work then: a re-upload
   * is refused as a duplicate, a delete is refused while the pipeline is
   * busy); false when there is nothing to reprocess and the caller should
   * upload it again.
   */
  abstract requestRetry(source: ISourceData): Promise<boolean>;
  /** Hands the source to the retrieval service and marks it processing. */
  abstract indexSource(source: ISourceData): Promise<void>;
  /**
   * Polls the retrieval service until the source's document reaches a
   * terminal state, recording indexState/indexError/indexedAt as it goes.
   */
  abstract waitForSourceIndexed(sourceId: string): Promise<ISourceData>;
  abstract updateIndexState(
    id: string,
    patch: ISourceIndexStatePatch,
  ): Promise<void>;
  /** Owned by reins/extraction; nothing else writes text state. */
  abstract updateTextState(
    id: string,
    patch: ISourceTextStatePatch,
  ): Promise<void>;
  /** Rows in one text state across every knowledge - the boot-time requeue. */
  abstract findByTextState(state: SourceTextStateTypes): Promise<ISourceData[]>;
  /**
   * Ask the index to remove what it holds of this source, and say whether
   * it is gone (RANCH-79). Confirmed at once for a source that was never
   * handed over. Never throws for what the index did: the caller keeps the
   * row unless this says confirmed.
   */
  abstract removeFromIndex(source: ISourceData): Promise<IIndexDeleteResult>;
  /**
   * Forget what the retrieval service holds for this source and put the row
   * back to queued, so the next index run sends it again. For when what
   * should be indexed changed under an existing claim (OCR text landing on a
   * row that was indexed from the file).
   */
  abstract resetIndexClaim(source: ISourceData): Promise<void>;
  /**
   * Put aside the handle the source holds now, as its handle in the shared
   * pool, unless one is kept already. Called when its base begins to move to
   * its own index, before the re-ingest overwrites the handle: it is what
   * lets a deletion during the move name the shared copy (RANCH-79).
   */
  abstract keepSharedPoolHandle(sourceId: string): Promise<void>;
  /** `removeFromIndex` for every source of a base, as one answer. */
  abstract removeAllByKnowledge(
    knowledgeId: string,
  ): Promise<IIndexDeleteResult>;
}
