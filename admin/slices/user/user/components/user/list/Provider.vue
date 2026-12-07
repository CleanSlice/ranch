<script setup lang="ts">
import { UserStatusTypes, UserRoleTypes, type IUserData } from '#user/domain/user.types';
import { pages } from '#user/pages';
import { accessBadges } from '#agentAccess/utils/outcome';
import { partState } from '#common/utils/partState';

const userStore = useUserStore();

// Loading state from the request, rows from the store (docs/state.md): a
// save in the access editor moves the badge of the same record.
const { users } = storeToRefs(userStore);
// The request is not waited for (RANCH-40): the page is on screen at once,
// and rows already in the store are shown while it refreshes them.
const { status, refresh } = useAsyncData('admin-users', () => userStore.fetchAll(), {
  lazy: true,
});
const part = computed(() =>
  partState({ status: status.value, hasContent: users.value.length > 0 }),
);

const statusVariant: Record<UserStatusTypes, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  [UserStatusTypes.Active]: 'default',
  [UserStatusTypes.Invited]: 'secondary',
  [UserStatusTypes.Disabled]: 'outline',
};

const pendingRemoval = ref<IUserData | null>(null);
const confirmRemoveOpen = computed({
  get: () => pendingRemoval.value !== null,
  set: (v: boolean) => {
    if (!v) pendingRemoval.value = null;
  },
});

async function onRemove() {
  const user = pendingRemoval.value;
  if (!user) return;
  pendingRemoval.value = null;
  await userStore.remove(user.id);
  await refresh();
}
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="part.state">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-2xl font-semibold">Users</h1>
        <p class="text-sm text-muted-foreground">People with access to this workspace.</p>
      </div>
      <Button as-child>
        <NuxtLink :to="pages.userCreate">Create user</NuxtLink>
      </Button>
    </div>

    <LoadingFailed
      v-if="part.refreshFailed"
      quiet
      :busy="status === 'pending'"
      @retry="refresh()"
    />

    <LoadingTable
      v-if="part.state === 'loading'"
      :columns="['Name', 'Role', 'Status', 'Joined', 'Actions']"
    />

    <LoadingFailed v-else-if="part.state === 'failed'" what="Users" @retry="refresh()" />

    <div v-else-if="users.length">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead class="text-right">Joined</TableHead>
            <TableHead class="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="user in users"
            :key="user.id"
            class="cursor-pointer"
            @click="navigateTo(pages.user.replace(':id', user.id))"
          >
            <TableCell>
              <div class="flex items-center gap-3">
                <Avatar class="size-8">
                  <AvatarFallback>{{ user.initials }}</AvatarFallback>
                </Avatar>
                <div>
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span class="font-medium">{{ user.name }}</span>
                    <span
                      v-if="user.agentAccess"
                      class="flex flex-wrap items-center gap-1"
                      :data-user-access="user.agentAccess.kind"
                    >
                      <Badge
                        v-if="accessBadges(user.agentAccess).restricted"
                        variant="outline"
                        data-user-access-restricted
                      >
                        Restricted
                      </Badge>
                      <Badge
                        v-if="accessBadges(user.agentAccess).needsReview"
                        variant="outline"
                        class="border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                        data-user-access-review
                      >
                        Needs review
                      </Badge>
                    </span>
                  </div>
                  <div class="text-xs text-muted-foreground">{{ user.email }}</div>
                </div>
              </div>
            </TableCell>
            <TableCell>
              <Badge variant="secondary">{{ user.role }}</Badge>
            </TableCell>
            <TableCell>
              <Badge :variant="statusVariant[user.status]" class="capitalize">
                {{ user.status }}
              </Badge>
            </TableCell>
            <TableCell>
              <DateTimeAgo :date="user.createdAt" />
            </TableCell>
            <TableCell @click.stop>
              <div class="flex justify-end gap-2">
                <Button size="sm" variant="outline"
                @click="navigateTo(pages.userEdit.replace(':id', user.id))"
                >Edit</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  class="text-destructive"
                  :disabled="user.role === UserRoleTypes.Owner"
                  @click="pendingRemoval = user"
                >
                  Remove
                </Button>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      No users.
    </div>

    <ConfirmDialog
      v-model:open="confirmRemoveOpen"
      title="Remove user"
      :description="pendingRemoval ? `Permanently remove ${pendingRemoval.name} (${pendingRemoval.email})? They will lose all access immediately.` : ''"
      confirm-label="Remove user"
      @confirm="onRemove"
    />
  </div>
</template>
