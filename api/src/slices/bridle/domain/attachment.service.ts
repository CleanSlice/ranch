import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ALLOWED_MIME_TYPES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  MAX_EXTRACTED_TEXT_CHARS,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  SPREADSHEET_HINT,
  SPREADSHEET_INLINE_BUDGET_CHARS,
  SPREADSHEET_PREVIEW_ROWS_PER_SHEET,
} from './attachment.constants';
import { IBridleAttachmentGateway } from './attachment.gateway';
import {
  fencedBlock as buildFencedBlock,
  noticeBlock as buildNoticeBlock,
  truncationNotice,
} from './attachmentBlocks';
import {
  extractDocumentText,
  isExtractableDocument,
  isSpreadsheetMimeType,
} from './documentText.extractor';
import type { IAttachmentRequester } from './chatIdentity';
import { ConsoleReachService } from './consoleReach.service';
import {
  BridleAttachmentKinds,
  BridlePartTypes,
  isReadableByAgent,
  resolveAttachmentKind,
  resolveAttachmentMimeType,
} from './bridle.types';
import type {
  BridlePart,
  IBridleAttachment,
  IBridleStoredAttachment,
} from './bridle.types';

/** Re-exported so existing importers keep their path; it lives with the
 *  other attachment constants, where it can be read without pulling in the
 *  document parsers. */
export { SPREADSHEET_HINT };

export interface IUploadAttachmentInput {
  agentId: string;
  name: string;
  mimeType: string | undefined;
  body: Buffer;
  /** Uploader's chat identity (`admin`, a JWT `sub`, `share-<visitorId>`),
   *  stamped onto the stored object and checked back on every read. */
  owner?: string;
}

/** Text plus the parts to append, produced by expanding attachment ids. */
export interface IExpandedAttachments {
  text: string;
  parts: BridlePart[];
  attachments: IBridleAttachment[];
}

/**
 * Everything the attachment feature actually decides: what may be uploaded,
 * what a stored file becomes on its way to the agent, and how much of a text
 * file the agent gets to see.
 *
 * The asymmetry between kinds is not arbitrary. The agent runtime folds image
 * parts into the model call and discards file parts before it, so an attached
 * document is only usable because its contents are inlined here. Binary files
 * we cannot decode travel as a named reference, and the UI says so up front
 * rather than letting someone discover it from a confused reply.
 */
@Injectable()
export class BridleAttachmentService {
  constructor(
    private readonly gateway: IBridleAttachmentGateway,
    private readonly reach: ConsoleReachService,
  ) {}

  /** Validate and store one upload, returning what the message will carry. */
  async upload(input: IUploadAttachmentInput): Promise<IBridleAttachment> {
    if (!input.body?.length) {
      throw new BadRequestException(`"${input.name}" is empty`);
    }
    if (input.body.length > MAX_ATTACHMENT_BYTES) {
      throw new BadRequestException(
        `"${input.name}" is larger than the ${formatMb(MAX_ATTACHMENT_BYTES)} limit`,
      );
    }

    const mimeType = resolveAttachmentMimeType(input.mimeType, input.name);
    const kind = resolveAttachmentKind(mimeType);
    if (!kind) {
      throw new BadRequestException(
        `"${input.name}" is not a supported file type. ` +
          `Accepted: ${ALLOWED_MIME_TYPES.join(', ')}`,
      );
    }

    const { id } = await this.gateway.store({
      agentId: input.agentId,
      name: input.name,
      mimeType,
      body: input.body,
      owner: input.owner,
    });

    return {
      id,
      name: input.name,
      mimeType,
      size: input.body.length,
      kind,
      url: BridleAttachmentService.urlFor(input.agentId, id),
      readableByAgent: isReadableByAgent(kind, mimeType),
    };
  }

  /**
   * Read one stored attachment back on behalf of a chat caller. THE single
   * gate on attachment reads — download and message expansion both come
   * through here, because an id put into `attachmentIds` on the unguarded
   * message routes reads the object just as surely as a GET does.
   *
   * The rule, by requester kind:
   *
   *   - `jwt`       — what they uploaded themselves, and objects stored
   *                   before uploads had an owner. Any object of the agent
   *                   only for a console session of a person who manages it:
   *                   the console's history views read everyone's
   *                   attachments, and a manager is who opens them. It used
   *                   to be "any object" for every signed token, so an embed
   *                   token or another agent's service token read a share
   *                   visitor's file (RANCH-79).
   *   - `share`     — only objects they uploaded (`owner === clientId`). An id
   *                   is unguessable but it travels in a transcript, and one
   *                   leaked id plus any live link for the agent would
   *                   otherwise hand a stranger another visitor's file.
   *   - `anonymous` — only objects with NO owner. Exactly what a token-less
   *                   embed visitor could reach before ownership existed, and
   *                   nothing more; they cannot upload, so they own nothing.
   *
   * A refusal is indistinguishable from a missing object (both `null`), so
   * nothing here confirms that an id exists.
   */
  async fetchFor(
    agentId: string,
    attachmentId: string,
    requester: IAttachmentRequester,
  ): Promise<IBridleStoredAttachment | null> {
    const stored = await this.gateway.fetch(agentId, attachmentId);
    if (!stored) return null;
    return (await this.mayRead(agentId, stored, requester)) ? stored : null;
  }

  /** The ownership rule itself — see `fetchFor`. Fails closed: an unknown
   *  kind reads nothing. */
  private async mayRead(
    agentId: string,
    stored: IBridleStoredAttachment,
    requester: IAttachmentRequester,
  ): Promise<boolean> {
    if (requester.kind === 'share') {
      return !!requester.clientId && stored.owner === requester.clientId;
    }
    if (requester.kind === 'anonymous') return stored.owner === undefined;
    if (requester.kind === 'jwt') {
      // An object from before uploads had an owner: no share visitor's file
      // is one (their uploads were stamped from the first), a caller with no
      // credential at all reads these, and a person's own old history is
      // made of them.
      if (stored.owner === undefined) return true;
      if (!!requester.clientId && stored.owner === requester.clientId) {
        return true;
      }
      // Somebody else's. Only a person who manages the agent; a token with
      // no console session behind it manages nothing.
      return this.reach.manages(requester.console, agentId);
    }
    return false;
  }

  /**
   * Turn attachment ids into the parts the agent receives, plus whatever text
   * had to be folded into the message for the agent to be able to read it.
   *
   * `baseText` comes back unchanged when nothing was inlined, so a message
   * with only images or only binaries reads exactly as the person typed it.
   *
   * `requester` is not optional and not decorative: putting a known id into
   * `attachmentIds` is a read, and the message routes are unguarded, so this
   * path has to answer to the same ownership rule the download route does. An
   * id the requester may not read is rejected exactly like a deleted one —
   * same message, same status — so the refusal leaks nothing.
   */
  async expand(
    agentId: string,
    baseText: string,
    attachmentIds: string[] | undefined,
    requester: IAttachmentRequester,
  ): Promise<IExpandedAttachments> {
    if (!attachmentIds?.length) {
      return { text: baseText, parts: [], attachments: [] };
    }
    if (attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new BadRequestException(
        `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message`,
      );
    }

    const parts: BridlePart[] = [];
    const attachments: IBridleAttachment[] = [];
    const textBlocks: string[] = [];
    let totalBytes = 0;

    for (const id of attachmentIds) {
      const stored = await this.fetchFor(agentId, id, requester);
      if (!stored) {
        throw new BadRequestException(
          `Attachment ${id} is no longer available`,
        );
      }

      totalBytes += stored.size;
      if (totalBytes > MAX_MESSAGE_ATTACHMENT_BYTES) {
        throw new BadRequestException(
          `Attachments on one message must total less than ` +
            `${formatMb(MAX_MESSAGE_ATTACHMENT_BYTES)}`,
        );
      }

      // A file may claim a text type and hold undecodable bytes. Deciding the
      // effective kind here — after we have the bytes — is what keeps mojibake
      // out of the prompt.
      const kind = this.effectiveKind(stored);
      const url = BridleAttachmentService.urlFor(agentId, id);

      if (kind === BridleAttachmentKinds.Image) {
        parts.push({
          type: BridlePartTypes.Image,
          base64: stored.body.toString('base64'),
          mediaType: stored.mimeType,
        });
      } else {
        parts.push({
          type: BridlePartTypes.File,
          url,
          name: stored.name,
          mimeType: stored.mimeType,
        });
        if (kind === BridleAttachmentKinds.Text) {
          textBlocks.push(this.inlineTextBlock(stored));
        } else if (isExtractableDocument(stored.mimeType)) {
          // Office documents and PDFs get their text extracted and inlined
          // like any text attachment. A broken or text-less file (a scanned
          // PDF) degrades to the named-reference notice, never a failure.
          //
          // Spreadsheets are inlined as a bounded *preview*: the model gets
          // the workbook's shape and first rows to orient itself, and reads
          // exact numbers through query_attachment. That keeps a 5 000-row
          // export from riding along in every later turn of the chat.
          const spreadsheet = isSpreadsheetMimeType(stored.mimeType);
          const extracted = await extractDocumentText(
            stored.mimeType,
            stored.body,
            spreadsheet
              ? {
                  previewRowsPerSheet: SPREADSHEET_PREVIEW_ROWS_PER_SHEET,
                  budgetChars: SPREADSHEET_INLINE_BUDGET_CHARS,
                }
              : {},
          );
          textBlocks.push(
            extracted !== null
              ? BridleAttachmentService.fencedBlock(stored.name, extracted, {
                  id,
                  hint: spreadsheet ? SPREADSHEET_HINT : undefined,
                  truncate: !spreadsheet,
                })
              : BridleAttachmentService.binaryNoticeBlock(stored),
          );
        } else {
          // The runtime drops file parts before the model call, so without
          // this line the model never learns the file exists — it would deny
          // seeing an attachment the person is looking right at. The notice
          // names the file and its limits; the contents stay unread.
          textBlocks.push(BridleAttachmentService.binaryNoticeBlock(stored));
        }
      }

      attachments.push({
        id,
        name: stored.name,
        mimeType: stored.mimeType,
        size: stored.size,
        kind,
        url,
        readableByAgent: isReadableByAgent(kind, stored.mimeType),
      });
    }

    const text = textBlocks.length
      ? [baseText.trim(), ...textBlocks].filter(Boolean).join('\n\n')
      : baseText;

    return { text, parts, attachments };
  }

  /**
   * The kind we can actually honour, given the bytes in hand. A text-typed
   * file that fails a strict UTF-8 decode, or that carries NUL bytes, is
   * downgraded to `binary`: the agent gets a named reference instead of
   * garbage in its prompt.
   */
  private effectiveKind(
    stored: IBridleStoredAttachment,
  ): BridleAttachmentKinds {
    const declared = resolveAttachmentKind(stored.mimeType);
    if (declared !== BridleAttachmentKinds.Text) {
      return declared ?? BridleAttachmentKinds.Binary;
    }
    return decodeUtf8Strict(stored.body) === null
      ? BridleAttachmentKinds.Binary
      : BridleAttachmentKinds.Text;
  }

  /** The fenced block appended to the message for a text attachment. */
  private inlineTextBlock(stored: IBridleStoredAttachment): string {
    return BridleAttachmentService.fencedBlock(
      stored.name,
      decodeUtf8Strict(stored.body) ?? '',
      { id: stored.id },
    );
  }

  /**
   * Fenced, truncation-capped block for any inlined attachment content.
   * `truncate: false` hands the budget to the caller — spreadsheets cut at
   * row boundaries and account per sheet instead of slicing characters.
   */
  static fencedBlock(
    name: string,
    content: string,
    opts: { id?: string; hint?: string; truncate?: boolean } = {},
  ): string {
    const truncate = opts.truncate ?? true;
    const truncated = truncate && content.length > MAX_EXTRACTED_TEXT_CHARS;
    const body = truncated
      ? content.slice(0, MAX_EXTRACTED_TEXT_CHARS)
      : content;
    const notice = truncated
      ? `\n\n${truncationNotice(
          content.length - MAX_EXTRACTED_TEXT_CHARS,
          MAX_EXTRACTED_TEXT_CHARS,
        )}`
      : '';
    return buildFencedBlock({
      name,
      id: opts.id,
      hint: opts.hint,
      body: `${body}${notice}`,
    });
  }

  /**
   * What the model is told about a binary attachment: name, type, size —
   * and that the contents are out of reach, so it answers honestly instead
   * of denying the file exists.
   */
  static binaryNoticeBlock(stored: IBridleStoredAttachment): string {
    return buildNoticeBlock({
      name: stored.name,
      id: stored.id,
      mimeType: stored.mimeType,
      size: stored.size,
    });
  }

  /** Path of the authenticated download route — never an S3 URL. */
  static urlFor(agentId: string, attachmentId: string): string {
    return `/api/agent/${encodeURIComponent(agentId)}/attachment/${attachmentId}`;
  }
}

/**
 * Decode as UTF-8, refusing anything that is not valid. Node's default decoder
 * replaces bad bytes with U+FFFD, which would quietly turn a JPEG into a page
 * of question marks — exactly what this guards against. NUL bytes count as
 * binary too: legal UTF-8, but a reliable sign the file is not text.
 */
function decodeUtf8Strict(body: Buffer): string | null {
  // A zero byte is legal UTF-8 but a reliable sign the file is not text.
  // Checked on the buffer rather than the decoded string, so no escape
  // sequence has to survive a round-trip through tooling.
  if (body.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return null;
  }
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}
