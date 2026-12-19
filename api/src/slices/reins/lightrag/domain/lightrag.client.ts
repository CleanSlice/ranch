import {
  IIngestTextInput,
  IIngestUrlInput,
  IIngestFileInput,
  IIngestResult,
  IQueryInput,
  IQueryResult,
  IRetrieveContextInput,
  IContextResult,
  ILightragHealth,
  IGetGraphInput,
  ILightragGraph,
  ITrackStatus,
  IDocumentRecord,
  IPipelineStatus,
  IIndexDeleteResult,
  IIndexDeleteScope,
} from './lightrag.types';

export abstract class ILightragClient {
  abstract health(): Promise<ILightragHealth>;
  abstract ingestText(input: IIngestTextInput): Promise<IIngestResult>;
  abstract ingestUrl(input: IIngestUrlInput): Promise<IIngestResult>;
  abstract ingestFile(input: IIngestFileInput): Promise<IIngestResult>;
  abstract query(input: IQueryInput): Promise<IQueryResult>;
  /**
   * Retrieval without generation: the matched chunks, graph relations and
   * references, in the service's order (CLEAN-184). `query` above stays for
   * the console, which wants a written answer.
   */
  abstract retrieveContext(
    input: IRetrieveContextInput,
  ): Promise<IContextResult>;
  /**
   * Ask the index to delete what it holds under these handles, and say
   * whether it is gone (RANCH-79). A handle is what a source row stores: a
   * track id from an ingest, or a document id.
   *
   * Never throws for something the index did or failed to do: the answer
   * says "not confirmed" and why. A handle the index does not know is
   * confirmed without a deletion, so asking twice is safe and a second
   * delete finishes the first.
   */
  abstract deleteDocuments(
    knowledgeId: string,
    handles: string[],
    scope?: IIndexDeleteScope,
  ): Promise<IIndexDeleteResult>;
  abstract getTrackStatus(
    knowledgeId: string,
    trackId: string,
  ): Promise<ITrackStatus>;
  abstract listDocuments(knowledgeId: string): Promise<IDocumentRecord[]>;
  abstract getGraphLabels(knowledgeId?: string): Promise<string[]>;
  abstract getGraph(input: IGetGraphInput): Promise<ILightragGraph>;
  abstract getPipelineStatus(knowledgeId?: string): Promise<IPipelineStatus>;
  /**
   * Put the whole backlog back on the pipeline: every document LightRAG holds
   * in PENDING, PROCESSING or FAILED, not only the failed ones its endpoint is
   * named after. Ingests nothing, so the only work it can start is work that
   * was already paid for once and never finished.
   */
  abstract restartPipeline(knowledgeId?: string): Promise<void>;
}
