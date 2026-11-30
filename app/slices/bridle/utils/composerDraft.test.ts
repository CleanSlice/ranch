// Twin of admin/slices/bridle/utils/composerDraft.test.ts.
import { describe, expect, test } from 'bun:test';
import {
  DRAFT_MAX,
  DRAFT_WRITE_MS,
  clampDraft,
  createDraftWriter,
  readDraft,
  writeDraft,
  type IDraftStorage,
  type IDraftTimers,
} from './composerDraft';

function storageOf(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  const storage: IDraftStorage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
  return { storage, map };
}

/** Timers that run only when the test says so. */
function handTimers() {
  let next = 0;
  const due = new Map<number, { run: () => void; ms: number }>();
  const timers: IDraftTimers = {
    set: (run, ms) => {
      next += 1;
      due.set(next, { run, ms });
      return next;
    },
    clear: (handle) => void due.delete(handle as number),
  };
  return {
    timers,
    waiting: () => due.size,
    delays: () => Array.from(due.values()).map((entry) => entry.ms),
    fire: () => {
      for (const [handle, entry] of Array.from(due.entries())) {
        due.delete(handle);
        entry.run();
      }
    },
  };
}

describe('a stored draft', () => {
  test('is read back as it was written', () => {
    const { storage } = storageOf();
    writeDraft(storage, 'k', 'half a thought');
    expect(readDraft(storage, 'k')).toBe('half a thought');
  });

  test('nothing but blanks removes the key', () => {
    const { storage, map } = storageOf({ k: 'old' });
    writeDraft(storage, 'k', '   ');
    expect(map.has('k')).toBe(false);
    expect(readDraft(storage, 'k')).toBe('');
  });

  test('is cut at the cap, on the way in and on the way out', () => {
    const long = 'x'.repeat(DRAFT_MAX + 50);
    expect(clampDraft(long).length).toBe(DRAFT_MAX);
    const { storage, map } = storageOf();
    writeDraft(storage, 'k', long);
    expect((map.get('k') ?? '').length).toBe(DRAFT_MAX);
    const { storage: older } = storageOf({ k: long });
    expect(readDraft(older, 'k').length).toBe(DRAFT_MAX);
  });

  test('with no key or no storage nothing is read and nothing is written', () => {
    const { storage, map } = storageOf();
    writeDraft(storage, null, 'text');
    writeDraft(null, 'k', 'text');
    expect(map.size).toBe(0);
    expect(readDraft(storage, null)).toBe('');
    expect(readDraft(null, 'k')).toBe('');
  });

  test('a storage that throws is survived', () => {
    const broken: IDraftStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readDraft(broken, 'k')).toBe('');
    writeDraft(broken, 'k', 'text');
    writeDraft(broken, 'k', '');
    expect(true).toBe(true);
  });
});

describe('the writer', () => {
  test('writes once, after the typing pauses, with the last text', () => {
    const { storage, map } = storageOf();
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);

    writer.set('k', 'h');
    writer.set('k', 'he');
    writer.set('k', 'hello');

    expect(map.has('k')).toBe(false);
    expect(hand.waiting()).toBe(1);
    expect(hand.delays()).toEqual([DRAFT_WRITE_MS]);
    hand.fire();
    expect(map.get('k')).toBe('hello');
  });

  test('flush writes one draft now and leaves the others waiting', () => {
    const { storage, map } = storageOf();
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);
    writer.set('a', 'for a');
    writer.set('b', 'for b');

    writer.flush('a');

    expect(map.get('a')).toBe('for a');
    expect(map.has('b')).toBe(false);
    expect(hand.waiting()).toBe(1);
  });

  test('flush with no key writes everything that waits', () => {
    const { storage, map } = storageOf();
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);
    writer.set('a', 'for a');
    writer.set('b', 'for b');

    writer.flush();

    expect(map.get('a')).toBe('for a');
    expect(map.get('b')).toBe('for b');
    expect(hand.waiting()).toBe(0);
  });

  test('drop removes the stored draft and the write that was waiting', () => {
    const { storage, map } = storageOf({ k: 'stored' });
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);
    writer.set('k', 'newer');

    writer.drop('k');
    hand.fire();

    expect(map.has('k')).toBe(false);
  });

  test('each draft keeps its own text', () => {
    const { storage, map } = storageOf();
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);
    writer.set('a', 'for a');
    writer.set('b', 'for b');
    hand.fire();
    expect(map.get('a')).toBe('for a');
    expect(map.get('b')).toBe('for b');
  });

  test('no key: nothing waits', () => {
    const { storage, map } = storageOf();
    const hand = handTimers();
    const writer = createDraftWriter(() => storage, hand.timers);
    writer.set(null, 'text');
    writer.flush(null);
    writer.drop(null);
    expect(hand.waiting()).toBe(0);
    expect(map.size).toBe(0);
  });
});
