<template>
  <div ref="pageEl" class="landing-page">
    <LandingHeroProvider />
    <LandingStepsProvider />
    <!-- Static but for its lights: its script waits until the reader is near. -->
    <LazyLandingConnectionsProvider :hydrate-on-visible="{ rootMargin: '300px' }" />
    <LandingCapabilitiesProvider />
    <LandingRuntimeProvider />
    <LandingStackProvider />
    <LandingCtaProvider number="06" />
  </div>
</template>

<script setup lang="ts">
// The landing has its own layout: floating navigation over a full-bleed
// scene instead of the console header. Every section below the hero reveals
// on scroll through one observer owned by this page.
definePageMeta({ layout: 'landing' });

const pageEl = ref<HTMLElement | null>(null);
useReveal(pageEl);
</script>
