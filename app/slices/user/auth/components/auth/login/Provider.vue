<script setup lang="ts">
const route = useRoute();
const authStore = useAuthStore();
const localePath = useLocalePath();
const { enabled: registrationEnabled, refresh: refreshRegistration } =
  useRegistrationEnabled();

// In the browser only (RANCH-46): the sign-in page renders on the server,
// which asks the API nothing.
await useAsyncData(
  'app-auth-login-registration-enabled',
  () => refreshRegistration(),
  { server: false },
);

const submitting = ref(false);
const errorMessage = ref<string | null>(null);
const errorKey = ref<string | null>(null);
const failed = ref(false);

async function onSubmit(values: { email: string; password: string }) {
  submitting.value = true;
  errorMessage.value = null;
  errorKey.value = null;
  failed.value = false;
  try {
    await authStore.login(values.email, values.password);
    useAnalytics().track('login_completed');
    const target =
      typeof route.query.redirect === 'string' &&
      route.query.redirect.startsWith('/') &&
      !route.query.redirect.startsWith('//')
        ? route.query.redirect
        : localePath('/agents');
    await navigateTo(target);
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
  <AuthCommonForm
    mode="login"
    variant="gate"
    :submitting="submitting"
    :error-message="errorMessage"
    :error-key="errorKey"
    :failed="failed"
    :registration-enabled="registrationEnabled"
    @submit="onSubmit"
  />
</template>
