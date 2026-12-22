import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { IKnowledgeGateway } from './knowledge.gateway';
import {
  IKnowledgeData,
  IKnowledgeRecord,
  ICreateKnowledgeData,
  IndexStatusTypes,
  IUpdateKnowledgeData,
  IFilterKnowledgeParams,
  IKnowledgePage,
  IKnowledgeQueryReference,
  IKnowledgeQueryResult,
  IKnowledgeContextResult,
  IKnowledgePassage,
  IRetrieveContextOptions,
  IGetGraphLabelsParams,
  IGraphLabelsResult,
  QueryModeTypes,
  IGetGraphParams,
  IGraphData,
  IKnowledgeOverview,
} from './knowledge.types';
import { SourceService } from '../../source/domain/source.service';
import { ISourceCounts, ISourceData } from '../../source/domain/source.types';
import { staleIndexAfterMs } from '../../source/domain/indexBudget';
import {
  assertMayForceDelete,
  DELETION_WAIT_MS,
  IDeleteKnowledgeOptions,
  IDeleteKnowledgeOutcome,
  INDEX_RUN_DID_NOT_STOP,
  indexDeleteUnconfirmed,
  settledWithin,
} from '../../source/domain/indexDeletion';
import { deriveIndexStatus } from './knowledge.status';
import { MAX_FACTS, MAX_FACT_CHARS } from './knowledgeContext';
import { summarizeFailures } from './failureSummary';
import { selectDocumentsByName } from './documentInventory';
import { scanDocumentLines, scanDocumentPhrases } from './documentScan';

/**
 * Bytes of one document a scan reads at most (CLEAN-203): the largest
 * owner's manual on the reference base is 1.1 MB; a scan past that is a
 * workbook or a binary that should not have been scanned.
 */
const SCAN_MAX_BYTES = 4_000_000;

/** A document whose stored body is lines of text, not a container format. */
function isTextLike(source: ISourceData): boolean {
  if (source.type === 'text') return true;
  if (source.type !== 'file') return false;
  if (source.mimeType && source.mimeType.startsWith('text/')) return true;
  return /\.(csv|md|txt|markdown|json)$/i.test(source.name);
}

/** The stream as UTF-8, cut at `max` bytes. */
async function readAll(
  body: NodeJS.ReadableStream,
  max: number,
): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(buf);
    size += buf.length;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).toString('utf8').slice(0, max);
}
import { IInstanceGateway } from '../../instance/domain/instance.gateway';
import { IKnowledgeConfigGateway } from '../../config/domain/knowledgeConfig.gateway';
import { captureBackgroundError } from '#/setup/sentry';

const LABELS_DEFAULT_LIMIT = 50;
const LABELS_MAX_LIMIT = 200;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const NO_SOURCES: ISourceCounts = {
  total: 0,
  indexed: 0,
  failed: 0,
  retrying: 0,
  processing: 0,
};

/**
 * The retrieval service's canned response when retrieval found no context at
 * all — the one case it does not generate. Detecting it lets the product say
 * "no relevant content" instead of surfacing an apology-shaped answer.
 */
export function isNoRelevantContentAnswer(answer: string): boolean {
  const trimmed = answer.trim();
  return (
    trimmed.includes('[no-context]') ||
    trimmed.startsWith("Sorry, I'm not able to provide an answer")
  );
}

/**
 * The retrieval model declining in its own words rather than with the canned
 * answer above: "I do not have sufficient information in the provided
 * context…" and its relatives. The agent path no longer receives generated
 * text, so these reach only the console, which marks them as what they are
 * instead of showing them as the base's answer (CLEAN-184). The list grows
 * from sentences actually seen — each line names where — not from guesses.
 */
const PARTIAL_REFUSAL_MARKERS: readonly RegExp[] = [
  // production, Marlo3 AFS 2026-10 and DX-30 2026-10-28
  /do(?:es)? not have (?:sufficient|enough|complete) information/i,
  // production, 2025 DX-30, 2026-10-28
  /(?:do not|don['’]t) have access to/i,
  // the ticket's root-cause note
  /not able to provide a complete/i,
  /does not (?:provide|contain) (?:a complete|enough information)/i,
  /insufficient information in the provided/i,
  // LightRAG's own literal when its model returns nothing (1.4.16, 1.5.6)
  /No relevant context found for the query/i,
];

export function isPartialRefusal(answer: string): boolean {
  return PARTIAL_REFUSAL_MARKERS.some((marker) => marker.test(answer));
}

export const KNOWLEDGE_SHARED_POOL_GRAPH_CODE = 'KNOWLEDGE_SHARED_POOL_GRAPH';

/**
 * References resolve to Source rows through file_source: new ingests carry
 * the source id, older content carries the name (text) or the URL. An
 * unresolvable reference keeps sourceId null — visible, not dropped.
 */
export function resolveReference(
  ref: { referenceId: string; filePath: string },
  sources: ISourceData[],
): IKnowledgeQueryReference {
  const match =
    sources.find((s) => s.id === ref.filePath) ??
    sources.find((s) => s.name === ref.filePath) ??
    sources.find((s) => s.url !== null && s.url === ref.filePath);
  return {
    referenceId: ref.referenceId,
    filePath: ref.filePath,
    sourceId: match?.id ?? null,
    sourceName: match?.name ?? null,
  };
}

/**
 * Second pass for references `resolveReference` left unresolved: the file
 * path the retrieval service reports is the name of the row that first
 * uploaded the content; when that row failed and a later row adopted the
 * same document, only the document id ties them together.
 */
export function resolveAdoptedReferences(
  references: IKnowledgeQueryReference[],
  sources: ISourceData[],
  documents: ReadonlyArray<{ id: string; filePath: string | null }>,
): IKnowledgeQueryReference[] {
  const docIdByPath = new Map<string, string>();
  for (const doc of documents) {
    if (doc.filePath !== null) docIdByPath.set(doc.filePath, doc.id);
  }
  return references.map((ref) => {
    if (ref.sourceId !== null) return ref;
    const docId = docIdByPath.get(ref.filePath);
    const match = docId
      ? sources.find((s) => s.lightragDocId === docId)
      : undefined;
    return match ? { ...ref, sourceId: match.id, sourceName: match.name } : ref;
  });
}

@Injectable()
export class KnowledgeService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(KnowledgeService.name);
  private readonly inflightIndexing = new Map<string, Promise<void>>();
  /** How a deletion tells the run of its base to stop (RANCH-79). */
  private readonly indexStops = new Map<string, AbortController>();
  /** Bases a deletion is working on right now: not to be indexed meanwhile. */
  private readonly deleting = new Set<string>();

  constructor(
    private readonly gateway: IKnowledgeGateway,
    private readonly sources: SourceService,
    private readonly instances: IInstanceGateway,
    private readonly knowledgeConfig: IKnowledgeConfigGateway,
  ) {}

  onApplicationBootstrap(): void {
    void this.reconcileInstances();
  }

  /**
   * An index run lives in this process and nowhere else, so a deploy or a
   * crash takes it with it while the row keeps saying `indexing`. Nothing ever
   * cleared that, and since the admin disables the Index button on `indexing`,
   * the base became unindexable until someone called the API by hand.
   *
   * Whatever this process finds in `indexing` at startup therefore belongs to
   * a run that no longer exists: release it. LightRAG keeps working on
   * whatever was already handed to it, and the sources keep their resume
   * handles, so the next run continues rather than starting over.
   */
  async onModuleInit(): Promise<void> {
    let released = 0;
    try {
      const records = await this.gateway.findAll();
      for (const record of records) {
        if (record.indexStatus !== 'indexing') continue;
        await this.gateway.updateIndexState(record.id, {
          indexStatus: record.indexedAt ? 'ready' : 'idle',
        });
        released += 1;
      }
    } catch (err) {
      // Never block API startup over this: a stuck badge is survivable, a
      // boot loop is not.
      this.logger.warn(
        `could not release abandoned index runs: ${errorMessage(err)}`,
      );
      return;
    }
    if (released > 0) {
      this.logger.warn(
        `released ${released} knowledge base(s) left in 'indexing' by a previous process`,
      );
    }
  }

  async list(): Promise<IKnowledgeData[]> {
    const records = await this.gateway.findAll();
    return this.withCounts(records);
  }

  async listPage(params: IFilterKnowledgeParams): Promise<IKnowledgePage> {
    const page = await this.gateway.findPage(params);
    // The gateway cannot know this: a run is a task in this process.
    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        indexRunAlive: this.inflightIndexing.has(item.id),
      })),
    };
  }

  async get(id: string): Promise<IKnowledgeData> {
    const k = await this.gateway.findById(id);
    if (!k) throw new NotFoundException(`Knowledge ${id} not found`);
    const [withCounts] = await this.withCounts([k]);
    return withCounts;
  }

  /** The read the console sees: indexStatus derived from the sources. */
  async getWithDerivedStatus(id: string): Promise<IKnowledgeData> {
    const k = await this.get(id);
    const sources = await this.sources.findByKnowledge(id);
    return {
      ...k,
      indexStatus: deriveIndexStatus(sources.map((s) => s.indexState)),
    };
  }

  async create(data: ICreateKnowledgeData): Promise<IKnowledgeData> {
    const isolation = await this.knowledgeConfig.isInstanceIsolationEnabled();
    if (isolation) await this.instances.ensureCapacityForNew();
    // Born isolated, a base has nothing to migrate: its content only ever
    // lands in its own area. Without isolation it lives on the shared pool
    // like every other base, and must say so — the router sends a 'done' base
    // to its own instance and nowhere else, so marking one that has no
    // instance left every source failing with "Retrieval is not available".
    const created = await this.gateway.create(
      data,
      isolation ? 'done' : 'notStarted',
    );
    // Provisioning an instance without isolation would start paying for a
    // transition nobody asked for.
    if (isolation) await this.provisionInstance(created);
    return this.get(created.id);
  }

  async update(
    id: string,
    data: IUpdateKnowledgeData,
  ): Promise<IKnowledgeData> {
    await this.requireRecord(id);
    const updated = await this.gateway.update(id, data);
    const [withCounts] = await this.withCounts([updated]);
    return withCounts;
  }

  /** Existence check without the counts round trip that get() adds. */
  private async requireRecord(id: string): Promise<IKnowledgeRecord> {
    const k = await this.gateway.findById(id);
    if (!k) throw new NotFoundException(`Knowledge ${id} not found`);
    return k;
  }

  /**
   * Source progress is owned by the source slice; ask it once for the whole
   * batch so listing N knowledges costs one round of counts, not N.
   */
  async getOverview(id: string): Promise<IKnowledgeOverview> {
    const k = await this.gateway.findById(id);
    if (!k) throw new NotFoundException(`Knowledge ${id} not found`);
    const [counts, breakdown] = await Promise.all([
      this.sources.countByKnowledgeIds([id]),
      this.sources.breakdown(id),
    ]);
    const c = counts.get(id) ?? NO_SOURCES;
    return {
      sourceCount: c.total,
      indexedCount: c.indexed,
      failedCount: c.failed,
      retryingCount: c.retrying,
      processingCount: c.processing,
      byType: breakdown.byType,
      totalSizeBytes: breakdown.totalSizeBytes,
    };
  }

  private async withCounts(
    records: IKnowledgeRecord[],
  ): Promise<IKnowledgeData[]> {
    if (records.length === 0) return [];
    const counts = await this.sources.countByKnowledgeIds(
      records.map((r) => r.id),
    );
    return records.map((r) =>
      this.attachCounts(r, counts.get(r.id) ?? NO_SOURCES),
    );
  }

  private attachCounts(
    record: IKnowledgeRecord,
    counts: ISourceCounts,
  ): IKnowledgeData {
    return {
      ...record,
      sourceCount: counts.total,
      indexedCount: counts.indexed,
      failedCount: counts.failed,
      retryingCount: counts.retrying,
      processingCount: counts.processing,
      // Purely "does a task exist here". Not gated on the row's status: the
      // status the API reports is derived from the sources, and one source
      // stuck in `processing` makes a base read `indexing` with no run behind
      // it - the exact case this field exists to expose.
      indexRunAlive: this.inflightIndexing.has(record.id),
    };
  }

  /**
   * The index first, and the base only when the index confirmed for every
   * source (RANCH-79). A failed removal used to be a log line, after which
   * the instance was stopped and the row deleted: the documents stayed in
   * the index's database with nothing left to delete them by.
   *
   * Now the base, its instance and its files stay until the index holds
   * nothing of it, and the refusal says why. Deleting a large base is
   * therefore two steps when the index takes its time: the first request
   * starts the removal and reports it unfinished, a later one finds nothing
   * left and removes the base. `force` is the Owner's way out for an index
   * that will never answer again; the outcome and the log say that the index
   * was not cleaned.
   *
   * Nothing goes into the index meanwhile. The base's sources are held for
   * the length of the deletion, and an index run that is going is told to
   * stop and waited for, up to `DELETION_WAIT_MS` (the reason for the figure
   * is where it is defined). A run that is still inside an upload after that
   * refuses the deletion with the same sentence as an index that did not
   * confirm: the run kept uploading under a base that was being removed, and
   * what it sent afterwards stayed in the index under no row.
   */
  async delete(
    id: string,
    options: IDeleteKnowledgeOptions = {},
  ): Promise<IDeleteKnowledgeOutcome> {
    assertMayForceDelete(options);
    const record = await this.requireRecord(id);
    const release = this.sources.holdBaseForRemoval(id);
    this.deleting.add(id);
    try {
      return await this.deleteHeld(record, options);
    } finally {
      this.deleting.delete(id);
      release();
    }
  }

  /** True when no index run of the base is going any more. */
  private async stopIndexRun(knowledgeId: string): Promise<boolean> {
    const run = this.inflightIndexing.get(knowledgeId);
    if (!run) return true;
    this.indexStops.get(knowledgeId)?.abort();
    return settledWithin(run, DELETION_WAIT_MS);
  }

  private async deleteHeld(
    record: IKnowledgeRecord,
    options: IDeleteKnowledgeOptions,
  ): Promise<IDeleteKnowledgeOutcome> {
    const id = record.id;
    if (!(await this.stopIndexRun(id))) {
      if (options.force !== true) {
        throw indexDeleteUnconfirmed(
          `The knowledge base «${record.name}»`,
          INDEX_RUN_DID_NOT_STOP,
        );
      }
      this.logger.warn(
        `Knowledge ${id} («${record.name}») is being deleted by the Owner while ${INDEX_RUN_DID_NOT_STOP}: what that run still sends may stay in the index.`,
      );
    }
    const sources = await this.sources.findByKnowledge(id);
    // Order matters: the area's content is removed while the instance can
    // still serve the delete calls, then the instance goes.
    const removed = await this.sources.removeAllByKnowledge(id);
    if (!removed.confirmed) {
      if (options.force !== true) {
        throw indexDeleteUnconfirmed(
          `The knowledge base «${record.name}»`,
          removed.reason,
        );
      }
      this.logger.warn(
        `Knowledge ${id} («${record.name}», ${sources.length} source(s)) deleted by the Owner without the index's confirmation: ${removed.reason ?? 'no reason given'}. What the index still holds of it stays there.`,
      );
    }
    // Even with isolation switched back off, an instance provisioned while it
    // was on must not be leaked — the record remembers one existed.
    if (
      record.instanceState !== 'absent' ||
      (await this.knowledgeConfig.isInstanceIsolationEnabled())
    ) {
      try {
        await this.instances.terminate(id);
      } catch (err) {
        this.logger.warn(`terminate(${id}) failed: ${errorMessage(err)}`);
      }
    }
    await this.gateway.delete(id);
    // After the rows: a file that could not be removed is a log line, a row
    // pointing at a removed file is a broken source.
    await this.sources.deleteStoredFilesOf(sources);
    return { indexConfirmed: removed.confirmed, reason: removed.reason };
  }

  /**
   * Bring a base's instance up and record what happened. Reused by create,
   * start-up reconciliation and the migration — provision itself is
   * idempotent, so none of them can double-provision.
   */
  async provisionInstance(k: IKnowledgeRecord): Promise<void> {
    try {
      const status = await this.instances.provision({
        knowledgeId: k.id,
        knowledgeName: k.name,
        workspace: k.workspace,
      });
      await this.gateway.updateInstanceState(k.id, {
        instanceState: status.state,
        instanceError: status.error,
        instanceEndpoint: status.endpoint,
      });
    } catch (err) {
      const message = errorMessage(err);
      this.logger.error(`provision failed for ${k.id}: ${message}`);
      captureBackgroundError(err, 'reins.provision');
      await this.gateway.updateInstanceState(k.id, {
        instanceState: 'failed',
        instanceError: message,
        instanceEndpoint: null,
      });
    }
  }

  /**
   * API restart: provision what is missing, refresh what is running, and
   * REPORT orphans — an instance with no matching base is evidence of a
   * failed deletion, and deleting it would destroy the evidence along with
   * the content.
   */
  async reconcileInstances(): Promise<void> {
    try {
      if (!(await this.knowledgeConfig.isEnabled())) return;
      if (!(await this.knowledgeConfig.isInstanceIsolationEnabled())) {
        await this.releaseStrandedBases();
        return;
      }
      const [bases, running] = await Promise.all([
        this.gateway.findAll(),
        this.instances.list(),
      ]);
      const byId = new Map(running.map((s) => [s.knowledgeId, s]));
      for (const k of bases) {
        const status = byId.get(k.id);
        byId.delete(k.id);
        if (!status || status.state === 'absent' || status.state === 'failed') {
          await this.provisionInstance(k);
        } else {
          await this.gateway.updateInstanceState(k.id, {
            instanceState: status.state,
            instanceError: status.error,
            instanceEndpoint: status.endpoint,
          });
        }
      }
      for (const orphan of byId.values()) {
        this.logger.warn(
          `Orphaned retrieval instance for missing base ${orphan.knowledgeId} ` +
            `(state=${orphan.state}) — left running for inspection, remove manually`,
        );
      }
    } catch (err) {
      this.logger.warn(`instance reconciliation failed: ${errorMessage(err)}`);
    }
  }

  /**
   * A base marked 'done' with no instance, on an installation that provisions
   * none, can neither be written nor read: it was created while every new base
   * was born 'done' whether or not isolation was on. Such a base never took a
   * document, so returning it to the shared pool moves nothing.
   *
   * Anything else is left exactly as it is. A base whose instance exists holds
   * content the shared pool does not. A base in the same state that already
   * has documents indexed got them somewhere this code cannot see; pointing it
   * at the shared pool on a guess would have the next index run pay to ingest
   * every one of them again, so it is reported and a person decides.
   */
  private async releaseStrandedBases(): Promise<void> {
    const bases = await this.gateway.findAll();
    const stranded = bases.filter(
      (k) => k.migrationState === 'done' && k.instanceState === 'absent',
    );
    if (stranded.length === 0) return;
    const counts = await this.sources.countByKnowledgeIds(
      stranded.map((k) => k.id),
    );
    for (const k of stranded) {
      const held = counts.get(k.id) ?? NO_SOURCES;
      if (held.indexed > 0 || held.processing > 0) {
        this.logger.warn(
          `Knowledge ${k.id} is marked migrated with no retrieval instance but holds ${held.indexed} indexed source(s) - left as is, needs a person`,
        );
        continue;
      }
      await this.gateway.updateMigrationState(k.id, 'notStarted');
      this.logger.warn(
        `Knowledge ${k.id} was marked migrated with no retrieval instance - returned to the shared pool`,
      );
    }
  }

  async startIndex(knowledgeId: string): Promise<void> {
    const k = await this.requireRecord(knowledgeId);
    // A run started now would find every source held and report a clean
    // run over nothing.
    if (this.deleting.has(knowledgeId)) {
      throw new ConflictException(
        `Knowledge ${knowledgeId} is being deleted. If the deletion is refused, index it again then.`,
      );
    }

    if (k.indexStatus === 'indexing') {
      // The process is the authority on whether a run exists: it holds the
      // task. A row that says `indexing` with no task behind it is a run that
      // was rejected, threw before it could write, or is being asked about by
      // a process that never started it. Judging that by age alone kept a
      // 651-source base locked for the four-hour budget cap over a run that
      // had been dead for all of it, with the admin's button greyed out the
      // whole time.
      if (!this.inflightIndexing.has(knowledgeId)) {
        this.logger.warn(
          `Knowledge ${knowledgeId} is marked indexing but no run exists in this process - restarting`,
        );
      } else if (k.indexStartedAt) {
        const ageMs = Date.now() - k.indexStartedAt.getTime();
        // A live run can still be stuck. The cut-off is scaled to how much
        // text the base holds, not how many rows: a single 1 MB manual
        // outlasts a hundred order forms, and offering a restart while the
        // first run is still legitimately waiting would set two runs fighting
        // over the same sources.
        const sources = await this.sources.findByKnowledge(knowledgeId);
        const staleAfterMs = staleIndexAfterMs(sources);
        if (ageMs < staleAfterMs) {
          const ageMin = Math.round(ageMs / 60_000);
          const leftMin = Math.max(
            1,
            Math.ceil((staleAfterMs - ageMs) / 60_000),
          );
          throw new ConflictException(
            `Knowledge ${knowledgeId} is already being indexed (started ${ageMin} min ago). It can be restarted in ${leftMin} min if it has not finished by then.`,
          );
        }
        this.logger.warn(
          `Knowledge ${knowledgeId} has a run older than its budget (${Math.round(ageMs / 60_000)} min) - restarting over it`,
        );
      }
    }

    await this.gateway.updateIndexState(knowledgeId, {
      indexStatus: 'indexing',
      indexStartedAt: new Date(),
      indexError: null,
    });

    const stop = new AbortController();
    const task = this.runIndex(knowledgeId, stop.signal);
    this.inflightIndexing.set(knowledgeId, task);
    this.indexStops.set(knowledgeId, stop);
    void task.finally(() => {
      if (this.inflightIndexing.get(knowledgeId) === task) {
        this.inflightIndexing.delete(knowledgeId);
        this.indexStops.delete(knowledgeId);
      }
    });
  }

  async waitForIndex(knowledgeId: string): Promise<void> {
    const task = this.inflightIndexing.get(knowledgeId);
    if (task) await task;
  }

  async query(
    knowledgeId: string,
    query: string,
    mode?: QueryModeTypes,
    topK?: number,
  ): Promise<IKnowledgeQueryResult> {
    const k = await this.get(knowledgeId);
    this.requireReadable(k);
    const complete = k.migrationState === 'done';

    // An empty base does not get to generate an answer from no context —
    // and the retrieval service is not even asked (FR-003). Only once the
    // base is isolated, though: pre-migration bases share one index, and
    // their rows can lag behind what that index actually holds (a stamp
    // lost to an interrupted run). Vetoing on the rows there would silence
    // content LightRAG still answers with, so until 'done' the query goes
    // through exactly as it did before isolation shipped.
    const sources = await this.sources.findByKnowledge(knowledgeId);
    const hasIndexed = sources.some((s) => s.indexState === 'indexed');
    if (complete && !hasIndexed) {
      return {
        answer: null,
        reason: 'no_relevant_content',
        knowledgeId,
        complete,
        references: [],
      };
    }

    const raw = await this.gateway.searchKnowledge(
      knowledgeId,
      query,
      mode,
      topK,
    );
    if (isNoRelevantContentAnswer(raw.answer)) {
      return {
        answer: null,
        reason: 'no_relevant_content',
        knowledgeId,
        complete,
        references: [],
      };
    }
    if (isPartialRefusal(raw.answer)) {
      return {
        answer: null,
        reason: 'partial_refusal',
        knowledgeId,
        complete,
        references: [],
      };
    }
    let references = raw.references.map((r) => resolveReference(r, sources));
    if (references.some((r) => r.sourceId === null)) {
      // A document the retrieval service keeps under the name of a row that
      // is gone — re-uploaded content is deduplicated and adopted by the new
      // row, which only knows the document's id. The listing maps the name
      // back to the id, and the id to the row (CLEAN-138).
      try {
        references = resolveAdoptedReferences(
          references,
          sources,
          await this.gateway.listDocuments(knowledgeId),
        );
      } catch (err) {
        this.logger.warn(
          `listDocuments(${knowledgeId}) for reference resolution failed: ${errorMessage(err)}`,
        );
      }
    }
    // A base on the shared pool (RANCH-79): the answer was written from
    // whatever the pool matched, of any base on it, and a written sentence
    // cannot be filtered afterwards. It is shown only when every document
    // it names is this base's own; one that names another base's document,
    // one no row answers for, or none at all, is not.
    if (
      !complete &&
      (references.length === 0 || references.some((r) => r.sourceId === null))
    ) {
      return {
        answer: null,
        reason: 'shared_pool',
        knowledgeId,
        complete,
        references: [],
      };
    }
    return {
      answer: raw.answer,
      knowledgeId,
      complete,
      references,
    };
  }

  /**
   * The agent's lookup (CLEAN-184): what the retrieval service *found*,
   * each chunk bound to its Source row, never a sentence its model wrote.
   * Keeps every guard `query` has — readability, the empty-isolated-base
   * veto, the `complete` flag, reference resolution — and applies the
   * resolution per chunk. The console keeps `query`, which wants an answer.
   */
  async retrieveContext(
    knowledgeId: string,
    query: string,
    opts: IRetrieveContextOptions = {},
  ): Promise<IKnowledgeContextResult> {
    const k = await this.get(knowledgeId);
    this.requireReadable(k);
    const complete = k.migrationState === 'done';
    const nothing = (): IKnowledgeContextResult => ({
      knowledgeId,
      complete,
      reason: 'no_relevant_content',
      passages: [],
      facts: [],
      references: [],
      via: null,
    });

    // Same veto as query(): an isolated base with nothing indexed is not
    // asked, and the shared pool is left to answer for pre-migration bases.
    const sources = await this.sources.findByKnowledge(knowledgeId);
    const hasIndexed = sources.some((s) => s.indexState === 'indexed');
    if (complete && !hasIndexed) return nothing();

    // A document filter (CLEAN-203): the agent names the document that owns
    // the fact — the "Equipment & Features" sheet of a spec deck — and the
    // retrieval runs over that document alone, so a grid row no longer has
    // to out-rank every other deck in the base. Names match the way
    // list_knowledge_documents matches them, so the name the agent just
    // listed is the name it passes back. Nothing matching is said so,
    // rather than silently widening to the whole base.
    // Each name picks its documents the way list_knowledge_documents does,
    // with the year rule of selectDocumentsByName (CLEAN-206).
    const only = opts.documents?.length
      ? [
          ...new Set(
            opts.documents.flatMap((d) =>
              selectDocumentsByName(
                sources.filter((s) => s.lightragDocId),
                d,
                (s) => s.name,
              ),
            ),
          ),
        ]
      : null;
    if (only && only.length === 0) {
      return { ...nothing(), reason: 'document_not_found' };
    }
    const docIds = only
      ? only.map((s) => s.lightragDocId as string)
      : undefined;

    const raw = await this.gateway.retrieveKnowledgeContext(
      knowledgeId,
      query,
      undefined,
      docIds,
    );

    // The same chunk can come back through two search modes; it travels once.
    const seenText = new Set<string>();
    const chunks = raw.chunks.filter((c) =>
      seenText.has(c.text) ? false : (seenText.add(c.text), true),
    );

    // One reference per distinct document, resolved the way query() resolves
    // them: by source id, name or url, then through the document listing
    // for a row that adopted a renamed document (CLEAN-138).
    const paths = [...new Set(chunks.map((c) => c.filePath))];
    let references = paths.map((filePath, i) =>
      resolveReference({ referenceId: String(i + 1), filePath }, sources),
    );
    if (references.some((r) => r.sourceId === null)) {
      try {
        references = resolveAdoptedReferences(
          references,
          sources,
          await this.gateway.listDocuments(knowledgeId),
        );
      } catch (err) {
        this.logger.warn(
          `listDocuments(${knowledgeId}) for passage resolution failed: ${errorMessage(err)}`,
        );
      }
    }
    const byPath = new Map(references.map((r) => [r.filePath, r]));

    const everyChunk = chunks.map((c) => {
      const ref = byPath.get(c.filePath);
      return {
        text: c.text,
        filePath: c.filePath,
        sourceId: ref?.sourceId ?? null,
        sourceName: ref?.sourceName ?? null,
      };
    });
    // A base on the shared pool (RANCH-79): the pool was asked with no base
    // named, and answered with passages of every base on it. Only the ones a
    // Source row of THIS base answers for are this base's; the rest are
    // another base's, or nobody's, and are dropped. A passage of this base
    // always resolves, by its row's id, name or address, so nothing of the
    // base that was asked is hidden. A base on its own instance is left as
    // it was: what its instance holds is its own, resolved or not.
    const resolved = complete
      ? everyChunk
      : everyChunk.filter((p) => p.sourceId !== null);
    if (!complete) references = references.filter((r) => r.sourceId !== null);
    // Belt and braces for the filter: a retrieval service that ignored
    // `ids` must not pass another document's rows off as the named one's.
    const onlyIds = only ? new Set(only.map((s) => s.id)) : null;
    let passages = onlyIds
      ? resolved.filter((p) => p.sourceId !== null && onlyIds.has(p.sourceId))
      : resolved;
    if (onlyIds) {
      references = references.filter(
        (r) => r.sourceId !== null && onlyIds.has(r.sourceId),
      );
    }
    const documents = only ? { documents: only.map((s) => s.name) } : {};
    let via: IKnowledgeContextResult['via'] = raw.via;

    // A filtered call the retrieval service answered empty (CLEAN-203): on
    // the Client-1 base "power liftgate" against a 16 KB equipment sheet falls
    // under the similarity threshold while the row is right there. The
    // document is named, so its own text is read and the lines carrying the
    // query's words are the passages — what a person does with the sheet
    // open. Text-like documents only; a PDF or a workbook has no lines to
    // scan, and stays empty.
    const retrieved = passages.length > 0;
    const scan = only ? await this.scanDocuments(only, query) : null;
    if (scan && !retrieved && scan.words.length > 0) {
      passages = scan.words;
      via = 'document_scan';
      this.logger.log(
        `retrieveContext knowledge=${knowledgeId}: LightRAG returned nothing for the named document(s); ${scan.words.length} line(s) read from their text instead`,
      );
    }
    // A phrase of the question the named document carries word for word
    // leads the passages whatever similarity ranked (CLEAN-211): against the
    // DX-70 PHEV owner's manual "… unresponsive driver" came back as Driver
    // Attention Alert paragraphs and never the "Unresponsive Driver Support"
    // section, and the agent told the person the term does not exist.
    if (scan && scan.phrases.length > 0) {
      const lead = new Set(scan.phrases.map((p) => p.text));
      passages = [
        ...scan.phrases,
        ...passages.filter((p) => !lead.has(p.text)),
      ];
      if (!retrieved) via = 'document_scan';
      this.logger.log(
        `retrieveContext knowledge=${knowledgeId}: ${scan.phrases.length} line(s) of the named document(s) carry a phrase of the query and lead the passages`,
      );
    }
    // Every named document that now has passages is referenced, whether the
    // retrieval service or its own text supplied them.
    if (only) {
      for (const s of only) {
        if (
          passages.some((p) => p.sourceId === s.id) &&
          !references.some((r) => r.sourceId === s.id)
        ) {
          references.push({
            referenceId: String(references.length + 1),
            filePath: s.name,
            sourceId: s.id,
            sourceName: s.name,
          });
        }
      }
    }
    // A relation carries no document it could be checked against, so the
    // shared pool's are any base's: none is passed on (RANCH-79).
    const relations = complete ? raw.relations : [];
    const facts = relations.slice(0, MAX_FACTS).map((r) => {
      const line = `${r.source} — ${r.target}: ${r.description}`.trim();
      return line.length > MAX_FACT_CHARS
        ? `${line.slice(0, MAX_FACT_CHARS - 1)}…`
        : line;
    });
    if (passages.length === 0 && facts.length === 0) {
      return { ...nothing(), via, ...documents };
    }
    return {
      knowledgeId,
      complete,
      passages,
      facts,
      references,
      via,
      ...documents,
    };
  }

  async getGraphLabels(
    knowledgeId: string,
    params: IGetGraphLabelsParams = {},
  ): Promise<IGraphLabelsResult> {
    const k = await this.get(knowledgeId);
    this.requireReadable(k);
    this.requireOwnGraph(k);
    const all = await this.gateway.getGraphLabels(knowledgeId);
    const search = params.search?.trim().toLowerCase();
    const matched = search
      ? all.filter((label) => label.toLowerCase().includes(search))
      : all;
    const limit = Math.min(
      Math.max(params.limit ?? LABELS_DEFAULT_LIMIT, 1),
      LABELS_MAX_LIMIT,
    );
    return {
      labels: matched.slice(0, limit),
      total: matched.length,
      truncated: matched.length > limit,
    };
  }

  async getGraph(
    knowledgeId: string,
    params: IGetGraphParams,
  ): Promise<IGraphData> {
    const k = await this.get(knowledgeId);
    this.requireReadable(k);
    this.requireOwnGraph(k);
    return this.gateway.getGraph(knowledgeId, params);
  }

  /**
   * The graph of a base on the shared pool is the graph of every base on
   * it, and an entity or a relation names no document it could be filtered
   * by. So it is not read at all until the base has its own index
   * (RANCH-79).
   */
  private requireOwnGraph(k: IKnowledgeData): void {
    if (k.migrationState === 'done') return;
    throw new ConflictException({
      statusCode: 409,
      error: 'Conflict',
      code: KNOWLEDGE_SHARED_POOL_GRAPH_CODE,
      message:
        `The knowledge base ${k.name} still shares its search index with other ` +
        'knowledge bases, so its graph cannot be told apart from theirs and is ' +
        'not shown. It is shown once the base has moved to its own index; ' +
        'its documents and searches are not affected.',
    });
  }

  /**
   * The lines of the named documents that carry the query's words
   * (CLEAN-203), read from the stored files. Only text-like documents are
   * read: a `.csv`, `.md`, `.txt` or a text source has lines; a PDF or a
   * workbook does not and is skipped. One document that cannot be read is
   * logged and skipped, never a failure of the whole lookup.
   */
  private async scanDocuments(
    sources: ISourceData[],
    query: string,
  ): Promise<{ words: IKnowledgePassage[]; phrases: IKnowledgePassage[] }> {
    const words: IKnowledgePassage[] = [];
    const phrases: IKnowledgePassage[] = [];
    for (const source of sources) {
      if (!isTextLike(source)) continue;
      let text: string;
      try {
        text = await readAll(
          (await this.sources.readContent(source.knowledgeId, source.id)).body,
          SCAN_MAX_BYTES,
        );
      } catch (err) {
        this.logger.warn(
          `retrieveContext: could not read ${source.name} for a document scan: ${errorMessage(err)}`,
        );
        continue;
      }
      const passage = (t: string): IKnowledgePassage => ({
        text: t,
        filePath: source.name,
        sourceId: source.id,
        sourceName: source.name,
      });
      for (const line of scanDocumentLines(text, query))
        words.push(passage(line.text));
      for (const line of scanDocumentPhrases(text, query))
        phrases.push(passage(line.text));
    }
    return { words, phrases };
  }

  /**
   * A migrated base answers only from its own instance; if that instance is
   * not ready, the failure is stated — never an empty result and never a
   * fallback to the shared pool (FR-003, spec edge case).
   */
  private requireReadable(k: IKnowledgeData): void {
    if (k.migrationState === 'done' && k.instanceState !== 'ready') {
      const detail = k.instanceError ? `: ${k.instanceError}` : '';
      throw new ServiceUnavailableException(
        `Knowledge base "${k.name}" cannot answer right now — its retrieval instance is ${k.instanceState}${detail}`,
      );
    }
  }

  /**
   * What a run that was stopped for a deletion leaves on the base. Only
   * seen when the deletion was then refused and the base stayed: without it
   * the base would say `indexing` over a run that no longer exists.
   */
  private async recordStoppedRun(
    knowledgeId: string,
    anythingSearchable: boolean,
  ): Promise<void> {
    if ((await this.gateway.findById(knowledgeId)) === null) return;
    await this.gateway.updateIndexState(knowledgeId, {
      indexStatus: anythingSearchable ? 'ready' : 'idle',
      indexError:
        'Indexing was stopped because a deletion of this knowledge base was requested. If the base is kept, run Index again.',
    });
  }

  private async runIndex(
    knowledgeId: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const sources = await this.sources.findByKnowledge(knowledgeId);
      // Every source goes through the gateway on every run, including ones
      // already marked indexed: the gateway re-checks them against LightRAG
      // and re-ingests anything the pipeline never actually processed. That is
      // what makes the Index button a real retry instead of a no-op.
      const outcomes = await this.sources.indexSources(sources, signal);
      if (signal.aborted) {
        await this.recordStoppedRun(
          knowledgeId,
          sources.some((s) => s.indexed) || outcomes.some((o) => o.indexed),
        );
        return;
      }

      const failures = outcomes.filter((o) => o.status === 'failed');
      const stillProcessing = outcomes.filter((o) => o.status === 'pending');
      for (const failure of failures) {
        this.logger.warn(
          `indexing failed for ${failure.sourceId} (${failure.name}): ${failure.error ?? 'unknown error'}`,
        );
      }
      if (stillProcessing.length > 0) {
        this.logger.log(
          `${stillProcessing.length} source(s) still in LightRAG's pipeline; the next run will confirm them`,
        );
      }

      // Only genuine failures go into indexError. Documents the run stopped
      // waiting for are not errors: LightRAG is still working on them, they
      // show as `pending` on their own rows, and painting the whole base red
      // over them is what made every large re-index look like an outage.
      const summary = summarizeFailures(failures);
      const indexedCount = outcomes.filter((o) => o.indexed).length;
      // 'ready' means LightRAG confirmed at least one document as processed,
      // or the base is empty (nothing to do is trivially ready). Accepting an
      // upload is not enough: that is what used to show `ready` on a base with
      // an empty graph that answered every query with no context. A run that
      // only has documents left in the pipeline is not a failed run either -
      // it failed nothing, so it does not get the failed badge.
      const nothingWorked = indexedCount === 0 && stillProcessing.length === 0;
      // By outcomes, not by sources: a source that was deleted under the run
      // has no outcome, and a run left with nothing to say failed nothing.
      const status: IndexStatusTypes =
        nothingWorked && outcomes.length > 0 ? 'failed' : 'ready';
      await this.gateway.updateIndexState(knowledgeId, {
        indexStatus: status,
        // Bump indexedAt only when something is actually searchable now.
        // Preserves the timestamp of the last successful run when the
        // current run failed everything but earlier runs had succeeded.
        indexedAt: indexedCount > 0 ? new Date() : undefined,
        indexError: summary,
      });
    } catch (err) {
      this.logger.error(
        `Indexing failed for knowledge ${knowledgeId}: ${errorMessage(err)}`,
      );
      captureBackgroundError(err, 'reins.indexing');
      // The base may have been deleted under the run. A write to a row that
      // is gone would be a rejection nobody is left to handle.
      try {
        if ((await this.gateway.findById(knowledgeId)) === null) return;
        await this.gateway.updateIndexState(knowledgeId, {
          indexStatus: 'failed',
          indexError: errorMessage(err),
        });
      } catch (writeErr) {
        this.logger.error(
          `Could not record the failed run on knowledge ${knowledgeId}: ${errorMessage(writeErr)}`,
        );
      }
    }
  }
}
