import type { BridleRateLimited } from './bridle.types';

/**
 * The question an agent's runtime asks the hub before it answers a message
 * from a messenger (RANCH-126), and the hub's answer. The wire is in
 * specs/055-agent-connections/contracts/runtime.md, section 2: asked for a
 * chat that passed the runtime's door and is not a bot administrator's,
 * before the model is asked. A report after the answer could refuse nothing.
 */
export interface IMessengerMessage {
  /** The runtime's own name of the messenger. */
  channel: string;
  /** The person who wrote: in a group the member, not the group. */
  from: string;
  /** The chat passed only because the agent answers everyone. */
  open: boolean;
  /** The account that confirmed the chat as its own, when one did. */
  by?: string;
}

/**
 * The runtime reads `admitted`, `line` and `ended`, and sends `line` to the
 * person as received. The wait and its window ride along as they do on a
 * refused console message.
 */
export type MessengerAnswer =
  | { admitted: true }
  | {
      admitted: false;
      line: string;
      /** The account no longer reaches the agent: the runtime forgets the chat. */
      ended?: true;
      retryAfterMs?: number;
      window?: BridleRateLimited['window'];
    };

export const MESSENGER_ACCESS_ENDED: MessengerAnswer = {
  admitted: false,
  ended: true,
  line: 'Your access to this agent has ended.',
};

/**
 * What a question the hub cannot answer is answered: the words the runtime
 * says by itself when the hub is silent for 5 s. The hub fails closed, since
 * an outage must not be free use.
 */
export const MESSENGER_CANNOT_ANSWER: MessengerAnswer = {
  admitted: false,
  line: 'This agent cannot answer right now. Try again in a minute.',
};

/** The console's own channel: its messages come through the hub already. */
const CONSOLE_CHANNEL = 'bridle';
const CHANNEL_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
/** A person's number or an account's id: short, printable, no spaces. */
const SHORT_ID = /^[\x21-\x7e]{1,64}$/;

/** The question as the contract shapes it, or null when the frame is not it. */
export function readMessengerMessage(frame: unknown): IMessengerMessage | null {
  if (!frame || typeof frame !== 'object') return null;
  const { channel, from, open, by } = frame as Record<string, unknown>;
  if (typeof channel !== 'string' || !CHANNEL_NAME.test(channel)) return null;
  if (channel === CONSOLE_CHANNEL) return null;
  if (typeof from !== 'string' || !SHORT_ID.test(from)) return null;
  if (typeof open !== 'boolean') return null;
  // Left out, or null, as a runtime spells "nobody": no account to ask about.
  if (by === undefined || by === null) return { channel, from, open };
  if (typeof by !== 'string' || !SHORT_ID.test(by)) return null;
  return { channel, from, open, by };
}
