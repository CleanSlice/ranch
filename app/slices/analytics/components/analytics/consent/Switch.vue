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
  <LayoutSwitchRow
    v-if="enabled"
    :on="on"
    :label="$t('analytics.consent.switchLabel')"
    :hint="on ? $t('analytics.consent.statusAccepted') : $t('analytics.consent.statusDeclined')"
    data-testid="analytics-consent-switch"
    @toggle="toggle"
  />
</template>
