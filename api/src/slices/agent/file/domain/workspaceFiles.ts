import { ForbiddenException, Injectable } from '@nestjs/common';
import { ATTACHMENT_STORE_PATH } from '#/bridle/domain/attachment.constants';
import { IFileGateway } from './file.gateway';
import type {
  IFileChunk,
  IFileContent,
  IFileNode,
  ISaveOptions,
} from './file.types';
import type { IImportStageMeta } from './import.types';
import {
  SECRET_STORES_NOTE,
  SECRET_STORES_NOTE_PATH,
  SECRET_STORE_REFUSAL,
  isSecretStorePath,
  mayHoldSecretStore,
} from './secretStorePaths';

/**
 * The workspace files as every caller-facing surface sees them (RANCH-8,
 * audit §2): the Files routes, the import routes, the assistant's file
 * tools, change proposals, import plans, the sync guard and the open link.
 *
 * Stored secrets are write-only (CLEAN-275), and some live in the
 * workspace: an agent's and each person's secrets, its messaging bot's
 * token, people's browser cookies (`secretStorePaths.ts`). Here they are not
 * there for anybody, the Owner and the assistant included:
 *
 *  - a list leaves them out, with no mark that anything was left out;
 *  - reading, writing, deleting, streaming or linking one is refused with
 *    `SECRET_STORE_REFUSAL`, however its path is spelled;
 *  - a folder delete and an export go object by object and leave them be;
 *    an export that left one out says so in the archive.
 *
 * The internal writers of those files (`AgentChannelGateway`,
 * `BrowserGateway`; `FileSecretGateway` has its own S3 client) and the
 * internal readers of fixed paths (transcripts, usage, the paddock envelope,
 * wipe, seed and resync) keep `IFileGateway`. The write-only census fails
 * a controller or tool that holds `IFileGateway` without being filed.
 */
/** A stored chat attachment, by its path under the agent's prefix. */
function isAttachmentPath(path: string): boolean {
  return path.startsWith(ATTACHMENT_STORE_PATH);
}

@Injectable()
export class WorkspaceFiles {
  constructor(private readonly files: IFileGateway) {}

  // ── Lists: secret stores are not there ─────────────────────────

  async list(agentId: string): Promise<IFileNode[]> {
    return (await this.files.list(agentId)).filter(
      (node) => !isSecretStorePath(node.path),
    );
  }

  async listWithEtags(
    agentId: string,
  ): Promise<Array<{ path: string; size: number; etag: string }>> {
    return (await this.files.listWithEtags(agentId)).filter(
      (entry) => !isSecretStorePath(entry.path),
    );
  }

  // ── One file: refused ──────────────────────────────────────────

  async read(agentId: string, path: string): Promise<IFileContent> {
    this.refuse(path);
    return this.files.read(agentId, path);
  }

  async readRange(
    agentId: string,
    path: string,
    offset: number,
    limit: number,
  ): Promise<IFileChunk> {
    this.refuse(path);
    return this.files.readRange(agentId, path, offset, limit);
  }

  async streamRaw(
    agentId: string,
    path: string,
  ): Promise<Awaited<ReturnType<IFileGateway['streamRaw']>>> {
    this.refuse(path);
    return this.files.streamRaw(agentId, path);
  }

  async headEtag(agentId: string, path: string): Promise<string | null> {
    this.refuse(path);
    return this.files.headEtag(agentId, path);
  }

  async wasWrittenByRanch(agentId: string, path: string): Promise<boolean> {
    this.refuse(path);
    return this.files.wasWrittenByRanch(agentId, path);
  }

  async save(
    agentId: string,
    path: string,
    content: string,
    options?: ISaveOptions,
  ): Promise<void> {
    this.refuse(path);
    return this.files.save(agentId, path, content, options);
  }

  async saveRaw(agentId: string, path: string, content: string): Promise<void> {
    this.refuse(path);
    return this.files.saveRaw(agentId, path, content);
  }

  async putObjectRaw(
    agentId: string,
    path: string,
    bytes: Buffer,
    contentType?: string,
  ): Promise<void> {
    this.refuse(path);
    return this.files.putObjectRaw(agentId, path, bytes, contentType);
  }

  async delete(agentId: string, path: string): Promise<void> {
    this.refuse(path);
    return this.files.delete(agentId, path);
  }

  // ── Folders and selections: secret stores are skipped ──────────

  /**
   * Delete a folder. One that is a secret store, or inside one, is refused;
   * one that holds one (`data`) loses everything else, file by file.
   */
  async deletePrefix(agentId: string, path: string): Promise<number> {
    this.refuse(path);
    if (!path || !mayHoldSecretStore(path)) {
      return this.files.deletePrefix(agentId, path);
    }
    const folder = path.endsWith('/') ? path : `${path}/`;
    let deleted = 0;
    for (const entry of await this.listWithEtags(agentId)) {
      if (!entry.path.startsWith(folder)) continue;
      await this.files.delete(agentId, entry.path);
      deleted += 1;
    }
    return deleted;
  }

  /**
   * The workspace, or a selection of it, as a zip without the secret
   * stores. When any was left out the archive carries a note saying so; an
   * agent that holds nothing else exports the note alone.
   *
   * Chat attachments are left out as well, with no note: an archive is
   * loaded back through the workspace path, which cannot write what an
   * upload records, so the copy would be a file the attachment route does
   * not serve. An attachment is read through the conversation it was sent
   * in.
   */
  exportZip(
    agentId: string,
    paths?: string[],
  ): Promise<{ filename: string; buffer: Buffer; skipped?: number }> {
    return this.files.exportZip(agentId, paths, {
      skip: isSecretStorePath,
      note: { path: SECRET_STORES_NOTE_PATH, content: SECRET_STORES_NOTE },
      omit: isAttachmentPath,
    });
  }

  // ── No workspace path: passed through ──────────────────────────

  curatedLimits(agentId: string): Promise<Record<string, number>> {
    return this.files.curatedLimits(agentId);
  }

  putProposalContent(proposalId: string, content: string): Promise<void> {
    return this.files.putProposalContent(proposalId, content);
  }

  getProposalContent(proposalId: string): Promise<string | null> {
    return this.files.getProposalContent(proposalId);
  }

  deleteProposalContent(proposalId: string): Promise<void> {
    return this.files.deleteProposalContent(proposalId);
  }

  putStage(
    agentId: string,
    importId: string,
    zip: Buffer,
    meta: IImportStageMeta,
  ): Promise<void> {
    return this.files.putStage(agentId, importId, zip, meta);
  }

  getStage(
    agentId: string,
    importId: string,
  ): Promise<{ zip: Buffer; meta: IImportStageMeta } | null> {
    return this.files.getStage(agentId, importId);
  }

  deleteStage(agentId: string, importId: string): Promise<void> {
    return this.files.deleteStage(agentId, importId);
  }

  sweepStages(olderThanMin: number): Promise<number> {
    return this.files.sweepStages(olderThanMin);
  }

  /** Throws the write-only refusal for a secret store, by any spelling. */
  private refuse(path: string): void {
    if (isSecretStorePath(path)) {
      throw new ForbiddenException(SECRET_STORE_REFUSAL);
    }
  }
}
