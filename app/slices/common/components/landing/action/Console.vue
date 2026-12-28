<script setup lang="ts">
defineProps<{
  /** The header's size. */
  bar?: boolean;
}>();
</script>

<template>
  <!-- "Open console", the same button wherever the landing offers it. -->
  <NuxtLinkLocale to="/agents" class="land-btn land-btn--main" :class="{ 'land-btn--bar': bar }">
    {{ $t('landing_nav.open_console') }}
    <Icon name="arrow-right" :size="16" aria-hidden="true" />
  </NuxtLinkLocale>
</template>
