<script setup lang="ts">
import { Button } from '#theme/components/ui/button';
import { IconCopy, IconCheck } from '@tabler/icons-vue';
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
import { partState } from '#common/utils/partState';

/**
 * The connect page (RANCH-121, specs/053-mcp-first/contracts/connect-page.md):
 * the address of this installation's tool server, the person's own
 * connections, the way to make one, and, for the Owner, everybody's.
 */
const store = useMcpConnectionStore();
const authStore = useAuthStore();
const userStore = useUserStore();

// Rows from the store, loading state from the request (docs/state.md), and
// the request is not waited for (RANCH-40).
const { mine, connections, serverUrl, everyoneListed } = storeToRefs(store);
const { status, refresh } = useAsyncData(
  'admin-mcp-connections',
  () => store.fetchMine().then(() => true),
  { lazy: true },
);
const part = computed(() =>
  partState({ status: status.value, hasContent: mine.value.length > 0 }),
);

// Everybody's connections are the Owner's to see and to revoke.
const isOwner = computed(() => authStore.user?.role === 'Owner');
const { status: everyoneStatus, refresh: refreshEveryone } = useAsyncData(
  'admin-mcp-connections-everyone',
  () => (isOwner.value ? store.fetchEveryone().then(() => true) : Promise.resolve(false)),
  { lazy: true, watch: [isOwner] },
);
const everyonePart = computed(() =>
  partState({
    status: everyoneStatus.value,
    hasContent: everyoneListed.value && connections.value.length > 0,
  }),
);

// The name where the users list has already been read, the id where it has
// not: no request is made for a name.
function accountOf(userId: string): string {
  const user = userStore.byId(userId);
  return user?.name || user?.email || userId;
}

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

function reload() {
  void refresh();
  if (isOwner.value) void refreshEveryone();
}

const pendingRemoval = ref<IMcpConnectionData | null>(null);
// Asked from the Owner's list: the request then goes through the Owner's route.
const pendingFromEveryone = ref(false);
function askRemove(item: IMcpConnectionData, fromEveryone: boolean) {
  pendingFromEveryone.value = fromEveryone;
  pendingRemoval.value = item;
}
const pendingExpired = computed(
  () => pendingRemoval.value !== null && isMcpConnectionExpired(pendingRemoval.value),
);
const confirmRemoveOpen = computed({
  get: () => pendingRemoval.value !== null,
  set: (v: boolean) => {
    if (!v) pendingRemoval.value = null;
  },
});
const removeError = ref<string | null>(null);

async function onRemove() {
  const item = pendingRemoval.value;
  if (!item) return;
  pendingRemoval.value = null;
  removeError.value = null;
  try {
    await (pendingFromEveryone.value ? store.revokeAny(item.id) : store.revoke(item.id));
  } catch (err) {
    // The store has put the row back; say so, with the API's reason if any.
    removeError.value =
      `“${item.label}” was not revoked and is back in the list. ${(err as Error).message}`.trim();
  }
}
</script>

<template>
  <div class="flex flex-col gap-6" data-mcp-connections>
    <div class="flex items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">Connect a client</h1>
        <p class="text-sm text-muted-foreground">
          Use the tools of this Ranch from your own MCP client: a coding agent
          in a terminal, an editor. Each client gets a key that acts as you.
        </p>
      </div>
      <Button :disabled="!serverUrl" data-connection-new @click="createOpen = true">
        Connect a client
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
      :columns="['Label', 'Key', 'Created', 'Last used', 'Ends', 'Actions']"
      :rows="2"
    />

    <LoadingFailed
      v-else-if="part.state === 'failed'"
      what="Your connections"
      @retry="refresh()"
    />

    <template v-else>
      <div v-if="serverUrl" class="grid gap-2 rounded-md border p-4" data-server-address>
        <span class="text-sm font-medium">Server address</span>
        <div class="flex items-stretch gap-2">
          <code class="flex-1 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{{ serverUrl }}</code>
          <Button type="button" variant="outline" class="shrink-0" @click="copyAddress">
            <IconCheck v-if="addressCopied" class="size-4" />
            <IconCopy v-else class="size-4" />
            {{ addressCopied ? 'Copied' : 'Copy' }}
          </Button>
        </div>
        <p
          v-if="isLocalServerUrl(serverUrl)"
          class="text-xs text-muted-foreground"
          data-server-address-local
        >
          This installation has no public address, so this is a local one: it
          works from this machine only.
        </p>
      </div>

      <section class="flex flex-col gap-3" :data-load-state="part.state">
        <h2 class="text-lg font-semibold">Your connections</h2>
        <p v-if="removeError" class="text-xs text-destructive" role="alert" data-remove-error>
          {{ removeError }}
        </p>
        <McpConnectionList :items="mine" @remove="(item) => askRemove(item, false)">
          <template #empty>
            No client is connected yet. A connection lets an MCP client, such
            as a coding agent or an editor, use the tools of this Ranch as you.
          </template>
        </McpConnectionList>
        <p class="text-xs text-muted-foreground" data-connection-role-note>
          A connected client is held to your role, not to what the assistant
          offers you.
        </p>
      </section>
    </template>

    <section v-if="isOwner" class="flex flex-col gap-3" data-everyone>
      <div>
        <h2 class="text-lg font-semibold">Everybody’s connections</h2>
        <p class="text-sm text-muted-foreground">
          Every account’s clients, yours included. Only the Owner sees this list.
        </p>
      </div>

      <LoadingFailed
        v-if="everyonePart.refreshFailed"
        quiet
        :busy="everyoneStatus === 'pending'"
        @retry="refreshEveryone()"
      />

      <LoadingTable
        v-if="everyonePart.state === 'loading'"
        :columns="['Label', 'Account', 'Key', 'Created', 'Last used', 'Ends', 'Actions']"
        :rows="3"
      />

      <LoadingFailed
        v-else-if="everyonePart.state === 'failed'"
        what="Everybody’s connections"
        @retry="refreshEveryone()"
      />

      <McpConnectionList
        v-else
        :data-load-state="everyonePart.state"
        :items="connections"
        :account-of="accountOf"
        @remove="(item) => askRemove(item, true)"
      >
        <template #empty>Nobody has connected a client yet.</template>
      </McpConnectionList>
    </section>

    <McpConnectionCreateDialog v-model:open="createOpen" @created="onCreated" />

    <McpConnectionCreatedKeyDisplay ref="keySheet" @closed="reload" />

    <ConfirmDialog
      v-model:open="confirmRemoveOpen"
      :title="pendingExpired ? 'Remove connection' : 'Revoke connection'"
      :description="
        !pendingRemoval
          ? ''
          : pendingExpired
            ? `Remove “${pendingRemoval.label}” from the list? Its key stopped working when it expired.`
            : `Revoke “${pendingRemoval.label}”? The client that uses this key is refused from its next request. Cannot be undone.`
      "
      :confirm-label="pendingExpired ? 'Remove' : 'Revoke'"
      @confirm="onRemove"
    />
  </div>
</template>
