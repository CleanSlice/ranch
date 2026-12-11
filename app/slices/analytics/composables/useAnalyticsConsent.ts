import { computed, ref } from 'vue';
import {
  CONSENT_KEY,
  parseConsent,
  serializeConsent,
  type ConsentChoices,
  type ConsentStates,
} from '../domain/consent';
import { getAnalyticsClient, useAnalytics } from './useAnalytics';

// One answer per page, shared by the banner, the footer link, the profile
// switch and the plugin (data-model.md, ConsentChoice).
const state = ref<ConsentStates>('unset');
const bannerOpen = ref(false);
let loaded = false;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Reads the stored answer once. Blocked storage reads as unset: the banner asks. */
export function loadConsent(): ConsentStates {
  if (loaded) return state.value;
  loaded = true;
  try {
    state.value = parseConsent(storage()?.getItem(CONSENT_KEY) ?? null);
  } catch {
    state.value = 'unset';
  }
  return state.value;
}

function choose(choice: ConsentChoices): void {
  state.value = choice;
  bannerOpen.value = false;
  try {
    storage()?.setItem(CONSENT_KEY, serializeConsent(choice, new Date()));
  } catch {
    // Storage blocked: the answer holds for this page only.
  }
  const client = getAnalyticsClient();
  if (!client) return;
  try {
    // Opting out also removes the SDK's stored id: later events are cookieless.
    if (choice === 'accepted') client.opt_in_capturing();
    else client.opt_out_capturing();
  } catch {
    // Nothing to do: the next page applies the stored answer again.
  }
}

export function useAnalyticsConsent() {
  const { enabled } = useAnalytics();
  return {
    state: computed(() => state.value),
    visible: computed(() => enabled.value && (state.value === 'unset' || bannerOpen.value)),
    allow: () => choose('accepted'),
    decline: () => choose('declined'),
    reopen: () => {
      bannerOpen.value = true;
    },
  };
}
