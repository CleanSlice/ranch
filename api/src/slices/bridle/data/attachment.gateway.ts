import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { S3Repository } from '#/aws/s3';
import { ISettingGateway } from '#/setting/domain';
import {
  IBridleAttachmentGateway,
  IStoreAttachmentInput,
} from '../domain/attachment.gateway';
import {
  ALLOWED_MIME_TYPES,
  ATTACHMENT_STORE_PATH,
  isAttachmentId,
} from '../domain/attachment.constants';
import type { IBridleStoredAttachment } from '../domain/bridle.types';

/**
 * S3-backed attachment storage.
 *
 * Objects live under the agent's own prefix, so the existing
 * `IFileGateway.wipe(agentId)` prefix delete already removes them when the
 * agent is deleted — attachments inherit the agent's lifetime with no extra
 * cleanup path.
 *
 * The key carries no extension and no part of the uploaded filename: the id
 * alone locates the object, which keeps a hostile name from ever reaching a
 * key. The original name and MIME type ride along as S3 user metadata so the
 * download route can reproduce the right headers, joined by the uploader's
 * chat identity (`owner`) so a share visitor can only read back their own
 * files.
 *
 * That folder is also part of the agent's workspace, which the file routes
 * write to. `fetch` therefore answers only for what `store` leaves behind:
 * an id it generated and the type it recorded. Every reader of an
 * attachment (the download route, message expansion, the tools) comes
 * through `fetch`, so the rule holds for all of them.
 */
/** What an attachment with no recorded type is given back as: bytes to save. */
export const UNRECORDED_MIME_TYPE = 'application/octet-stream';

@Injectable()
export class BridleAttachmentGateway extends IBridleAttachmentGateway {
  private readonly logger = new Logger(BridleAttachmentGateway.name);

  constructor(
    private readonly s3: S3Repository,
    private readonly settings: ISettingGateway,
  ) {
    super();
  }

  async store(input: IStoreAttachmentInput): Promise<{ id: string }> {
    const bucket = await this.requireBucket();
    const id = randomUUID();
    const key = BridleAttachmentGateway.keyFor(input.agentId, id);

    await this.s3.upload({
      bucket,
      key,
      body: input.body,
      contentType: input.mimeType,
      metadata: {
        // S3 user metadata must be US-ASCII; filenames are anything but.
        name: encodeURIComponent(input.name),
        mime: input.mimeType,
        // Only written when the caller knows who is uploading — an absent
        // key keeps older objects and this one indistinguishable on read,
        // which is exactly how the download check treats them.
        ...(input.owner ? { owner: encodeURIComponent(input.owner) } : {}),
      },
    });

    this.logger.log(
      `stored attachment ${id} for agent=${input.agentId} ` +
        `(${input.body.length} bytes, ${input.mimeType})`,
    );
    return { id };
  }

  async fetch(
    agentId: string,
    attachmentId: string,
  ): Promise<IBridleStoredAttachment | null> {
    // An id that `store` never gave out is not looked up at all: it would
    // only name some other object under, or outside, the folder.
    if (!isAttachmentId(attachmentId)) return null;

    const bucket = await this.requireBucket();
    const key = BridleAttachmentGateway.keyFor(agentId, attachmentId);

    try {
      const stored = await this.s3.downloadWithMetadata({ bucket, key });
      // The type `store` recorded, and only a type an upload accepts. An
      // object without it was put here some other way: a workspace loaded
      // from an archive made before RANCH-79 carries its attachments so.
      // It is still the person's file, so it is given back as plain bytes,
      // which every route sends as a download. The type the object itself
      // carries is never used.
      const recorded = stored.metadata.mime;
      const mimeType =
        recorded && ALLOWED_MIME_TYPES.includes(recorded)
          ? recorded
          : UNRECORDED_MIME_TYPE;
      return {
        id: attachmentId,
        name: decodeMeta(stored.metadata.name) || attachmentId,
        mimeType,
        size: stored.body.length,
        body: stored.body,
        // Undefined for objects uploaded before ownership was recorded; the
        // service turns that into "JWT callers only".
        owner: decodeMeta(stored.metadata.owner) || undefined,
      };
    } catch (err) {
      // A missing object is an ordinary outcome — the UI renders it as "no
      // longer available". Anything else is worth a log line before we
      // degrade it to the same null, so a misconfigured bucket does not hide
      // behind a 404 forever.
      if (!isNotFound(err)) {
        this.logger.warn(
          `attachment fetch failed for ${agentId}/${attachmentId}: ${(err as Error).message}`,
        );
      }
      return null;
    }
  }

  /** `agents/{agentId}/data/attachments/{uuid}` — id only, no user input. */
  static keyFor(agentId: string, attachmentId: string): string {
    return `agents/${agentId}/${ATTACHMENT_STORE_PATH}${attachmentId}`;
  }

  private async requireBucket(): Promise<string> {
    const setting = await this.settings.findByKey('integrations', 's3_bucket');
    const bucket = typeof setting?.value === 'string' ? setting.value : '';
    if (!bucket) {
      // Same wording as IFileGateway so an operator sees one message for one
      // missing setting, wherever they hit it first.
      throw new BadRequestException(
        'S3 bucket is not configured (settings → integrations → s3_bucket)',
      );
    }
    return bucket;
  }
}

/** Reverse of the percent-encoding every user-metadata value goes in with. */
function decodeMeta(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    // Metadata written by an older or hand-rolled uploader may not be
    // percent-encoded; better a slightly wrong name than a failed download.
    return raw;
  }
}

function isNotFound(err: unknown): boolean {
  const e = err as {
    name?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (e?.$metadata?.httpStatusCode === 404) return true;
  if (e?.name === 'NoSuchKey' || e?.name === 'NotFound') return true;
  // S3Repository wraps failures in S3RepositoryError, which keeps the original
  // reason in its message rather than the AWS error shape.
  return /NoSuchKey|NotFound|status code: 404/i.test(e?.message ?? '');
}
