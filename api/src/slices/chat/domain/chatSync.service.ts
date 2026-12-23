import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { IFileGateway, TranscriptReaderService } from '#/agent/file/domain';
import { IAgentGateway } from '#/agent/agent/domain/agent.gateway';
import { IChatGateway } from './chat.gateway';
import {
  IChatReconcileInput,
  IChatSessionData,
  IChatSyncResult,
} from './chat.types';
import { captureBackgroundError } from '#/setup/sentry';
import { servingAgentId } from '#/setting/domain';

const SESSIONS_PREFIX = 'data/sessions/';
const PREVIEW_MAX = 200;
/**
 * How long a row may stand without its transcript file before the reconcile
 * removes it. The live path writes the row at once and the agent pushes the
 * file later, so the two are briefly out of step by design; a pod that is
 * down or cannot reach storage stretches that to hours. A day is beyond
 * either: a row whose last message is that old and has no file is not
 * waiting for one.
 */
const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Reconciles the Postgres chat index against the agent runtimes' JSONL session
 * files in S3 (the source of truth for message content). Runs on demand
 * (`POST /chats/sync`) and, if `CHAT_SYNC_INTERVAL_SEC` is set, on an interval.
 *
 * Ranch has no scheduler facility, so we use a plain `setInterval` in an
 * OnModuleInit service — the same pattern as agentStatus.service's driftTimer.
 */
@Injectable()
export class ChatSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatSyncService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly files: IFileGateway,
    private readonly reader: TranscriptReaderService,
    private readonly chats: IChatGateway,
    private readonly agents: IAgentGateway,
  ) {}

  onModuleInit(): void {
    const sec = Number(process.env.CHAT_SYNC_INTERVAL_SEC ?? 0);
    if (!Number.isFinite(sec) || sec <= 0) return;
    this.logger.log(`chat reconcile interval enabled: every ${sec}s`);
    this.timer = setInterval(() => {
      void this.syncAll().catch((err) => {
        this.logger.error(
          `scheduled reconcile failed: ${(err as Error).message}`,
        );
        captureBackgroundError(err, 'chat.sync');
      });
    }, sec * 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reconcile every agent (or just one). Guarded against overlapping runs. */
  async syncAll(
    agentId?: string,
    // The agents the caller reaches (CLEAN-231). An agent outside it is
    // neither walked nor counted, so the answer says nothing about agents
    // the caller cannot see. Absent for the service's own nightly run.
    reach?: { has(agentId: string): boolean },
  ): Promise<IChatSyncResult> {
    if (this.running) {
      this.logger.warn('reconcile already in progress — skipping');
      return {
        scannedAgents: 0,
        scannedFiles: 0,
        upserted: 0,
        skipped: 0,
        pruned: 0,
      };
    }
    this.running = true;
    const result: IChatSyncResult = {
      scannedAgents: 0,
      scannedFiles: 0,
      upserted: 0,
      skipped: 0,
      pruned: 0,
    };
    try {
      const agentIds = (
        agentId ? [agentId] : (await this.agents.findAll()).map((a) => a.id)
      ).filter((id) => !reach || reach.has(id));
      for (const id of agentIds) {
        result.scannedAgents++;
        await this.syncAgent(id, result);
      }
    } finally {
      this.running = false;
    }
    this.logger.log(
      `reconcile done: agents=${result.scannedAgents} files=${result.scannedFiles} ` +
        `upserted=${result.upserted} skipped=${result.skipped} pruned=${result.pruned}`,
    );
    return result;
  }

  /**
   * Reconcile only ONE end user's own bridle sessions (App "my history" —
   * `POST /me/chats/sync`).
   *
   * It is the caller's own conversations and nothing else (CLEAN-232). It
   * used to walk every agent on the ranch, whoever asked, and answer with how
   * many there are. Now the agents it looks at are the ones in which this
   * person already has a conversation in the index; with `agentId`, that one
   * agent and only if it is among them. In each, only the files named for
   * this person are counted, compared and read, and the counts in the answer
   * are about those alone. A conversation with an agent this person has never
   * been indexed on is picked up by realtime indexing or by the operators'
   * `POST /chats/sync`, not here.
   *
   * Not guarded by `running` (scoped + read-only), so it can run alongside
   * the interval reconcile.
   */
  async syncForExternalUser(
    externalUserId: string,
    agentId?: string,
    // The agents the person still reaches (CLEAN-231): a conversation with
    // an agent taken away from them is neither scanned nor counted.
    reach?: { has(agentId: string): boolean },
  ): Promise<IChatSyncResult> {
    const result: IChatSyncResult = {
      scannedAgents: 0,
      scannedFiles: 0,
      upserted: 0,
      skipped: 0,
      pruned: 0,
    };
    const own = { channel: 'bridle', externalUserId };
    const sessions = await this.chats.list({ ...own, perPage: 100_000 });
    const ownAgentIds = [
      ...new Set(sessions.items.map((s) => s.agentId)),
    ].filter((id) => !reach || reach.has(id));
    const agentIds = agentId
      ? ownAgentIds.filter((id) => id === agentId)
      : ownAgentIds;
    for (const id of agentIds) {
      result.scannedAgents++;
      await this.syncAgent(id, result, own);
    }
    this.logger.log(
      `user reconcile (${externalUserId}) done: agents=${result.scannedAgents} ` +
        `files=${result.scannedFiles} upserted=${result.upserted} skipped=${result.skipped}`,
    );
    return result;
  }

  // The walk names no agent, and neither does its timer: each agent is
  // reconciled with its own settings, the Ranch assistant with the ones the
  // Owner approved (RANCH-79).
  private syncAgent(
    agentId: string,
    result: IChatSyncResult,
    // One person's conversations only: other files are not counted, and no
    // other row of the index is read.
    own?: { channel: string; externalUserId: string },
  ): Promise<void> {
    return servingAgentId(agentId, () =>
      this.syncAgentFiles(agentId, result, own),
    );
  }

  private async syncAgentFiles(
    agentId: string,
    result: IChatSyncResult,
    own?: { channel: string; externalUserId: string },
  ): Promise<void> {
    let nodes;
    try {
      nodes = await this.files.list(agentId);
    } catch (err) {
      this.logger.warn(`list failed for ${agentId}: ${(err as Error).message}`);
      return;
    }

    const sessionFiles = nodes.filter(
      (n) => n.path.startsWith(SESSIONS_PREFIX) && n.path.endsWith('.jsonl'),
    );

    // One read of existing rows → size map, so we only re-read changed files.
    // Read even when the agent has no session file left: that is exactly
    // when its rows have nothing behind them (CLEAN-272).
    const existing = await this.chats.list({
      agentId,
      ...(own ?? { includeInternal: true }),
      perPage: 100_000,
    });
    const sizeByKey = new Map(
      existing.items.map((s) => [s.sessionKey, s.lastIndexedSize]),
    );

    await this.pruneOrphans(
      agentId,
      existing.items,
      new Set(sessionFiles.map((n) => n.path)),
      result,
    );

    for (const node of sessionFiles) {
      const meta = this.parseName(node.path);
      if (!meta) continue;
      if (
        own &&
        (meta.channel !== own.channel ||
          meta.externalUserId !== own.externalUserId)
      ) {
        continue;
      }
      result.scannedFiles++;

      if (sizeByKey.get(meta.sessionKey) === node.size) {
        result.skipped++;
        continue;
      }

      try {
        const input = await this.buildReconcileInput(
          agentId,
          node.path,
          node.size,
          meta,
        );
        await this.chats.reconcileUpsert(input);
        result.upserted++;
      } catch (err) {
        this.logger.warn(
          `reconcile ${agentId}/${node.path} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  /**
   * Remove the rows whose transcript file is gone (CLEAN-272). A row with no
   * file is a conversation nobody can read: both consoles list it, with its
   * old counts, and it opens empty. It happens when the file is deleted
   * behind the index's back — from the agent's Files, with the agent's
   * storage, or by a chat reset that predates the route removing the row
   * itself.
   *
   * A row is written by the live path before the agent has pushed the file,
   * so a young row without a file is not an orphan yet: only one whose last
   * message is older than the grace period goes. `rows` is whatever the
   * caller was allowed to read, so one person's reconcile prunes only that
   * person's rows.
   */
  private async pruneOrphans(
    agentId: string,
    rows: IChatSessionData[],
    sessionPaths: Set<string>,
    result: IChatSyncResult,
  ): Promise<void> {
    const before = Date.now() - ORPHAN_GRACE_MS;
    const orphans = rows.filter(
      (row) =>
        !sessionPaths.has(`${SESSIONS_PREFIX}${row.sessionKey}.jsonl`) &&
        row.lastMessageAt.getTime() < before,
    );
    if (!orphans.length) return;
    try {
      const removed = await this.chats.deleteSessions(orphans.map((o) => o.id));
      result.pruned += removed;
      this.logger.log(
        `pruned ${removed} chat row(s) of ${agentId} whose transcript file is gone`,
      );
    } catch (err) {
      this.logger.warn(
        `prune failed for ${agentId}: ${(err as Error).message}`,
      );
    }
  }

  private async buildReconcileInput(
    agentId: string,
    path: string,
    size: number,
    meta: {
      sessionKey: string;
      channel: string;
      externalUserId: string;
      archived: boolean;
    },
  ): Promise<IChatReconcileInput> {
    const messages = await this.reader.read(agentId, path, {
      types: ['user', 'assistant'],
      filterTransient: true,
    });
    const last = messages[messages.length - 1];
    // A scheduled job's prompt moves the conversation on and is nobody's
    // message: the live write counts it the same way (RANCH-105).
    const sent = messages.filter((m) => !m.scheduled);
    const userMessageCount = sent.reduce(
      (n, m) => (m.role === 'user' ? n + 1 : n),
      0,
    );
    return {
      agentId,
      ...meta,
      title: null,
      size,
      messageCount: sent.length,
      userMessageCount,
      lastMessageAt: last ? new Date(last.ts) : new Date(0),
      preview: last ? last.text.slice(0, PREVIEW_MAX) : null,
      lastRole: last ? last.role : null,
    };
  }

  // `data/sessions/bridle:admin.jsonl` → { sessionKey:'bridle:admin', channel:'bridle',
  // externalUserId:'admin', archived:false }. Archived files are
  // `bridle:admin.<iso-ts>.archived.jsonl` → their own row, archived:true.
  private parseName(path: string): {
    sessionKey: string;
    channel: string;
    externalUserId: string;
    archived: boolean;
  } | null {
    const base = path.slice(SESSIONS_PREFIX.length, -'.jsonl'.length);
    const colon = base.indexOf(':');
    if (colon < 0) return null;
    const channel = base.slice(0, colon);
    const rest = base.slice(colon + 1);
    const dot = rest.indexOf('.');
    const externalUserId = dot < 0 ? rest : rest.slice(0, dot);
    if (!channel || !externalUserId) return null;
    return {
      sessionKey: base,
      channel,
      externalUserId,
      archived: base.endsWith('.archived'),
    };
  }
}
