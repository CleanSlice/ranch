import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { IBridleGateway } from './bridle.gateway';
import { stripCitationMarkers } from './citationMarkers';
import type {
  BridlePart,
  IBridleActing,
  IBridleAttachment,
  IBridleUserIdentity,
} from './bridle.types';

/** Same ceiling the synchronous chat route has always used. */
export const DEFAULT_SYNC_TIMEOUT_MS = 120_000;

export interface ISendAndAwaitInput {
  agentId: string;
  /** Conversation identity. Decides history, access and continuity. */
  clientId: string;
  text: string;
  parts?: BridlePart[];
  attachments?: IBridleAttachment[];
  /**
   * What the caller can render. The runtime gates optional output on this:
   * a caller that cannot show thinking steps must not declare `'thinking'`,
   * or the agent streams a timeline into a void.
   */
  capabilities?: string[];
  isAdmin?: boolean;
  /** The console login behind the call, forwarded to the agent (CLEAN-80). */
  user?: IBridleUserIdentity;
  /** Proof of that login for the turn's tool calls (CLEAN-232). */
  acting?: IBridleActing;
  /** A visitor whose share link the caller has just checked (RANCH-148). */
  admitted?: boolean;
  /** The hand-over token of another agent's question (CLEAN-236). */
  handover?: { token: string };
  timeoutMs?: number;
  /**
   * Who is asking, for the agent's request limits (CLEAN-224). Absent means
   * `visitor` — the one that can be refused.
   */
  source?: 'visitor' | 'operator' | 'peer';
  /** A visitor without an account, by address (RANCH-55). */
  visitorAddress?: string | null;
}

export interface ISendAndAwaitResult {
  text: string;
  messageId: string;
  ts: number;
  /** True when the wait ran out. `text` then holds whatever had streamed in. */
  timedOut: boolean;
  /**
   * Set when the agent's request limit was full: the message was never
   * handed over, so there is nothing to wait for and the call returns at
   * once. The caller says so in its own terms (the HTTP route answers 429).
   */
  rateLimited?: {
    retryAfterMs: number;
    window: 'minute' | 'hour' | 'day' | 'visitor';
  };
}

/**
 * "Send one message to an agent and wait for its answer."
 *
 * This lived inline in the HTTP controller, which was fine while HTTP was the
 * only caller. The A2A server (CLEAN-74) needs the same wait without being a
 * controller: an inbound task from a peer agent has to reach the runtime and
 * come back as one reply. Extracting it keeps one implementation of the
 * register/resolve/timeout dance rather than a copy that drifts.
 *
 * The one behavioural difference from the old inline code is that a timeout is
 * reported as a flag instead of a fixed sentence. The HTTP route still renders
 * its own sentence; A2A turns the flag into a failed task with a stated cause,
 * because a peer that answers "Timeout: no response from agent" as if it were
 * an answer is exactly the silent failure this feature must not have.
 */
@Injectable()
export class BridleSyncService {
  constructor(private readonly hub: IBridleGateway) {}

  sendAndAwait(input: ISendAndAwaitInput): Promise<ISendAndAwaitResult> {
    const {
      agentId,
      clientId,
      text,
      parts = [],
      attachments,
      capabilities = [],
      isAdmin = false,
      user,
      timeoutMs = DEFAULT_SYNC_TIMEOUT_MS,
    } = input;

    // Distinct from clientId: this call shares the clientId+agentId map key
    // with any concurrently-open WS session for the same visitor (e.g. the
    // chat widget open in another tab), so registerClient/unregisterClient
    // need their own socket-equivalent identity to avoid one call's cleanup
    // wiping the other's live registration.
    const socketId = 'sync-' + crypto.randomUUID();
    const chunks: string[] = [];

    return new Promise<ISendAndAwaitResult>((resolve) => {
      let settled = false;
      const finish = (result: ISendAndAwaitResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.hub.unregisterClient(clientId, agentId, socketId);
        resolve(result);
      };

      const timer = setTimeout(() => {
        finish({
          text: chunks.join(''),
          messageId: '',
          ts: Date.now(),
          timedOut: true,
        });
      }, timeoutMs);

      this.hub.registerClient(
        clientId,
        agentId,
        socketId,
        (data: unknown) => {
          const event = data as Record<string, unknown>;
          // Narration the model wrote before calling a tool ("Let me check
          // the spec deck…") is not the answer: drop what streamed in and
          // keep waiting for the bubble that is (CLEAN-189).
          if (event.type === 'stream_end' && event.interim === true) {
            chunks.length = 0;
            return;
          }
          if (event.type === 'message' || event.type === 'stream_end') {
            finish({
              // A synchronous caller gets no `sources` frame to point a
              // marker at, so the markers go (CLEAN-138, FR-036).
              text: stripCitationMarkers(
                (event.text as string) ?? chunks.join(''),
              ),
              messageId: (event.messageId as string) ?? '',
              ts: (event.ts as number) ?? Date.now(),
              timedOut: false,
            });
          } else if (event.type === 'stream') {
            chunks.push((event.text as string) ?? '');
          }
        },
        isAdmin,
        undefined,
        capabilities,
        user,
      );

      // `socketId` makes this call's own capabilities travel with the message
      // now that a conversation can hold several sockets at once.
      const sent = this.hub.sendToAgent(
        clientId,
        agentId,
        text,
        parts,
        attachments,
        {
          socketId,
          source: input.source ?? 'visitor',
          silentRefusal: true,
          ...(input.visitorAddress
            ? { visitorAddress: input.visitorAddress }
            : {}),
          // Stated, so it never depends on which socket the hub picks: the
          // person this call verified, or nobody (CLEAN-232).
          user: user ?? null,
          ...(input.acting ? { acting: input.acting } : {}),
          ...(input.admitted ? { admitted: true } : {}),
          ...(input.handover ? { handover: input.handover } : {}),
        },
      );
      // Refused for a limit: do not hold the call open for an answer that
      // will never come (CLEAN-224).
      if (sent.status === 'rejected' && sent.code === 'RATE_LIMITED') {
        finish({
          text: '',
          messageId: '',
          ts: Date.now(),
          timedOut: false,
          rateLimited: { retryAfterMs: sent.retryAfterMs, window: sent.window },
        });
      }
    });
  }
}
