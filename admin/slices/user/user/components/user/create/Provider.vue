<script setup lang="ts">
import type { ICreateUserData } from '#user/domain/user.types';

const userStore = useUserStore();
const auth = useAuthStore();
const submitting = ref(false);

// The viewer's own row says whether their agent access is limited (RANCH-8):
// a limited Admin's new account reaches only what the Admin reaches, and the
// form says so before Create. Until the row is in, nothing is said; the API
// applies the rule either way.
const ceilingWarning = computed(() => userStore.isLimitedAdmin(auth.user));

onMounted(() => {
  if (auth.user?.role === 'Admin') {
    void userStore.fetchById(auth.user.id).catch(() => undefined);
  }
});

async function onSubmit(values: ICreateUserData) {
  submitting.value = true;
  const created = await userStore.create(values);
  submitting.value = false;
  await navigateTo(`/users/${created.id}`);
}

function onCancel() {
  navigateTo('/users');
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <PageBreadcrumbs :items="[{ label: 'Users', to: '/users' }, { label: 'Create user' }]" />

    <div>
      <h1 class="text-2xl font-semibold">Create user</h1>
      <p class="text-sm text-muted-foreground">Grant access to this workspace.</p>
    </div>

    <UserItemForm
      :submitting="submitting"
      :ceiling-warning="ceilingWarning"
      @submit="onSubmit"
      @cancel="onCancel"
    />
  </div>
</template>
