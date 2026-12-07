<template>
  <!-- The star count beside a GitHub button. Nothing at all until the number
       is known: the button reads fine without it. -->
  <span v-if="stars !== null" class="land-gh-count" :aria-label="$t('landing_nav.stars', { count: label }, stars)">
    <span aria-hidden="true">{{ label }}</span>
  </span>
</template>

<script setup lang="ts">
const { stars } = useGithubStars();
const format = useFormat();
const label = computed(() => format.compact(stars.value));
</script>

<style scoped>
.land-gh-count {
  display: inline-flex;
  align-items: center;
  height: 1.35rem;
  padding: 0 0.5rem;
  border-radius: 999px;
  font-family: var(--land-mono);
  font-size: 0.72rem;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  background: color-mix(in srgb, currentColor 14%, transparent);
}
</style>
