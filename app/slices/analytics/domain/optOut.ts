/**
 * The marker that keeps a browser out of analytics (RANCH-87). Coding agents
 * and the team open the console with `?analytics=off` once; the browser then
 * keeps it, and the console never loads the analytics SDK there. A real
 * visitor never has it. `?analytics=on` removes it again.
 */
export const OPT_OUT_KEY = 'ranch.analytics.off';
export const OPT_OUT_PARAM = 'analytics';

const STORED = '1';

export type OptOutWrites = 'set' | 'clear' | null;

export interface OptOut {
  /** True: this browser sends nothing and the SDK is never imported. */
  off: boolean;
  /** What the caller writes to storage so the answer holds on later visits. */
  write: OptOutWrites;
}

/**
 * Pure: `search` is `location.search`, `stored` what storage holds under
 * `OPT_OUT_KEY`. The address wins over storage; any other value of the
 * parameter is ignored.
 */
export function resolveOptOut(search: string, stored: string | null): OptOut {
  let asked: string | null = null;
  try {
    asked = new URLSearchParams(search).get(OPT_OUT_PARAM);
  } catch {
    asked = null;
  }
  const value = asked?.trim().toLowerCase();
  if (value === 'off') return { off: true, write: stored === STORED ? null : 'set' };
  if (value === 'on') return { off: false, write: stored === null ? null : 'clear' };
  return { off: stored === STORED, write: null };
}

/** The value stored for `set`. */
export function optOutStoredValue(): string {
  return STORED;
}
