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
 *
 * It flies out of the small orbit and back into it (the prototype: "one
 * block in three sizes"): the box starts on the small map's rectangle and
 * grows to its place, and because the map lays itself out for whatever size
 * it has, the nodes travel out to their rings on the way.
 */
const props = defineProps<{
  agents: IAgentData[] | null | undefined;
  links: ReadonlyArray<{ agentId: string; peerAgentId: string }>;
  activeId: string;
  pending: boolean;
  /** What a menu action could not do, said under the map. */
  failed: { actionKey: string; name: string; message: string } | null;
  /** The small orbit it opens from and closes into; none: it simply appears. */
  origin?: HTMLElement | null;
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

// ── Flying out and back ─────────────────────────────────────────────────
// The prototype's motion: 0.62 s on its own curve, for the box's place,
// size and corners alike.
const FLIGHT_MS = 620;
const EASE = 'cubic-bezier(.22,.8,.24,1)';
const { paused: motionPaused } = useMotionPref();

type Box = { top: number; left: number; width: number; height: number };
function originBox(): Box | null {
  if (!import.meta.client) return null;
  const box = props.origin?.getBoundingClientRect();
  return box && box.width ? { top: box.top, left: box.left, width: box.width, height: box.height } : null;
}
// Measured before the first paint, so the box is born on the small orbit.
const fromBox = ref<Box | null>(originBox());
const flies = computed(() => !!fromBox.value && !motionPaused.value);
/** `small`: on the small orbit's rectangle; `big`: in its place. */
const stage = ref<'small' | 'big'>(flies.value ? 'small' : 'big');
const boxEl = ref<HTMLElement | null>(null);
let closing = false;
function measureOrigin() {
  fromBox.value = originBox();
}

const boxStyle = computed<Record<string, string>>(() => {
  const transition = flies.value
    ? ['top', 'left', 'width', 'height', 'transform', 'border-radius', 'box-shadow']
        .map((k) => `${k} ${FLIGHT_MS}ms ${EASE}`)
        .join(',')
    : 'none';
  if (stage.value === 'small' && fromBox.value) {
    const f = fromBox.value;
    return {
      top: `${f.top}px`,
      left: `${f.left}px`,
      width: `${f.width}px`,
      height: `${f.height}px`,
      transform: 'none',
      borderRadius: '14px',
      boxShadow: '0 0 0 rgba(0,0,0,0)',
      transition,
    };
  }
  return {
    top: '50%',
    left: '50%',
    width: 'min(1120px, calc(100vw - 16px))',
    height: 'min(720px, calc(100dvh - 16px))',
    transform: 'translate(-50%, -50%)',
    borderRadius: '22px',
    boxShadow: '0 40px 120px rgba(0,0,0,.6)',
    transition,
  };
});

function close() {
  if (closing) return;
  closing = true;
  measureOrigin();
  if (!flies.value) return emit('close');
  stage.value = 'small';
  setTimeout(() => emit('close'), FLIGHT_MS);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  // An open node menu takes its Escape first; it stops the event there.
  if (event.defaultPrevented) return;
  if (search.value && document.activeElement === searchEl.value) {
    search.value = '';
    return;
  }
  close();
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown);
  if (stage.value === 'small') {
    // Laid out on the small orbit; reading its size commits that, so the
    // change to `big` is a transition rather than a jump.
    void boxEl.value?.getBoundingClientRect();
    stage.value = 'big';
  }
  searchEl.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="fixed inset-0 z-40">
    <div
      class="orbit-overlay__backdrop absolute inset-0 bg-[rgba(9,6,12,0.74)]"
      :class="stage === 'small' && 'opacity-0'"
      aria-hidden="true"
      @click="close"
    />
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="$t('orbit.full_label')"
      ref="boxEl"
      class="fixed flex flex-col overflow-hidden border border-white/[0.14] bg-[#140e19]"
      :style="boxStyle"
      data-orbit-full
      :data-stage="stage"
    >
      <div
        class="orbit-overlay__head flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-4"
        :class="stage === 'small' && 'opacity-0'"
      >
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
          @click="close"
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
.orbit-overlay__backdrop {
  transition: opacity 0.3s ease;
}
/* The header comes after the box has mostly opened, and goes first. */
.orbit-overlay__head {
  transition: opacity 0.35s ease 0.2s;
}
.orbit-overlay__head.opacity-0 {
  transition-delay: 0s;
}
.agent-workspace__map {
  background:
    radial-gradient(50% 50% at 50% 50%, rgba(201, 161, 228, 0.07), transparent 70%),
    radial-gradient(60% 40% at 50% 62%, rgba(245, 161, 107, 0.1), transparent 70%);
}
html[data-motion='off'] .orbit-overlay__backdrop,
html[data-motion='off'] .orbit-overlay__head {
  transition: none;
}
</style>
