<script setup lang="ts">
import type { IAgentData, IClusterCapacityData } from '#agent/domain';
import { canPinAgent } from '#agent/utils/agentAccess';
import { railOrder } from '#agent/utils/railOrder';
import {
  effectiveOwnerFilter,
  filterByOwner,
  ownAgents,
  type OwnerFilterTypes,
} from '#agent/utils/agentOwnership';

const props = defineProps<{
  agents: IAgentData[] | null | undefined;
  activeId: string;
  /** Initial load only — a refresh keeps the existing rows visible. */
  pending: boolean;
  /** Owner/Admin only — everyone else gets no create action and no capacity,
   *  which is the rule the cards screen already applied. */
  canCreate: boolean;
  capacity: IClusterCapacityData | null;
  /** "All" or "Mine" (CLEAN-259). View state of the workspace, which owns
   *  it, so the list on a phone and the one beside the chat agree. */
  ownerFilter: OwnerFilterTypes;
}>();

// The drafts kept in the browser for these agents (CLEAN-285), read once,
// so a row can carry its pencil before its chat has been opened.
const bridleDrafts = useBridleStore();
watch(
  () => (props.agents ?? []).map((agent) => agent.id).join(','),
  () => bridleDrafts.primeComposing((props.agents ?? []).map((agent) => agent.id)),
  { immediate: true },
);

defineEmits<{ select: [id: string]; 'update:ownerFilter': [value: OwnerFilterTypes] }>();

// Transient by design: a filter that survived a reload would leave someone
// staring at a list missing agents with no memory of why.
const search = ref('');

// "Mine" is read off the records, not kept as a second list (docs/state.md):
// the count and the rows cannot disagree. The switch is offered only to
// somebody who has agents of their own, and never to the Owner, whose every
// agent is theirs (RANCH-54).
const authStore = useAuthStore();
const ownCount = computed(() => ownAgents(props.agents ?? [], authStore.role).length);
const shownFilter = computed(() => effectiveOwnerFilter(props.ownerFilter, ownCount.value));

// The owner filter and the search first, then the pin: a term that does not
// match the Ranch admin agent hides it like any other entry (CLEAN-136).
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  const list = filterByOwner(props.agents ?? [], shownFilter.value, authStore.role);
  return railOrder(
    term ? list.filter((a) => a.name.toLowerCase().includes(term)) : list,
  );
});

// Pin from the row. The store patches the record at once and rolls it back
// if the server refuses; there is no place in a list row for an error line,
// so a refusal simply puts the row back where it was.
//
// Offered on every row, whatever the role: the pin is the viewer's own, and
// every agent in this list is one they reach (CLEAN-231).
const agentStore = useAgentStore();
const pinning = ref<string | null>(null);
async function togglePin(agent: IAgentData) {
  if (pinning.value) return;
  pinning.value = agent.id;
  try {
    await agentStore.setPinned(agent.id, !agent.pinned);
  } catch {
    // Rolled back by the store.
  } finally {
    pinning.value = null;
  }
}

const hasAgents = computed(() => (props.agents?.length ?? 0) > 0);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col gap-2">
    <div class="relative shrink-0">
      <Icon
        name="search"
        :size="14"
        class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      <input
        v-model="search"
        data-agent-search
        type="search"
        :placeholder="$t('rail.search')"
        :aria-label="$t('rail.search')"
        class="w-full rounded-full border bg-card/60 py-2 pl-8 pr-3 text-sm transition-colors placeholder:text-muted-foreground/70 focus:outline-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
      />
    </div>

    <AgentOwnerFilter
      v-if="ownCount > 0"
      :model-value="shownFilter"
      :total="agents?.length ?? 0"
      :mine="ownCount"
      @update:model-value="$emit('update:ownerFilter', $event)"
    />

    <!-- Placeholder rows rather than an empty column while the list loads. -->
    <div v-if="pending && !hasAgents" class="flex flex-col gap-1">
      <div v-for="i in 5" :key="i" class="flex items-center gap-3 px-2.5 py-2">
        <div class="h-9 w-9 shrink-0 animate-pulse rounded-lg bg-muted" />
        <div class="flex-1 space-y-1.5">
          <div class="h-3.5 w-28 animate-pulse rounded bg-muted" />
          <div class="h-3 w-20 animate-pulse rounded bg-muted/70" />
        </div>
      </div>
    </div>

    <div v-else-if="filtered.length" class="min-h-0 flex-1 overflow-y-auto">
      <ul class="flex flex-col gap-0.5">
        <li
          v-for="agent in filtered"
          :key="agent.id"
          class="agent-rail__row group relative"
          :data-agent-id="agent.id"
        >
          <AgentWorkspaceRailItem
            :agent="agent"
            :active="agent.id === activeId"
            @click="$emit('select', agent.id)"
          />
          <!-- Pin without opening the agent (owner review): shown on hover
               and on keyboard focus, for everyone who sees the row. A
               sibling of the row button, not a child. Not on the Ranch
               assistant: it is the first row as it is (CLEAN-269). -->
          <button
            v-if="canPinAgent(agent)"
            type="button"
            class="agent-rail__pin absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-transparent text-muted-foreground opacity-0 transition hover:border-primary/40 hover:bg-background/70 hover:text-primary focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 group-hover:opacity-100 disabled:opacity-40"
            :aria-pressed="agent.pinned"
            :aria-label="`${$t(agent.pinned ? 'sheet.unpin' : 'sheet.pin')}: ${agent.name}`"
            :title="$t(agent.pinned ? 'sheet.unpin' : 'sheet.pin')"
            :disabled="pinning === agent.id"
            data-rail-pin
            @click.stop="togglePin(agent)"
          >
            <Icon :name="agent.pinned ? 'pin-off' : 'pin'" :size="14" />
          </button>
        </li>
      </ul>
    </div>

    <p
      v-else-if="hasAgents"
      class="min-h-0 flex-1 px-2.5 py-6 text-center text-xs text-muted-foreground"
    >
      {{ $t('rail.no_match', { term: search }) }}
    </p>

    <p
      v-else
      class="min-h-0 flex-1 px-2.5 py-6 text-center text-xs text-muted-foreground"
    >
      {{ $t('rail.empty') }}
    </p>

    <!-- Pinned to the floor: creating an agent belongs with the list of
         agents, and the capacity line belongs with the create action. -->
    <div v-if="canCreate" class="shrink-0 border-t pt-2">
      <p
        v-if="capacity"
        class="px-1 pb-2 text-xs"
        :class="
          capacity.freeAgentSlots === 0
            ? 'font-medium text-amber-600 dark:text-amber-400'
            : 'font-mono text-[11px] text-muted-foreground'
        "
      >
        {{
          $t(
            'list.slots_free',
            { count: capacity.freeAgentSlots },
            capacity.freeAgentSlots,
          )
        }}
      </p>

      <NuxtLinkLocale
        to="/agents/create"
        class="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-95"
      >
        <Icon name="plus" :size="13" />
        {{ $t('list.create') }}
      </NuxtLinkLocale>
    </div>
  </div>
</template>
