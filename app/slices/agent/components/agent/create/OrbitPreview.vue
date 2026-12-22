<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import { agentInitials, agentStatusMeta } from '#agent/utils/agentStatus';
import { previewPlacement } from '#agent/utils/previewPlacement';

/**
 * Where a new agent will stand on the orbit (RANCH-64): the person's own
 * agents around the hub, and the new one where the map will put it
 * (`previewPlacement`, the map's own layout rules, research R6). Square,
 * so the rings are circles; the map's are ellipses only because its pane is
 * wide.
 *
 * Also the orbit of the first launch screen, where the new node lights up as
 * the agent comes online (`state`).
 *
 * A picture, not a control: nothing here can be clicked, and the whole of it
 * is one image with a name for a screen reader.
 */
const props = defineProps<{
  /** The person's own agents, the new one not among them. */
  agents: readonly IAgentData[];
  resources: { cpu: string; memory: string } | null;
  /** The new agent's name as typed; empty shows the generic label. */
  name: string;
  state: 'draft' | 'launching' | 'ready' | 'failed';
  label: string;
}>();

/** Share of the half-width the outermost ring takes: room for the labels. */
const SPAN = 0.4;

const placement = computed(() => previewPlacement(props.agents, props.resources));

const rings = computed(() =>
  placement.value.radii.map((r, i) => ({
    i,
    r: r * SPAN * 100,
    // Each ring its own period and phase (research R8), so the rings never
    // breathe together.
    style: {
      '--ring-drift-dur': `${14 + ((i * 5) % 9)}s`,
      '--ring-drift-delay': `${-i * 3.5}s`,
    },
  })),
);

const pos = (x: number, y: number) => ({
  left: `${50 + x * SPAN * 100}%`,
  top: `${50 + y * SPAN * 100}%`,
});

const others = computed(() =>
  placement.value.others.map((node) => ({
    id: node.agent.id,
    name: node.agent.name,
    initials: agentInitials(node.agent.name, node.agent.id),
    color: agentStatusMeta(node.agent.status).color,
    style: pos(node.x, node.y),
  })),
);

const fresh = computed(() => {
  const p = placement.value.placed;
  // The label points away from the hub, as on the map.
  const below = p.y >= -0.2;
  return {
    style: pos(p.x, p.y),
    initials: props.name.trim() ? agentInitials(props.name, '+') : '+',
    below,
  };
});
</script>

<template>
  <div
    class="agent-preview relative aspect-square w-full select-none"
    role="img"
    :aria-label="label"
    :data-preview-state="state"
  >
    <svg
      class="absolute inset-0 h-full w-full overflow-visible"
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="agent-preview-hub-glow">
          <stop offset="0%" stop-color="#f5a16b" stop-opacity="0.5" />
          <stop offset="70%" stop-color="#f5a16b" stop-opacity="0" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="16" fill="url(#agent-preview-hub-glow)" />
      <g class="agent-preview__rings">
        <circle
          v-for="ring in rings"
          :key="ring.i"
          cx="50"
          cy="50"
          :r="ring.r"
          fill="none"
          stroke="rgba(201,161,228,0.28)"
          stroke-width="0.35"
          stroke-dasharray="1 2.4"
          :style="ring.style"
        />
      </g>
    </svg>

    <!-- The hub: our logo, as on the map (FR-012). -->
    <div
      class="absolute left-1/2 top-1/2 flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
      aria-hidden="true"
    >
      <LandingBrandLogo variant="mark" :size="40" :label="null" />
    </div>

    <span
      v-for="node in others"
      :key="node.id"
      class="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[11px] border bg-linear-to-br from-[#4a3356] to-[#1a1421] text-[10px] font-semibold text-foreground/90"
      :style="{ ...node.style, borderColor: node.color }"
      :title="node.name"
      aria-hidden="true"
    >
      {{ node.initials }}
    </span>

    <!-- The new agent: dashed and breathing while it is only a plan or on
         its way, lit once it is online. -->
    <span
      class="agent-preview__new absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[14px] border-2 text-xs font-semibold"
      :class="`agent-preview__new--${state}`"
      :style="fresh.style"
      aria-hidden="true"
      data-preview-new
    >
      {{ fresh.initials }}
    </span>
    <span
      class="pointer-events-none absolute z-10 max-w-[45%] -translate-x-1/2 truncate whitespace-nowrap text-center text-[11.5px] font-semibold"
      :style="{
        left: fresh.style.left,
        top: `calc(${fresh.style.top} + ${fresh.below ? '28px' : '-28px'})`,
        transform: fresh.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
      }"
      aria-hidden="true"
    >
      {{ name.trim() || $t('create.preview_new') }}
    </span>
  </div>
</template>

<style scoped>
.agent-preview {
  background: radial-gradient(closest-side, rgba(201, 161, 228, 0.07), transparent 85%);
}

/* The ring drift (RANCH-64, research R8): each ring scales between 0.985 and
   1.015 of its radius. The amplitude is small on purpose: a node is never
   more than 1.5% of the radius off its ring, less than its own half-width,
   so it still reads as standing on the ring while the ring moves under it.
   The nodes themselves do not move. The same rule as the map's
   (workspace/Orbit.vue). */
.agent-preview__rings circle {
  transform-box: fill-box;
  transform-origin: center;
  animation: agent-preview-drift var(--ring-drift-dur, 18s) ease-in-out var(--ring-drift-delay, 0s)
    infinite alternate;
}
@keyframes agent-preview-drift {
  from {
    transform: scale(0.985);
  }
  to {
    transform: scale(1.015);
  }
}

.agent-preview__new {
  background: rgba(245, 161, 107, 0.08);
  color: #f5a16b;
}
.agent-preview__new--draft,
.agent-preview__new--launching {
  border-style: dashed;
  border-color: rgba(245, 161, 107, 0.85);
  animation: agent-preview-breathe 2.8s ease-in-out infinite;
}
.agent-preview__new--ready {
  border-color: #f5a16b;
  background: linear-gradient(135deg, #f5a16b, #c9a1e4);
  color: #1a1421;
  box-shadow:
    0 0 0 4px rgba(245, 161, 107, 0.25),
    0 0 28px rgba(245, 161, 107, 0.55);
}
.agent-preview__new--failed {
  border-color: #e5645b;
  color: #e5645b;
  background: rgba(229, 100, 91, 0.1);
}
/* Tailwind's -translate-* classes use the `translate` property, so the
   keyframe may own `transform` without undoing the centring. */
@keyframes agent-preview-breathe {
  0%,
  100% {
    transform: scale(1);
    box-shadow: 0 0 0 0 rgba(245, 161, 107, 0);
  }
  50% {
    transform: scale(1.06);
    box-shadow: 0 0 0 6px rgba(245, 161, 107, 0.14);
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-preview__rings circle,
  .agent-preview__new {
    animation: none;
  }
}
html[data-motion='off'] .agent-preview__rings circle,
html[data-motion='off'] .agent-preview__new {
  animation: none;
}
</style>
