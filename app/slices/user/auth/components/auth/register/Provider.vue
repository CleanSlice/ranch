<script setup lang="ts">
import { returnPath } from '#auth/utils/returnPath';

const route = useRoute();
const localePath = useLocalePath();
const authStore = useAuthStore();
const { enabled, refresh, loading } = useRegistrationEnabled();
const { track } = useAnalytics();

// In the browser only (RANCH-46): the sign-up page renders on the server.
await useAsyncData('app-auth-registration-enabled', () => refresh(), { server: false });

const submitting = ref(false);
const errorMessage = ref<string | null>(null);
const errorKey = ref<string | null>(null);
const failed = ref(false);

async function onSubmit(values: {
  name?: string;
  email: string;
  password: string;
}) {
  if (!enabled.value || !values.name) return;
  submitting.value = true;
  errorMessage.value = null;
  errorKey.value = null;
  failed.value = false;
  try {
    // The funnel's steps, never the form's values (spec 047).
    track('signup_submitted');
    await authStore.register(values.name, values.email, values.password);
    track('signup_completed');
    // Sent here from the middle of something (an MCP client's sign-in): back
    // to it. Otherwise the new account starts with its first agent (RANCH-156).
    await navigateTo(returnPath(route.query.redirect) ?? localePath('/onboarding'));
  } catch (err: unknown) {
    // The gateway maps every failure to an AuthError: what the API said, as
    // received, and the key for what the console says when it said nothing.
    const e = err as { serverMessage?: string | null; messageKey?: string };
    failed.value = true;
    errorMessage.value = e?.serverMessage ?? null;
    errorKey.value = e?.messageKey ?? null;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div v-if="loading" class="flex items-center justify-center py-16">
    <Icon name="loader-2" :size="24" class="animate-spin text-[#8a7f94]" />
  </div>

  <div v-else-if="!enabled">
    <div class="rounded-2xl border border-[#1a1421]/10 bg-white p-6 text-center">
      <div
        class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#efeaf3] text-[#6e6478]"
      >
        <Icon name="lock" :size="22" />
      </div>
      <h1 class="mt-4 text-lg font-semibold text-[#1a1421]">{{ $t('account.closed_title') }}</h1>
      <p class="mt-1.5 text-sm text-[#6e6478]">
        {{ $t('account.closed_body') }}
      </p>
      <NuxtLinkLocale
        to="/login"
        class="mt-5 inline-flex h-11 items-center gap-1.5 rounded-full bg-[#1a1421] text-[#f8f5fa] px-5 text-sm font-semibold hover:bg-[#2a2033] transition"
      >
        {{ $t('account.closed_cta') }}
        <Icon name="arrow-right" :size="14" />
      </NuxtLinkLocale>
    </div>
  </div>

  <AuthCommonForm
    v-else
    mode="register"
    variant="gate"
    :submitting="submitting"
    :error-message="errorMessage"
    :error-key="errorKey"
    :failed="failed"
    :registration-enabled="true"
    @submit="onSubmit"
  />
</template>
