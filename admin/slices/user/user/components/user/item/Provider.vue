<script setup lang="ts">
import { Check, Copy } from 'lucide-vue-next';
import { UserStatusTypes, UserRoleTypes } from '#user/domain/user.types';
import { formatDate } from '#common/utils/format';
import { partState } from '#common/utils/partState';
import { originLine } from '#user/utils/origin';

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

// The pills under the name (RANCH-65 prototype): green for an active
// account, amber for one still invited, grey for a disabled one.
const statusPill: Record<UserStatusTypes, string> = {
  [UserStatusTypes.Active]: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  [UserStatusTypes.Invited]: 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  [UserStatusTypes.Disabled]: 'bg-muted text-muted-foreground',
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

const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

async function copyId() {
  if (!user.value) return;
  try {
    await navigator.clipboard?.writeText(user.value.id);
  } catch {
    return;
  }
  copied.value = true;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => (copied.value = false), 1400);
}
onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <div class="flex flex-col gap-7" :data-load-state="part.state">
    <PageBreadcrumbs :items="[{ label: 'Users', to: '/users' }, { label: user?.name ?? '…' }]" />

    <LoadingRecord v-if="part.state === 'loading'" avatar :cards="2" />

    <LoadingFailed v-else-if="part.state === 'failed'" what="This user" @retry="reload()" />

    <template v-else-if="user">
      <header class="flex flex-wrap items-center justify-between gap-5">
        <div class="flex min-w-0 items-center gap-4">
          <Avatar class="size-16 shrink-0">
            <AvatarFallback class="text-xl font-semibold">{{ user.initials }}</AvatarFallback>
          </Avatar>
          <div class="flex min-w-0 flex-col gap-1.5">
            <h1 class="text-3xl leading-tight font-semibold tracking-tight break-words">{{ user.name }}</h1>
            <div class="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
              <span class="break-all">{{ user.email }}</span>
              <span class="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground/80" data-user-role>
                {{ user.role }}
              </span>
              <span
                class="rounded-full px-2.5 py-0.5 text-xs font-medium capitalize"
                :class="statusPill[user.status]"
                data-user-status
              >
                {{ user.status }}
              </span>
            </div>
          </div>
        </div>
        <div class="flex gap-2.5">
          <Button variant="outline" class="h-10 px-4" @click="navigateTo(`/users/${user.id}/edit`)">Edit</Button>
          <Button
            variant="ghost"
            class="h-10 px-4 text-destructive hover:text-destructive"
            :disabled="user.role === UserRoleTypes.Owner"
            @click="confirmRemoveOpen = true"
          >
            Remove
          </Button>
        </div>
      </header>

      <ConfirmDialog
        v-model:open="confirmRemoveOpen"
        title="Remove user"
        :description="`Permanently remove ${user.name} (${user.email})? They will lose all access immediately.`"
        confirm-label="Remove user"
        @confirm="onRemove"
      />

      <section aria-label="Account" class="rounded-2xl border bg-card px-6 py-5 text-card-foreground">
        <dl class="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-6 gap-y-4">
          <div>
            <dt class="text-xs text-muted-foreground">Role</dt>
            <dd class="mt-1.5 text-[15px] font-medium">{{ user.role }}</dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">Status</dt>
            <dd class="mt-1.5 text-[15px] font-medium capitalize">{{ user.status }}</dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">Joined</dt>
            <dd class="mt-1.5 text-[15px] font-medium">{{ formatDate(user.createdAt) }}</dd>
          </div>
          <div>
            <dt class="text-xs text-muted-foreground">Account</dt>
            <dd class="mt-1.5 text-[15px] font-medium" data-user-origin-line>{{ originLine(user) }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-xs text-muted-foreground">ID</dt>
            <dd class="mt-1.5 flex min-w-0 items-center gap-2">
              <span class="truncate font-mono text-[13px] text-foreground/80" :title="user.id">{{ user.id }}</span>
              <button
                type="button"
                class="flex size-7 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                :aria-label="copied ? 'ID copied' : 'Copy ID'"
                data-user-copy-id
                @click="copyId"
              >
                <Check v-if="copied" class="size-3.5" aria-hidden="true" />
                <Copy v-else class="size-3.5" aria-hidden="true" />
              </button>
            </dd>
          </div>
        </dl>
      </section>

      <section class="flex flex-col gap-4" aria-labelledby="user-access-heading" data-user-access>
        <div class="flex flex-col gap-1">
          <h2 id="user-access-heading" class="text-xl font-semibold tracking-tight">Access</h2>
          <p class="text-[15px] text-muted-foreground">
            What {{ firstName }} can reach. Open a card to change it.
          </p>
        </div>

        <!-- Knowledge bases get their card with the spec that gives them an
             audience; until then the third slot holds the agent quota. -->
        <div class="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          <AgentAccessCard :user-id="user.id" :first-name="firstName" />
          <template v-if="isUserAccount">
            <TemplateAccessCard :user-id="user.id" :first-name="firstName" />
            <AgentQuotaCard :user-id="user.id" :first-name="firstName" />
          </template>
        </div>
      </section>
    </template>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      User not found.
    </div>
  </div>
</template>
