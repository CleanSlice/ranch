<script setup lang="ts">
// The first screens after signing up (RANCH-156). The page is its own: no
// sidebar and no header, so the session-ended dialog is mounted here.
definePageMeta({ layout: false });

const { t } = useI18n();
useHead({ title: () => t('onboarding.page_title') });
</script>

<template>
  <div>
    <OnboardingProvider />
    <AuthSessionEndedProvider />
  </div>
</template>
