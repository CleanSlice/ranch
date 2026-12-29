import { adminIdsToSend } from './adminIdsToSend';

/**
 * Admin chat ids as chips (RANCH-126). What is stored stays what it was: the
 * ids with one comma between them. A chat id is a whole number; a group's
 * starts with a minus.
 */
const CHAT_ID = /^-?\d+$/;

/**
 * What ends an id while typing, and what splits a pasted list. Without the
 * `g` flag on purpose: the field tests it against every keystroke, and a
 * global pattern would remember where the last test stopped.
 */
export const CHAT_ID_DELIMITER = /[\s,]+/;

export interface IChatIds {
  /** The ids, each once, in the order they were given. */
  ids: string[];
  /** The pieces that are not ids: none becomes a chip, and the field quotes them. */
  refused: string[];
}

export function chatIdsFrom(text: string): IChatIds {
  const ids: string[] = [];
  const refused: string[] = [];
  for (const piece of text.split(CHAT_ID_DELIMITER)) {
    if (!piece) continue;
    const list = CHAT_ID.test(piece) ? ids : refused;
    if (!list.includes(piece)) list.push(piece);
  }
  return { ids, refused };
}

/**
 * What a save sends: the chips and an id still typed in the field, or
 * `undefined` to leave the ids out, which keeps what the API has stored.
 * `stored` is the list the chips were made from. Typed text that is not an id
 * stops the save: it comes back in `refused`, and nothing is sent.
 */
export function chatIdsOnSubmit(
  chips: readonly string[],
  typed: string,
  stored: string,
): { refused: string[]; adminIds: string | undefined } {
  const pending = chatIdsFrom(typed);
  if (pending.refused.length) return { refused: pending.refused, adminIds: undefined };
  const next = chatIdsFrom([...chips, ...pending.ids].join(',')).ids;
  return {
    refused: [],
    adminIds: adminIdsToSend(next.join(','), chatIdsFrom(stored).ids.join(',')),
  };
}
