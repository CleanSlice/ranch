// What a share-link visitor's browser keeps (RANCH-79).
//
// A visitor is whoever holds the link and a PROOF: a random value this
// browser made and keeps, of which the API stores only a hash. It is sent
// with every chat request (`X-Share-Visitor`, `shareVisitor` on the socket)
// and nowhere else: never in an address, never in a log line.
//
// Before the proof there was an id, kept under `LEGACY_KEY`, which the API
// turned into the conversation's visible name (`share-<id>`): the name was a
// key. This build never writes that key. It reads it once, hands it to the
// API beside the proof so the conversation it named moves to the proof, and
// forgets it when the API says it opens nothing any more.

const PROOF_KEY = 'bridle:share:proof';
const LEGACY_KEY = 'bridle:share:visitor';

/** The API's own shape for a proof (`SHARE_PROOF_RE`). */
const PROOF_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
/** What the old id looked like (`sanitizeAnonId`). */
const LEGACY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 22 chars × 6 bits = 132 bits. */
const PROOF_LENGTH = 22;

/** base64url alphabet; 64 symbols, so a byte maps onto it without bias. */
const BASE64URL =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * Survives a browser that refuses storage: the proof is made once per page
 * load and reused from here, so a private-mode visitor keeps one conversation
 * for as long as the tab lives.
 */
let cached: string | null = null;

/** Null without WebCrypto: a proof somebody could guess is not one. */
function mint(): string | null {
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.getRandomValues) return null;
  const bytes = new Uint8Array(PROOF_LENGTH);
  webCrypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < PROOF_LENGTH; i += 1) {
    out += BASE64URL[(bytes[i] ?? 0) % 64];
  }
  return out;
}

function read(key: string, pattern: RegExp): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(key);
    // A hand-edited or truncated value would be refused by the API.
    return stored && pattern.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * This browser's proof, made on the first visit to any share link and reused
 * for every link (the API hashes it together with the agent, so one value
 * gives unrelated conversations on two agents). Null only where the browser
 * has no random source to make one from.
 */
export function useShareProof(): string | null {
  if (cached) return cached;
  cached = read(PROOF_KEY, PROOF_PATTERN) ?? mint();
  if (cached && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PROOF_KEY, cached);
    } catch {
      // Quota or private mode: the proof lives for this tab, and the visitor
      // loses their history on reload, nothing else.
    }
  }
  return cached;
}

/** The id this browser kept from before proofs, when it has one. */
export function shareLegacyId(): string | null {
  return read(LEGACY_KEY, LEGACY_PATTERN);
}

/** The API said the old id opens nothing any more: it is not sent again. */
export function dropShareLegacyId(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {
    // Nothing to forget where nothing is stored.
  }
}
