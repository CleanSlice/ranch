<script setup lang="ts">
import {
  UserRoleTypes,
  type ICreateUserData,
  type IUpdateUserData,
} from '#user/domain/user.types';
import { partState } from '#common/utils/partState';
import { userWriteFailure } from '#user/data/userRefusal';

const props = defineProps<{ id: string }>();
const userStore = useUserStore();

// Loading state from the request, content from the store (docs/state.md).
// The request is not waited for (RANCH-40). The form takes its values when it
// mounts, so it is shown only once this request has answered.
const { status, refresh: reload } = useAsyncData(
  `admin-user-edit-${props.id}`,
  () => userStore.fetchById(props.id),
  { lazy: true },
);
const user = computed(() => userStore.byId(props.id));
const part = computed(() =>
  partState({
    status: status.value,
    hasContent: status.value === 'success' && !!user.value,
  }),
);

const roleLocked = computed(() => user.value?.role === UserRoleTypes.Owner);

const submitting = ref(false);
// What the API said when it turned the change down, shown as received
// (RANCH-79).
const failure = ref<string | null>(null);

async function onSubmit(values: ICreateUserData) {
  if (!user.value) return;

  const patch: IUpdateUserData = {};
  if (values.name && values.name !== user.value.name) patch.name = values.name;
  if (values.email && values.email !== user.value.email) patch.email = values.email;
  if (values.password) patch.password = values.password;

  const roleChanged = !roleLocked.value && values.role !== user.value.role;
  const profileChanged = Object.keys(patch).length > 0;

  if (!roleChanged && !profileChanged) {
    await navigateTo(`/users/${props.id}`);
    return;
  }

  submitting.value = true;
  failure.value = null;
  try {
    if (profileChanged) await userStore.update(props.id, patch);
    if (roleChanged) await userStore.updateRole(props.id, values.role);
  } catch (err) {
    failure.value = userWriteFailure(err, 'The user was not saved.');
    return;
  } finally {
    submitting.value = false;
  }
  await navigateTo(`/users/${props.id}`);
}

function onCancel() {
  navigateTo(`/users/${props.id}`);
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <PageBreadcrumbs :items="[{ label: 'Users', to: '/users' }, { label: user?.name ?? '…', to: `/users/${id}` }, { label: 'Edit' }]" />

    <LoadingForm v-if="part.state === 'loading'" :fields="4" />

    <LoadingFailed v-else-if="part.state === 'failed'" what="This user" @retry="reload()" />

    <template v-else-if="part.state === 'shown' && user">
      <div>
        <h1 class="text-2xl font-semibold">Edit {{ user.name }}</h1>
        <p class="text-sm text-muted-foreground">Update profile and role. The Owner role cannot be changed.</p>
      </div>

      <UserItemForm
        mode="edit"
        :submitting="submitting"
        :role-locked="roleLocked"
        :failure="failure"
        :initial-values="{
          name: user.name,
          email: user.email,
          password: '',
          role: user.role,
        }"
        @submit="onSubmit"
        @cancel="onCancel"
      />
    </template>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      User not found.
    </div>
  </div>
</template>
