import { computed, ref, shallowRef } from 'vue';
import type { AnalyticsEventProps, AnalyticsEvents } from '../domain/events';

/**
 * The part of the analytics SDK this slice uses. Callers and tests never import
 * the SDK itself: it is downloaded only on an install that has analytics on.
 */
export interface AnalyticsClient {
  capture(event: string, properties?: Record<string, unknown>): unknown;
  identify(distinctId: string, set?: Record<string, unknown>): unknown;
  reset(): unknown;
  opt_in_capturing(): unknown;
  opt_out_capturing(): unknown;
}

const client = shallowRef<AnalyticsClient | null>(null);
const configured = ref(false);

// Events sent while the SDK is still downloading (a page's own mount runs
// before it is ready: `signup_viewed` on a first visit to the sign-up page).
// Bounded: a page that never gets the SDK holds at most this many, and they
// are dropped when the plugin gives up.
const MAX_PENDING = 20;
let pending: Array<[string, Record<string, unknown>]> = [];

/** Set by the plugin once the SDK has started; what waited is sent then, in order. */
export function setAnalyticsClient(next: AnalyticsClient | null): void {
  client.value = next;
  if (!next) return;
  const waiting = pending;
  pending = [];
  for (const [name, props] of waiting) {
    try {
      next.capture(name, props);
    } catch {
      // Lost; the actions themselves succeeded.
    }
  }
}

/** The SDK will not come (blocked, offline): what waited for it is dropped. */
export function discardPendingEvents(): void {
  pending = [];
}

export function getAnalyticsClient(): AnalyticsClient | null {
  return client.value;
}

/** Whether the install has analytics settings at all (the banner and links depend on it). */
export function setAnalyticsConfigured(on: boolean): void {
  configured.value = on;
}

/**
 * Sends one event of the catalogue. Does nothing while analytics is off, not
 * loaded yet, or blocked; never throws and never waits, so a caller in a store
 * action needs no condition and no try (FR-013).
 */
export function trackEvent<K extends AnalyticsEvents>(name: K, props?: AnalyticsEventProps[K]): void {
  const c = client.value;
  if (!c) {
    if (configured.value && pending.length < MAX_PENDING) pending.push([name, props ?? {}]);
    return;
  }
  try {
    c.capture(name, props ?? {});
  } catch {
    // The service's problem, not the person's: the action itself succeeded.
  }
}

export function useAnalytics() {
  return {
    enabled: computed(() => configured.value),
    track: trackEvent,
  };
}
