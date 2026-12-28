<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import { orbitLayout, orbitLinks } from '#agent/utils/orbitLayout';
import { agentInitials, agentStatusMeta } from '#agent/utils/agentStatus';

/**
 * The small orbit (RANCH-137): the same placement as the full map
 * (`orbitLayout`), drawn as dots in whatever box it is given, so a node is
 * where the person saw it when the map opens. A picture only: the button
 * around it, and its name, are the caller's.
 */
const props = defineProps<{
  agents: IAgentData[] | null | undefined;
  activeId: string;
  links?: ReadonlyArray<{ agentId: string; peerAgentId: string }>;
  /** The phone's top bar: dots only, no initials on the open agent. */
  tiny?: boolean;
}>();

const el = ref<HTMLElement | null>(null);
const size = ref({ w: 0, h: 0 });
let observer: ResizeObserver | null = null;
onMounted(() => {
  if (!el.value) return;
  const measure = () => {
    if (el.value) size.value = { w: el.value.clientWidth, h: el.value.clientHeight };
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(el.value);
});
onBeforeUnmount(() => observer?.disconnect());

const layout = computed(() => orbitLayout(props.agents ?? []));

// The outer ring stops a dot's width short of the box.
const geometry = computed(() => {
  const { w, h } = size.value;
  const pad = props.tiny ? 7 : 14;
  return { cx: w / 2, cy: h / 2, rx: Math.max(0, w / 2 - pad), ry: Math.max(0, h / 2 - pad) };
});

const nodes = computed(() => {
  const { cx, cy, rx, ry } = geometry.value;
  return layout.value.nodes.map((node) => ({
    id: node.agent.id,
    x: cx + node.x * rx,
    y: cy + node.y * ry,
    color: agentStatusMeta(node.agent.status).color,
    active: node.agent.id === props.activeId,
    initials: agentInitials(node.agent.name, node.agent.id),
  }));
});

const rings = computed(() => {
  const { cx, cy, rx, ry } = geometry.value;
  return layout.value.radii.map((r, i) => ({ i, cx, cy, rx: r * rx, ry: r * ry }));
});

const lines = computed(() => {
  const byId = new Map(nodes.value.map((n) => [n.id, n]));
  return orbitLinks(props.links ?? [], new Set(byId.keys()))
    .map((link) => [byId.get(link.from), byId.get(link.to)] as const)
    .filter((pair): pair is readonly [NonNullable<(typeof pair)[0]>, NonNullable<(typeof pair)[1]>] => !!pair[0] && !!pair[1]);
});
</script>

<template>
  <div ref="el" class="orbit-mini relative h-full w-full" aria-hidden="true">
    <svg v-if="size.w" class="absolute inset-0" :width="size.w" :height="size.h">
      <ellipse
        v-for="ring in rings"
        :key="ring.i"
        :cx="ring.cx"
        :cy="ring.cy"
        :rx="ring.rx"
        :ry="ring.ry"
        data-mini-ring
        fill="none"
        stroke="rgba(255,255,255,0.16)"
        stroke-dasharray="3 4"
      />
      <line
        v-for="([a, b], i) in lines"
        :key="i"
        :x1="a.x"
        :y1="a.y"
        :x2="b.x"
        :y2="b.y"
        stroke="rgba(242,163,110,0.45)"
        stroke-dasharray="3 4"
      />
    </svg>
    <span
      v-for="node in nodes"
      :key="node.id"
      :data-mini-node="node.id"
      class="absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center border bg-[#251b2b] font-semibold text-foreground"
      :class="
        node.active && !tiny
          ? 'h-[30px] w-[30px] rounded-[9px] border-2 text-[10px] shadow-[0_0_0_4px_rgba(242,163,110,0.18)]'
          : tiny
            ? node.active
              ? 'h-[10px] w-[10px] rounded-[3px] border-0'
              : 'h-[6px] w-[6px] rounded-[2px] border-0'
            : 'h-[14px] w-[14px] rounded-[4px]'
      "
      :style="{ left: `${node.x}px`, top: `${node.y}px`, borderColor: node.color, background: tiny ? (node.active ? 'var(--primary)' : node.color) : undefined }"
    >
      <template v-if="node.active && !tiny">{{ node.initials }}</template>
    </span>
  </div>
</template>
