<script setup lang="ts">
import type { IMcpServerData } from '#mcpServer/stores/mcpServer';
import { IconDotsVertical, IconShield, IconTrash } from '@tabler/icons-vue';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';

/** The built-in row of this installation's own tool server. */
const RANCH_MCP_ID = 'mcp-ranch';

const mcpServerStore = useMcpServerStore();
// A server the Ranch assistant is handed is the Owner's to change
// (CLEAN-271): for anybody else the row opens it to look at, with no Delete.
const { lockedFor } = useBuiltFrom();

// Rows from the store, loading state from the request (docs/state.md), and
// the request is not waited for (RANCH-40).
const { items } = storeToRefs(mcpServerStore);
const { status, refresh } = useAsyncData('admin-mcp-servers', () => mcpServerStore.fetchAll(), {
  lazy: true,
});
const part = computed(() =>
  partState({ status: status.value, hasContent: items.value.length > 0 }),
);

const pendingRemoval = ref<IMcpServerData | null>(null);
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
  await mcpServerStore.remove(item.id);
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-2xl font-semibold">MCP servers</h1>
        <p class="text-sm text-muted-foreground">
          Tool servers that agents connect to. Attach them to templates so spawned agents inherit the toolset.
        </p>
        <!-- The chat is the hands (docs/agent-tools.md): the Rancher agent can
             look at a URL, register it and attach it in one conversation. -->
        <p class="mt-1 text-xs text-muted-foreground">
          Quicker from the
          <NuxtLink to="/rancher" class="underline underline-offset-2">Rancher chat</NuxtLink>:
          paste a server URL and it will check the transport, auth and tools, register the
          server and attach it. The Tools panel (wrench) has the starter messages.
        </p>
      </div>
      <Button as-child>
        <NuxtLink to="/mcps/create">New MCP server</NuxtLink>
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
      :columns="['Name', 'URL', 'Transport', 'Enabled', 'Templates', 'Actions']"
      :rows="3"
    />

    <LoadingFailed v-else-if="part.state === 'failed'" what="MCP servers" @retry="refresh()" />

    <div v-else-if="items?.length">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>URL</TableHead>
            <TableHead>Transport</TableHead>
            <TableHead>Enabled</TableHead>
            <TableHead>Templates</TableHead>
            <TableHead class="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="m in items"
            :key="m.id"
            class="cursor-pointer"
            @click="navigateTo(`/mcps/${m.id}`)"
          >
            <TableCell class="font-medium max-w-70">
              <div class="flex items-center gap-2 min-w-0">
                <span class="truncate">{{ m.name }}</span>
                <Badge v-if="m.builtIn" variant="secondary" class="gap-1 shrink-0">
                  <IconShield class="size-3" /> Built-in
                </Badge>
              </div>
              <p
                v-if="m.description"
                :title="m.description"
                class="text-xs text-muted-foreground truncate"
              >
                {{ m.description }}
              </p>
              <!-- The same tool server takes a person's own MCP client (RANCH-121). -->
              <NuxtLink
                v-if="m.id === RANCH_MCP_ID"
                to="/mcp-connections"
                class="text-xs underline underline-offset-2"
                data-connect-own-client
                @click.stop
              >
                Connect your own client
              </NuxtLink>
            </TableCell>
            <TableCell class="text-muted-foreground font-mono text-xs max-w-65 truncate" :title="m.url">{{ m.url }}</TableCell>
            <TableCell class="text-muted-foreground">{{ m.transport }}</TableCell>
            <TableCell>
              <Badge :variant="m.enabled ? 'default' : 'outline'">
                {{ m.enabled ? 'On' : 'Off' }}
              </Badge>
            </TableCell>
            <TableCell class="text-muted-foreground">{{ m.templateIds.length }}</TableCell>
            <TableCell @click.stop>
              <div class="flex justify-end gap-2">
                <Button size="sm" variant="outline" as-child>
                  <NuxtLink :to="`/mcps/${m.id}`">{{ lockedFor(m) ? 'View' : 'Edit' }}</NuxtLink>
                </Button>
                <DropdownMenu v-if="!lockedFor(m)">
                  <DropdownMenuTrigger as-child>
                    <Button size="sm" variant="ghost" class="size-8 p-0">
                      <span class="sr-only">Open menu</span>
                      <IconDotsVertical class="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      class="text-destructive focus:text-destructive"
                      :disabled="m.builtIn"
                      :title="m.builtIn ? 'Built-in entry — disable instead' : ''"
                      @select="pendingRemoval = m"
                    >
                      <IconTrash class="size-4" />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      No MCP servers yet.
    </div>

    <ConfirmDialog
      v-model:open="confirmRemoveOpen"
      title="Delete MCP server"
      :description="pendingRemoval ? `Permanently delete “${pendingRemoval.name}”? Templates referencing it will be detached.` : ''"
      confirm-label="Delete"
      @confirm="onRemove"
    />
  </div>
</template>
