/** Where the visitor's answer is kept. Per browser, not per account: it survives sign-out. */
export const CONSENT_KEY = 'ranch.analytics.consent';

// Bump this when what is collected changes in a way a visitor should be asked
// about again: every stored answer with an older version then reads as unset
// and the banner comes back.
export const CONSENT_VERSION = 1;

export type ConsentChoices = 'accepted' | 'declined';
export type ConsentStates = ConsentChoices | 'unset';

/** The stored answer, or `unset` for anything missing, malformed or out of date. */
export function parseConsent(raw: string | null): ConsentStates {
  if (!raw) return 'unset';
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return 'unset';
  }
  if (!value || typeof value !== 'object') return 'unset';
  const { choice, v } = value as { choice?: unknown; v?: unknown };
  if (v !== CONSENT_VERSION) return 'unset';
  return choice === 'accepted' || choice === 'declined' ? choice : 'unset';
}

export function serializeConsent(choice: ConsentChoices, now: Date): string {
  return JSON.stringify({ choice, at: now.toISOString(), v: CONSENT_VERSION });
}
