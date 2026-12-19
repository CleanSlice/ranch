import { defineStore } from 'pinia';
import {
  DEFAULT_RETRY_MS,
  probeHealth,
  type HealthVerdict,
} from '#maintenance/domain/healthProbe';

// Module scope, like the auth store's refresh: one probe on the wire and one
// timer for the whole tab, however many requests failed at once.
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let checkInFlight: Promise<HealthVerdict> | null = null;

/**
 * The API is being updated (RANCH-84).
 *
 * Anything that lost the API (a request with no answer, a 502-504, a session
 * refresh that never came back) calls `check()`. One probe of `/health` says
 * whether the edge reports maintenance; only then is the screen up. While it
 * is up the store looks again on the edge's `Retry-After`, and when `/health`
 * answers 200 it goes down and `recoveredAt` moves, which the auth plugin
 * watches to bring the session and the page back.
 *
 * Twin of `admin/slices/setup/maintenance/stores/maintenance.ts`: the same code, changed together.
 */
export const useMaintenanceStore = defineStore('maintenance', () => {
  const apiUrl = ref('');
  const active = ref(false);
  /** When the screen went up this time; null while the API is fine. */
  const since = ref<number | null>(null);
  /** When the next automatic check runs; null when none is scheduled. */
  const nextCheckAt = ref<number | null>(null);
  const checking = ref(false);
  /** Checks made since the screen went up, the first one not counted. */
  const checks = ref(0);
  /** Moves each time the API comes back after the screen was up. */
  const recoveredAt = ref<number | null>(null);

  /** Set once by the api plugin, which knows the API's address. */
  function configure(url: string) {
    apiUrl.value = url;
  }

  function clearPoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    nextCheckAt.value = null;
  }

  function schedule(delayMs: number) {
    clearPoll();
    nextCheckAt.value = Date.now() + delayMs;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void check(true);
    }, delayMs);
  }

  function enter(retryAfterMs: number) {
    if (active.value) {
      checks.value += 1;
    } else {
      active.value = true;
      since.value = Date.now();
      checks.value = 0;
    }
    schedule(retryAfterMs);
  }

  function leave() {
    clearPoll();
    active.value = false;
    since.value = null;
    checks.value = 0;
    recoveredAt.value = Date.now();
  }

  /**
   * Ask the edge once; deduped. Safe to call from anywhere, any number of
   * times: while the screen is up, every failing request of the page would
   * otherwise send a probe of its own, so only the store's timer and the
   * person's own "check now" (`force`) ask again then.
   */
  function check(force = false): Promise<HealthVerdict> {
    if (!import.meta.client || !apiUrl.value) {
      return Promise.resolve('unreachable');
    }
    if (active.value && !force && !checkInFlight) {
      return Promise.resolve('maintenance');
    }
    if (!checkInFlight) {
      checking.value = true;
      checkInFlight = probeHealth(apiUrl.value)
        .then(({ verdict, retryAfterMs }) => {
          if (verdict === 'maintenance') {
            enter(retryAfterMs ?? DEFAULT_RETRY_MS);
          } else if (active.value) {
            // Up: the update is over. Unreachable while the screen is up: the
            // person's network went too, so keep the screen and keep looking.
            if (verdict === 'up') leave();
            else schedule(DEFAULT_RETRY_MS);
          }
          return verdict;
        })
        .finally(() => {
          checkInFlight = null;
          checking.value = false;
        });
    }
    return checkInFlight;
  }

  /** Not account data: signing out or in leaves it as it is (docs/state.md). */
  function resetForAccount() {}

  return {
    active,
    since,
    nextCheckAt,
    checking,
    checks,
    recoveredAt,
    configure,
    check,
    resetForAccount,
  };
});
