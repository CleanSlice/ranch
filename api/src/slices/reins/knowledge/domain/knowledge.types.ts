import { SourceTypes } from '../../source/domain/source.types';
import type { InstanceStateTypes } from '../../instance/domain/instance.types';

export type { QueryModeTypes } from '../../lightrag/domain/lightrag.types';
export type { InstanceStateTypes };

// 'empty' | 'indexing' | 'partial' | 'ready' are the derived rollup values;
// 'idle' and 'failed' survive only as stored legacy values until every base
// has been read through the derivation at least once.
export type IndexStatusTypes =
  | 'idle'
  | 'indexing'
  | 'ready'
  | 'failed'
  | 'empty'
  | 'partial';

/** Whether readers of an agent's answers may open the documents of a base
 * that were cited to them. Per base, never per source (CLEAN-138). */
export type ReaderAccessTypes = 'closed' | 'open';

export type MigrationStateTypes =
  | 'notStarted'
  | 'inProgress'
  | 'done'
  | 'failed';

/** One Knowledge row as stored; what the gateway reads and writes. */
export interface IKnowledgeRecord {
  id: string;
  name: string;
  description: string | null;
  /** The recorded name of this base's retrieval area. */
  workspace: string;
  indexStatus: IndexStatusTypes;
  indexError: string | null;
  indexedAt: Date | null;
  indexStartedAt: Date | null;
  instanceState: InstanceStateTypes;
  instanceError: string | null;
  instanceEndpoint: string | null;
  migrationState: MigrationStateTypes;
  readerAccess: ReaderAccessTypes;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The row plus index progress over its sources, which lives in the source
 * slice and is stitched on by the service. `indexedCount / sourceCount` is
 * what the UI shows while a run is in flight.
 */
export interface IKnowledgeData extends IKnowledgeRecord {
  sourceCount: number;
  indexedCount: number;
  /** Terminal failures only; a source the reconciler will retry is not one. */
  failedCount: number;
  /** Failed for a reason that passes; retried by the reconciler on its own. */
  retryingCount: number;
  /**
   * Sources LightRAG is still chunking. `ready` with a non-zero value here
   * means "searchable, but not all of it yet" - without it a base that stopped
   * waiting on a long document is indistinguishable from a finished one.
   */
  processingCount: number;
  /**
   * Whether an index run for this base exists in this process right now. The
   * row cannot say: a run lives in memory, and the `indexStatus` the API
   * reports is derived from the sources, so a base reads `indexing` whenever
   * one source is still `processing` - whether or not anything is running.
   * `indexing` with this false is a leftover, and the base can be indexed
   * again at once.
   */
  indexRunAlive: boolean;
}

export interface ICreateKnowledgeData {
  name: string;
  description?: string;
}

export interface IUpdateKnowledgeData {
  name?: string;
  description?: string | null;
  readerAccess?: ReaderAccessTypes;
}

/** List entry with enough context to choose a base (FR-011). */
export interface IKnowledgeListItem extends IKnowledgeData {
  sourcesCount: number;
  totalSizeBytes: number;
}

/**
 * What the gateway can produce for a list: everything except
 * `indexRunAlive`, which only the service knows because the run it describes
 * lives in the service's memory, not in any row.
 */
export type IKnowledgeListRow = Omit<IKnowledgeListItem, 'indexRunAlive'>;

export interface IFilterKnowledgeParams {
  search?: string;
  page?: number;
  perPage?: number;
}

export interface IKnowledgePageRows {
  items: IKnowledgeListRow[];
  total: number;
  page: number;
  perPage: number;
}

export interface IKnowledgePage {
  items: IKnowledgeListItem[];
  total: number;
  page: number;
  perPage: number;
}

export interface IIndexStatePatch {
  indexStatus: IndexStatusTypes;
  indexError?: string | null;
  indexedAt?: Date | null;
  indexStartedAt?: Date | null;
}

export interface IInstanceStatePatch {
  instanceState: InstanceStateTypes;
  instanceError?: string | null;
  instanceEndpoint?: string | null;
}

export interface IKnowledgeQueryReference {
  referenceId: string;
  /** As upstream returns it. */
  filePath: string;
  /** Resolves to a Source row; null means an unresolvable reference — a
   * defect to see, not to hide. */
  sourceId: string | null;
  sourceName: string | null;
}

export interface IKnowledgeQueryResult {
  /** null when the base holds nothing relevant — never a generated answer
   * assembled from no context (FR-003). */
  answer: string | null;
  /**
   * Why `answer` is null: the base holds nothing relevant, or the retrieval
   * model declined in its own words and that must not pass as the base's
   * answer (CLEAN-184); or the base still shares its index with other bases
   * and the answer could not be tied to this base's documents alone
   * (RANCH-79).
   */
  reason?: 'no_relevant_content' | 'partial_refusal' | 'shared_pool';
  knowledgeId: string;
  /** false while the base's content is still being re-processed into its
   * own area (FR-036). */
  complete: boolean;
  references: IKnowledgeQueryReference[];
}

/**
 * One verbatim fragment of an indexed document, bound to the Source row it
 * came from (CLEAN-184). `sourceId` null means the row could not be
 * resolved — the passage is still shown, and logged, never dropped.
 */
export interface IKnowledgePassage {
  text: string;
  /** As the retrieval service reported it; kept for logging and the unresolved case. */
  filePath: string;
  sourceId: string | null;
  sourceName: string | null;
}

/**
 * What the agent's lookup returns for one base: the passages to answer
 * from, optional short graph facts, and the consulted-sources list the
 * tool turns into `sources` (CLEAN-138). Mirrors IKnowledgeQueryResult for
 * `complete` and `reason` so the tool treats both the same way.
 */
/** How `retrieveContext` may be narrowed (CLEAN-203). */
export interface IRetrieveContextOptions {
  /**
   * Document names (as `list_knowledge_documents` lists them, matched the
   * same way) the retrieval is limited to. Empty or absent: the whole base.
   */
  documents?: string[];
}

export interface IKnowledgeContextResult {
  knowledgeId: string;
  complete: boolean;
  /** `document_not_found`: a `documents` filter matched nothing in this base (CLEAN-203). */
  reason?: 'no_relevant_content' | 'document_not_found';
  /** The document names a `documents` filter resolved to, when one was given (CLEAN-203). */
  documents?: string[];
  passages: IKnowledgePassage[];
  facts: string[];
  references: IKnowledgeQueryReference[];
  /** Which endpoint served it; null when the service was not called. */
  /** `document_scan`: a filtered call LightRAG answered empty, read from the document's own text (CLEAN-203). */
  via: 'query_data' | 'only_need_context' | 'document_scan' | null;
}

/** What the retrieval client returns before attribution is resolved. */
export interface IRawKnowledgeSearchResult {
  answer: string;
  references: { referenceId: string; filePath: string }[];
}

export interface IGetGraphLabelsParams {
  search?: string;
  limit?: number;
}

export interface IGraphLabelsResult {
  labels: string[];
  total: number;
  truncated: boolean;
}

export interface IGraphNodeData {
  id: string;
  label: string;
  entityType: string;
  description: string;
}

export interface IGraphEdgeData {
  id: string;
  source: string;
  target: string;
  weight: number;
  keywords: string;
  description: string;
}

export interface IGraphData {
  nodes: IGraphNodeData[];
  edges: IGraphEdgeData[];
  isTruncated: boolean;
}

export interface IGetGraphParams {
  label: string;
  maxDepth?: number;
  maxNodes?: number;
}

/**
 * What the Overview tab shows about a base's sources, in one read. Before
 * this the tab made a head request per source type to learn the counts.
 */
export interface IKnowledgeOverview {
  sourceCount: number;
  indexedCount: number;
  failedCount: number;
  retryingCount: number;
  processingCount: number;
  byType: Record<SourceTypes, number>;
  totalSizeBytes: number;
}
