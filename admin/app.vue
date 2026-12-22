<template>
  <!-- Route changes show the same bar as the app console, lavender to
       copper (CLEAN-249, CLEAN-286). -->
  <NuxtLoadingIndicator
    color="linear-gradient(90deg, #c9a1e4, #f5a16b)"
    :height="2"
  />
  <!-- While the API is being updated the page stays mounted under the
       maintenance screen, out of reach of keyboard and pointer (RANCH-84). -->
  <div class="contents" :inert="maintenance.active || undefined">
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </div>
  <MaintenanceScreen />
</template>

<script setup lang="ts">
const maintenance = useMaintenanceStore();
</script>
