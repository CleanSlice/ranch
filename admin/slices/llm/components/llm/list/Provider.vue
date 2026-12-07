<script setup lang="ts">
import type { ILlmCredentialData } from '#llm/stores/llm';
import { CheckCircle2, XCircle, Loader2, HelpCircle } from 'lucide-vue-next';
import { IconDotsVertical, IconTrash } from '@tabler/icons-vue';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';

const llmStore = useLlmStore();
// The credential the Ranch assistant runs on is the Owner's to change
// (CLEAN-271): for anybody else the row opens it to look at, with no Delete.
const { lockedFor } = useBuiltFrom();

// Rows from the store, loading state from the request (docs/state.md), and
// the request is not waited for (RANCH-40): credentials already loaded are on
// screen at once. `fetchAll` keeps its own error, so that is read too.
const { items } = storeToRefs(llmStore);
const { status, refresh } = useAsyncData('admin-llms', () => llmStore.fetchAll(), {
  lazy: true,
});
const part = computed(() =>
  partState({
    status: llmStore.error ? 'error' : status.value,
    hasContent: items.value.length > 0,
  }),
);

const pendingRemoval = ref<ILlmCredentialData | null>(null);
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
  await llmStore.remove(item.id);
  await refresh();
}

const {
  checking: healthChecking,
  results: healthResults,
  check: onCheckHealth,
  title: healthTitle,
} = useLlmHealthChecks();
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="part.state">
    <div class="flex items-center justify-end">
      <Button as-child>
        <NuxtLink to="/llms/create">New credential</NuxtLink>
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
      :columns="['Provider', 'Model', 'Label', 'API key', 'Status', 'Health', 'Actions']"
    />

    <LoadingFailed
      v-else-if="part.state === 'failed'"
      what="Model credentials"
      @retry="refresh()"
    />

    <div v-else-if="items?.length">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Provider</TableHead>
            <TableHead>Model</TableHead>
            <TableHead>Label</TableHead>
            <TableHead>API key</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Health</TableHead>
            <TableHead class="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="item in items"
            :key="item.id"
            class="cursor-pointer"
            @click="navigateTo(`/llms/${item.id}/edit`)"
          >
            <TableCell class="font-medium">{{ item.provider }}</TableCell>
            <TableCell>
              <code class="text-xs">{{ item.model }}</code>
            </TableCell>
            <TableCell class="text-muted-foreground">{{ item.label ?? '—' }}</TableCell>
            <TableCell>
              <SecretState :set="item.apiKeySet" />
            </TableCell>
            <TableCell>
              <Badge :variant="item.status === 'active' ? 'default' : 'outline'">
                {{ item.status }}
              </Badge>
            </TableCell>
            <TableCell @click.stop>
              <div class="flex items-center gap-2" :title="healthTitle(item)">
                <Loader2
                  v-if="healthChecking[item.id]"
                  class="size-4 animate-spin text-muted-foreground"
                />
                <CheckCircle2
                  v-else-if="healthResults[item.id]?.ok"
                  class="size-4 text-emerald-600"
                />
                <XCircle
                  v-else-if="healthResults[item.id] && !healthResults[item.id].ok"
                  class="size-4 text-destructive"
                />
                <HelpCircle v-else class="size-4 text-muted-foreground" />
                <span
                  v-if="healthResults[item.id]?.ok"
                  class="text-xs text-muted-foreground"
                >
                  {{ healthResults[item.id].latencyMs }} ms
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  :disabled="healthChecking[item.id]"
                  @click="onCheckHealth(item)"
                >
                  Test
                </Button>
              </div>
            </TableCell>
            <TableCell @click.stop>
              <div class="flex justify-end gap-2">
                <Button size="sm" variant="outline" as-child>
                  <NuxtLink :to="`/llms/${item.id}/edit`">{{ lockedFor(item) ? 'View' : 'Edit' }}</NuxtLink>
                </Button>
                <DropdownMenu v-if="!lockedFor(item)">
                  <DropdownMenuTrigger as-child>
                    <Button size="sm" variant="ghost" class="size-8 p-0">
                      <span class="sr-only">Open menu</span>
                      <IconDotsVertical class="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      class="text-destructive focus:text-destructive"
                      @select="pendingRemoval = item"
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

    <div
      v-else
      class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"
    >
      No LLM credentials yet.
    </div>

    <ConfirmDialog
      v-model:open="confirmRemoveOpen"
      title="Delete credential"
      :description="pendingRemoval ? `Permanently delete the ${pendingRemoval.provider} credential${pendingRemoval.label ? ` “${pendingRemoval.label}”` : ''}? Agents using it will lose access on next restart.` : ''"
      confirm-label="Delete credential"
      @confirm="onRemove"
    />
  </div>
</template>
