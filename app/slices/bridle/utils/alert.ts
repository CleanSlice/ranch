// What stands above the message box when the conversation waits for the
// person (CLEAN-285).
//
// Two things stop a conversation until somebody acts: the agent holds a
// change for confirmation, or the person's message never arrived. Both used
// to live in the feed only, where they scroll out of sight; a person could
// wait minutes for an answer that was never coming. This decides which of
// them, if any, is shown in the one place that does not scroll.
//
// It reads the same messages the feed renders, so the block and the card in
// the feed cannot tell different stories.
//
// Pure on purpose: no store, no clock, so `bun test` runs it.
import { TURN_UNFINISHED_KEY } from './turnPhase';

/** What `alertFor` needs to know of a message. */
export interface IAlertMessage {
  id: string;
  /** 'user' | 'agent'. */
  role: string;
  /** Delivery of a message of the person's: 'sending' | 'slow' | 'delivered' | 'failed'. */
  delivery?: string | null;
  failureCode?: string | null;
  proposal?: IAlertProposal | null;
}

/** What it needs to know of a held change. */
export interface IAlertProposal {
  id: string;
  agentId: string;
  agentName: string;
  kind: string;
  path: string | null;
  status: string;
}

export interface IAlertInput {
  messages: readonly IAlertMessage[];
  /** Key of the conversation's error notice, if any. */
  errorKey: string | null;
  /** Whether the viewer may answer a request for that agent (they manage it). */
  canDecide: (agentId: string) => boolean;
  /** When the agent was last heard from in this turn (ms). */
  lastFrameAt: number | null;
  now: number;
}

export type ChatAlert =
  | {
      kind: 'request';
      proposal: IAlertProposal;
      /** Whether this viewer gets Confirm and Decline. */
      canDecide: boolean;
      /** How many more requests wait behind this one. */
      more: number;
    }
  | { kind: 'not_delivered'; messageId: string; failureCode: string | null }
  | { kind: 'unfinished'; silentSeconds: number };

/**
 * The one thing shown above the message box, or null. A request for a
 * decision comes before a lost message (the agent is waiting, and a retry
 * can wait a moment longer); the oldest request comes first.
 */
export function alertFor(input: IAlertInput): ChatAlert | null {
  let first: IAlertProposal | null = null;
  let pending = 0;
  for (let i = 0; i < input.messages.length; i++) {
    const proposal = input.messages[i]?.proposal;
    if (!proposal || proposal.status !== 'pending') continue;
    pending += 1;
    if (first === null) first = proposal;
  }
  if (first !== null) {
    return {
      kind: 'request',
      proposal: first,
      canDecide: input.canDecide(first.agentId),
      more: pending - 1,
    };
  }

  // The person's newest message, if it never arrived.
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const message = input.messages[i];
    if (!message || message.role !== 'user') continue;
    if (message.delivery === 'failed') {
      return {
        kind: 'not_delivered',
        messageId: message.id,
        failureCode: message.failureCode ?? null,
      };
    }
    break;
  }

  if (input.errorKey === TURN_UNFINISHED_KEY) {
    const silentMs =
      input.lastFrameAt === null ? 0 : Math.max(0, input.now - input.lastFrameAt);
    return { kind: 'unfinished', silentSeconds: Math.floor(silentMs / 1000) };
  }

  return null;
}
