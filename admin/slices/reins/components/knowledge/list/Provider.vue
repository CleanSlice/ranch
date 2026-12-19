<script setup lang="ts">
import type { IKnowledge } from '#reins/stores/knowledge';
import { formatDateTime } from '#common/utils/format';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';
import { errorMessageOf } from '#reins/domain';
import { indexDidNotConfirm } from '#reins/utils/deletionRefusal';
import { isOwnerRole } from '#agent/utils/agentAccess';

const store = useKnowledgeStore();
// A base the Ranch assistant retrieves from is the Owner's to delete
// (CLEAN-271).
const { lockedFor } = useBuiltFrom();
const confirmStore = useConfirmStore();

const search = ref('');
const page = ref(1);

// Server-side search and paging: the list never renders every base in the
// installation at once, and finding one never requires scanning (FR-009).
// Neither request is waited for (RANCH-40): the page is on screen at once,
// and a page change keeps the current rows until the next ones arrive.
const { data: result, status, refresh } = useAsyncData(
  'admin-reins-knowledges',
  () => store.fetchPage(search.value.trim() || undefined, page.value),
  { watch: [page], lazy: true },
);
useAsyncData('admin-reins-status', () => store.fetchStatus(), { lazy: true });
const part = computed(() =>
  partState({ status: status.value, hasContent: (result.value?.items.length ?? 0) > 0 }),
);

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(search, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 1;
    void refresh();
  }, 250);
});

const items = computed<IKnowledge[]>(() => result.value?.items ?? []);
const total = computed(() => result.value?.total ?? 0);
const pageCount = computed(() =>
  Math.max(1, Math.ceil(total.value / (result.value?.perPage ?? 50))),
);

function formatDate(iso: string): string {
  return formatDateTime(iso);
}

function formatSize(bytes?: number): string {
  if (!bytes) return '—';
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

// A base is deleted only once the retrieval index confirmed that it holds
// nothing of its sources any more (RANCH-79). When it did not, the API
// refuses and says why: the base stays in the list, and that sentence is
// shown as received. Deleting without the index's confirmation is the
// Owner's alone, here as in the API.
const auth = useAuthStore();
const isOwner = computed(() => isOwnerRole(auth.user?.role));
// The id of the base a delete request is out for. The API waits for the
// index before it answers, which can take most of a minute.
const removing = ref<string | null>(null);
const removeRefusal = ref<{
  item: IKnowledge;
  message: string;
  canForce: boolean;
} | null>(null);

async function removeBase(item: IKnowledge, force: boolean) {
  if (removing.value !== null) return;
  removing.value = item.id;
  removeRefusal.value = null;
  try {
    await store.remove(item.id, { force });
  } catch (err) {
    removeRefusal.value = {
      item,
      message: errorMessageOf(err, 'The knowledge base was not deleted.'),
      canForce: indexDidNotConfirm(err),
    };
    return;
  } finally {
    removing.value = null;
  }
  await refresh();
}

async function onRemove(item: IKnowledge) {
  const ok = await confirmStore.ask({
    title: 'Delete knowledge?',
    description: `Permanently delete knowledge "${item.name}"? This cannot be undone.`,
    confirmLabel: 'Delete',
    cancelLabel: 'Cancel',
    variant: 'destructive',
  });
  if (!ok) return;
  await removeBase(item, false);
}

async function onForceRemove() {
  const refusal = removeRefusal.value;
  if (!refusal) return;
  const ok = await confirmStore.ask({
    title: 'Delete without the index?',
    description: `Delete knowledge "${refusal.item.name}" although the index did not confirm removing its sources? The base, its sources and their files go. Whatever the index still holds of it stays there and can no longer be deleted from here. This cannot be undone.`,
    confirmLabel: 'Delete without the index',
    cancelLabel: 'Cancel',
    variant: 'destructive',
  });
  if (!ok) return;
  await removeBase(refusal.item, true);
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <div class="flex items-center justify-between">
      <div>
        <h1 class="text-2xl font-semibold">Knowledges</h1>
        <p class="text-sm text-muted-foreground">
          Give your agents material of your own to answer from. Each base is a
          separate, isolated collection — an agent reads only the bases you
          bind to it.
        </p>
      </div>
      <Button v-if="store.enabled" as-child>
        <NuxtLink to="/knowledges/create">New knowledge</NuxtLink>
      </Button>
      <Button v-else disabled>New knowledge</Button>
    </div>

    <div
      v-if="!store.enabled"
      class="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200"
    >
      Knowledge service is disabled. Set the URL in
      <NuxtLink to="/settings" class="underline">Settings → Knowledge service</NuxtLink>
      to enable knowledges.
    </div>

    <Input
      v-model="search"
      placeholder="Search by name, description or source"
      class="max-w-sm"
    />

    <div
      v-if="removeRefusal"
      role="alert"
      class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
    >
      <p class="text-destructive">{{ removeRefusal.message }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          :disabled="removing !== null"
          @click="removeBase(removeRefusal.item, false)"
        >
          {{ removing !== null ? 'Deleting…' : 'Try again' }}
        </Button>
        <Button
          v-if="removeRefusal.canForce && isOwner"
          size="sm"
          variant="ghost"
          class="text-destructive"
          :disabled="removing !== null"
          @click="onForceRemove"
        >
          Delete without the index
        </Button>
        <Button size="sm" variant="ghost" @click="removeRefusal = null">
          Dismiss
        </Button>
      </div>
    </div>

    <LoadingTable
      v-if="part.state === 'loading'"
      :columns="['Name', 'Sources', 'Size', 'Status', 'Updated', 'Actions']"
    />

    <LoadingFailed
      v-else-if="part.state === 'failed'"
      what="Knowledge bases"
      @retry="refresh()"
    />

    <div v-else-if="items.length">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Sources</TableHead>
            <TableHead>Size</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Updated</TableHead>
            <TableHead class="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="item in items"
            :key="item.id"
            class="cursor-pointer"
            @click="navigateTo(`/knowledges/${item.id}`)"
          >
            <TableCell class="font-medium">{{ item.name }}</TableCell>
            <TableCell>{{ item.sourcesCount ?? 0 }}</TableCell>
            <TableCell class="text-muted-foreground">
              {{ formatSize(item.totalSizeBytes) }}
            </TableCell>
            <TableCell>
              <KnowledgeIndexStatusBadge :status="item.indexStatus" />
            </TableCell>
            <TableCell class="text-muted-foreground">
              {{ formatDate(item.updatedAt) }}
            </TableCell>
            <TableCell @click.stop>
              <div class="flex justify-end gap-2">
                <Button size="sm" variant="outline" as-child>
                  <NuxtLink :to="`/knowledges/${item.id}`">Open</NuxtLink>
                </Button>
                <Button
                  v-if="!lockedFor(item)"
                  size="sm"
                  variant="ghost"
                  class="text-destructive"
                  :disabled="removing !== null"
                  @click="onRemove(item)"
                >
                  {{ removing === item.id ? 'Deleting…' : 'Delete' }}
                </Button>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <div
      v-else-if="search.trim()"
      class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"
    >
      No base matches “{{ search.trim() }}”. Clear the search to see all
      {{ total }} bases.
    </div>
    <div
      v-else
      class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"
    >
      <p class="font-medium text-foreground">No knowledge bases yet</p>
      <p class="mx-auto mt-2 max-w-md">
        A base is a set of documents your agents can answer from. The path:
        create a base → add sources (files, links, text) → press Index to make
        them searchable → bind the base to an agent.
      </p>
    </div>

    <div
      v-if="pageCount > 1"
      class="flex items-center justify-between text-sm text-muted-foreground"
    >
      <span>{{ total }} bases · page {{ page }} of {{ pageCount }}</span>
      <div class="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          :disabled="page <= 1"
          @click="page -= 1"
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="outline"
          :disabled="page >= pageCount"
          @click="page += 1"
        >
          Next
        </Button>
      </div>
    </div>
  </div>
</template>
