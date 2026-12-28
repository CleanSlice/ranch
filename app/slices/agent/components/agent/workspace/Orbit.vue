<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import type { AgentMenuAction } from '#agent/utils/agentMenu';
import { orbitLayout, orbitLinks, taperedCurve } from '#agent/utils/orbitLayout';
import { agentInitials, agentStatusMeta } from '#agent/utils/agentStatus';
import { kindMeta } from '#agent/utils/activityKinds';
import { ownerMark, type OwnerMarkTypes } from '#agent/utils/agentOwnership';

/**
 * The orbit map: every agent is a node on a ring around the RANCH hub, and
 * where it sits means something. Distance is weight: agents holding a pod are
 * close, the ones given more CPU and memory closest, and agents holding
 * nothing (stopped, failed) are on the outer ring. Status is the node's
 * colour; the selected agent is the lit node. Agents that can ask one
 * another are joined by a curved line, the way neurons are drawn.
 *
 * Nodes are real buttons, so the keyboard works the way it does anywhere
 * else: Tab reaches the map, arrows walk the ring, Enter opens the agent's
 * menu.
 * The dashed rings and the link lines are decoration (SVG, aria-hidden).
 */
const props = defineProps<{
  agents: IAgentData[] | null | undefined;
  activeId: string;
  /** Initial load only — a refresh keeps the existing nodes in place. */
  pending: boolean;
  /** Dims every node that does not match; empty shows all. */
  search: string;
  /** "Mine" is chosen (CLEAN-259): dims every agent the viewer did not
   *  create, like a search that does not match. */
  mineOnly?: boolean;
  /** Agent-to-agent connections. Empty for everyone but operators, and the
   *  map is complete without them. */
  links?: ReadonlyArray<{ agentId: string; peerAgentId: string }>;
  /** The nodes fly in from the small orbit (RANCH-137), so the map does not
   *  play its own entrance on top of that. */
  flown?: boolean;
}>();

// `act`: a choice from a node's menu (RANCH-69), run by the workspace.
const emit = defineEmits<{
  select: [id: string];
  act: [action: AgentMenuAction, id: string];
}>();

// What the feed says about each agent (CLEAN-285), read here only for the
// two things the map decides as a whole: which nodes may breathe, and
// which must not be dimmed. Each node draws its own ring (OrbitRing).
const activityStore = useActivityStore();
/**
 * How many nodes may move at once. A person can follow about eight slow
 * objects (Alvarez and Franconeri, in the research note behind this); past
 * that the map would shimmer instead of saying anything. The rest show
 * their state steadily. The open agent's node is always allowed.
 */
const MOTION_BUDGET = 8;
const movingIds = computed(() => {
  const working: { id: string; since: number }[] = [];
  for (const [id, activity] of Object.entries(activityStore.byAgent)) {
    if (kindMeta(activity.kind).moves) working.push({ id, since: activity.since ?? 0 });
  }
  // Most recently started first: what just began is what the eye looks for.
  working.sort((a, b) => b.since - a.since);
  return new Set(working.slice(0, MOTION_BUDGET).map((entry) => entry.id));
});
const needsPerson = computed(() => {
  const ids = new Set<string>();
  for (const [id, activity] of Object.entries(activityStore.byAgent)) {
    if (kindMeta(activity.kind).needsPerson) ids.add(id);
  }
  return ids;
});

const authStore = useAuthStore();

/**
 * A left click, Enter or Space on a node opens the same menu a right click
 * does (RANCH-137). The menu is a context menu placed where it was asked
 * for, so the click is handed on as one: at the pointer, or at the node's
 * middle when the keyboard pressed it.
 */
function openMenu(event: MouseEvent) {
  const node = event.currentTarget as HTMLElement;
  let { clientX, clientY } = event;
  if (event.detail === 0) {
    const box = node.getBoundingClientRect();
    clientX = box.left + box.width / 2;
    clientY = box.top + box.height / 2;
  }
  node.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 }),
  );
}

const el = ref<HTMLElement | null>(null);
const size = ref({ w: 0, h: 0 });
let observer: ResizeObserver | null = null;

onMounted(() => {
  if (!el.value) return;
  const measure = () => {
    if (!el.value) return;
    size.value = { w: el.value.clientWidth, h: el.value.clientHeight };
  };
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(el.value);
});
onBeforeUnmount(() => observer?.disconnect());

const NODE = 40;
const NODE_ACTIVE = 48;
const LABEL_GAP = 7;
/** Below this the map has no room for names beside its nodes: twice the 120
 *  px ring and two full names. */
const NARROW_PX = 500;

// Rings are ellipses: the map pane is wider than it is tall and the labels
// of the outer ring need room on the sides, less above and below.
const geometry = computed(() => {
  const { w, h } = size.value;
  // The map sits a little above the middle and stops short of the bottom:
  // the last line of the pane is the legend, and the lowest node's label
  // must not run into it. The sides keep room for an outer label in full.
  const cx = w / 2;
  const cy = h / 2 - 12;
  // On a phone there is no room beside a node: the names go under the nodes
  // (see `nodes`), and the sides keep half of the widest one.
  const narrow = w < NARROW_PX;
  const rx = narrow ? Math.max(60, w / 2 - 50) : Math.max(120, w / 2 - 132);
  const ry = Math.max(100, h / 2 - 82);
  return { cx, cy, rx, ry, narrow };
});

const layout = computed(() => orbitLayout(props.agents ?? []));

const term = computed(() => props.search.trim().toLowerCase());

interface PlacedNode {
  id: string;
  agent: IAgentData;
  ring: number;
  x: number;
  y: number;
  /** Degrees, for the link line. */
  lineDeg: number;
  lineLength: number;
  initials: string;
  meta: ReturnType<typeof agentStatusMeta>;
  active: boolean;
  match: boolean;
  /** Whose agent it is, on the node's corner (CLEAN-259). */
  mark: OwnerMarkTypes | null;
  labelStyle: Record<string, string>;
  labelAlign: 'left' | 'right' | 'center';
}

// A label points away from the hub unless a node of the next ring stands
// within this angle of it: then the label would run under that node, so it
// turns to the hub side, where the gap between the rings is free.
const LABEL_BLOCK_RAD = 0.24;

const nodes = computed<PlacedNode[]>(() => {
  const { cx, cy, rx, ry, narrow } = geometry.value;
  const placed = layout.value.nodes;
  return placed.map((node) => {
    let blocked = false;
    for (const other of placed) {
      // Not for the innermost ring: its hub side is where every spoke and
      // connection converges, a label there is unreadable.
      if (node.ring === 0 || other.ring !== node.ring + 1) continue;
      let d = Math.abs(other.angle - node.angle) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < LABEL_BLOCK_RAD) {
        blocked = true;
        break;
      }
    }
    const side = blocked ? -1 : 1;
    const x = cx + node.x * rx;
    const y = cy + node.y * ry;
    const active = node.agent.id === props.activeId;
    const half = (active ? NODE_ACTIVE : NODE) / 2;
    // Labels point away from the hub; the ring gaps are sized for them.
    const dx = Math.cos(node.angle) * side;
    const dy = Math.sin(node.angle) * side;
    const ax = narrow ? x : x + dx * (half + LABEL_GAP);
    const ay = narrow ? y + half + LABEL_GAP : y + dy * (half + LABEL_GAP);
    let labelAlign: PlacedNode['labelAlign'] = 'center';
    let transform = narrow || dy > 0 ? 'translate(-50%, 0)' : 'translate(-50%, -100%)';
    if (narrow) {
      // Under the node, whichever way it stands from the hub.
    } else if (dx > 0.35) {
      labelAlign = 'left';
      transform = 'translate(0, -50%)';
    } else if (dx < -0.35) {
      labelAlign = 'right';
      transform = 'translate(-100%, -50%)';
    }
    const match =
      (!term.value || node.agent.name.toLowerCase().includes(term.value)) &&
      (!props.mineOnly || node.agent.createdByMe);
    return {
      id: node.agent.id,
      agent: node.agent,
      ring: node.ring,
      x,
      y,
      lineDeg: (Math.atan2(y - cy, x - cx) * 180) / Math.PI,
      lineLength: Math.hypot(x - cx, y - cy),
      initials: agentInitials(node.agent.name, node.agent.id),
      meta: agentStatusMeta(node.agent.status),
      active,
      match,
      mark: ownerMark(node.agent, authStore.role),
      labelStyle: { left: `${ax}px`, top: `${ay}px`, transform },
      labelAlign,
    };
  });
});

const rings = computed(() => {
  const { cx, cy, rx, ry } = geometry.value;
  return layout.value.radii.map((r, i) => ({
    i,
    cx,
    cy,
    rx: rx * r,
    ry: ry * r,
    // The drift (RANCH-64): each ring its own period, 14 to 22 s, and its
    // own phase, so the rings never breathe together.
    style: {
      '--ring-drift-dur': `${14 + ((i * 5) % 9)}s`,
      '--ring-drift-delay': `${-i * 3.5}s`,
    },
  }));
});

// Connections as curves that bend towards the hub: a straight line between
// two nodes of the same ring would run along the ring and hide in it, and a
// bundle of straight lines through the middle would cover the hub. The curve
// of the open agent is lit and carries a travelling pulse, so "who does this
// one talk to" reads at once; the pulse is dropped under reduced motion.
const LINK_BEND = 0.35;
const reduceMotion =
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const linkPaths = computed(() => {
  const { cx, cy } = geometry.value;
  const byId = new Map<string, PlacedNode>();
  for (const node of nodes.value) byId.set(node.id, node);
  const out: Array<{
    key: string;
    d: string;
    lit: boolean;
    mutual: boolean;
    dim: boolean;
  }> = [];
  for (const link of orbitLinks(props.links ?? [], new Set(byId.keys()))) {
    const a = byId.get(link.from);
    const b = byId.get(link.to);
    if (!a || !b) continue;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const qx = mx + (cx - mx) * LINK_BEND;
    const qy = my + (cy - my) * LINK_BEND;
    out.push({
      key: `${link.from}|${link.to}`,
      d: `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
      lit: a.active || b.active,
      mutual: link.mutual,
      dim: !(a.match && b.match),
    });
  }
  return out;
});

// Questions between agents that are open right now (RANCH-3), over the
// lines. Each is a shape that widens from the asking agent to the asked one,
// so the direction reads from its form and does not wait for anything to
// move; a spark travels the same way where motion is allowed. Two agents
// with no line between them get the shape all the same: the question is
// real whether or not the map knew they could talk. One that was refused or
// failed is steady and red for a moment. A question whose other end the
// viewer may not know has no `to`, and nothing is drawn for it.
const EXCHANGE_THIN = 1.2;
const EXCHANGE_WIDE = 7;
const { paused: motionPaused } = useMotionPref();
const exchangePaths = computed(() => {
  const { cx, cy } = geometry.value;
  const byId = new Map<string, PlacedNode>();
  for (const node of nodes.value) byId.set(node.id, node);
  const out: Array<{
    id: string;
    from: string;
    to: string;
    look: 'open' | 'failed';
    shape: string;
    path: string;
  }> = [];
  for (const exchange of activityStore.drawnExchanges) {
    if (!exchange.to) continue;
    const a = byId.get(exchange.from);
    const b = byId.get(exchange.to);
    if (!a || !b) continue;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const q = { x: mx + (cx - mx) * LINK_BEND, y: my + (cy - my) * LINK_BEND };
    out.push({
      id: exchange.id,
      from: exchange.from,
      to: exchange.to,
      look: exchange.look,
      shape: taperedCurve(a, q, b, EXCHANGE_THIN, EXCHANGE_WIDE),
      path: `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${q.x.toFixed(1)} ${q.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
    });
  }
  return out;
});

const hasSearchMiss = computed(
  () => !!term.value && nodes.value.length > 0 && !nodes.value.some((n) => n.match),
);

const adminAgent = computed(() => props.agents?.find((a) => a.isAdmin) ?? null);

// Arrows walk the ring in orbit order; Enter and Space are the button's own.
function onKeydown(event: KeyboardEvent) {
  const step =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : 0;
  if (!step || !el.value) return;
  const buttons = Array.from(
    el.value.querySelectorAll<HTMLButtonElement>('[data-orbit-node]'),
  );
  if (!buttons.length) return;
  const current = buttons.findIndex((b) => b === document.activeElement);
  const next =
    current === -1
      ? Math.max(0, buttons.findIndex((b) => b.dataset.active === 'true'))
      : (current + step + buttons.length) % buttons.length;
  event.preventDefault();
  buttons[next]?.focus();
}
</script>

<template>
  <div
    ref="el"
    class="agent-orbit relative h-full w-full select-none overflow-hidden"
    :class="flown && 'agent-orbit--flown'"
    role="group"
    :aria-label="$t('orbit.map_label')"
    @keydown="onKeydown"
  >
    <!-- Rings and link lines. Decoration only: the nodes carry the meaning. -->
    <svg
      v-if="size.w && nodes.length"
      class="absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="agent-orbit-hub-glow">
          <stop offset="0%" stop-color="#f5a16b" stop-opacity="0.55" />
          <stop offset="70%" stop-color="#f5a16b" stop-opacity="0" />
        </radialGradient>
      </defs>
      <g class="agent-orbit__rings">
        <ellipse
          v-for="ring in rings"
          :key="ring.i"
          :cx="ring.cx"
          :cy="ring.cy"
          :rx="ring.rx"
          :ry="ring.ry"
          fill="none"
          stroke="rgba(201,161,228,0.2)"
          stroke-dasharray="3 7"
          vector-effect="non-scaling-stroke"
          :style="ring.style"
        />
      </g>
      <line
        v-for="node in nodes"
        :key="node.id"
        :x1="geometry.cx"
        :y1="geometry.cy"
        :x2="node.x"
        :y2="node.y"
        :stroke="node.active ? '#f5a16b' : node.meta.color"
        :stroke-opacity="node.active ? 0.7 : node.match ? 0.16 : 0.06"
        stroke-width="1"
      />
      <!-- Agent-to-agent connections, above the spokes so they read as the
           structure of the map and the spokes as its background. -->
      <g v-if="linkPaths.length" data-orbit-links>
        <template v-for="link in linkPaths" :key="link.key">
          <path
            :d="link.d"
            fill="none"
            :stroke="link.lit ? '#f5a16b' : '#c9a1e4'"
            :stroke-opacity="link.dim ? 0.08 : link.lit ? 0.9 : 0.45"
            :stroke-width="link.mutual ? 1.8 : 1.2"
            stroke-linecap="round"
            data-orbit-link
            :data-lit="link.lit ? '' : undefined"
          />
          <circle v-if="link.lit && !reduceMotion && !link.dim" r="2.6" fill="#f5a16b">
            <animateMotion :path="link.d" dur="2.6s" repeatCount="indefinite" />
          </circle>
        </template>
      </g>
      <!-- Open questions between agents, above the lines they travel. -->
      <g v-if="exchangePaths.length" data-orbit-exchanges>
        <template v-for="exchange in exchangePaths" :key="exchange.id">
          <path
            :d="exchange.shape"
            :fill="exchange.look === 'failed' ? '#e5645b' : '#d9b8f0'"
            fill-opacity="0.92"
            :stroke="exchange.look === 'failed' ? '#e5645b' : '#d9b8f0'"
            stroke-width="0.6"
            stroke-linejoin="round"
            data-orbit-exchange
            :data-look="exchange.look"
            :data-from="exchange.from"
            :data-to="exchange.to"
          />
          <circle
            v-if="exchange.look === 'open' && !motionPaused"
            r="3"
            fill="#ffffff"
            data-orbit-exchange-spark
          >
            <animateMotion :path="exchange.path" dur="1.6s" repeatCount="indefinite" />
          </circle>
        </template>
      </g>
      <circle
        :cx="geometry.cx"
        :cy="geometry.cy"
        r="54"
        fill="url(#agent-orbit-hub-glow)"
      />
    </svg>

    <!-- The hub. Clicking it opens the Ranch admin agent, the one that
         manages the rest; without one it is only the centre of the map. -->
    <component
      :is="adminAgent ? 'button' : 'div'"
      v-if="size.w"
      :type="adminAgent ? 'button' : undefined"
      class="agent-orbit__hub absolute flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full"
      :class="adminAgent && 'cursor-pointer'"
      :style="{ left: `${geometry.cx}px`, top: `${geometry.cy}px` }"
      :title="adminAgent ? $t('rail.admin_agent') : undefined"
      :aria-label="adminAgent ? $t('rail.admin_agent') : undefined"
      @click="adminAgent && emit('select', adminAgent.id)"
    >
      <LandingBrandLogo variant="mark" :size="44" />
    </component>

    <!-- Placeholder nodes while the list loads: the map keeps its shape. -->
    <template v-if="pending && !nodes.length && size.w">
      <span
        v-for="i in 6"
        :key="i"
        class="absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-pulse rounded-[14px] bg-muted"
        :style="{
          left: `${geometry.cx + geometry.rx * Math.cos(-Math.PI / 2 + ((i - 1) * Math.PI) / 3)}px`,
          top: `${geometry.cy + geometry.ry * Math.sin(-Math.PI / 2 + ((i - 1) * Math.PI) / 3)}px`,
        }"
      />
    </template>

    <template v-for="(node, index) in nodes" :key="node.id">
      <!-- The node's menu (RANCH-69): any click, a long press, Enter or
           Space, or the menu key on a focused node (RANCH-137: a left click
           no longer opens the chat, Open chat is the menu's first item). -->
      <AgentWorkspaceNodeMenu :agent="node.agent" @act="(action) => emit('act', action, node.agent.id)">
      <button
        type="button"
        data-orbit-node
        :data-agent-id="node.agent.id"
        :data-active="node.active ? 'true' : 'false'"
        class="agent-orbit__node absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[14px] border bg-linear-to-br from-[#4a3356] to-[#1a1421] text-[11px] font-semibold text-foreground outline-none transition-[opacity,box-shadow,width,height] duration-300 focus-visible:ring-2 focus-visible:ring-primary/60"
        :class="[
          node.active ? 'z-20 h-12 w-12 text-xs' : 'z-10 h-10 w-10',
          node.active && 'agent-orbit__node--active',
          node.meta.alarm && 'agent-orbit__node--alarm',
          // Dimmed by a search or a filter, except an agent that needs the
          // person: that must stay visible whatever is being looked for.
          !node.match && !needsPerson.has(node.agent.id) && 'opacity-25',
          term && node.match && !node.active && 'agent-orbit__node--match',
        ]"
        :style="{
          left: `${node.x}px`,
          top: `${node.y}px`,
          borderColor: node.meta.color,
          '--node-color': node.meta.color,
          '--node-delay': `${Math.min(index, 24) * 28}ms`,
        }"
        :aria-current="node.active ? 'true' : undefined"
        :aria-label="`${node.agent.name} — ${node.meta.labelKey ? $t(node.meta.labelKey) : node.agent.status}${node.agent.pinned ? ` · ${$t('sheet.pinned')}` : ''}${node.mark ? ` · ${node.mark.kind === 'mine' ? $t('ownership.name_mine') : $t('ownership.name_by', { name: node.mark.name })}` : ''}`"
        :title="node.agent.name"
        :data-pinned="node.agent.pinned ? '' : undefined"
        @click="openMenu"
      >
        {{ node.initials }}
        <span
          v-if="node.agent.isAdmin"
          class="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-[#09070d] bg-primary"
          aria-hidden="true"
        />
        <!-- The pin badge sits top-left so it never fights the admin dot
             (top-right) or the pulse (bottom-right); the aria-label above
             carries the word (CLEAN-216). -->
        <span
          v-if="node.agent.pinned"
          class="absolute -left-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-[#09070d] bg-card text-primary"
          aria-hidden="true"
        >
          <Icon name="pin" :size="9" />
        </span>
        <!-- Whose agent it is, bottom-left: the corner the pin (top-left),
             the admin dot (top-right) and the pulse (bottom-right) leave
             free. The aria-label above carries the words (CLEAN-259). -->
        <AgentOwnerMark :mark="node.mark" />
        <span
          v-if="node.meta.pulse"
          class="absolute -bottom-1 -right-1 h-2.5 w-2.5 animate-ping rounded-full opacity-70"
          :style="{ background: node.meta.color }"
          aria-hidden="true"
        />
        <!-- What the agent is doing for this person (CLEAN-285): a ring
             whose form says it. Nothing for an agent with nothing to
             report, so an idle map is as still as it always was. -->
        <AgentWorkspaceOrbitRing
          :agent-id="node.agent.id"
          :may-move="node.active || movingIds.has(node.agent.id)"
        />
      </button>
      </AgentWorkspaceNodeMenu>

      <!-- The label is outside the button so the name never fights the
           initials for the hit area; the button's aria-label carries it. -->
      <span
        class="agent-orbit__label pointer-events-none absolute whitespace-nowrap text-[11.5px] leading-tight transition-opacity duration-300"
        :class="[
          node.active ? 'z-20 font-semibold text-foreground' : 'z-[5] font-medium text-muted-foreground',
          !node.match && 'opacity-20',
          node.labelAlign === 'right' && 'text-right',
          node.labelAlign === 'center' && 'text-center',
        ]"
        :style="{ ...node.labelStyle, '--node-delay': `${Math.min(index, 24) * 28}ms` }"
        aria-hidden="true"
      >
        <span
          class="block overflow-hidden text-ellipsis"
          :class="geometry.narrow ? 'max-w-[84px]' : node.active || (term && node.match) ? 'max-w-[180px]' : 'max-w-[104px]'"
        >
          {{ node.agent.name }}
        </span>
        <span class="block font-mono text-[10px]" :style="{ color: node.meta.color }">
          {{ node.meta.labelKey ? $t(node.meta.labelKey) : node.agent.status }}
        </span>
      </span>
    </template>

    <p
      v-if="hasSearchMiss"
      class="absolute inset-x-0 bottom-3 text-center text-xs text-muted-foreground"
    >
      {{ $t('rail.no_match', { term: search }) }}
    </p>
    <!-- What the layout means, said once, in words: a map nobody can read
         is decoration. -->
    <p
      v-else-if="nodes.length"
      class="pointer-events-none absolute inset-x-0 bottom-2 px-4 text-center font-mono text-[10.5px] leading-snug text-muted-foreground"
      data-orbit-legend
    >
      {{ $t(linkPaths.length ? 'orbit.legend_links' : 'orbit.legend') }}
    </p>
    <p
      v-else-if="!pending && !nodes.length"
      class="absolute inset-x-0 top-1/2 mt-14 text-center text-xs text-muted-foreground"
    >
      {{ $t('rail.empty') }}
    </p>
  </div>
</template>

<style scoped>
.agent-orbit__hub {
  background: radial-gradient(circle, rgba(245, 161, 107, 0.18), rgba(245, 161, 107, 0) 70%);
}

.agent-orbit__node {
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
  animation: agent-orbit-in 480ms cubic-bezier(0.2, 0.7, 0.2, 1) both;
  animation-delay: var(--node-delay);
}
.agent-orbit__label {
  animation: agent-orbit-fade 480ms ease-out both;
  animation-delay: calc(var(--node-delay) + 120ms);
}
.agent-orbit__node--active {
  box-shadow:
    0 0 0 4px rgba(245, 161, 107, 0.25),
    0 0 28px rgba(245, 161, 107, 0.55),
    0 6px 18px rgba(0, 0, 0, 0.35);
}
.agent-orbit__node--match {
  box-shadow:
    0 0 0 3px rgba(245, 161, 107, 0.35),
    0 6px 18px rgba(0, 0, 0, 0.35);
}
.agent-orbit__node--alarm {
  animation:
    agent-orbit-in 480ms cubic-bezier(0.2, 0.7, 0.2, 1) both,
    agent-orbit-alarm 2.4s ease-in-out 480ms infinite;
  animation-delay: var(--node-delay), calc(var(--node-delay) + 480ms);
}
.agent-orbit--flown .agent-orbit__node,
.agent-orbit--flown .agent-orbit__label {
  animation: none;
}
.agent-orbit--flown .agent-orbit__node--alarm {
  animation: agent-orbit-alarm 2.4s ease-in-out infinite;
}
/* The rings drift (RANCH-64, research R8): besides the slow dash, each ring
   scales between 0.985 and 1.015 of its radius around the hub. The amplitude
   is small on purpose: a node is never more than 1.5% of the radius off its
   ring, less than its own half-width, so it still reads as standing on the
   ring while the ring moves under it. The nodes do not move, so they stay
   where they are clicked. The preview of New agent has the same rule
   (create/OrbitPreview.vue). */
.agent-orbit__rings ellipse {
  transform-box: fill-box;
  transform-origin: center;
  animation:
    agent-orbit-dash 90s linear infinite,
    agent-orbit-drift var(--ring-drift-dur, 18s) ease-in-out var(--ring-drift-delay, 0s) infinite
      alternate;
}

/* Tailwind's -translate-* classes use the `translate` property, so the
   keyframe may own `transform` without undoing the centring.

   No opacity in `to`: the animation fills forwards, and an opacity kept
   there held every node at 1 for good, over the class that dims a node the
   search or the "Mine" filter does not match (CLEAN-259). Without it the
   node fades in to whatever its own opacity is. */
@keyframes agent-orbit-in {
  from {
    opacity: 0;
    transform: scale(0.6);
  }
  to {
    transform: scale(1);
  }
}
@keyframes agent-orbit-fade {
  from {
    opacity: 0;
  }
}
@keyframes agent-orbit-alarm {
  0%,
  100% {
    box-shadow:
      0 0 0 0 rgba(214, 69, 61, 0),
      0 6px 18px rgba(0, 0, 0, 0.35);
  }
  50% {
    box-shadow:
      0 0 0 5px rgba(214, 69, 61, 0.28),
      0 0 22px rgba(214, 69, 61, 0.5),
      0 6px 18px rgba(0, 0, 0, 0.35);
  }
}
@keyframes agent-orbit-dash {
  to {
    stroke-dashoffset: -1000;
  }
}
@keyframes agent-orbit-drift {
  from {
    transform: scale(0.985);
  }
  to {
    transform: scale(1.015);
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-orbit__node,
  .agent-orbit__label,
  .agent-orbit__rings ellipse,
  .agent-orbit__node--alarm {
    animation: none;
  }
}
html[data-motion='off'] .agent-orbit__rings ellipse {
  animation: none;
}
</style>
