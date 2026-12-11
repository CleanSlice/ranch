<script setup lang="ts">
/**
 * The analytics question (spec 047, contracts/ui.md). Exists only on an
 * install with analytics on, only in the browser, and only until the visitor
 * answers or reopens it from the footer. Allow and Decline are the same
 * button, side by side: declining is one click, like accepting (SC-006).
 */
const consent = useAnalyticsConsent();
const route = useRoute();

// Where the doc that lists what is collected lives; a script constant, so no
// address travels in the translations.
const MORE_URL = 'https://github.com/CleanSlice/ranch/blob/main/docs/operations/analytics.md';

// A chat's composer sits at the bottom of these pages; the banner rises above
// it instead of covering it.
const overComposer = computed(() => /^(\/[a-z]{2})?\/(chats|agents)\//.test(route.path));
</script>

<template>
  <ClientOnly>
    <section
      v-if="consent.visible.value"
      class="analytics-consent"
      :class="{ 'analytics-consent--raised': overComposer }"
      role="region"
      :aria-label="$t('analytics.consent.label')"
      data-testid="analytics-consent"
    >
      <p class="m-0 text-sm leading-relaxed">
        {{ $t('analytics.consent.text') }}
        <a
          :href="MORE_URL"
          target="_blank"
          rel="noopener"
          class="underline underline-offset-2 hover:text-foreground"
        >{{ $t('analytics.consent.more') }}</a>
      </p>
      <div class="mt-3 flex gap-2">
        <button
          type="button"
          class="analytics-consent__btn"
          data-testid="analytics-consent-allow"
          @click="consent.allow()"
        >
          {{ $t('analytics.consent.allow') }}
        </button>
        <button
          type="button"
          class="analytics-consent__btn"
          data-testid="analytics-consent-decline"
          @click="consent.decline()"
        >
          {{ $t('analytics.consent.decline') }}
        </button>
      </div>
    </section>
  </ClientOnly>
</template>

<style scoped>
.analytics-consent {
  position: fixed;
  z-index: 60;
  right: 16px;
  bottom: 16px;
  width: min(420px, calc(100vw - 32px));
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--background);
  color: var(--muted-foreground);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
}
.analytics-consent--raised {
  /* Above the chat composer, whose tallest state is about 96 px. */
  bottom: 120px;
}
.analytics-consent__btn {
  flex: 1 1 0;
  min-height: 44px;
  border: 1px solid var(--border);
  border-radius: 9999px;
  background: transparent;
  color: var(--foreground);
  font-size: 0.875rem;
  font-weight: 600;
  transition: background-color 0.15s;
}
.analytics-consent__btn:hover {
  background: var(--muted);
}
.analytics-consent__btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
</style>
