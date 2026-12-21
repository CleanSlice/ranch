import type { PostHogConfig } from 'posthog-js';
import { useAuthStore } from '#auth/stores/auth';
import { identityAction } from '../domain/identity';
import { OPT_OUT_KEY, optOutStoredValue, resolveOptOut } from '../domain/optOut';
import { pageViewProps } from '../domain/pagePath';
import { scrubEvent } from '../domain/scrub';
import { readAnalyticsSettings } from '../domain/settings';
import {
  discardPendingEvents,
  setAnalyticsClient,
  setAnalyticsConfigured,
  type AnalyticsClient,
} from '../composables/useAnalytics';
import { loadConsent, useAnalyticsConsent } from '../composables/useAnalyticsConsent';

/**
 * Product analytics (RANCH-56, spec 047; why each choice: research.md).
 *
 * Off unless the install set both run-time values: then this returns before
 * anything is imported, and the SDK is never downloaded (FR-001). On, the SDK
 * is imported after the page is shown, so the first paint does not wait for
 * it, and any failure leaves the console exactly as it is with analytics off
 * (FR-013). Client only: a server-rendered page sends nothing (FR-014).
 */
export default defineNuxtPlugin({
  name: 'analytics',
  setup(nuxtApp) {
    const settings = readAnalyticsSettings(useRuntimeConfig().public);
    setAnalyticsConfigured(settings.enabled);
    if (!settings.enabled) return;

    loadConsent();
    // A browser marked with `?analytics=off` (agents, the team) imports nothing
    // and sends nothing. The banner and the stored answer behave as before, so
    // the page looks the same as a visitor's.
    if (optedOut()) return;
    // Taken here, inside the plugin's context: after the SDK's import has
    // been awaited, the Nuxt context is gone.
    const ctx: StartContext = { router: useRouter(), auth: useAuthStore() };
    nuxtApp.hook('app:mounted', () => {
      void start(settings.host, settings.key, ctx);
    });
  },
});

/** Reads and remembers the opt-out marker (RANCH-87). Blocked storage: the address alone decides. */
function optedOut(): boolean {
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  let stored: string | null = null;
  try {
    stored = storage?.getItem(OPT_OUT_KEY) ?? null;
  } catch {
    stored = null;
  }
  const { off, write } = resolveOptOut(window.location.search, stored);
  try {
    if (write === 'set') storage?.setItem(OPT_OUT_KEY, optOutStoredValue());
    if (write === 'clear') storage?.removeItem(OPT_OUT_KEY);
  } catch {
    // Not remembered: the marker holds for this page only.
  }
  return off;
}

// Type-only: checks every option name and value against the SDK, bundles nothing.
type Sdk = AnalyticsClient & { init: (key: string, options: Partial<PostHogConfig>) => unknown };

interface StartContext {
  router: ReturnType<typeof useRouter>;
  auth: ReturnType<typeof useAuthStore>;
}

async function start(host: string, key: string, { router, auth }: StartContext): Promise<void> {
  let posthog: Sdk;
  try {
    posthog = (await import('posthog-js')).default as unknown as Sdk;
  } catch {
    discardPendingEvents();
    return; // Blocked or offline: analytics stays off for this page.
  }

  const origin = window.location.origin;
  try {
    posthog.init(key, {
      api_host: host,
      // Counted before an answer and after a refusal, without anything stored
      // in the browser; remembered only after "Allow" (research R2). The
      // analytics project must have cookieless tracking enabled.
      cookieless_mode: 'on_reject',
      opt_out_capturing_by_default: true,
      person_profiles: 'identified_only',
      // Every automatic capture is off in code: the project's own settings may
      // have them on for other products, and in this console element text and
      // recordings are conversations (research R3, FR-007a, FR-011).
      autocapture: false,
      rageclick: false,
      capture_pageview: false, // sent below, from the route pattern (R4)
      capture_pageleave: false,
      disable_session_recording: true,
      capture_performance: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_exceptions: false, // errors go to error tracking, once
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      // No remote config, flags or extra scripts from the analytics host, so
      // nothing set there can switch a capture back on.
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      before_send: (event) => (event ? scrubEvent(event, origin) : null),
    });
  } catch {
    discardPendingEvents();
    return;
  }

  const consent = useAnalyticsConsent();
  try {
    if (consent.state.value === 'accepted') posthog.opt_in_capturing();
  } catch {
    // Applied again on the next page.
  }
  setAnalyticsClient(posthog);

  // Identity: only with consent, by account id and role, never email or name
  // (FR-007). Re-evaluated when the account or the answer changes.
  let identifiedAs: string | null = null;
  const syncIdentity = () => {
    const userId = auth.user?.id ?? null;
    const next = consent.state.value === 'accepted' ? userId : null;
    const action = identityAction(identifiedAs, next, 'accepted');
    try {
      if (action === 'reset' || action === 'reset-identify') {
        // reset() returns consent to the default, so the answer is applied
        // again after it, never before (research R2).
        posthog.reset();
        if (consent.state.value === 'accepted') posthog.opt_in_capturing();
      }
      if ((action === 'identify' || action === 'reset-identify') && next && auth.user) {
        posthog.identify(next, { role: auth.user.role });
      }
    } catch {
      return;
    }
    identifiedAs = next;
  };
  syncIdentity();
  watch(() => auth.user?.id ?? null, syncIdentity, { flush: 'sync' });
  watch(consent.state, syncIdentity);

  // Page views from the route pattern, so no id or token rides along.
  const view = (route: Parameters<typeof pageViewProps>[0]) => {
    try {
      posthog.capture('$pageview', { ...pageViewProps(route, origin) });
    } catch {
      // Lost page view; the page itself is fine.
    }
  };
  view(router.currentRoute.value);
  router.afterEach((to, from, failure) => {
    if (failure || to.path === from.path) return;
    view(to);
  });
}
