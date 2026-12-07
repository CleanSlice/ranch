<script setup lang="ts">
// There is no agents table any more (FR-008). This route is a resolver: it
// picks the agent to land on and hands over to the canonical
// `/agents/:id` address, which is what keeps deep links, sharing and the
// back button working. It only renders when there is nothing to land on.
//
// `replace: true` keeps `/agents` out of the history stack — Back from an
// agent should leave the agents area, not bounce through the resolver.
import { compareInstants } from '#common/utils/format';
import { railOrder } from '#agent/utils/railOrder';
import { partState } from '#common/utils/partState';

const agentStore = useAgentStore();

// The request carries the loading state and is not waited for (RANCH-40);
// the list itself is read from the store like everywhere else
// (docs/state.md). A list that could not be read is not an empty one
// (CLEAN-231): `fetchAll` throws, `useAsyncData` keeps the error, and the
// page says so instead of offering a first agent.
const { status, refresh } = useAsyncData('admin-agents', () => agentStore.fetchAll(), {
  lazy: true,
});
const { agents } = storeToRefs(agentStore);
const part = computed(() =>
  partState({ status: status.value, hasContent: agents.value.length > 0 }),
);

const landing = computed(() => {
  const list = agents.value;
  if (!list.length) return null;
  // The Ranch admin agent is the one an operator almost always wants: it is
  // the agent that can act on the rest of the install. Without one, the
  // first pinned agent (CLEAN-216) — the operator said which one matters —
  // else the most recently touched.
  const first = railOrder(list)[0];
  if (first && (first.isAdmin || first.pinned)) return first;
  return [...list].sort((a, b) => compareInstants(b.updatedAt, a.updatedAt))[0];
});

watchEffect(() => {
  if (landing.value) {
    void navigateTo(`/agents/${landing.value.id}`, { replace: true });
  }
});
</script>

<template>
  <!-- Also while there is an agent to land on: the address is about to be
       replaced, and a placeholder says so better than an empty page. -->
  <div
    v-if="part.state === 'loading' || landing"
    class="flex flex-col gap-3"
    :data-load-state="part.state"
  >
    <Skeleton class="h-8 w-48" />
    <Skeleton class="h-64 w-full rounded-lg" />
  </div>

  <div
    v-else-if="part.state === 'failed'"
    class="rounded-lg border border-dashed p-12 text-center"
    data-agents-empty="load_failed"
    data-load-state="failed"
  >
    <h1 class="text-base font-semibold">Agents could not be loaded</h1>
    <p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
      The list did not arrive. Nothing was changed.
    </p>
    <Button class="mt-5" variant="outline" :disabled="status === 'pending'" @click="refresh()">
      Try again
    </Button>
  </div>

  <!-- Nothing to land on: the first agent is made right here (RANCH-31).
       This used to say "No agents yet" over one button to another page.
       Only once the list has answered empty, never while it is on its way. -->
  <AgentFirstProvider v-else data-load-state="empty" />
</template>
