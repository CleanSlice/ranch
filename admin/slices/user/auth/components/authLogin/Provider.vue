<script setup lang="ts">
import { safeRedirect } from '#auth/utils/safeRedirect';

const authStore = useAuthStore();
const route = useRoute();
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function onSubmit(values: { email: string; password: string }) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await authStore.login(values.email, values.password);
    // Only the login *page* moves on after signing in. A sign-in from the
    // session-ended dialog stays exactly where the person was.
    if (route.path === '/login') {
      // A page asked for before signing in comes first (RANCH-31); only an
      // address inside this console is accepted. With none, the default
      // landing, which the setup middleware may turn into the setup page.
      await navigateTo(
        authStore.hasAdminAccess
          ? (safeRedirect(route.query.redirect) ?? '/agents')
          : '/access-denied',
      );
    }
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'Login failed';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-background p-6">
    <AuthForm
      :submitting="submitting"
      :error-message="errorMessage"
      @submit="onSubmit"
    />
  </div>
</template>
