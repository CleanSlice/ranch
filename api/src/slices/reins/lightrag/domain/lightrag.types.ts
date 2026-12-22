export type QueryModeTypes = 'hybrid' | 'local' | 'global' | 'naive' | 'mix';

// The instance IS the workspace: each call names the base it belongs to and
// the client resolves that base's endpoint. The old `workspace` body field
// was silently ignored by the server — that is the defect this replaces.
export interface IIngestTextInput {
  knowledgeId: string;
  text: string;
  fileSource?: string;
}

export interface IIngestUrlInput {
  knowledgeId: string;
  url: string;
  /** Recorded as the document's file_source; defaults to the url. */
  fileSource?: string;
  /**
   * Who named the url (RANCH-79): the sitemap that listed it, or nothing
   * when a person typed it. A url a sitemap named is fetched without the
   * Owner's internal host list, unless that sitemap is on a listed host and
   * the page is on that same host.
   */
  announcedBy?: string | null;
}

export interface IIngestFileInput {
  knowledgeId: string;
  filename: string;
  mimeType: string;
  content: Buffer;
}

export interface IIngestResult {
  docId: string;
}

export interface IQueryInput {
  knowledgeId: string;
  query: string;
  mode?: QueryModeTypes;
  topK?: number;
}

/**
 * The retrieval-only call (CLEAN-184): what LightRAG *found*, never what its
 * model wrote. The agent composes the answer from these itself.
 */
export interface IRetrieveContextInput {
  knowledgeId: string;
  query: string;
  /** Defaults to the client's CONTEXT_QUERY_MODE. */
  mode?: QueryModeTypes;
  /**
   * Retrieval limited to these documents (CLEAN-203): the agent names the
   * document that owns the fact and the grid row it needs no longer has to
   * out-rank every other deck in the base. Each entry is what a Source
   * stores — a LightRAG track id (`upload_…`, `insert_…`), resolved to the
   * document ids LightRAG filters on — or a `doc-…` id used as it is.
   */
  docIds?: string[];
}

/** One stored chunk, verbatim. `filePath` is what the references carry too. */
export interface IContextChunk {
  text: string;
  filePath: string;
  chunkId: string | null;
}

/** One graph relation as LightRAG stored it at ingest time. */
export interface IContextRelation {
  source: string;
  target: string;
  description: string;
}

export interface IContextResult {
  chunks: IContextChunk[];
  relations: IContextRelation[];
  references: IQueryReference[];
  /** Which endpoint served it: the structured route, or the text-context fallback. */
  via: 'query_data' | 'only_need_context';
}

// Ingest endpoints only enqueue: they return a track id and LightRAG builds
// chunks, embeddings and the graph in a background pipeline afterwards. A
// document is searchable only once it reaches 'processed'.
export type DocumentProcessingStatusTypes =
  | 'pending'
  | 'processing'
  | 'processed'
  | 'failed';

export interface IDocumentProcessingStatus {
  id: string;
  status: DocumentProcessingStatusTypes;
  /** LightRAG's reason for a failed document, when it left one. */
  errorMessage: string | null;
  /** When LightRAG last changed the document's status; null when it did not say. */
  updatedAt: Date | null;
}

export interface ITrackStatus {
  documents: IDocumentProcessingStatus[];
}

/**
 * A document as LightRAG stores it. `filePath` matters because LightRAG
 * refuses an upload whose filename it already holds, and that refusal names
 * only the file - resolving it back to a doc id needs this listing.
 */
export interface IDocumentRecord extends IDocumentProcessingStatus {
  filePath: string | null;
}

export interface IQueryReference {
  referenceId: string;
  filePath: string;
}

export interface IQueryResult {
  answer: string;
  references: IQueryReference[];
}

/**
 * What the LightRAG process is actually running, as reported by /health. Its
 * bindings come from the container env and are resolved once at startup, so
 * this is the only honest answer to "which embedding model is in use". Picking
 * a credential in the admin expresses intent; this is the effect.
 */
export interface ILightragRuntimeConfig {
  llmBinding: string | null;
  llmModel: string | null;
  embeddingBinding: string | null;
  embeddingModel: string | null;
  embeddingBindingHost: string | null;
}

export interface ILightragHealth {
  ok: boolean;
  configuration: ILightragRuntimeConfig | null;
}

export interface IGetGraphInput {
  // Optional until the graph endpoints become base-scoped; undefined reads
  // the shared instance exactly as before.
  knowledgeId?: string;
  label: string;
  maxDepth?: number;
  maxNodes?: number;
}

export interface ILightragGraphNode {
  id: string;
  label: string;
  entityType: string;
  description: string;
}

export interface ILightragGraphEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  keywords: string;
  description: string;
}

export interface ILightragGraph {
  nodes: ILightragGraphNode[];
  edges: ILightragGraphEdge[];
  isTruncated: boolean;
}

/**
 * What LightRAG's ingest pipeline is doing right now.
 *
 * `busy` is the only field that matters for recovery and it is the one that
 * cannot be inferred from document status: a queue of PENDING documents looks
 * identical whether the pipeline is chewing through them or has forgotten they
 * exist. The queue itself lives in the LightRAG process, so it does not survive
 * that process being replaced, while the PENDING rows in its database do.
 */
export interface IPipelineStatus {
  busy: boolean;
  /** Documents in the batch the current job is working through. */
  docs: number;
  /** How many of them are done. */
  currentBatch: number;
  /** Last line the pipeline logged, useful in our own logs when it stalls. */
  latestMessage: string;
}

export class LightragClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly path: string,
  ) {
    super(message);
    this.name = 'LightragClientError';
  }
}

/**
 * LightRAG took the connection and never answered. Its own kind of failure
 * because it is the signature of a LightRAG that is up but stuck: on
 * 2026-09-18 its Postgres was moved to another node, /health kept answering
 * in half a second, and every call that touched the database hung on a pool
 * of dead connections until someone deleted the pod.
 */
export class LightragTimeoutError extends LightragClientError {
  constructor(
    path: string,
    public readonly waitedMs: number,
  ) {
    super(`LightRAG ${path} timed out after ${waitedMs / 1000} s`, 504, path);
    this.name = 'LightragTimeoutError';
  }
}

/**
 * Where a base's documents can be: the pool every base shared before bases
 * had instances of their own, and the base's own instance. During a move
 * off the shared pool a base has documents in both.
 */
export type IndexPoolTypes = 'shared' | 'own';

/** What one pool answered to a deletion. */
export interface IIndexPoolDeleteResult {
  pool: IndexPoolTypes;
  /** The pool holds nothing under the handles any more. */
  confirmed: boolean;
  /** Why not, in words an operator can act on; null when confirmed. */
  reason: string | null;
}

/**
 * Whether the index still holds anything of what it was asked to delete
 * (RANCH-79). `confirmed` is true only when every pool that still answers
 * for the base said it holds nothing any more: an accepted request, a 200
 * with "busy" in it, a status call that failed and a pool that is switched
 * off are all "not confirmed", each with its reason. Deleting is never an
 * exception to catch and log: the caller gets this and decides what stays.
 */
/**
 * Narrows a deletion to the pool the base's writes go to. For a claim that
 * is being replaced, not removed: the copy the base still answers from
 * during a move stays where it is.
 */
export interface IIndexDeleteScope {
  only: 'writes';
}

export interface IIndexDeleteResult {
  confirmed: boolean;
  /** The reasons of the pools that did not confirm; null when confirmed. */
  reason: string | null;
  pools: IIndexPoolDeleteResult[];
}
