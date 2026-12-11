<script setup lang="ts">
import { UserStatusTypes, UserRoleTypes } from '#user/domain/user.types';
import { formatDate } from '#common/utils/format';
import { partState } from '#common/utils/partState';

const props = defineProps<{ id: string }>();
const userStore = useUserStore();

// Loading state from the request, content from the store (docs/state.md):
// the access editor below writes the mark into this same record.
// Not waited for (RANCH-40): a user already in the store is shown at once.
const { status, refresh: reload } = useAsyncData(
  `admin-user-${props.id}`,
  () => userStore.fetchById(props.id),
  { lazy: true },
);
const user = computed(() => userStore.byId(props.id));
const part = computed(() => partState({ status: status.value, hasContent: !!user.value }));

const statusVariant: Record<UserStatusTypes, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  [UserStatusTypes.Active]: 'default',
  [UserStatusTypes.Invited]: 'secondary',
  [UserStatusTypes.Disabled]: 'outline',
};

// The Access section speaks of the person by first name (specs/048).
const firstName = computed(() => {
  const full = (user.value?.name || user.value?.email || '').trim();
  return full.split(/\s+/)[0] || 'This user';
});
// Templates and the agent quota are a User's (contracts/ui.md): for any
// other account the section shows only agent access, as before.
const isUserAccount = computed(() => user.value?.role === UserRoleTypes.User);

const confirmRemoveOpen = ref(false);

async function onRemove() {
  if (!user.value) return;
  await userStore.remove(user.value.id);
  await navigateTo('/users');
}
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="part.state">
    <PageBreadcrumbs :items="[{ label: 'Users', to: '/users' }, { label: user?.name ?? '…' }]" />

    <LoadingRecord v-if="part.state === 'loading'" avatar :cards="2" />

    <LoadingFailed v-else-if="part.state === 'failed'" what="This user" @retry="reload()" />

    <template v-else-if="user">
      <div class="flex items-start justify-between gap-4">
        <div class="flex items-center gap-4">
          <Avatar class="size-14">
            <AvatarFallback class="text-base">{{ user.initials }}</AvatarFallback>
          </Avatar>
          <div>
            <h1 class="text-2xl font-semibold">{{ user.name }}</h1>
            <p class="text-sm text-muted-foreground">{{ user.email }}</p>
          </div>
        </div>
        <div class="flex gap-2">
          <Button variant="outline" @click="navigateTo(`/users/${user.id}/edit`)">Edit</Button>
          <Button
            variant="ghost"
            class="text-destructive"
            :disabled="user.role === UserRoleTypes.Owner"
            @click="confirmRemoveOpen = true"
          >
            Remove
          </Button>
        </div>
      </div>

      <ConfirmDialog
        v-model:open="confirmRemoveOpen"
        title="Remove user"
        :description="`Permanently remove ${user.name} (${user.email})? They will lose all access immediately.`"
        confirm-label="Remove user"
        @confirm="onRemove"
      />

      <Card>
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>Access and membership details.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <dt class="text-xs text-muted-foreground">Role</dt>
              <dd class="mt-1">
                <Badge variant="secondary">{{ user.role }}</Badge>
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground">Status</dt>
              <dd class="mt-1">
                <Badge :variant="statusVariant[user.status]" class="capitalize">{{ user.status }}</Badge>
              </dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground">Joined</dt>
              <dd class="mt-1 text-sm">{{ formatDate(user.createdAt) }}</dd>
            </div>
            <div>
              <dt class="text-xs text-muted-foreground">ID</dt>
              <dd class="mt-1 text-sm text-muted-foreground">{{ user.id }}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <section class="flex flex-col gap-4" aria-labelledby="user-access-heading" data-user-access>
        <div>
          <h2 id="user-access-heading" class="text-lg font-semibold">Access</h2>
          <p class="text-sm text-muted-foreground">
            What {{ firstName }} can reach. Open a card to change it.
          </p>
        </div>

        <AgentAccessEditor :user-id="user.id" />

        <div v-if="isUserAccount" class="grid grid-cols-1 gap-4 md:grid-cols-2">
          <TemplateAccessCard :user-id="user.id" :first-name="firstName" />
          <AgentQuotaCard :user-id="user.id" :first-name="firstName" />
        </div>
      </section>
    </template>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      User not found.
    </div>
  </div>
</template>
