<script setup lang="ts">
import type { ICreateUserData } from '#user/domain/user.types';
import { userWriteFailure } from '#user/data/userRefusal';

const userStore = useUserStore();
const auth = useAuthStore();
const submitting = ref(false);
// What the API said when it turned the account down, shown as received
// (RANCH-79): the form stays as typed, and the button is free again.
const failure = ref<string | null>(null);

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
  failure.value = null;
  let createdId: string;
  try {
    createdId = (await userStore.create(values)).id;
  } catch (err) {
    failure.value = userWriteFailure(err, 'The user was not created.');
    return;
  } finally {
    submitting.value = false;
  }
  await navigateTo(`/users/${createdId}`);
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
      :failure="failure"
      @submit="onSubmit"
      @cancel="onCancel"
    />
  </div>
</template>
