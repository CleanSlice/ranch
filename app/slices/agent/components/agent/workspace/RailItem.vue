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
        dot: 'bg-emerald-500',
        // A running agent with nothing to report does not pulse (CLEAN-285):
        // the dot used to ping for ever, so "is working on an answer" could
        // not be told from "is deployed". Motion is kept for a change of
        // state and for work in progress.
        pulse: false,
        text: 'text-emerald-700 dark:text-emerald-400',
      };
    case 'deploying':
    case 'pending':
      return {
        labelKey:
          props.agent.status === 'pending'
            ? 'status.pending'
            : 'status.deploying',
        label: props.agent.status,
        dot: 'bg-amber-500',
        pulse: true,
        text: 'text-amber-700 dark:text-amber-400',
      };
    case 'failed':
      return {
        labelKey: 'status.failed',
        label: props.agent.status,
        dot: 'bg-rose-500',
        pulse: false,
        text: 'text-rose-700 dark:text-rose-400',
      };
    case 'unreachable':
      return {
        labelKey: 'status.unreachable',
        label: props.agent.status,
        dot: 'bg-orange-500',
        pulse: false,
        text: 'text-orange-700 dark:text-orange-400',
      };
    case 'stopped':
      return {
        labelKey: 'status.stopped',
        label: props.agent.status,
        dot: 'bg-muted-foreground',
        pulse: false,
        text: 'text-muted-foreground',
      };
    default:
      return {
        labelKey: null,
        label: props.agent.status,
        dot: 'bg-muted-foreground',
        pulse: false,
        text: 'text-muted-foreground',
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

const updatedRelative = computed(() => relativeTime(props.agent.updatedAt));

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
    class="group relative flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-muted/60"
    :class="[
      active && 'bg-muted shadow-[inset_2px_0_0_0_var(--primary)] [--owner-mark-ring:var(--muted)]',
      collapsed && 'justify-center px-0',
    ]"
    :title="collapsed ? agent.name : undefined"
    :aria-current="active ? 'true' : undefined"
    :data-activity-kind="indicator?.kind"
  >
    <!-- The lamp at the row's edge (CLEAN-285): nothing while the agent has
         nothing to report, so anything lit in the list is worth a look. Its
         form says the state, colour only confirms it; working breathes
         slowly in place, everything else stands still. -->
    <span
      v-if="indicator && indicator.kind !== 'done'"
      class="rail-lamp"
      aria-hidden="true"
      :data-form="indicator.form"
      :data-tone="indicator.tone"
      :data-moves="indicator.moves ? '' : undefined"
      data-rail-lamp
    />
    <span
      class="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/5 bg-linear-to-br from-[#4a3356] to-[#251b2b] text-xs font-semibold text-foreground shadow-sm transition group-hover:border-primary/30"
      :class="active && 'border-primary/40'"
    >
      {{ initials }}
      <AgentOwnerMark :mark="mark" />
      <span
        v-if="collapsed"
        class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background"
        :class="statusMeta.dot"
        aria-hidden="true"
        data-collapsed-dot
      />
    </span>

    <span v-if="collapsed" class="sr-only">
      {{ agent.name }},
      {{ indicator ? $t(indicator.labelKey, indicator.labelParams) : statusMeta.labelKey ? $t(statusMeta.labelKey) : statusMeta.label }}
    </span>
    <span v-else class="min-w-0 flex-1">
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
          class="shrink-0 text-primary"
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
      </span>
      <span class="mt-0.5 flex items-center gap-1.5 text-xs">
        <span class="relative flex h-1.5 w-1.5">
          <span
            v-if="statusMeta.pulse"
            class="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60"
            :class="statusMeta.dot"
          />
          <span
            class="relative inline-flex h-1.5 w-1.5 rounded-full"
            :class="statusMeta.dot"
          />
        </span>
        <span
          v-if="indicator"
          class="truncate"
          :class="TONE_TEXT[indicator.tone]"
          data-activity-word
        >
          {{ $t(indicator.labelKey, indicator.labelParams) }}
        </span>
        <span v-else :class="statusMeta.text">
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
        <template v-if="updatedRelative">
          <span class="text-muted-foreground/60">·</span>
          <span class="truncate text-muted-foreground">
            {{ $t(updatedRelative.key, { count: updatedRelative.count }) }}
          </span>
        </template>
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
html[data-motion='off'] .rail-lamp {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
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
