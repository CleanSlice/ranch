import { Injectable } from '@nestjs/common';
import { isAttachmentId } from '#/bridle/domain/attachment.constants';
import { splitAttachmentBlocks } from '#/bridle/domain/attachmentBlocks';
import { servingAgentId } from '#/setting/domain';
import { IFileGateway } from './file.gateway';

/**
 * Reference to a stored chat attachment, persisted by the agent runtime in
 * the user event's data (metadata only — the bytes live behind the API's
 * authenticated download route, addressed by id).
 */
export interface ITranscriptAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'text' | 'binary';
}

/** One replayable line of a chat transcript. `role` is the source Event type. */
export interface TranscriptMessage {
  id: string;
  role:
    | 'user'
    | 'assistant'
    | 'summary'
    | 'tool_call'
    | 'tool_result'
    | 'system';
  /**
   * For `user`: what the person typed. The attachment blocks the API folded
   * into the message for the model are taken back out on read (see
   * bridle/domain/attachmentBlocks.ts), so a replayed bubble never shows a
   * spreadsheet dump. Other roles: the event text as persisted.
   */
  text: string;
  ts: number;
  attachments?: ITranscriptAttachment[];
  /**
   * `user` only, and only when blocks were split off: the full string the
   * model received. Surfaces that let an operator inspect the prompt show
   * this on demand; ordinary rendering ignores it.
   */
  agentText?: string;
  /**
   * `assistant` bubbles only (CLEAN-189): the model went on to call tools in
   * the same response, so this is narration between steps, not the answer.
   * A console replays it inside the thinking timeline, not as a reply.
   */
  interim?: true;
  /**
   * `user` only (RANCH-105): the prompt of a scheduled job, which the agent
   * sent itself. Nobody wrote it, so it is neither shown nor counted as the
   * person's message. Absent on turns stored before the runtime marked them.
   */
  scheduled?: true;
}

export interface ReadTranscriptOptions {
  /** Event types to surface. Default: `['user', 'assistant']`. */
  types?: TranscriptMessage['role'][];
  /**
   * Drop synthetic loop-control events (continuation prompts + partial
   * assistant chunks) so the transcript reads cleanly and has no duplicates.
   * Default: true. Pass false to preserve raw file order byte-for-byte
   * (the bridle widget replay does this).
   */
  filterTransient?: boolean;
  /**
   * Replay an assistant turn as the bubbles it was shown in. Default: true.
   * Pass false to get one message per stored event, under the event's own id
   * and time: what a reader that counts needs, since the runtime reports one
   * activity per event, whatever number of bubbles it streamed (CLEAN-261).
   */
  bubbles?: boolean;
}

// Streamed in 512 KB blocks; hard-capped so a pathological session file can't
// blow the heap — anything bigger should be exported via the Files ZIP.
const BLOCK_BYTES = 512 * 1024;
const MAX_TRANSCRIPT_BYTES = 20 * 1024 * 1024;

// Prefix shared by both continuation prompts injected by the runtime loop
// (CONTINUATION_PROMPT and buildAnchoredContinuationPrompt) — the reliable
// legacy signal for data written before the `data.transient` marker existed.
const CONTINUATION_PREFIX = 'Your response was cut off';

interface RawEvent {
  id?: string;
  type?: string;
  ts?: number;
  data?: {
    text?: string;
    transient?: boolean;
    /** `user` only: a cron job's prompt (runtime ≥ 0.45.0). */
    scheduled?: boolean;
    name?: string;
    params?: unknown;
    result?: unknown;
    attachments?: unknown;
    /** `assistant` only: the bubbles the turn was shown as (runtime ≥ CLEAN-102). */
    messages?: unknown;
  };
}

const ATTACHMENT_KINDS = new Set(['image', 'text', 'binary']);

/**
 * Same stance as {@link sanitizeAttachments}: runtime-authored, still external
 * input. All or nothing — one malformed entry and the caller falls back to
 * the event's whole text, because replaying only the valid bubbles would
 * silently drop part of what the agent said.
 */
function sanitizeBubbles(
  raw: unknown,
): Array<Pick<TranscriptMessage, 'id' | 'text' | 'ts' | 'interim'>> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Pick<TranscriptMessage, 'id' | 'text' | 'ts' | 'interim'>> =
    [];
  for (const entry of raw) {
    const b = entry as Record<string, unknown>;
    if (
      typeof b?.id !== 'string' ||
      !b.id ||
      typeof b?.text !== 'string' ||
      !b.text.trim() ||
      typeof b?.ts !== 'number' ||
      !Number.isFinite(b.ts)
    ) {
      return [];
    }
    out.push({
      id: b.id,
      text: b.text,
      ts: b.ts,
      ...(b.interim === true ? { interim: true as const } : {}),
    });
  }
  return out;
}

/**
 * The JSONL is runtime-authored but still external input to this API —
 * filter each entry down to the exact replayable shape and drop anything
 * malformed rather than propagating it into the transcript DTO.
 *
 * The id is the address a console then asks the attachment route for, so
 * only the shape an upload gives out is kept.
 */
function sanitizeAttachments(raw: unknown): ITranscriptAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ITranscriptAttachment[] = [];
  for (const entry of raw) {
    const a = entry as Record<string, unknown>;
    if (
      !isAttachmentId(a?.id) ||
      typeof a?.name !== 'string' ||
      typeof a?.mimeType !== 'string' ||
      typeof a?.kind !== 'string' ||
      !ATTACHMENT_KINDS.has(a.kind)
    ) {
      continue;
    }
    out.push({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : 0,
      kind: a.kind as ITranscriptAttachment['kind'],
    });
  }
  return out;
}

/**
 * Reads an agent's append-only JSONL session transcript from S3 (via
 * IFileGateway) and turns it into replayable messages. Shared by the bridle
 * widget replay and the admin chat-history view.
 *
 * Two behaviors layered on top of the raw read (both opt-in via options):
 *  - hygiene: filter runtime loop-control noise (fix 8) — continuation prompts
 *    and the pre-cutoff partial assistant chunk that is re-emitted in full.
 *  - `summary` events are surfaced as a collapsed marker (compaction folds old
 *    turns into a summary; hiding it would leave a silent gap in the history).
 */
@Injectable()
export class TranscriptReaderService {
  constructor(private readonly files: IFileGateway) {}

  /** Full transcript, oldest-first. Callers paginate with {@link page}. */
  async read(
    agentId: string,
    path: string,
    opts: ReadTranscriptOptions = {},
  ): Promise<TranscriptMessage[]> {
    const types = new Set<string>(opts.types ?? ['user', 'assistant']);
    const filterTransient = opts.filterTransient ?? true;

    const events = this.parse(await this.readRaw(agentId, path));
    const transient = filterTransient
      ? this.markTransient(events)
      : new Set<number>();

    const messages: TranscriptMessage[] = [];
    events.forEach((evt, i) => {
      if (transient.has(i)) return;
      if (!evt.type || !evt.id || typeof evt.ts !== 'number') return;
      if (!types.has(evt.type)) return;
      const attachments =
        evt.type === 'user' ? sanitizeAttachments(evt.data?.attachments) : [];
      const rendered = this.render(evt);
      // The persisted user text is the prompt the model got: typed text plus
      // the blocks expand() appended for each attachment. Split them so the
      // bubble shows the typed part and the prompt stays inspectable.
      const split =
        evt.type === 'user' && rendered !== null
          ? splitAttachmentBlocks(rendered)
          : { text: rendered ?? '' };
      // An attachment-only message has no typed text at all — dropping it
      // (the empty-text rule) would erase the turn the file arrived on. The
      // split result proves the turn happened even when the runtime stored
      // no attachment metadata (legacy records).
      if (rendered === null && !attachments.length) return;
      // A streamed turn reached the person as several bubbles but is stored
      // as one event (its `text` is what the model sees). When the runtime
      // recorded the bubbles, replay THOSE — same ids, same boundaries —
      // instead of one paragraph with the sentences glued together (CLEAN-102).
      const bubbles =
        evt.type === 'assistant' && opts.bubbles !== false
          ? sanitizeBubbles(evt.data?.messages)
          : [];
      if (bubbles.length) {
        for (const bubble of bubbles) {
          messages.push({ ...bubble, role: 'assistant' });
        }
        return;
      }
      messages.push({
        id: evt.id,
        role: evt.type as TranscriptMessage['role'],
        text: split.text,
        ts: evt.ts,
        ...(attachments.length ? { attachments } : {}),
        ...(split.agentText !== undefined
          ? { agentText: split.agentText }
          : {}),
        ...(evt.type === 'user' && evt.data?.scheduled === true
          ? { scheduled: true as const }
          : {}),
      });
    });
    messages.sort((a, b) => a.ts - b.ts);
    return messages;
  }

  /**
   * Tail-first cursor pagination over an already-read message list. Cursor is
   * the index into the sorted-ascending list where the next (older) page ENDS,
   * exclusive; omit it for the latest page. Mirrors the bridle transcript API.
   */
  static page(
    all: TranscriptMessage[],
    cursor: string | undefined,
    limit: number,
  ): {
    messages: TranscriptMessage[];
    nextCursor: string | null;
    hasMore: boolean;
  } {
    const end = TranscriptReaderService.parseCursor(cursor, all.length);
    const start = Math.max(0, end - limit);
    const hasMore = start > 0;
    return {
      messages: all.slice(start, end),
      nextCursor: hasMore ? String(start) : null,
      hasMore,
    };
  }

  /** Copy of the list with the model-facing text removed from every turn. */
  static withoutAgentText(messages: TranscriptMessage[]): TranscriptMessage[] {
    return messages.map((m) => {
      if (m.agentText === undefined) return m;
      const { agentText: _dropped, ...rest } = m;
      void _dropped;
      return rest;
    });
  }

  private static parseCursor(
    cursor: string | undefined,
    total: number,
  ): number {
    if (!cursor) return total;
    const parsed = parseInt(cursor, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return total;
    return Math.min(parsed, total);
  }

  // A caller that came by a conversation's id named no agent, so here, where
  // the agent is known, is where it is said whose transcript this is: the
  // Ranch assistant's is read from the storage the Owner approved (RANCH-79).
  private readRaw(agentId: string, path: string): Promise<string> {
    return servingAgentId(agentId, () => this.readRawFrom(agentId, path));
  }

  private async readRawFrom(agentId: string, path: string): Promise<string> {
    let content = '';
    let offset = 0;
    for (;;) {
      const chunk = await this.files.readRange(
        agentId,
        path,
        offset,
        BLOCK_BYTES,
      );
      content += chunk.content;
      if (content.length > MAX_TRANSCRIPT_BYTES) {
        throw new Error(
          `Transcript exceeds ${MAX_TRANSCRIPT_BYTES} bytes — export via Files instead`,
        );
      }
      if (!chunk.hasMore || chunk.nextOffset === null) break;
      offset = chunk.nextOffset;
    }
    return content;
  }

  private parse(content: string): RawEvent[] {
    const events: RawEvent[] = [];
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        events.push(JSON.parse(trimmed) as RawEvent);
      } catch {
        // JSONL writers occasionally truncate the tail mid-flush; one bad
        // line shouldn't kill the whole replay.
      }
    }
    return events;
  }

  // Indices (in file/append order) of runtime loop-control noise to drop:
  //  - any event explicitly tagged `data.transient` (new data);
  //  - a `user` continuation prompt (legacy: text starts with the known prefix);
  //  - an `assistant` immediately followed by such a continuation `user` — that
  //    is the pre-cutoff partial chunk; the final full assistant is re-emitted
  //    later, so keeping the partial would duplicate content.
  private markTransient(events: RawEvent[]): Set<number> {
    const isContinuationUser = (e?: RawEvent): boolean =>
      !!e &&
      e.type === 'user' &&
      (e.data?.transient === true ||
        (typeof e.data?.text === 'string' &&
          e.data.text.startsWith(CONTINUATION_PREFIX)));

    const drop = new Set<number>();
    events.forEach((e, i) => {
      if (e.data?.transient === true) drop.add(i);
      if (isContinuationUser(e)) drop.add(i);
      if (e.type === 'assistant' && isContinuationUser(events[i + 1]))
        drop.add(i);
    });
    return drop;
  }

  // Renders an event to display text. Returns null to skip (e.g. empty body).
  private render(evt: RawEvent): string | null {
    if (evt.type === 'user' || evt.type === 'assistant') {
      return evt.data?.text ? evt.data.text : null;
    }
    if (evt.type === 'summary') {
      // Compaction stores the archive under data.text already wrapped in
      // [ARCHIVED CONTEXT …] markers; surface it as-is so the UI can collapse it.
      return evt.data?.text ? evt.data.text : null;
    }
    if (evt.type === 'tool_call') {
      const name = evt.data?.name ?? 'tool';
      return `${name}(${this.truncate(JSON.stringify(evt.data?.params ?? {}))})`;
    }
    if (evt.type === 'tool_result') {
      return this.truncate(
        typeof evt.data?.result === 'string'
          ? evt.data.result
          : JSON.stringify(evt.data?.result ?? ''),
      );
    }
    if (evt.type === 'system') {
      return evt.data?.text ? evt.data.text : null;
    }
    return null;
  }

  private truncate(s: string, max = 2000): string {
    return s.length > max ? `${s.slice(0, max)}…[+${s.length - max} chars]` : s;
  }
}
