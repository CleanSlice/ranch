<script setup lang="ts">
definePageMeta({ layout: 'auth' });

// First step of the sign-up funnel (spec 047); nothing when analytics is off.
const { track } = useAnalytics();
onMounted(() => track('signup_viewed'));
</script>

<template>
  <AuthRegisterProvider />
</template>
