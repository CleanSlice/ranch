<script setup lang="ts">
import { relativeTime } from '#agent/utils/relativeTime';
import { canManageAgent } from '#agent/utils/agentAccess';
import { ownerMark, type IAgentCreatorLike } from '#agent/utils/agentOwnership';
const props = defineProps<{
  agent: {
    id: string;
    name: string;
    status: string;
    templateId: string;
    updatedAt?: string;
    /** The Ranch admin agent: marked, and first in the rail. */
    isAdmin?: boolean;
    /** Pinned by an Owner/Admin: marked, and ahead of the rest (CLEAN-216). */
    pinned?: boolean;
    /** How its tool servers stand (CLEAN-245); null when all answer. */
    toolState?: 'connecting' | 'limited' | null;
    /** The viewer created it (CLEAN-259): marked on the avatar. */
    createdByMe?: boolean;
    /** Who did, for an Owner or Admin; null for everybody else. */
    createdBy?: IAgentCreatorLike | null;
  };
  active: boolean;
  /** The agents column folded to avatars (RANCH-137): the name and the
   *  status line go into the button's name, a dot on the avatar says the
   *  status. */
  collapsed?: boolean;
}>();

// Initials from name — fallback to the id when the name is missing.
const initials = computed(() => {
  const source = props.agent.name?.trim() || props.agent.id;
  return (
    source
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .slice(0, 2)
      .join('') || '?'
  );
});

// labelKey is an i18n key; `label` carries the raw status for the default
// branch, where the runtime reported something we have no wording for.
const statusMeta = computed(() => {
  switch (props.agent.status) {
    case 'running':
      return {
        labelKey: 'status.running',
        label: props.agent.status,
        dot: 'bg-[#4cc38a]',
        // A running agent with nothing to report does not pulse (CLEAN-285):
        // the dot used to ping for ever, so "is working on an answer" could
        // not be told from "is deployed". Motion is kept for a change of
        // state and for work in progress.
        pulse: false,
      };
    case 'deploying':
    case 'pending':
      return {
        labelKey:
          props.agent.status === 'pending'
            ? 'status.pending'
            : 'status.deploying',
        label: props.agent.status,
        dot: 'bg-[#f2a36e]',
        pulse: true,
      };
    case 'failed':
      return {
        labelKey: 'status.failed',
        label: props.agent.status,
        dot: 'bg-[#e8685c]',
        pulse: false,
      };
    case 'unreachable':
      return {
        labelKey: 'status.unreachable',
        label: props.agent.status,
        dot: 'bg-[#f2a36e]',
        pulse: false,
      };
    case 'stopped':
      return {
        labelKey: 'status.stopped',
        label: props.agent.status,
        dot: 'bg-[#8d8194]',
        pulse: false,
      };
    default:
      return {
        labelKey: null,
        label: props.agent.status,
        dot: 'bg-[#8d8194]',
        pulse: false,
      };
  }
});

// The tool-server mark (CLEAN-245), for whoever may manage the agent: a row
// names no server, and someone who only talks to the agent is told in the
// chat, in other words.
const authStore = useAuthStore();
const toolMark = computed(() => {
  if (props.agent.status !== 'running' || !props.agent.toolState) return null;
  if (
    !canManageAgent(authStore.role, {
      isAdmin: props.agent.isAdmin === true,
      createdByMe: props.agent.createdByMe === true,
    })
  ) {
    return null;
  }
  return props.agent.toolState;
});

// Whose agent it is, on the avatar's corner (CLEAN-259). The badge is
// decoration; the row's name says it in words, right after the agent's.
const mark = computed(() =>
  ownerMark(
    {
      isAdmin: props.agent.isAdmin === true,
      createdByMe: props.agent.createdByMe === true,
      createdBy: props.agent.createdBy ?? null,
    },
    authStore.role,
  ),
);

// Short here ("20 min", not "20 min ago"): it shares a line with the name.
const updatedRelative = computed(() => {
  const when = relativeTime(props.agent.updatedAt);
  return when && { ...when, key: when.key.replace('relative_time.', 'relative_time_short.') };
});

// The folded row's tooltip: the name, and whose agent it is where that is said.
const { t } = useI18n();
const foldedTitle = computed(() => {
  const owner = mark.value;
  if (!owner) return props.agent.name;
  const words = owner.kind === 'mine' ? t('ownership.name_mine') : t('ownership.name_by', { name: owner.name });
  return `${props.agent.name}, ${words}`;
});

// What the agent is doing in the viewer's conversation with it (CLEAN-285):
// the same indicator the agent's header reads, so the row and the header
// name the same thing. While there is one, its word stands where the
// lifecycle word does; with none, the row is as it always was.
const { indicator } = useAgentIndicator(() => props.agent.id);

// A pencil beside an agent whose message box holds unsent text, so a thought
// left half-written is not forgotten in another chat.
const bridleStore = useBridleStore();
const hasDraft = computed(
  () => !props.active && bridleStore.hasComposing(props.agent.id),
);
const TONE_TEXT: Record<string, string> = {
  work: 'text-[#c9a1e4]',
  you: 'text-primary',
  bad: 'text-rose-600 dark:text-rose-400',
  muted: 'text-muted-foreground',
};
</script>

<template>
  <button
    type="button"
    class="relative flex min-h-12 items-center gap-2.5 rounded-xl py-[7px] text-left transition"
    :class="[
      active ? 'bg-[#251c2c] [--owner-mark-ring:#251c2c]' : 'hover:bg-white/[0.07]',
      // Folded, the row is a square around the avatar (the prototype).
      collapsed ? 'mx-auto w-12 justify-center' : 'w-full px-[9px]',
    ]"
    :title="collapsed ? foldedTitle : undefined"
    :aria-current="active ? 'true' : undefined"
    :data-activity-kind="indicator?.kind"
  >
    <!-- The lamp at the row's edge (CLEAN-285), only where the column is
         folded and there are no words to say it: its form is the state,
         colour only confirms it. -->
    <span
      v-if="collapsed && indicator && indicator.kind !== 'done'"
      class="rail-lamp"
      aria-hidden="true"
      :data-form="indicator.form"
      :data-tone="indicator.tone"
      :data-moves="indicator.moves ? '' : undefined"
      data-rail-lamp
    />
    <span
      class="relative grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border bg-[#38293f] text-[11px] font-semibold text-foreground"
      :class="active ? 'border-primary' : 'border-white/12'"
    >
      {{ initials }}
      <!-- Folded, the avatars stay bare: whose agent it is goes to the
           tooltip and the row's name. -->
      <AgentOwnerMark v-if="!collapsed" :mark="mark" />
      <!-- The status, on the avatar; its words are beside it, or in the
           button's name when the column is folded. -->
      <span
        class="absolute -bottom-[3px] -right-[3px] h-[9px] w-[9px] rounded-full ring-2 ring-[#0f0b13]"
        :class="[statusMeta.dot, statusMeta.pulse && 'rail-dot--pulse']"
        aria-hidden="true"
        data-status-dot
      />
    </span>

    <span v-if="collapsed" class="sr-only">
      {{ foldedTitle }},
      {{ indicator ? $t(indicator.labelKey, indicator.labelParams) : statusMeta.labelKey ? $t(statusMeta.labelKey) : statusMeta.label }}
    </span>
    <span v-else class="flex min-w-0 flex-1 flex-col leading-[1.3]">
      <span class="flex items-center gap-1.5">
        <span class="truncate text-sm font-medium" :title="agent.name">
          {{ agent.name }}
        </span>
        <!-- What the badge on the avatar means, for a reader who cannot see
             it: part of the row's name, right after the agent's. -->
        <span v-if="mark" class="sr-only" data-owner-name>
          , {{ mark.kind === 'mine' ? $t('ownership.name_mine') : $t('ownership.name_by', { name: mark.name }) }}
        </span>
        <!-- Labelled on a wrapper with a role, so the mark is announced as
             one image with a name rather than as a bare svg. -->
        <span
          v-if="agent.pinned"
          class="shrink-0 text-muted-foreground"
          role="img"
          :title="$t('sheet.pinned')"
          :aria-label="$t('sheet.pinned')"
          data-pinned
        >
          <Icon name="pin" :size="12" />
        </span>
        <!-- Something was typed for this agent and not sent (CLEAN-285). Not
             on the open agent: its message box shows the text itself. -->
        <span
          v-if="hasDraft"
          class="shrink-0 text-muted-foreground"
          role="img"
          :title="$t('rail.draft')"
          :aria-label="$t('rail.draft')"
          data-draft-mark
        >
          <Icon name="pencil" :size="12" />
        </span>
        <span
          v-if="agent.isAdmin"
          class="shrink-0 text-primary"
          role="img"
          :title="$t('rail.admin_agent')"
          :aria-label="$t('rail.admin_agent')"
        >
          <Icon name="shield" :size="13" />
        </span>
        <!-- Gives its place to the pin button while the row is pointed at. -->
        <span
          v-if="updatedRelative"
          class="ml-auto shrink-0 pl-1 text-[11.5px] text-muted-foreground group-focus-within:opacity-0 group-hover:opacity-0"
          data-row-time
        >
          {{ $t(updatedRelative.key, { count: updatedRelative.count }) }}
        </span>
      </span>
      <span class="flex items-center gap-1.5 text-xs">
        <span
          v-if="indicator"
          class="truncate"
          :class="TONE_TEXT[indicator.tone]"
          data-activity-word
        >
          {{ $t(indicator.labelKey, indicator.labelParams) }}
        </span>
        <span v-else class="truncate" :class="agent.status === 'failed' ? 'text-[#f58f85]' : 'text-muted-foreground'">
          {{ statusMeta.labelKey ? $t(statusMeta.labelKey) : statusMeta.label }}
        </span>
        <span
          v-if="toolMark"
          class="shrink-0 rounded-sm border border-amber-500/40 bg-amber-500/10 px-1 text-[10px] font-medium leading-4 text-amber-700 dark:text-amber-400"
          :title="$t(toolMark === 'limited' ? 'tool_state.rail_limited_hint' : 'tool_state.rail_connecting_hint')"
          :data-tool-state="toolMark"
        >
          {{ $t(toolMark === 'limited' ? 'tool_state.rail_limited' : 'tool_state.rail_connecting') }}
        </span>
      </span>
    </span>
  </button>
</template>

<style scoped>
.rail-lamp {
  --lamp: #c9a1e4;
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 2px;
  background: var(--lamp);
}
.rail-lamp[data-tone='you'] {
  --lamp: var(--primary);
}
.rail-lamp[data-tone='bad'] {
  --lamp: #e5645b;
}
.rail-lamp[data-tone='muted'] {
  --lamp: #7e7488;
}
/* The form is the state: a dashed bar waits, a dotted one works through
   steps, a solid one writes, a short dot is a reply nobody has seen, a
   full-height bar is the person's move, a bar with a gap did not finish. */
.rail-lamp[data-form='dashed'] {
  background: repeating-linear-gradient(var(--lamp) 0 5px, transparent 5px 9px);
}
.rail-lamp[data-form='dotted'] {
  background: repeating-linear-gradient(var(--lamp) 0 3px, transparent 3px 6px);
}
.rail-lamp[data-form='thin'],
.rail-lamp[data-form='gap'] {
  width: 1px;
}
.rail-lamp[data-form='dot'] {
  top: calc(50% - 4px);
  bottom: auto;
  width: 8px;
  height: 8px;
  left: -2px;
  border-radius: 50%;
}
.rail-lamp[data-form='mark'] {
  top: 4px;
  bottom: 4px;
  width: 4px;
}
.rail-lamp[data-form='cross'] {
  background: linear-gradient(var(--lamp) 0 40%, transparent 40% 60%, var(--lamp) 60% 100%);
}
.rail-lamp[data-moves] {
  animation: rail-breathe 3.4s ease-in-out infinite;
}
@keyframes rail-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
.rail-dot--pulse {
  animation: rail-breathe 1.2s ease-in-out infinite;
}
html[data-motion='off'] .rail-dot--pulse,
html[data-motion='off'] .rail-lamp {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .rail-dot--pulse,
  .rail-lamp {
    animation: none;
  }
}
@media (forced-colors: active) {
  .rail-lamp {
    background: CanvasText;
    forced-color-adjust: none;
  }
}
</style>
