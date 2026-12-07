<script setup lang="ts">
import { IconTrash, IconEdit } from '@tabler/icons-vue';
import type { IPaddockScenario } from '#paddock/stores/paddockScenario';
import { partState } from '#common/utils/partState';

const props = defineProps<{
  templateId?: string;
  agentId?: string;
}>();

const emit = defineEmits<{
  edit: [scenario: IPaddockScenario];
  create: [];
}>();

const store = usePaddockScenarioStore();

// Not waited for (RANCH-40): the list is on screen at once.
const { data: scenarios, status, refresh } = useAsyncData(
  `paddock-scenarios-${props.templateId ?? 'all'}-${props.agentId ?? 'all'}`,
  () => store.fetchAll({ templateId: props.templateId, agentId: props.agentId }),
  { lazy: true },
);
const part = computed(() =>
  partState({ status: status.value, hasContent: (scenarios.value?.length ?? 0) > 0 }),
);

const removeError = ref<string | null>(null);

async function onRemove(scenario: IPaddockScenario) {
  removeError.value = null;
  try {
    await store.remove(scenario.id);
    await refresh();
  } catch (err: unknown) {
    removeError.value =
      err instanceof Error ? err.message : 'Failed to delete scenario.';
  }
}

defineExpose({ refresh });
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between">
      <div>
        <h2 class="text-lg font-semibold">Scenarios</h2>
        <p class="text-sm text-muted-foreground">
          Test cases used when evaluating agents on this {{ templateId ? 'template' : 'agent' }}.
        </p>
      </div>
      <Button size="sm" @click="emit('create')">New scenario</Button>
    </div>

    <div
      v-if="removeError"
      class="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      {{ removeError }}
    </div>

    <LoadingTable
      v-if="part.state === 'loading'"
      :columns="['Name', 'Category', 'Difficulty', 'Messages', 'Actions']"
      :rows="3"
    />

    <LoadingFailed v-else-if="part.state === 'failed'" what="Scenarios" @retry="refresh()" />

    <div v-else-if="scenarios?.length">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Difficulty</TableHead>
            <TableHead>Messages</TableHead>
            <TableHead class="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="s in scenarios" :key="s.id">
            <TableCell class="max-w-sm">
              <div class="font-medium">{{ s.name }}</div>
              <div class="text-xs text-muted-foreground line-clamp-2">{{ s.description }}</div>
            </TableCell>
            <TableCell>
              <Badge variant="outline">{{ s.category }}</Badge>
            </TableCell>
            <TableCell>
              <Badge variant="secondary">{{ s.difficulty }}</Badge>
            </TableCell>
            <TableCell class="text-muted-foreground">{{ s.messages.length }}</TableCell>
            <TableCell>
              <div class="flex justify-end gap-2">
                <Button size="sm" variant="ghost" @click="emit('edit', s)">
                  <IconEdit class="size-4" />
                </Button>
                <Button size="sm" variant="ghost" @click="onRemove(s)">
                  <IconTrash class="size-4 text-destructive" />
                </Button>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      No scenarios yet. Add the first one to start evaluating.
    </div>
  </div>
</template>
