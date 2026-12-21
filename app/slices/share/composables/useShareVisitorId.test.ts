// What a share visitor's browser keeps (RANCH-79): a proof it made itself,
// and, from before proofs, the id that was also the name of its conversation.
import { describe, expect, test } from 'bun:test';

const PROOF_KEY = 'bridle:share:proof';
const LEGACY_KEY = 'bridle:share:visitor';
const LEGACY_ID = 'oLdVisitorIdFromBefore';
const PROOF_SHAPE = /^[A-Za-z0-9_-]{22}$/;

type Composable = typeof import('./useShareVisitorId');
type Global = { window?: unknown };

// The module keeps the proof in memory for the page's life. Each page is the
// module loaded again under its own query string.
let load = 0;
async function newPage(): Promise<Composable> {
  const specifier = `./useShareVisitorId.ts?page=${++load}`;
  return (await import(specifier)) as Composable;
}

/** A browser with this storage for the length of `run`. */
async function inBrowser(
  localStorage: unknown,
  run: () => Promise<void>,
): Promise<void> {
  const real = (globalThis as Global).window;
  (globalThis as Global).window = { localStorage };
  try {
    await run();
  } finally {
    (globalThis as Global).window = real;
  }
}

function storage(stored: Map<string, string>) {
  return {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
}

describe('the proof of a share visitor', () => {
  test('is made once, kept under its own key, and the same on the next page', async () => {
    const stored = new Map<string, string>();
    await inBrowser(storage(stored), async () => {
      const first = await newPage();
      const proof = first.useShareProof();

      expect(PROOF_SHAPE.test(proof ?? '')).toBe(true);
      expect(stored.get(PROOF_KEY)).toBe(proof);
      expect(first.useShareProof()).toBe(proof);
      expect((await newPage()).useShareProof()).toBe(proof);
    });
  });

  test('is never the id from before: that one is read, and left where it was', async () => {
    const stored = new Map([[LEGACY_KEY, LEGACY_ID]]);
    await inBrowser(storage(stored), async () => {
      const page = await newPage();

      const proof = page.useShareProof();

      expect(proof === LEGACY_ID).toBe(false);
      expect(page.shareLegacyId()).toBe(LEGACY_ID);
      expect(stored.get(LEGACY_KEY)).toBe(LEGACY_ID);
    });
  });

  test('does not write the old key: a browser that never had an id has none', async () => {
    const stored = new Map<string, string>();
    await inBrowser(storage(stored), async () => {
      const page = await newPage();

      page.useShareProof();

      expect(page.shareLegacyId()).toBe(null);
      expect(stored.has(LEGACY_KEY)).toBe(false);
    });
  });

  test('forgets the old id when told it opens nothing any more', async () => {
    const stored = new Map([[LEGACY_KEY, LEGACY_ID]]);
    await inBrowser(storage(stored), async () => {
      const page = await newPage();

      page.dropShareLegacyId();

      expect(page.shareLegacyId()).toBe(null);
      expect(stored.has(LEGACY_KEY)).toBe(false);
    });
  });

  test('takes a stored value of the wrong shape for no proof and makes one', async () => {
    const stored = new Map([[PROOF_KEY, 'short']]);
    await inBrowser(storage(stored), async () => {
      const page = await newPage();

      expect(PROOF_SHAPE.test(page.useShareProof() ?? '')).toBe(true);
    });
  });

  test('is not made without a real random source: a guessable proof is none', async () => {
    const stored = new Map<string, string>();
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
    });
    try {
      await inBrowser(storage(stored), async () => {
        const page = await newPage();

        expect(page.useShareProof()).toBe(null);
        expect(stored.has(PROOF_KEY)).toBe(false);
      });
    } finally {
      if (real) Object.defineProperty(globalThis, 'crypto', real);
    }
  });

  test('lives for the page when the browser refuses to store it', async () => {
    const refusing = {
      getItem: () => {
        throw new Error('storage is off');
      },
      setItem: () => {
        throw new Error('storage is off');
      },
      removeItem: () => undefined,
    };
    await inBrowser(refusing, async () => {
      const page = await newPage();

      const proof = page.useShareProof();

      expect(PROOF_SHAPE.test(proof ?? '')).toBe(true);
      expect(page.useShareProof()).toBe(proof);
    });
  });
});
