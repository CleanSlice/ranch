<script setup lang="ts">
import type { ISessionData } from '#sessions/stores/session';
import SessionInstallPanel from './InstallPanel.vue';
import SessionList from './List.vue';
import SessionDetail from './Detail.vue';
import { partState } from '#common/utils/partState';

const store = useSessionStore();

// Rows from the store, loading state from the request (docs/state.md), and
// the request is not waited for (RANCH-40). `fetchAll` keeps its own error.
const { items } = storeToRefs(store);
const { status, refresh } = useAsyncData('admin-sessions-list', () => store.fetchAll(), {
  lazy: true,
});
const part = computed(() =>
  partState({
    status: store.error ? 'error' : status.value,
    hasContent: items.value.length > 0,
  }),
);

// Light polling so a session shows up shortly after the extension pushes
// cookies, without the user reloading the page.
const pollHandle = ref<ReturnType<typeof setInterval> | null>(null);
onMounted(() => {
  pollHandle.value = setInterval(() => refresh(), 8000);
});
onUnmounted(() => {
  if (pollHandle.value) clearInterval(pollHandle.value);
});

const viewTarget = ref<ISessionData | null>(null);
const pendingRemoval = ref<ISessionData | null>(null);
const confirmRemoveOpen = computed({
  get: () => pendingRemoval.value !== null,
  set: (v: boolean) => {
    if (!v) pendingRemoval.value = null;
  },
});

async function onRemove() {
  const item = pendingRemoval.value;
  if (!item) return;
  pendingRemoval.value = null;
  await store.disconnect(item.id);
  await refresh();
}
</script>

<template>
  <div class="flex flex-col gap-8">
    <div>
      <h1 class="text-2xl font-semibold">Sessions</h1>
      <p class="text-sm text-muted-foreground">
        Browser sessions your agents reuse to act on your behalf. You log in
        on a site in your own Chrome, then ship the cookies to Ranch with the
        Ranch Cookies extension — no passwords are ever stored here.
      </p>
    </div>

    <SessionInstallPanel :has-sessions="items.length > 0" />

    <section class="flex flex-col gap-3" :data-load-state="part.state">
      <h2 class="text-lg font-medium">Your sessions</h2>
      <LoadingFailed
        v-if="part.refreshFailed"
        quiet
        :busy="status === 'pending'"
        @retry="refresh()"
      />
      <LoadingTable
        v-if="part.state === 'loading'"
        :columns="['Service', 'Account', 'Status', 'Updated', 'Actions']"
        :rows="3"
      />
      <LoadingFailed v-else-if="part.state === 'failed'" what="Sessions" @retry="refresh()" />
      <SessionList
        v-else
        :items="items"
        @view="(item) => (viewTarget = item)"
        @remove="(item) => (pendingRemoval = item)"
      />
    </section>

    <SessionDetail :session="viewTarget" @close="viewTarget = null" />

    <ConfirmDialog
      v-model:open="confirmRemoveOpen"
      title="Remove session"
      :description="
        pendingRemoval
          ? `Remove the ${pendingRemoval.service} session (“${pendingRemoval.accountKey}”)? The stored cookies are wiped — agents lose access until you send cookies again.`
          : ''
      "
      confirm-label="Remove"
      @confirm="onRemove"
    />
  </div>
</template>
