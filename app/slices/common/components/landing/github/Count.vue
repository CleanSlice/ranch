<script setup lang="ts">
const { stars } = useGithubStars();
const format = useFormat();
const label = computed(() => (stars.value === null ? null : format.compact(stars.value)));
</script>

<template>
  <!-- The star count beside a GitHub button. Its place is there from the start,
       so the number arrives without moving the words or what stands around the
       button. No answer from GitHub leaves the place empty. -->
  <span class="land-gh-count" :aria-label="label === null ? undefined : $t('landing_nav.stars', { count: label }, stars ?? 0)">
    <span aria-hidden="true">{{ label ?? '\u00a0' }}</span>
  </span>
</template>

<style scoped>
.land-gh-count {
  display: inline-block;
  /* shortcut: holds three characters, up to 999 stars; widen it before that. */
  min-width: 3ch;
  margin-left: 0.6rem;
  font-family: var(--land-mono);
  font-size: 0.85em;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
</style>
