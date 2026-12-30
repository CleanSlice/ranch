<script setup lang="ts">
import { canManageAgent, canShareAgent } from '#agent/utils/agentAccess';
import { orbitSummary } from '#agent/utils/orbitSummary';
import { inFirstLaunch } from '#agent/utils/firstLaunch';
import type { AgentMenuAction } from '#agent/utils/agentMenu';
import type { IAgentData, IdentityFileName } from '#agent/domain';
const localePath = useLocalePath();

const props = defineProps<{ id: string }>();

const agentStore = useAgentStore();
const authStore = useAuthStore();
const { remember } = useLastAgent();

// New agent follows the person's offer (RANCH-64): shown with room,
// unavailable with the reason at the limit, absent at a quota of 0.
// Operators keep it as before.
const newAgent = useNewAgentEntry();

// The list, its 30 s refresh and (for operators) the
// agent-to-agent connections come from
// one composable the profile page shares (CLEAN-217): same request key, same
// cadence, same role gate as before the move. The request gives `pending`;
// the map and the rail render the store's collection (docs/state.md), the
// same records the open chat reads by id.
//
// Not awaited (CLEAN-260): a cold load by address waited for the list with
// nothing of the page on screen, and then again for the agent. The rail and
// the map have their own placeholders for `pending`, the sheet says
// "Loading…", and the chat shows the conversation the browser keeps, or its
// placeholders, with the composer in place.
const fleet = useAgentFleet();
const { pending, agents, links } = fleet;

// The open agent, for the sheet: the same store record the chat below
// fetches by id and the map node reads, so a restart flips all three
// together.
const agent = computed(() => agentStore.byId(props.id));

// The sheet's restart, stop and start. Not the role alone: the Ranch admin
// agent is the Owner's, and the API answers an Admin "Agent not found" on its
// management routes (CLEAN-232). The pin is not gated: it is the viewer's own
// (CLEAN-231).
const canManageOpen = computed(() =>
  agent.value ? canManageAgent(authStore.role, agent.value) : false,
);
const canShareOpen = computed(() =>
  agent.value ? canShareAgent(authStore.role, agent.value) : false,
);

// The first launch (RANCH-64, research R7): while the open agent is in its
// first launch the workspace gives way to the launch screen, and the chat
// comes after it. Latched for the agent once shown, so the screen does not
// vanish under the person's eyes: a retry after a failure is a 'start' on
// the server, and a launch that finished waits for "Open chat". Another
// agent, Open chat or Back to agents lets it go; restarts keep the chat's
// own overlay. Two sources, so a poll that changes nothing about the first
// launch does not latch it again after the person let it go.
const firstLaunchFor = ref<string | null>(null);
watch(
  [() => props.id, () => inFirstLaunch(agent.value, canManageOpen.value)],
  ([id, first]) => {
    if (firstLaunchFor.value && firstLaunchFor.value !== id) firstLaunchFor.value = null;
    if (first) firstLaunchFor.value = id;
  },
  { immediate: true },
);
const showFirstLaunch = computed(() => firstLaunchFor.value === props.id && !!agent.value);
function leaveFirstLaunch() {
  firstLaunchFor.value = null;
}

// The hub said this account does not reach the open agent (CLEAN-231): the
// record leaves the list and the page leaves for the agents.
useAgentGone(() => props.id);

// What every agent is doing for this person (CLEAN-285): the feed is open
// while the workspace is on screen. And the server is told when the open
// agent's chat is in front of the person, which is what makes a reply
// 'seen': on opening it, on coming back to the tab, and when an answer
// lands while they are looking.
const activityStore = useActivityStore();
function seeOpenChat() {
  if (!import.meta.client || document.hidden || !props.id) return;
  void activityStore.markSeen(props.id);
}
onMounted(() => {
  activityStore.join();
  seeOpenChat();
  document.addEventListener('visibilitychange', seeOpenChat);
});
onBeforeUnmount(() => {
  activityStore.leave();
  document.removeEventListener('visibilitychange', seeOpenChat);
});
watch(() => props.id, seeOpenChat);

// The moments of the open agent's turn, for whoever is not looking
// (CLEAN-285): a sentence for the status region below, and a mark in the
// tab's title while the tab is in the background.
const { said: turnSaid } = useTurnEvents(
  () => props.id,
  () => agent.value?.name,
);
watch(turnSaid, (said) => {
  if (said?.key === 'turn.say_replied') seeOpenChat();
});

/* ── Chat or history ───────────────────────────────────────────────────── */

// What stands under the sheet: the chat, this agent's conversations, or one
// closed conversation (CLEAN-248). It is read from the address, so another
// agent, whose address carries no query, opens in the chat.
const {
  view: panelView,
  toChat,
  toList,
  toConversation,
  back: panelBack,
} = useAgentPanelView(() => props.id);

const chatStore = useChatStore();
const bridleStore = useBridleStore();

// The first page of the agent's history is asked for when the agent opens:
// the History counter needs the total, and the same answer makes the list
// appear without a wait. A failure shows nothing here; choosing History asks
// again and says so.
watch(
  () => props.id,
  (id) => {
    if (id) void chatStore.loadHistory(id);
  },
  { immediate: true },
);

// A new chat closes the conversation into history. The archive call moves
// the index row before it answers, so a reload when the button stops being
// busy is enough: the counter and the list follow without Sync. A refusal
// passes through here too, and then the reload changes nothing.
watch(
  () => bridleStore.newChatBlock(props.id),
  (now, before) => {
    if (before === 'busy' && now !== 'busy') void chatStore.refreshHistory(props.id);
  },
);

// Remember whichever agent is open so the next visit lands back on it.
watch(
  () => props.id,
  (id) => {
    if (id) remember(id);
  },
  { immediate: true },
);


/* ── Columns, panels and the orbit (RANCH-137) ────────────────────────── */

const { layout, toggle, wide, desktop, panel } = useConsoleLayout();
// The conversations column from 1280 px, the configuration from 1024 px,
// each unless the person folded it; otherwise they are panels.
const threadsShown = computed(() => wide.value && !layout.value.threads);
const configShown = computed(() => desktop.value && !layout.value.config);

function onThreadsButton() {
  if (wide.value) toggle('threads');
  else panel.value = 'threads';
}
function onConfigButton() {
  if (desktop.value) toggle('config');
  else panel.value = panel.value === 'config' ? null : 'config';
}
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || orbitOpen.value) return;
  if (panel.value === 'threads' || panel.value === 'config') panel.value = null;
}
onMounted(() => document.addEventListener('keydown', onPanelKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onPanelKeydown));

// The open conversation's title for the chat's header: the closed one being
// read, or the one going on now (none yet: the header says "New chat").
const chatTitle = computed(() => {
  const shown = panelView.value;
  if (shown.kind === 'conversation') return chatStore.byId[shown.chatId]?.title?.trim() || null;
  return chatStore.currentFor(props.id)[0]?.title?.trim() || null;
});

// While a closed conversation is read, the right column is about it and not
// about the agent (the prototype): the reading view draws its overview here.
const overviewSlot = shallowRef<HTMLElement | null>(null);
const readingClosed = computed(() => panelView.value.kind === 'conversation');

// The small orbit's line: "7 of 10 running, errors: 1".
const summary = computed(() => orbitSummary(agents.value ?? []));

// The full orbit opens over the console; closing it gives the focus back to
// whatever opened it.
const orbitOpen = ref(false);
const orbitOverlay = ref<{ close: () => void } | null>(null);
let orbitOpener: HTMLElement | null = null;
// The small orbit on screen, which the full one flies out of and back into.
const orbitOrigin = ref<HTMLElement | null>(null);
function openOrbit() {
  orbitOpener = document.activeElement as HTMLElement | null;
  orbitOrigin.value =
    [...document.querySelectorAll<HTMLElement>('[data-orbit-mini]')].find(
      (el) => el.offsetParent !== null,
    ) ?? null;
  panel.value = null;
  orbitOpen.value = true;
}
function closeOrbit() {
  orbitOpen.value = false;
  void nextTick(() => orbitOpener?.focus());
}

function onSelect(id: string) {
  panel.value = null;
  // The map goes back to its place while the agent opens under it.
  orbitOverlay.value?.close();
  if (id === props.id) return;
  void navigateTo(localePath(`/agents/${id}`));
}

/* ── An agent's menu on the orbit, and deleting (RANCH-69) ──────────────── */

// The agent whose deletion is being asked, from its menu or from the sheet.
const deleting = ref<IAgentData | null>(null);
// The agent whose Personality is open (RANCH-71), from its menu or the sheet.
const editingIdentity = ref<IAgentData | null>(null);
const editingFile = ref<IdentityFileName>('SOUL.md');
function editIdentity(target: IAgentData | null, file: IdentityFileName = 'SOUL.md') {
  editingFile.value = file;
  editingIdentity.value = target;
}
// The agent whose Connections window is open (RANCH-126), from its
// configuration, its menu or the screen of its first launch.
const connecting = ref<IAgentData | null>(null);
// What had the focus when the window opened: it gets it back.
let connectingFrom: HTMLElement | null = null;
function openConnections(target: IAgentData | null | undefined) {
  if (!target) return;
  connectingFrom = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // On a phone the configuration is a panel of its own: it closes, so one
  // dialog is open at a time and Open chat lands on the chat.
  if (panel.value === 'config') panel.value = null;
  connecting.value = target;
}
function closeConnections(openChat: boolean) {
  const target = connecting.value;
  connecting.value = null;
  const from = connectingFrom;
  connectingFrom = null;
  // On a phone the panel that held the button is gone: nothing to go back to.
  if (!openChat) void nextTick(() => from?.isConnected && from.focus());
  if (!openChat || !target) return;
  leaveFirstLaunch();
  onSelect(target.id);
  // The open agent may be showing its history.
  if (target.id === props.id && panelView.value.kind !== 'chat') void toChat();
}
// What a menu action could not do, said under the map; the menu itself has
// closed by then. Keys and the agent's name, never text built here.
const menuFailed = ref<{ actionKey: string; name: string; message: string } | null>(null);

const ACTION_KEYS: Record<
  Exclude<AgentMenuAction, 'open' | 'delete' | 'identity' | 'connections'>,
  string
> = {
  pin: 'sheet.pin',
  unpin: 'sheet.unpin',
  start: 'sheet.start',
  stop: 'sheet.stop',
  restart: 'chat.restart',
};

async function onAct(action: AgentMenuAction, id: string) {
  const target = agentStore.byId(id);
  if (!target) return;
  menuFailed.value = null;
  if (action === 'open') return onSelect(id);
  if (action === 'delete') {
    deleting.value = target;
    return;
  }
  if (action === 'identity') {
    editIdentity(target);
    return;
  }
  if (action === 'connections') {
    openConnections(target);
    return;
  }
  try {
    if (action === 'pin' || action === 'unpin') {
      await agentStore.setPinned(id, action === 'pin');
    } else if (action === 'start') await agentStore.start(id);
    else if (action === 'stop') await agentStore.stop(id);
    else await agentStore.restart(id);
  } catch (err) {
    menuFailed.value = {
      actionKey: ACTION_KEYS[action],
      name: target.name,
      message: (err as Error).message || '',
    };
  }
}

function onDeleted(id: string) {
  deleting.value = null;
  // The open agent is gone: the workspace goes back to the agents.
  if (id === props.id) void navigateTo(localePath('/agents'));
}
</script>

<template>
  <!-- The columns of the agent's page (RANCH-137): its conversations, its
       chat, and its configuration under the small orbit. The agents column
       is the layout's, to the left of all this. -->
  <div class="agent-workspace relative flex min-h-0 min-w-0 flex-1 gap-2 lg:p-2 lg:pl-0">
    <!-- One polite status region for the open agent's turn (CLEAN-285), in
         the page from the first render so a screen reader has registered it
         before anything is said. It speaks four times a turn at most. -->
    <p class="sr-only" role="status" aria-live="polite" data-turn-status>
      {{ turnSaid ? $t(turnSaid.key, turnSaid.params) : '' }}
    </p>
    <!-- The first launch (RANCH-64): over the whole workspace, which stays
         mounted under it, so the chat's socket, the list's poll and the
         open agent's 3 s refresh keep running, and Open chat is instant. -->
    <AgentLaunchFirstLaunch
      v-if="showFirstLaunch && agent"
      :key="`first:${id}`"
      :agent="agent"
      :agents="agents ?? []"
      class="absolute inset-0 z-30"
      @open-chat="leaveFirstLaunch"
      @connect="openConnections(agent)"
      @leave="leaveFirstLaunch"
    />

    <section
      v-if="threadsShown"
      class="console-card w-[256px] shrink-0"
      :aria-label="$t('workspace.threads_label')"
      data-console-threads
    >
      <AgentWorkspaceThreads
        :key="`threads:${id}`"
        :agent-id="id"
        :open-id="panelView.kind === 'conversation' ? panelView.chatId : null"
        :live-shown="panelView.kind === 'chat'"
        @open="toConversation"
        @to-chat="toChat"
        @collapse="toggle('threads')"
      />
    </section>

    <section
      class="console-card flex min-w-0 flex-1 flex-col max-lg:rounded-none max-lg:border-0"
      :aria-label="agent?.name ?? $t('nav.agents')"
      data-agent-pane
    >
      <AgentWorkspaceBar
        :agent="agent"
        :title="chatTitle"
        :can-share="canShareOpen"
        :threads-hidden="!threadsShown"
        :config-shown="configShown || panel === 'config'"
        :phone="!desktop"
        :orbit-open="orbitOpen"
        @agents="panel = 'agents'"
        @threads="onThreadsButton"
        @config="onConfigButton"
        @orbit="openOrbit"
      >
        <template #orbit>
          <AgentWorkspaceOrbitMini :agents="agents" :active-id="id" :links="links" tiny />
        </template>
      </AgentWorkspaceBar>

      <div class="min-h-0 flex-1">
        <!-- The chat stays mounted under a closed conversation, hidden: its
             socket, the text typed but not sent, the queue and the scroll
             position are all there when the person comes back, and an
             answer that was on its way finishes meanwhile (CLEAN-248). -->
        <AgentChatProvider
          v-show="panelView.kind === 'chat'"
          :id="id"
          :key="id"
          compact
        />
        <ChatHistoryProvider
          v-if="panelView.kind !== 'chat'"
          :key="`history:${id}`"
          :agent-id="id"
          :chat-id="panelView.kind === 'conversation' ? panelView.chatId : null"
          @open="toConversation"
          :overview-to="overviewSlot"
          @jumped="panel = null"
          @to-chat="toChat"
          @back="panelBack"
        />
      </div>
    </section>

    <aside
      v-if="configShown"
      class="flex w-[348px] shrink-0 flex-col gap-2"
      :aria-label="$t('workspace.config_label')"
      data-console-config
    >
      <button
        type="button"
        class="console-card orbit-card relative h-[192px] shrink-0 overflow-hidden text-left"
        :class="orbitOpen && 'invisible'"
        :aria-label="$t('orbit.open')"
        data-orbit-mini
        @click="openOrbit"
      >
        <!-- Inset: the open agent's tile must not touch the card's edge, and
             the summary line keeps the floor. -->
        <span class="absolute inset-x-3 bottom-8 top-4">
          <AgentWorkspaceOrbitMini :agents="agents" :active-id="id" :links="links" />
        </span>
        <span
          class="absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-[9px] bg-black/30 px-2 py-1 text-xs text-muted-foreground"
          :class="orbitOpen ? 'opacity-0' : 'transition-opacity duration-300'"
        >
          <Icon name="maximize-2" :size="12" aria-hidden="true" />
          {{ $t('orbit.title') }}
        </span>
        <span
          class="absolute bottom-2.5 left-3 text-xs text-muted-foreground"
          :class="orbitOpen ? 'opacity-0' : 'transition-opacity duration-300'"
          data-orbit-summary
        >
          {{ $t('orbit.summary_running', { running: summary.running, total: summary.total }) }}<template v-if="summary.failed">, {{ $t('orbit.summary_failed', { count: summary.failed }) }}</template>
        </span>
      </button>
      <div class="console-card min-h-0 flex-1 overflow-y-auto">
        <!-- Keyed by agent: the workspace itself stays mounted across
             `/agents/:id` (see the page), and the configuration holds state
             that is one agent's own: a failed action, a restart in flight,
             the request for its record. -->
        <div v-if="readingClosed" ref="overviewSlot" />
        <AgentWorkspaceSheet
          v-else
          :key="id"
          :agent="agent"
          :pending="pending"
          :can-manage="canManageOpen"
          :can-share="canShareOpen"
          @delete="deleting = agent ?? null"
          @identity="(file) => editIdentity(agent ?? null, file)"
          @connections="openConnections(agent)"
        />
      </div>
    </aside>

    <!-- The conversations as a panel: a drawer from 1024 px, the whole
         screen below it. -->
    <div
      v-if="panel === 'threads' && !threadsShown"
      class="fixed inset-0 z-50 flex bg-[#17111c] lg:inset-y-2 lg:left-2 lg:right-auto lg:w-[300px] lg:rounded-[14px] lg:border lg:border-white/10 lg:shadow-2xl"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('workspace.threads_label')"
    >
      <AgentWorkspaceThreads
        class="w-full"
        :agent-id="id"
        :open-id="panelView.kind === 'conversation' ? panelView.chatId : null"
        :live-shown="panelView.kind === 'chat'"
        panel
        @open="(chatId) => { panel = null; toConversation(chatId); }"
        @to-chat="() => { panel = null; toChat(); }"
        @collapse="panel = null"
      />
    </div>

    <!-- The configuration as a panel on a phone. -->
    <div
      v-if="panel === 'config' && !configShown"
      class="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#17111c]"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('workspace.config_label')"
    >
      <div class="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3">
        <h2 class="m-0 flex-1 text-sm font-semibold">{{ $t('workspace.config_label') }}</h2>
        <button
          type="button"
          class="grid h-10 w-10 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
          :aria-label="$t('console.close_panel')"
          @click="panel = null"
        >
          <Icon name="x" :size="18" />
        </button>
      </div>
      <div v-if="readingClosed" ref="overviewSlot" />
      <AgentWorkspaceSheet
        v-else
        :key="`panel:${id}`"
        :agent="agent"
        :pending="pending"
        :can-manage="canManageOpen"
        :can-share="canShareOpen"
        share-here
        @delete="deleting = agent ?? null"
        @identity="(file) => editIdentity(agent ?? null, file)"
        @connections="openConnections(agent)"
      />
    </div>

    <AgentWorkspaceOrbitOverlay
      v-if="orbitOpen"
      ref="orbitOverlay"
      :agents="agents"
      :links="links"
      :active-id="id"
      :pending="pending"
      :failed="menuFailed"
      :origin="orbitOrigin"
      @close="closeOrbit"
      @select="onSelect"
      @act="onAct"
    />

    <AgentDeleteConfirm :agent="deleting" @close="deleting = null" @deleted="onDeleted" />
    <AgentIdentityEditor :agent="editingIdentity" :file="editingFile" @close="editingIdentity = null" />
    <!-- Mounted while it is open, and keyed by agent: what it holds (the
         view, the launch it follows) is one agent's own. -->
    <AgentChannelWindow
      v-if="connecting"
      :key="connecting.id"
      :agent="connecting"
      @close="closeConnections"
    />
  </div>
</template>

<style scoped>
/* The cards the columns sit in (the prototype): a step lighter than the
   page, a hairline border, rounded. */
.console-card {
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 16px;
  background: #17111c;
}
.orbit-card {
  background:
    radial-gradient(60% 60% at 50% 50%, rgba(201, 161, 228, 0.08), transparent 70%),
    #17111c;
}
.orbit-card:hover {
  border-color: rgba(242, 163, 110, 0.35);
}
.orbit-card:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
</style>
