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
 * block in three sizes"). The map is laid out once, at its full size; every
 * node starts on its own dot of the small map and travels to its place, the
 * rings grow with them, an empty panel grows behind, and the words come last.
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
// The prototype's motion: 0.62 s on its own curve.
const FLIGHT_MS = 620;
const EASE = 'cubic-bezier(.22,.8,.24,1)';
const { paused: motionPaused } = useMotionPref();

const flies = !!props.origin && !motionPaused.value;
const flying = ref(flies);
const root = ref<HTMLElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const mapEl = ref<HTMLElement | null>(null);
let flight: Animation[] = [];
let closing = false;

/**
 * Starts every part of the map between the small orbit and its place. Only
 * the empty panel changes its size; everything with content moves by
 * transform and opacity, so no frame lays the map out again.
 */
function startFlight(direction: 'out' | 'back'): Animation[] {
  const origin = props.origin;
  const map = mapEl.value;
  const panel = panelEl.value;
  if (!origin || !map || !panel || !root.value) return [];
  const out = direction === 'out';
  const started: Animation[] = [];
  const move: KeyframeAnimationOptions = { duration: FLIGHT_MS, easing: EASE, fill: 'both' };
  // The other end is the element's own style, so only the small one is said.
  const run = (el: Element, small: Keyframe, timing = move) =>
    started.push(el.animate([{ ...small, offset: out ? 0 : 1 }], timing));
  // Words and lines stand in their final places, so they wait until the
  // panel has reached them (400 ms on this curve), and go first.
  const words: KeyframeAnimationOptions = out
    ? { duration: 240, delay: 400, easing: 'ease-out', fill: 'both' }
    : { duration: 140, easing: 'ease-out', fill: 'both' };
  const middle = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

  const from = origin.getBoundingClientRect();
  const to = panel.getBoundingClientRect();
  const look = getComputedStyle(origin);
  const box = (r: DOMRect, borderRadius: string, backgroundColor: string): Keyframe => ({
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    translate: '0 0',
    borderRadius,
    backgroundColor,
  });
  const big = getComputedStyle(panel);
  const ends = [
    box(from, look.borderRadius, look.backgroundColor),
    box(to, big.borderRadius, big.backgroundColor),
  ];
  started.push(panel.animate(out ? ends : ends.reverse(), move));

  // Each node from its dot. A node the small map does not have just fades.
  const dots = new Map(
    [...origin.querySelectorAll<HTMLElement>('[data-mini-node]')].map((el) => [el.dataset.miniNode, el]),
  );
  for (const node of map.querySelectorAll<HTMLElement>('[data-orbit-node]')) {
    const dot = dots.get(node.dataset.agentId);
    if (!dot) {
      run(node, { opacity: 0 }, words);
      continue;
    }
    const a = middle(dot.getBoundingClientRect());
    const b = middle(node.getBoundingClientRect());
    const k = dot.offsetWidth / node.offsetWidth;
    run(node, { transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${k})` });
    // The marks on its corners are not on the dot.
    for (const mark of node.children) run(mark, { opacity: 0 }, words);
  }

  // The rings as one group, about the hub.
  const rings = map.querySelector<SVGGElement>('.agent-orbit__rings');
  const outer = (el: ParentNode | null, selector: string) =>
    [...(el?.querySelectorAll<SVGEllipseElement>(selector) ?? [])].at(-1);
  const ring = outer(rings, 'ellipse');
  const small = outer(origin, '[data-mini-ring]');
  if (rings && ring?.ownerSVGElement && small?.ownerSVGElement) {
    const at = (el: SVGEllipseElement) => ({
      x: el.cx.baseVal.value,
      y: el.cy.baseVal.value,
      rx: el.rx.baseVal.value,
      ry: el.ry.baseVal.value,
    });
    const svg = ring.ownerSVGElement.getBoundingClientRect();
    const smallSvg = small.ownerSVGElement.getBoundingClientRect();
    const b = at(ring);
    const a = at(small);
    const sx = a.rx / b.rx;
    const sy = a.ry / b.ry;
    const dx = smallSvg.left - svg.left + a.x - sx * b.x;
    const dy = smallSvg.top - svg.top + a.y - sy * b.y;
    run(rings, { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` });
    const hub = map.querySelector('.agent-orbit__hub');
    if (hub) {
      const x = smallSvg.left + a.x - (svg.left + b.x);
      const y = smallSvg.top + a.y - (svg.top + b.y);
      run(hub, { transform: `translate(${x}px, ${y}px) scale(.2)`, opacity: 0 });
    }
  }

  const late = root.value.querySelectorAll(
    '[data-flight-late], .agent-orbit__label, [data-orbit-legend], .agent-orbit > svg > :not(defs, .agent-orbit__rings)',
  );
  for (const el of late) run(el, { opacity: 0 }, words);
  run(root.value.querySelector('[data-flight-backdrop]')!, { opacity: 0 }, { ...move, easing: 'ease' });
  return started;
}

/**
 * Resolves when every part has landed (or was cancelled by an unmount). The
 * timer is for a window that paints no frames, where animations never end:
 * the map must still close there.
 */
const landed = (parts: Animation[]) =>
  Promise.race([
    Promise.allSettled(parts.map((part) => part.finished)),
    new Promise((resolve) => setTimeout(resolve, FLIGHT_MS * 2)),
  ]);

async function close() {
  if (closing) return;
  closing = true;
  if (flying.value && flight.length) {
    // Still on its way out: turn round where it is.
    for (const part of flight) part.reverse();
  } else if (props.origin?.isConnected && !motionPaused.value) {
    flying.value = true;
    flight = startFlight('back');
  }
  await landed(flight);
  emit('close');
}
defineExpose({ close });

onMounted(async () => {
  if (!flies) return;
  // The map measures itself when it mounts and draws its nodes a tick later;
  // both are before the first paint.
  await nextTick();
  flight = startFlight('out');
  await landed(flight);
  if (closing) return;
  for (const part of flight) part.cancel();
  flight = [];
  flying.value = false;
});
onBeforeUnmount(() => {
  for (const part of flight) part.cancel();
});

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
  searchEl.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div ref="root" class="fixed inset-0 z-40">
    <div
      class="absolute inset-0 bg-[rgba(9,6,12,0.74)]"
      aria-hidden="true"
      data-flight-backdrop
      @click="close"
    />
    <!-- The panel stands apart from what is on it, so it can grow without
         laying the map out; its shadow only fades, a blur is dear to redraw. -->
    <div
      class="orbit-overlay__box shadow-[0_40px_120px_rgba(0,0,0,0.6)]"
      aria-hidden="true"
      data-flight-late
    />
    <div
      ref="panelEl"
      class="orbit-overlay__box orbit-overlay__panel border border-white/[0.14]"
      aria-hidden="true"
    />
    <section
      role="dialog"
      aria-modal="true"
      :aria-label="$t('orbit.full_label')"
      class="orbit-overlay__box flex flex-col"
      :class="flying ? 'orbit-overlay--flying' : 'overflow-hidden'"
      data-orbit-full
      :data-flying="flying ? '' : undefined"
    >
      <div
        class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-4"
        data-flight-late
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

      <div ref="mapEl" class="min-h-0 flex-1">
        <AgentWorkspaceOrbit
          :flown="flies"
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
/* One place for the panel, its shadow and the map on it (the prototype's
   sizes): almost the whole screen on a phone, a margin around it above. */
.orbit-overlay__box {
  position: fixed;
  top: 50%;
  left: 50%;
  translate: -50% -50%;
  width: calc(100vw - 16px);
  height: calc(100dvh - 16px);
  border-radius: 22px;
}
@media (min-width: 1024px) {
  .orbit-overlay__box {
    width: min(1120px, calc(100vw - 120px));
    height: min(720px, calc(100dvh - 80px));
  }
}
.orbit-overlay__panel {
  background-color: #140e19;
  background-image:
    radial-gradient(50% 50% at 50% 50%, rgba(201, 161, 228, 0.07), transparent 70%),
    radial-gradient(60% 40% at 50% 62%, rgba(245, 161, 107, 0.1), transparent 70%);
}
/* On the way the nodes are outside the map's own box. */
.orbit-overlay--flying {
  pointer-events: none;
}
.orbit-overlay--flying :deep(.agent-orbit) {
  overflow: visible;
}
.orbit-overlay--flying :deep(.agent-orbit > svg) {
  overflow: visible;
}
/* A group's transform is about the drawing's corner, not its own middle. */
:deep(.agent-orbit__rings) {
  transform-origin: 0 0;
}
</style>
