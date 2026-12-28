<script setup lang="ts">
import {
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogRoot,
  AlertDialogTitle,
} from 'reka-ui';
import {
  isLocalServerUrl,
  isMcpConnectionExpired,
  type ICreatedMcpConnection,
  type IMcpConnectionData,
} from '#mcpConnection/domain';
import type { McpClientId } from '#mcpConnection/utils/clientSteps';
import McpConnectionList from './List.vue';
import McpConnectionCreateDialog from './CreateDialog.vue';
import McpConnectionCreatedKeyDisplay from './CreatedKeyDisplay.vue';

/**
 * The connect page (RANCH-121, specs/053-mcp-first/contracts/connect-page.md):
 * the address of this installation's tool server, the person's own
 * connections and the way to make one. Twin of the admin console's page,
 * which also has the Owner's list of everybody's.
 */
const store = useMcpConnectionStore();

// Rows from the store, loading state from the request (docs/state.md), and
// the request is not waited for. The address comes with the list, so having
// it says the list has been read.
const { mine, serverUrl } = storeToRefs(store);
const { status, refresh } = useAsyncData(
  'mcp-connections',
  () => store.fetchMine().then(() => true),
  { lazy: true },
);
const listed = computed(() => serverUrl.value !== null);
const failed = computed(() => status.value === 'error');

const addressCopied = ref(false);
async function copyAddress() {
  if (!serverUrl.value) return;
  try {
    await navigator.clipboard.writeText(serverUrl.value);
    addressCopied.value = true;
    setTimeout(() => (addressCopied.value = false), 2000);
  } catch {
    /* clipboard unavailable: the address is selectable */
  }
}

const createOpen = ref(false);
const keySheet = ref<InstanceType<typeof McpConnectionCreatedKeyDisplay> | null>(null);

// The key goes from the dialog's answer straight to the sheet, which is the
// only place that keeps it.
function onCreated(created: ICreatedMcpConnection, client: McpClientId) {
  createOpen.value = false;
  keySheet.value?.show(created, client);
}

const pendingRemoval = ref<IMcpConnectionData | null>(null);
const pendingExpired = computed(
  () => pendingRemoval.value !== null && isMcpConnectionExpired(pendingRemoval.value),
);
// Copy decided in script travels as a key (docs/i18n.md).
const confirmKeys = computed(() =>
  pendingExpired.value
    ? { title: 'connect.remove_title', body: 'connect.remove_body', action: 'connect.remove' }
    : { title: 'connect.revoke_title', body: 'connect.revoke_body', action: 'connect.revoke' },
);
// The row the store put back, and the API's reason for it when it gave one.
const removeFailed = ref<{ label: string; reason: string } | null>(null);

async function onRemove() {
  const item = pendingRemoval.value;
  if (!item) return;
  pendingRemoval.value = null;
  removeFailed.value = null;
  try {
    await store.revoke(item.id);
  } catch (err) {
    removeFailed.value = { label: item.label, reason: (err as Error).message || '' };
  }
}

const BUTTON =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60';
</script>

<template>
  <div class="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-10" data-mcp-connections>
    <NuxtLinkLocale
      :to="{ path: '/profile', query: { tab: 'account' } }"
      class="inline-flex min-h-11 items-center gap-1.5 self-start text-sm text-muted-foreground transition hover:text-foreground"
    >
      <Icon name="arrow-left" :size="14" aria-hidden="true" />
      {{ $t('connect.back') }}
    </NuxtLinkLocale>

    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0 flex-[1_1_320px]">
        <h1 class="m-0 text-2xl font-semibold">{{ $t('connect.title') }}</h1>
        <p class="m-0 mt-1 text-sm text-muted-foreground">{{ $t('connect.intro') }}</p>
      </div>
      <button
        type="button"
        class="inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60"
        :disabled="!listed"
        data-connection-new
        @click="createOpen = true"
      >
        {{ $t('connect.new') }}
      </button>
    </div>

    <p
      v-if="!listed && !failed"
      class="m-0 flex items-center gap-2 text-sm text-muted-foreground"
      role="status"
      data-load-state="loading"
    >
      <Icon name="loader-2" :size="16" class="animate-spin" aria-hidden="true" />
      {{ $t('connect.loading') }}
    </p>

    <p
      v-else-if="!listed"
      class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
      role="alert"
      data-load-state="failed"
    >
      {{ $t('connect.failed') }}
      <button type="button" class="font-medium underline underline-offset-2" @click="refresh()">
        {{ $t('connect.retry') }}
      </button>
    </p>

    <template v-else>
      <p
        v-if="failed"
        class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
        role="status"
        data-refresh-failed
      >
        {{ $t('connect.refresh_failed') }}
        <button type="button" class="font-medium underline underline-offset-2" @click="refresh()">
          {{ $t('connect.retry') }}
        </button>
      </p>

      <section class="connect-card grid gap-2" data-server-address>
        <h2 class="m-0 text-sm font-medium">{{ $t('connect.address') }}</h2>
        <div class="flex flex-wrap items-stretch gap-2">
          <code class="min-w-0 flex-1 overflow-x-auto rounded-xl bg-muted p-3 font-mono text-xs">{{ serverUrl }}</code>
          <button type="button" :class="BUTTON" @click="copyAddress">
            <Icon :name="addressCopied ? 'check' : 'copy'" :size="16" />
            {{ $t(addressCopied ? 'connect.copied' : 'connect.copy') }}
          </button>
        </div>
        <p
          v-if="serverUrl && isLocalServerUrl(serverUrl)"
          class="m-0 text-xs text-muted-foreground"
          data-server-address-local
        >
          {{ $t('connect.address_local') }}
        </p>
      </section>

      <section
        class="connect-card"
        :data-load-state="mine.length ? 'shown' : 'empty'"
      >
        <h2 class="m-0 pb-1 text-base font-semibold">{{ $t('connect.yours') }}</h2>
        <p v-if="removeFailed" class="m-0 py-1 text-sm text-destructive" role="alert" data-remove-error>
          {{ $t('connect.revoke_failed', { label: removeFailed.label }) }}
          {{ removeFailed.reason }}
        </p>
        <McpConnectionList :items="mine" @remove="(item) => (pendingRemoval = item)" />
        <p
          class="m-0 border-t border-white/10 pt-3 text-xs text-muted-foreground"
          data-connection-role-note
        >
          {{ $t('connect.role_note') }}
        </p>
      </section>
    </template>

    <McpConnectionCreateDialog v-model:open="createOpen" @created="onCreated" />

    <McpConnectionCreatedKeyDisplay ref="keySheet" @closed="refresh()" />

    <AlertDialogRoot
      :open="pendingRemoval !== null"
      @update:open="(open: boolean) => { if (!open) pendingRemoval = null; }"
    >
      <AlertDialogPortal>
        <AlertDialogOverlay class="fixed inset-0 z-50 bg-black/60" />
        <AlertDialogContent
          class="fixed left-1/2 top-1/2 z-50 w-[calc(100%-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-card p-5 text-card-foreground shadow-xl"
          data-connection-remove-confirm
        >
          <AlertDialogTitle class="text-base font-semibold">
            {{ $t(confirmKeys.title, { label: pendingRemoval?.label ?? '' }) }}
          </AlertDialogTitle>
          <AlertDialogDescription class="mt-2 text-sm text-muted-foreground">
            {{ $t(confirmKeys.body) }}
          </AlertDialogDescription>
          <div class="mt-5 flex justify-end gap-2">
            <AlertDialogCancel
              class="min-h-11 rounded-full px-4 text-sm font-medium text-muted-foreground transition hover:text-foreground"
            >
              {{ $t('connect.cancel') }}
            </AlertDialogCancel>
            <!-- A plain button: `onRemove` closes the dialog itself, after it
                 has read which row was asked about. -->
            <button
              type="button"
              class="min-h-11 rounded-full bg-destructive px-4 text-sm font-semibold text-white transition hover:opacity-90"
              data-connection-remove-accept
              @click="onRemove"
            >
              {{ $t(confirmKeys.action) }}
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialogPortal>
    </AlertDialogRoot>
  </div>
</template>

<style scoped>
/* The profile's card, so the page reads as part of it. */
.connect-card {
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 18px;
  background: rgba(22, 17, 28, 0.72);
  padding: 16px 26px;
}
@media (max-width: 479px) {
  .connect-card {
    padding-inline: 18px;
  }
}
</style>
