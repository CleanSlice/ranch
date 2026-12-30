<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import type { IdentityFileName } from '#agent/domain';
import { templateLabel } from '#agent/utils/agentCreate';
import { agentInitials, agentStatusMeta } from '#agent/utils/agentStatus';
import { relativeTime } from '#agent/utils/relativeTime';
import { canPinAgent } from '#agent/utils/agentAccess';
import {
  agentCreator,
  ownerMark,
  ownershipNote,
  viewsAsMine,
} from '#agent/utils/agentOwnership';
import { agentAbilitiesThroughAssistant } from '#assistantAccess/utils/assistantAccess';
import { turnClock } from '#bridle/utils/turnPhase';

/**
 * The agent's configuration (RANCH-137): who the open agent is and what can
 * be done to it, in the column beside its chat — the header with its
 * actions, its personality, its connections, its tool servers and the facts about it. It was
 * the sheet above the chat before; what it says and who may do what is
 * unchanged.
 */
const props = defineProps<{
  agent: IAgentData | null | undefined;
  pending: boolean;
  canManage: boolean;
  /** Whether Share is offered: not on the Ranch assistant, unless to the Owner (CLEAN-269). */
  canShare: boolean;
  /** On a phone the chat's bar has no Share: the configuration panel offers it. */
  shareHere?: boolean;
}>();
defineEmits<{ delete: []; identity: [file: IdentityFileName]; connections: [] }>();

// The template's name, from the templates the person is offered (RANCH-64).
// Asked for here, once the agent is known: nothing else on the page asks for
// an operator's offer.
const offerStore = useAgentOfferStore();
watch(
  () => props.agent?.id,
  () => {
    if (props.agent) void offerStore.ensureFor(props.agent);
  },
  { immediate: true },
);
const template = computed(() =>
  props.agent ? templateLabel(props.agent, offerStore.offer, offerStore.failed) : null,
);

const agentRef = computed(() => props.agent);
const controls = useAgentControls(agentRef);

const meta = computed(() => agentStatusMeta(props.agent?.status));
// The tool-server mark (CLEAN-245) beside the status, for a manager; the
// sentence that names the server is the chat's, right below.
const toolMark = computed(() =>
  props.canManage && props.agent?.status === 'running'
    ? props.agent.toolState
    : null,
);
const initials = computed(() => agentInitials(props.agent?.name, props.agent?.id ?? '?'));

// Dates go through the console's format module so they follow the active
// language the same way every other date in the app does (docs/i18n.md).
const format = useFormat();
const created = computed(() => {
  const iso = props.agent?.createdAt;
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  return format.date(iso);
});
const updated = computed(() => relativeTime(props.agent?.updatedAt));

// Request limits (CLEAN-224): this console says only whether the agent has
// them. Asked when the rows are on screen, and again when the agent's
// visibility changes — making an agent public is when limits get set. The
// answer is held in the agent store by id and read from there.
const agentStore = useAgentStore();
const limitsEnabled = computed(() =>
  props.agent ? agentStore.limitsEnabledFor(props.agent.id) : undefined,
);
watch(
  () => (props.agent ? `${props.agent.id}:${props.agent.isPublic}` : null),
  (shown) => {
    if (shown && props.agent) void agentStore.fetchLimitsEnabled(props.agent.id);
  },
  { immediate: true },
);

// Whose agent this is (CLEAN-259): the badge on the avatar, the class line,
// the words beside "Created" and the one note under the rows all come from
// the store's record through one module, so they cannot tell different
// stories. A User is told about their own agents only.
const authStore = useAuthStore();
const mark = computed(() => (props.agent ? ownerMark(props.agent, authStore.role) : null));
const creator = computed(() =>
  props.agent ? agentCreator(props.agent, authStore.role) : null,
);
// "YOUR AGENT" is never said to the Owner, whose every agent is theirs
// (RANCH-54).
const mine = computed(() => (props.agent ? viewsAsMine(props.agent, authStore.role) : false));
// Copy decided in script travels as a key (docs/i18n.md).
const classKey = computed(() => {
  if (props.agent?.isAdmin) return 'sheet.class_admin';
  return mine.value ? 'sheet.class_mine' : 'sheet.class_agent';
});

// What the agent is doing with the person's message (CLEAN-285). While there
// is a turn to speak of, the class line gives its place to a status line:
// the phase in words, the step the agent is on, and the time since the
// message was sent. The ring around the tile says the same by its form and
// carries one mark per finished step. Both read one indicator, the one the
// agent's row reads too.
const {
  indicator,
  turn,
  seconds: turnSecondsNow,
  quietSeconds,
} = useAgentIndicator(() => props.agent?.id);
const { paused: motionPaused } = useMotionPref();

/** The words of the status line; null for the one case they are the agent's own. */
const turnWord = computed<{ key: string; params: Record<string, string> } | null>(() => {
  const shown = indicator.value;
  if (!shown) return null;
  // A step's text is the agent's and is shown as received, not as a key.
  // Except while the step is a question to another agent (RANCH-3): then the
  // line says who is being asked, like the row and the map do.
  const aboutPeer = shown.kind === 'asking' || shown.kind === 'ask_failed';
  if (turn.value.phase === 'step' && turn.value.stepLabel && !aboutPeer) return null;
  if (turn.value.phase === 'sending_slow') {
    return { key: 'sheet.phase_sending_slow', params: {} };
  }
  return { key: shown.labelKey, params: shown.labelParams };
});

/** The clock beside the words: the turn's time, or the length of a silence. */
const turnTime = computed(() => {
  const shown = indicator.value;
  if (!shown || shown.source !== 'local') return null;
  // With motion paused nothing on the page changes by itself, a counting
  // clock included: while the turn runs, the line says when it began.
  if (motionPaused.value && turn.value.phase !== 'done') return null;
  switch (turn.value.phase) {
    case 'waiting':
    case 'step':
    case 'writing':
    case 'sending_slow':
    case 'done':
      return turnClock(turnSecondsNow.value);
    case 'quiet':
      return turnClock(quietSeconds.value);
    default:
      return null;
  }
});

/** With motion paused: when the running turn began, as a time of day. */
const turnSince = computed(() => {
  const shown = indicator.value;
  if (!shown || shown.source !== 'local' || !motionPaused.value) return null;
  if (turn.value.phase === 'done' || turn.value.startedAt === null) return null;
  if (!['waiting', 'step', 'writing', 'sending_slow', 'quiet'].includes(turn.value.phase)) return null;
  return format.clock(new Date(turn.value.startedAt));
});

// What the assistant may do to an agent somebody else runs, for this
// person: their own record in the assistantAccess store, read once per
// account. Asked for only where the note could name it.
const assistantStore = useAssistantAccessStore();
const assistantAbilities = computed(() =>
  agentAbilitiesThroughAssistant(assistantStore.mine),
);
const note = computed(() =>
  props.agent
    ? ownershipNote(props.agent, authStore.role, assistantAbilities.value)
    : null,
);
watch(
  () => note.value !== null && note.value.kind !== 'mine',
  (wanted) => {
    if (wanted) void assistantStore.ensureMine();
  },
  { immediate: true },
);

// The last request for this agent's record failed (CLEAN-260): a fact of the
// store, so it outlives the chat being remounted and goes with the next
// answer, whoever asked for it.
const refreshFailed = computed(() =>
  props.agent ? agentStore.refreshFailedFor(props.agent.id) : false,
);
const refreshing = ref(false);
async function retryRefresh() {
  if (!props.agent || refreshing.value) return;
  refreshing.value = true;
  try {
    await agentStore.fetchById(props.agent.id);
  } finally {
    refreshing.value = false;
  }
}

// The personality (RANCH-71), read here for whoever may change it: the same
// three files the editor opens, as text, one at a time. Never the Ranch
// assistant's. Read once per agent; the editor's save writes the store, so
// the tabs follow it.
const IDENTITY_TABS: { name: IdentityFileName; key: string }[] = [
  { name: 'SOUL.md', key: 'identity.soul' },
  { name: 'USER.md', key: 'identity.user' },
  { name: 'HEARTBEAT.md', key: 'identity.heartbeat' },
];
const showsIdentity = computed(() => props.canManage && !!props.agent && !props.agent.isAdmin);
const identityTab = ref<IdentityFileName>('SOUL.md');
const identityFiles = computed(() =>
  props.agent ? agentStore.identityFor(props.agent.id) : undefined,
);
const identityText = computed(
  () => identityFiles.value?.find((f) => f.name === identityTab.value)?.content ?? '',
);
const identityFailed = ref(false);
watch(
  () => (showsIdentity.value && props.agent ? props.agent.id : null),
  async (id) => {
    identityFailed.value = false;
    if (!id || agentStore.identityFor(id)) return;
    try {
      await agentStore.loadIdentity(id);
    } catch {
      identityFailed.value = true;
    }
  },
  { immediate: true },
);

const failedKey = computed(() => {
  switch (controls.failed.value?.action) {
    case 'restart':
      return 'chat.restart_failed';
    case 'stop':
      return 'sheet.stop_failed';
    case 'start':
      return 'sheet.start_failed';
    case 'pin':
      return 'sheet.pin_failed';
    default:
      return null;
  }
});
</script>
<template>
  <section class="agent-sheet flex flex-col" :aria-label="$t('sheet.label')">
    <!-- Who the agent is and what can be done to it. -->
    <div class="border-b border-white/[0.06] p-4">
      <div class="flex items-center gap-3">
        <AgentWorkspaceTurnRing
          class="shrink-0"
          :form="indicator?.form ?? null"
          :tone="indicator?.tone"
          :moves="indicator?.moves"
          :steps-done="indicator?.source === 'local' ? turn.stepsDone : 0"
          :step-active="indicator?.source === 'local' && turn.stepActive"
        >
          <div
            class="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] border-2 bg-linear-to-br from-[#4a3356] to-[#251b2b] text-base font-semibold text-foreground"
            :style="{ borderColor: agent ? meta.color : undefined }"
          >
            {{ agent ? initials : '·' }}
            <AgentOwnerMark :mark="mark" large />
          </div>
        </AgentWorkspaceTurnRing>

        <div class="min-w-0 flex-1">
          <!-- The name gets the room first (CLEAN-259): when it and the marks
               beside it do not fit one line, the marks go to a line of their
               own, and only a name longer than the whole line is cut. -->
          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h1 class="min-w-0 max-w-full truncate text-base font-semibold" :title="agent?.name">
              <template v-if="agent">{{ agent.name }}</template>
              <template v-else-if="pending">{{ $t('chat.loading') }}</template>
              <template v-else>{{ $t('chat.not_found') }}</template>
              <!-- An operator's badge names somebody else; the words for it.
                   One's own agent is said by the class line below. -->
              <span v-if="mark?.kind === 'other'" class="sr-only">
                , {{ $t('ownership.name_by', { name: mark.name }) }}
              </span>
            </h1>
            <!-- On the assistant: the level this person uses it at (CLEAN-240). -->
            <AssistantAccessBadge v-if="agent?.isAdmin" />
            <!-- The pin state, announced as one image with a name (CLEAN-216). -->
            <span
              v-if="agent?.pinned"
              class="shrink-0 text-primary"
              role="img"
              :title="$t('sheet.pinned')"
              :aria-label="$t('sheet.pinned')"
              data-pinned
            >
              <Icon name="pin" :size="13" />
            </span>
            <span
              v-if="toolMark"
              class="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-400"
              :data-tool-state="toolMark"
            >
              {{ $t(toolMark === 'limited' ? 'tool_state.label_limited' : 'tool_state.label_connecting') }}
            </span>
          </div>
          <!-- A turn to speak of: the status line (CLEAN-285). One line, the
               step's text cut with an ellipsis, the digits of the clock all
               one width. Keyed by the phase, so a change of phase plays one
               short flip and then stands still. -->
          <p
            v-if="agent && indicator"
            class="agent-sheet__turn mt-0.5 flex min-w-0 items-baseline gap-1.5 text-[13px]"
            :data-turn-phase="turn.phase"
            :data-turn-kind="indicator.kind"
            :data-tone="indicator.tone"
            :aria-label="$t('sheet.turn_line')"
          >
            <span :key="turn.phase" class="agent-sheet__turn-flip flex max-h-[1lh] min-w-0 flex-wrap items-baseline gap-x-1.5 overflow-hidden">
              <span
                v-if="turnWord"
                class="min-w-0 truncate"
                :title="$t(turnWord.key, turnWord.params)"
                data-turn-word
              >
                {{ $t(turnWord.key, turnWord.params) }}
              </span>
              <!-- The agent's own words: shown as received, never translated,
                   never re-cased. -->
              <span v-else class="min-w-0 truncate" :title="turn.stepLabel ?? undefined" data-turn-step>
                {{ turn.stepLabel }}
              </span>
              <template v-if="turn.phase === 'done' && turn.stepsDone > 0">
                <span class="inline-flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                  <span aria-hidden="true">·</span>
                  <span data-turn-steps>{{ $t('sheet.phase_steps', turn.stepsDone) }}</span>
                </span>
              </template>
            </span>
            <template v-if="turnTime">
              <span aria-hidden="true">·</span>
              <span class="shrink-0 tabular-nums" data-turn-clock>{{ turnTime }}</span>
            </template>
            <template v-else-if="turnSince">
              <span aria-hidden="true">·</span>
              <span class="shrink-0 tabular-nums" data-turn-since>
                {{ $t('sheet.turn_since', { time: turnSince }) }}
              </span>
            </template>
          </p>
          <p
            v-else-if="agent"
            class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px]"
            :data-agent-class="agent.isAdmin ? 'admin' : mine ? 'mine' : 'agent'"
          >
            <span class="truncate" :style="{ color: meta.color }" data-agent-status>
              {{ meta.labelKey ? $t(meta.labelKey) : agent.status }}
            </span>
            <span class="text-muted-foreground/60" aria-hidden="true">·</span>
            <span class="truncate text-muted-foreground">{{ $t(classKey) }}</span>
          </p>
        </div>
      </div>

      <div v-if="agent" class="agent-sheet__tools relative mt-3 flex items-center gap-2">
        <template v-if="canManage">
          <button
            type="button"
            class="agent-sheet__btn flex-1"
            :disabled="controls.transitioning.value"
            @click="controls.restart()"
          >
            <Icon
              :name="controls.transitioning.value ? 'loader-2' : 'rotate-ccw'"
              :size="15"
              :class="controls.transitioning.value ? 'animate-spin' : undefined"
            />
            {{ $t(controls.transitioning.value ? 'chat.restarting' : 'chat.restart') }}
          </button>
          <button
            v-if="controls.canStart.value"
            type="button"
            class="agent-sheet__icon"
            :title="$t('sheet.start')"
            :disabled="controls.busy.value !== null"
            @click="controls.start()"
          >
            <Icon
              :name="controls.busy.value === 'start' ? 'loader-2' : 'play'"
              :size="15"
              :class="controls.busy.value === 'start' ? 'animate-spin' : undefined"
            />
            <span class="sr-only">{{ $t(controls.busy.value === 'start' ? 'sheet.starting' : 'sheet.start') }}</span>
          </button>
          <button
            v-else
            type="button"
            class="agent-sheet__icon"
            :title="$t('sheet.stop')"
            :disabled="controls.busy.value !== null"
            @click="controls.stop()"
          >
            <Icon
              :name="controls.busy.value === 'stop' ? 'loader-2' : 'square'"
              :size="15"
              :class="controls.busy.value === 'stop' ? 'animate-spin' : undefined"
            />
            <span class="sr-only">{{ $t(controls.busy.value === 'stop' ? 'sheet.stopping' : 'sheet.stop') }}</span>
          </button>
        </template>
        <!-- Pin / unpin (CLEAN-216): the viewer's own, so whoever can open the
             agent may set it; never on the Ranch assistant (CLEAN-269). -->
        <button
          v-if="canPinAgent(agent)"
          type="button"
          class="agent-sheet__icon"
          :title="$t(agent.pinned ? 'sheet.unpin' : 'sheet.pin')"
          :aria-pressed="agent.pinned"
          :disabled="controls.busy.value !== null"
          data-pin-toggle
          @click="controls.togglePin()"
        >
          <Icon
            :name="controls.busy.value === 'pin' ? 'loader-2' : agent.pinned ? 'pin-off' : 'pin'"
            :size="15"
            :class="controls.busy.value === 'pin' ? 'animate-spin' : undefined"
          />
          <span class="sr-only">{{ $t(agent.pinned ? 'sheet.unpin' : 'sheet.pin') }}</span>
        </button>
        <!-- Share, where the chat's bar has none (a phone). Anchored to this
             row, so the panel never runs off the screen's edge. -->
        <span
          v-if="canShare && shareHere"
          class="agent-sheet__share inline-flex"
          :title="$t('share.panel.share')"
          data-sheet-share
        >
          <SharePanelProvider :agent-id="agent.id" />
        </span>
        <!-- Delete (RANCH-69): for whoever may manage it; never the Ranch
             assistant. The workspace asks first. -->
        <button
          v-if="canManage && !agent.isAdmin"
          type="button"
          class="agent-sheet__icon agent-sheet__icon--danger"
          :title="$t('sheet.delete')"
          data-sheet-delete
          @click="$emit('delete')"
        >
          <Icon name="trash-2" :size="15" />
          <span class="sr-only">{{ $t('sheet.delete') }}</span>
        </button>
      </div>

      <p v-if="failedKey" class="mt-2 text-xs text-rose-400" role="alert">
        {{ $t(failedKey) }}<template v-if="controls.failed.value?.message">: {{ controls.failed.value.message }}</template>
      </p>

      <!-- The agent's record could not be read again (CLEAN-260). The chat
           goes on from what the console holds; this says that it may be
           behind. -->
      <p
        v-if="refreshFailed"
        class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-rose-400"
        role="status"
        data-agent-refresh-failed
      >
        <span>{{ $t('sheet.refresh_failed') }}</span>
        <button
          type="button"
          class="rounded-full border border-current/30 px-2 py-0.5 font-medium transition hover:bg-rose-500/10 disabled:opacity-60"
          :disabled="refreshing"
          @click="retryRefresh"
        >
          {{ $t('sheet.refresh_retry') }}
        </button>
      </p>
    </div>

    <!-- The personality (RANCH-71): read here, changed in the editor. -->
    <section
      v-if="showsIdentity && agent"
      class="border-b border-white/[0.06] p-4"
      aria-labelledby="agent-sheet-identity"
      data-sheet-personality
    >
      <div class="mb-3 flex items-center gap-2">
        <Icon name="shield" :size="16" class="text-muted-foreground" aria-hidden="true" />
        <h3 id="agent-sheet-identity" class="m-0 flex-1 text-sm font-semibold">
          {{ $t('workspace.personality') }}
        </h3>
        <button
          type="button"
          class="agent-sheet__btn"
          data-sheet-identity
          @click="$emit('identity', identityTab)"
        >
          <Icon name="pencil" :size="14" />
          {{ $t('workspace.edit') }}
        </button>
      </div>
      <div
        class="grid grid-cols-3 gap-0.5 rounded-[10px] bg-[#0f0b13] p-[3px]"
        role="group"
        :aria-label="$t('identity.files_label')"
      >
        <button
          v-for="tab in IDENTITY_TABS"
          :key="tab.name"
          type="button"
          class="h-8 rounded-[8px] text-[13px] transition"
          :class="identityTab === tab.name ? 'bg-[#2a2131] text-foreground' : 'text-muted-foreground hover:text-foreground'"
          :aria-pressed="identityTab === tab.name"
          :data-identity-tab="tab.name"
          @click="identityTab = tab.name"
        >
          {{ $t(tab.key) }}
        </button>
      </div>
      <p v-if="identityFailed" class="mt-3 text-xs text-rose-400" role="status">
        {{ $t('identity.load_failed') }}
      </p>
      <p v-else-if="!identityFiles" class="mt-3 text-xs text-muted-foreground" aria-busy="true">
        {{ $t('identity.loading') }}
      </p>
      <pre
        v-else-if="identityText"
        class="agent-sheet__file mt-3"
        data-identity-text
      >{{ identityText }}</pre>
      <p v-else class="mt-3 text-xs text-muted-foreground">{{ $t('workspace.file_empty') }}</p>
    </section>

    <!-- The messengers it is connected to (RANCH-126): for whoever manages
         it, never the Ranch assistant. The block itself is there only where
         connecting is offered or a bot is already connected. -->
    <AgentChannelBlock
      v-if="showsIdentity && agent"
      :agent-id="agent.id"
      class="border-b border-white/[0.06] p-4"
      @open="$emit('connections')"
    />

    <!-- Its tool servers and their states (RANCH-126): for whoever manages it. -->
    <AgentWorkspaceToolServers
      v-if="agent && canManage"
      :agent-id="agent.id"
      :can-manage="canManage"
      :running="agent.status === 'running'"
      class="border-b border-white/[0.06] p-4"
    />

    <!-- The facts about it. -->
    <section v-if="agent" class="p-4" aria-labelledby="agent-sheet-about">
      <div class="mb-2 flex items-center gap-2">
        <Icon name="info" :size="16" class="text-muted-foreground" aria-hidden="true" />
        <h3 id="agent-sheet-about" class="m-0 text-sm font-semibold">{{ $t('workspace.about') }}</h3>
      </div>
      <dl class="agent-sheet__rows text-[13.5px]">
        <div>
          <dt>{{ $t('sheet.template') }}</dt>
          <dd v-if="template" :title="agent.templateId" data-sheet-template-name>
            {{ 'key' in template ? $t(template.key) : template.text }}
          </dd>
        </div>
        <div>
          <dt>{{ $t('sheet.resources') }}</dt>
          <dd>{{ agent.resources.cpu }} CPU · {{ agent.resources.memory }}</dd>
        </div>
        <div>
          <dt>{{ $t('sheet.access') }}</dt>
          <!-- `data-limits-enabled` is a hook for browser checks; absent until
               the API has answered. -->
          <dd :data-limits-enabled="limitsEnabled === undefined ? undefined : String(limitsEnabled)">
            {{ $t(agent.isPublic ? 'sheet.access_public' : 'sheet.access_private') }}<template v-if="agent.allowedOrigins.length">, {{ $t('sheet.origins', { count: agent.allowedOrigins.length }, agent.allowedOrigins.length) }}</template><template v-if="limitsEnabled !== undefined">, {{ $t(limitsEnabled ? 'sheet.limits_on' : 'sheet.limits_off') }}</template>
          </dd>
        </div>
        <div v-if="created || updated || creator">
          <dt>{{ $t('sheet.age') }}</dt>
          <dd :data-creator="creator?.kind">
            <template v-if="created">{{ created }}</template>
            <!-- Who created it (CLEAN-259): "by you" for one's own; a name,
                 or that none is recorded, for an Owner or Admin; nothing for
                 a User on somebody else's agent. -->
            <template v-if="creator">
              <template v-if="created">, </template>
              <span v-if="creator.kind === 'mine'" class="text-primary">{{ $t('sheet.created_by_you') }}</span>
              <template v-else-if="creator.kind === 'other'">{{ creator.name }}</template>
              <span v-else class="text-muted-foreground">
                {{ $t(creator.kind === 'removed' ? 'sheet.creator_removed' : 'sheet.creator_unknown') }}
              </span>
            </template>
            <template v-if="updated">
              <span class="block text-[12.5px] text-muted-foreground">
                {{ $t('sheet.updated', { when: $t(updated.key, { count: updated.count }) }) }}
              </span>
            </template>
          </dd>
        </div>
      </dl>

      <!-- Why this person may, or may not, restart this agent (CLEAN-259).
           The ability titles are the server's, shown as received. -->
      <p
        v-if="note"
        class="agent-sheet__note"
        :class="note.kind === 'mine' && 'agent-sheet__note--mine'"
        :data-ownership-note="note.kind"
      >
        <Icon :name="note.kind === 'mine' ? 'key-round' : 'handshake'" :size="15" aria-hidden="true" />
        <span v-if="note.kind === 'mine'">
          <b>{{ $t('ownership.note_mine_title') }}</b>
          {{ $t(note.byRoleToo ? 'ownership.note_mine' : 'ownership.note_mine_user') }}
        </span>
        <span v-else-if="note.kind === 'assistant'">
          <b>{{ $t('ownership.note_available_title') }}</b>
          {{ $t('ownership.note_assistant') }}
          <template v-for="(ability, i) in note.abilities" :key="ability">
            <template v-if="i > 0">, </template>
            <span class="text-foreground" data-note-ability>{{ ability }}</span>
          </template>
        </span>
        <span v-else>
          <b>{{ $t('ownership.note_available_title') }}</b>
          {{ $t('ownership.note_available') }}
        </span>
      </p>
    </section>
  </section>
</template>

<style scoped>
/* The status line of a turn (CLEAN-285), coloured by what the turn needs. */
.agent-sheet__turn {
  color: #c9a1e4;
}
.agent-sheet__turn[data-tone='you'] {
  color: var(--primary);
}
.agent-sheet__turn[data-tone='bad'] {
  color: #e5645b;
}
.agent-sheet__turn[data-tone='muted'] {
  color: var(--muted-foreground);
}
/* One flip when the phase changes, then the text is still. */
.agent-sheet__turn-flip {
  transform-origin: 50% 50%;
  animation: agent-sheet-flip 0.32s steps(4) 1;
}
@keyframes agent-sheet-flip {
  0% {
    transform: rotateX(88deg);
    opacity: 0.3;
  }
  100% {
    transform: none;
    opacity: 1;
  }
}
html[data-motion='off'] .agent-sheet__turn-flip {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .agent-sheet__turn-flip {
    animation: none;
  }
}
.agent-sheet__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #221929;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--foreground);
  transition: background-color 150ms;
}
.agent-sheet__btn:hover,
.agent-sheet__icon:hover {
  background: #2a2131;
}
.agent-sheet__icon[aria-pressed='true'] {
  color: var(--primary);
}
.agent-sheet__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 36px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #221929;
  color: var(--foreground);
  transition: background-color 150ms;
}
.agent-sheet__icon--danger {
  color: #e8685c;
}
.agent-sheet__icon--danger:hover {
  background: rgba(232, 104, 92, 0.14);
}
.agent-sheet__btn:disabled,
.agent-sheet__icon:disabled {
  opacity: 0.6;
}
/* Share keeps its own trigger (it owns the popover); here it is drawn as an
   icon like the rest, its label kept for screen readers. */
.agent-sheet__share :deep(button[aria-haspopup='dialog']) {
  width: 38px;
  height: 36px;
  padding: 0;
  gap: 0;
  justify-content: center;
  border-radius: 10px;
  font-size: 0;
}
.agent-sheet__file {
  max-height: 168px;
  overflow: auto;
  margin: 12px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 12.5px/1.6 'Geist Mono', ui-monospace, monospace;
  color: #cfc5d3;
}
.agent-sheet__rows > div {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 16px;
  padding: 5px 0;
}
.agent-sheet__rows dt {
  color: var(--muted-foreground);
}
.agent-sheet__rows dd {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* ── The ownership note (CLEAN-259) ─────────────────────────────────── */
.agent-sheet__note {
  display: flex;
  gap: 10px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in oklab, var(--foreground) 14%, transparent);
  border-radius: 12px;
  background: color-mix(in oklab, var(--foreground) 4%, transparent);
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--muted-foreground);
}
.agent-sheet__note svg {
  flex: none;
  margin-top: 2px;
  color: var(--muted-foreground);
}
.agent-sheet__note b {
  font-weight: 600;
  color: var(--foreground);
}
.agent-sheet__note--mine {
  border-color: color-mix(in oklab, var(--primary) 34%, transparent);
  background: color-mix(in oklab, var(--primary) 7%, transparent);
}
.agent-sheet__note--mine svg {
  color: var(--primary);
}
</style>
