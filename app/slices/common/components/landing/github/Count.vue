<script setup lang="ts">
const { stars } = useGithubStars();
const format = useFormat();
const label = computed(() => format.compact(stars.value));
</script>

<template>
  <!-- The star count beside a GitHub button. Nothing at all until the number
       is known: the button reads fine without it. -->
  <span v-if="stars !== null" class="land-gh-count" :aria-label="$t('landing_nav.stars', { count: label }, stars)">
    <span aria-hidden="true">{{ label }}</span>
  </span>
</template>

<style scoped>
.land-gh-count {
  margin-left: 0.6rem;
  font-family: var(--land-mono);
  font-size: 0.85em;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
</style>
