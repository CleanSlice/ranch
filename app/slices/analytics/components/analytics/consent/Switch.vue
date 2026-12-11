<script setup lang="ts">
/**
 * The analytics choice on the profile page (spec 047, contracts/ui.md): the
 * current answer and one switch. Off withdraws (the stored id is removed and
 * later visits are counted anonymously); on allows. Not rendered on an
 * install without analytics.
 */
const { enabled } = useAnalytics();
const consent = useAnalyticsConsent();
const on = computed(() => consent.state.value === 'accepted');

function toggle() {
  if (on.value) consent.decline();
  else consent.allow();
}
</script>

<template>
  <section v-if="enabled" class="analytics-switch flex flex-wrap items-center gap-x-4 gap-y-2">
    <div class="min-w-0 flex-[1_1_220px]">
      <p class="m-0 text-sm font-medium">{{ $t('analytics.consent.switchLabel') }}</p>
      <p class="m-0 mt-1 text-xs text-muted-foreground">
        {{ on ? $t('analytics.consent.statusAccepted') : $t('analytics.consent.statusDeclined') }}
      </p>
    </div>
    <button
      type="button"
      role="switch"
      :aria-checked="on"
      :aria-label="$t('analytics.consent.switchLabel')"
      class="analytics-switch__track"
      :class="{ 'analytics-switch__track--on': on }"
      data-testid="analytics-consent-switch"
      @click="toggle"
    >
      <span class="analytics-switch__thumb" aria-hidden="true" />
    </button>
  </section>
</template>

<style scoped>
.analytics-switch {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  background: rgba(22, 17, 28, 0.72);
  padding: 14px 18px 14px 26px;
}
@media (max-width: 479px) {
  .analytics-switch {
    padding-inline: 18px;
  }
}
.analytics-switch__track {
  position: relative;
  flex: none;
  width: 44px;
  height: 26px;
  border-radius: 9999px;
  background: var(--muted);
  border: 1px solid var(--border);
  transition: background-color 0.15s;
}
.analytics-switch__track--on {
  background: var(--primary);
}
.analytics-switch__track:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.analytics-switch__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--background);
  transition: transform 0.15s;
}
.analytics-switch__track--on .analytics-switch__thumb {
  transform: translateX(18px);
}
@media (prefers-reduced-motion: reduce) {
  .analytics-switch__track,
  .analytics-switch__thumb {
    transition: none;
  }
}
</style>
