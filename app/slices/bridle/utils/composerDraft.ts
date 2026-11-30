// Twin of admin/slices/bridle/utils/composerDraft.ts — change them together.
//
// What a person typed into a conversation's message box and has not sent
// (CLEAN-285). It used to live in the composer alone, so opening another
// agent, dropping a file on the box or reloading the page lost it. The text
// is kept in the browser, under a key that carries the account
// (`draftKey` in storageKeys.ts), and is never sent anywhere before Send.
//
// Pure on purpose: no `window`, no store. The caller hands in the storage and,
// for a test, the timers.

/**
 * The most that is kept of one draft. Far above any message a person types,
 * and small enough that a draft per conversation stays a rounding error in
 * the browser's storage quota (about 5 MB).
 */
export const DRAFT_MAX = 20_000;

/**
 * How long after the last keystroke the draft is written. Short enough that a
 * reload loses a third of a second of typing at most, long enough that
 * typing does not write to storage on every key.
 */
export const DRAFT_WRITE_MS = 300;

/** The part of `Storage` a draft needs; a test hands in a plain object. */
export interface IDraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A timer the writer can set and take back; a test hands in its own. */
export interface IDraftTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export function clampDraft(text: string): string {
  return text.length > DRAFT_MAX ? text.slice(0, DRAFT_MAX) : text;
}

/** The stored draft; empty when there is none, no key, or no storage. */
export function readDraft(storage: IDraftStorage | null, key: string | null): string {
  if (!storage || !key) return '';
  try {
    return clampDraft(storage.getItem(key) ?? '');
  } catch {
    return '';
  }
}

/**
 * Keep the draft, or forget it when nothing but blanks is left: an empty box
 * must not leave a key behind.
 */
export function writeDraft(
  storage: IDraftStorage | null,
  key: string | null,
  text: string,
): void {
  if (!storage || !key) return;
  try {
    if (text.trim()) storage.setItem(key, clampDraft(text));
    else storage.removeItem(key);
  } catch {
    // Quota exceeded or storage disabled: the draft still lives for as long
    // as the page does; it just will not survive a reload.
  }
}

const realTimers: IDraftTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Writes drafts a little after the typing stops. Everything is addressed by
 * the STORAGE key, taken when the text was typed: a write that is still
 * waiting when the account changes lands under the account that typed it.
 */
export function createDraftWriter(
  storage: () => IDraftStorage | null,
  timers: IDraftTimers = realTimers,
) {
  const waiting = new Map<string, { text: string; handle: unknown }>();

  function write(key: string) {
    const entry = waiting.get(key);
    if (!entry) return;
    waiting.delete(key);
    timers.clear(entry.handle);
    writeDraft(storage(), key, entry.text);
  }

  return {
    /** The box changed: write it once the typing pauses. */
    set(key: string | null, text: string) {
      if (!key) return;
      const before = waiting.get(key);
      if (before) timers.clear(before.handle);
      waiting.set(key, {
        text,
        handle: timers.set(() => write(key), DRAFT_WRITE_MS),
      });
    },
    /** Write now what is still waiting: one draft, or all of them. */
    flush(key?: string | null) {
      if (key === undefined) {
        for (const each of Array.from(waiting.keys())) write(each);
        return;
      }
      if (key) write(key);
    },
    /** The draft is gone (sent, or the conversation started over). */
    drop(key: string | null) {
      if (!key) return;
      const entry = waiting.get(key);
      if (entry) {
        timers.clear(entry.handle);
        waiting.delete(key);
      }
      writeDraft(storage(), key, '');
    },
  };
}

export type DraftWriter = ReturnType<typeof createDraftWriter>;
