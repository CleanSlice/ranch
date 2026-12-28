<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import type { AgentMenuAction } from '#agent/utils/agentMenu';
import { orbitLegend } from '#agent/utils/orbitSummary';
import { effectiveOwnerFilter, ownAgents, type OwnerFilterTypes } from '#agent/utils/agentOwnership';

/**
 * The full orbit over the console (RANCH-137): the map that was a view of
 * the page is now opened from the small orbit when it is wanted. The legend
 * with its counts, a search that dims what it does not match, "All / Mine",
 * and the map itself, whose node menus act through the workspace. Closed by
 * its button or Escape; the workspace puts the focus back.
 */
const props = defineProps<{
  agents: IAgentData[] | null | undefined;
  links: ReadonlyArray<{ agentId: string; peerAgentId: string }>;
  activeId: string;
  pending: boolean;
  /** What a menu action could not do, said under the map. */
  failed: { actionKey: string; name: string; message: string } | null;
}>();
const emit = defineEmits<{
  close: [];
  select: [id: string];
  act: [action: AgentMenuAction, id: string];
}>();

const authStore = useAuthStore();

// Transient by design, like the map's search always was.
const search = ref('');
const searchEl = ref<HTMLInputElement | null>(null);
const ownerFilter = ref<OwnerFilterTypes>('all');
const ownCount = computed(() => ownAgents(props.agents ?? [], authStore.role).length);
const shownOwnerFilter = computed(() => effectiveOwnerFilter(ownerFilter.value, ownCount.value));
const legend = computed(() => orbitLegend(props.agents ?? []));

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  // An open node menu takes its Escape first; it stops the event there.
  if (event.defaultPrevented) return;
  if (search.value && document.activeElement === searchEl.value) {
    search.value = '';
    return;
  }
  emit('close');
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown);
  searchEl.value?.focus();
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="fixed inset-0 z-40 flex items-center justify-center bg-[rgba(8,5,10,0.62)] p-2 sm:p-6 lg:p-10" @click.self="emit('close')">
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="$t('orbit.full_label')"
      class="orbit-overlay relative flex h-full max-h-[760px] w-full max-w-[1120px] flex-col overflow-hidden rounded-[18px] border border-white/10 bg-[#140f18] shadow-[0_30px_80px_rgba(0,0,0,0.55)]"
      data-orbit-full
    >
      <div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-4">
        <h2 class="m-0 text-lg font-semibold">{{ $t('orbit.title') }}</h2>
        <ul v-if="legend.length" class="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0" data-orbit-legend-counts>
          <li v-for="entry in legend" :key="entry.status" class="inline-flex items-center gap-1.5 text-[13px]">
            <span class="h-2 w-2 rounded-full" :style="{ background: entry.meta.color }" aria-hidden="true" />
            {{ entry.meta.labelKey ? $t(entry.meta.labelKey) : entry.status }}
            <b class="font-medium text-muted-foreground">{{ entry.count }}</b>
          </li>
        </ul>
        <span class="flex-1" />
        <AgentOwnerFilter
          v-if="ownCount > 0"
          v-model="ownerFilter"
          :total="agents?.length ?? 0"
          :mine="ownCount"
        />
        <label class="flex h-10 w-[210px] max-w-full items-center gap-2 rounded-[11px] border border-white/10 px-3 text-muted-foreground focus-within:border-primary/60">
          <Icon name="search" :size="15" aria-hidden="true" />
          <input
            ref="searchEl"
            v-model="search"
            type="search"
            class="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
            :placeholder="$t('orbit.search')"
            :aria-label="$t('orbit.search')"
            data-orbit-search
          />
        </label>
        <button
          type="button"
          class="grid h-9 w-9 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
          :aria-label="$t('orbit.close')"
          :title="$t('orbit.close')"
          data-orbit-close
          @click="emit('close')"
        >
          <Icon name="x" :size="18" />
        </button>
      </div>

      <div class="agent-workspace__map min-h-0 flex-1">
        <AgentWorkspaceOrbit
          :agents="agents"
          :links="links"
          :active-id="activeId"
          :pending="pending"
          :search="search"
          :mine-only="shownOwnerFilter === 'mine'"
          @select="emit('select', $event)"
          @act="(action, id) => emit('act', action, id)"
        />
      </div>

      <p
        v-if="failed"
        class="shrink-0 px-5 pb-3 text-xs text-rose-400"
        role="alert"
        data-orbit-menu-failed
      >
        <!-- Joined here: a leading space inside a template is condensed away. -->
        {{ [$t('orbit.menu_failed', { action: $t(failed.actionKey), name: failed.name }), failed.message].filter(Boolean).join(' ') }}
      </p>
    </section>
  </div>
</template>

<style scoped>
.orbit-overlay {
  animation: orbit-overlay-in 0.2s ease-out;
}
.agent-workspace__map {
  background:
    radial-gradient(50% 50% at 50% 50%, rgba(201, 161, 228, 0.07), transparent 70%),
    radial-gradient(60% 40% at 50% 62%, rgba(245, 161, 107, 0.1), transparent 70%);
}
@keyframes orbit-overlay-in {
  from {
    opacity: 0;
    transform: scale(0.985);
  }
}
html[data-motion='off'] .orbit-overlay {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .orbit-overlay {
    animation: none;
  }
}
</style>
