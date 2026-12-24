<script setup lang="ts">
// The page says which language it is in, and keeps saying so after a switch:
// screen readers pick their voice from it, and a browser decides from it
// whether to offer a translation.
const { locale } = useI18n();
useHead({ htmlAttrs: { lang: locale } });
const maintenanceShown = useMaintenanceShown();
useFeedNotices();
</script>

<template>
  <!-- Route changes show a bar in the console's two colours, lavender to
       copper (CLEAN-249). -->
  <NuxtLoadingIndicator
    color="linear-gradient(90deg, #c9a1e4, #f5a16b)"
    :height="2"
  />
  <!-- While the API is being updated the page stays mounted under the
       maintenance screen, out of reach of keyboard and pointer (RANCH-84). -->
  <div class="contents" :inert="maintenanceShown || undefined">
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </div>
  <MaintenanceScreen />
  <!-- The analytics question (RANCH-56): here once, so every layout has it;
       renders nothing on an install without analytics. -->
  <AnalyticsConsentBanner />
</template>
