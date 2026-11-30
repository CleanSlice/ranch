// The moments of a turn worth telling somebody who is not looking (CLEAN-285).
//
// An indicator on the page is for a person who glances at it. Two people do
// not glance: someone using a screen reader, and someone who switched to
// another browser tab. Both are told the same four things, once each: the
// agent started, it replied, it waits for them, it did not finish. Steps and
// arriving text are not among them: read aloud or flashed in a tab title
// they would be noise.
//
// Pure on purpose: no document, no store, so `bun test` runs it.

export type TurnEvents = 'started' | 'replied' | 'needs_you' | 'failed';

/** Kinds in which the agent is busy with the person's message. */
const WORKING = new Set(['sending', 'waiting', 'analysing', 'writing', 'asking', 'quiet']);
/** Kinds that mean the turn stopped without an answer. */
const FAILED = new Set(['unfinished', 'not_delivered']);

/**
 * What changed between two readings of an agent's kind, if it is one of the
 * four moments. `null` on both sides is "nothing to show".
 */
export function turnEvent(before: string | null, now: string | null): TurnEvents | null {
  if (before === now) return null;
  if (now === 'needs_you') return 'needs_you';
  if (now !== null && FAILED.has(now)) {
    return before !== null && FAILED.has(before) ? null : 'failed';
  }
  if (now !== null && WORKING.has(now)) {
    return before !== null && WORKING.has(before) ? null : 'started';
  }
  // An answer: the receipt of the open conversation, or the feed's mark for
  // one that was not on screen.
  if (now === 'done' || now === 'new_reply') {
    return before === 'done' || before === 'new_reply' ? null : 'replied';
  }
  return null;
}

/** i18n key of the sentence a screen reader is given; `{name}` is the agent. */
export const SAY_KEYS: Record<TurnEvents, string> = {
  started: 'turn.say_started',
  replied: 'turn.say_replied',
  needs_you: 'turn.say_needs_you',
  failed: 'turn.say_failed',
};

/**
 * i18n key of the tab title for a moment, or null: a turn that started is
 * not news for somebody who just sent the message and left.
 */
export const TITLE_KEYS: Record<TurnEvents, string | null> = {
  started: null,
  replied: 'turn.title_replied',
  needs_you: 'turn.title_needs_you',
  failed: 'turn.title_failed',
};

/** Which of two moments a tab title keeps: the one that needs the person more. */
const TITLE_RANK: Record<TurnEvents, number> = {
  failed: 0,
  needs_you: 1,
  replied: 2,
  started: 3,
};

export function moreUrgent(a: TurnEvents | null, b: TurnEvents): TurnEvents {
  if (a === null) return b;
  return TITLE_RANK[a] <= TITLE_RANK[b] ? a : b;
}
