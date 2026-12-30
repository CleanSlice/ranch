<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import { until } from '@vueuse/core';
import type { IAgentData } from '#agent/domain';
import { canConnectAgent } from '#agent/utils/agentAccess';
import { applyPlan, isStarting } from '#agentChannel/utils/applyPlan';
import { botHandle, type StateReadStatus } from '#agentChannel/utils/connectionView';
import {
  MESSENGER_COPY,
  answersKey,
  refusalSaid,
  refusalStatus,
  serverSaid,
  type IRefusalSaid,
} from '#agentChannel/utils/messengerCopy';
import { MESSENGERS, messengerOf, type MessengerType } from '#agentChannel/utils/messengers';

/**
 * The Connections window of one agent (RANCH-126,
 * specs/055-agent-connections/contracts/ui.md): one dialog with four views.
 * The list of messengers; a messenger's step, with Back; applying, which
 * shows the agent taking the change; and what to do next after a first
 * connect. Mounted by the workspace while it is open.
 *
 * The person presses one button: the window saves, restarts the agent and
 * reads the state itself (`applyPlan`). It never changes who the agent
 * answers and never shows or sends admin chat ids.
 *
 * The state read asks the provider about the stored token, and the API caps
 * those calls. So it is made when the window opens, after each save, and
 * once when the agent has started or failed: never on a timer.
 */
const props = defineProps<{ agent: IAgentData }>();
// `openChat`: the person asked for the agent's chat on the way out.
const emit = defineEmits<{ close: [openChat: boolean] }>();

const store = useAgentChannelStore();
const agentStore = useAgentStore();
const authStore = useAuthStore();

// One agent for the life of the window: the workspace keys it by agent.
const agentId = props.agent.id;
const agentRef = computed(() => agentStore.byId(agentId) ?? props.agent);
const canConnect = computed(() => canConnectAgent(authStore.role, agentRef.value));

const channels = computed(() => store.channelsByAgent[agentId]);
const state = computed(() => store.stateByAgent[agentId]);

type View = 'list' | 'step' | 'applying' | 'next';
const view = ref<View>('list');
// The messenger the step, the question or the last change is about.
const type = ref<MessengerType>(MESSENGERS[0].type);
// Decided when the step opens: a first connect puts the bot into the list,
// and the step must not turn into an edit under the person's eyes.
const editing = ref(false);
const confirming = ref<MessengerType | null>(null);
// A change is being applied; `saving` while its save is the request that is out.
const applying = ref(false);
const saving = ref(false);
// What the last action could not do.
const said = ref<IRefusalSaid | null>(null);
// The API answered that this account does not manage the agent any more:
// the window has nothing left to offer but that answer.
const gone = ref<{ message: string } | null>(null);
const shown = computed(() => (gone.value ? 'gone' : view.value));

const messenger = computed(() => messengerOf(type.value));
const copy = computed(() => MESSENGER_COPY[type.value]);
// Names, the same in every language: placeholders of the sentences.
const names = computed(() => ({ name: messenger.value.name, provider: copy.value.provider }));
const handle = computed(() =>
  botHandle(
    channels.value?.find((c) => c.type === type.value) ?? null,
    state.value?.channels.find((c) => c.type === type.value),
  ),
);
// A bot is named by its username, as the provider writes it.
const botLabel = computed(() => (handle.value ? `@${handle.value}` : messenger.value.name));
const botUrl = computed(() => (handle.value ? `${copy.value.botUrl}${handle.value}` : null));

/** "Agent not found": what the API answers for an agent the account does not manage. */
function agentGone(error: unknown): boolean {
  if (refusalStatus(error) !== 404) return false;
  gone.value = { message: serverSaid(error) };
  return true;
}

const listFailed = ref(false);
async function readList() {
  listFailed.value = false;
  try {
    await store.fetch(agentId);
  } catch (error) {
    if (!agentGone(error)) listFailed.value = true;
  }
}

// Until a read answers, a row says Checking; a later read makes an earlier
// answer stale, so only the last one decides.
const stateStatus = ref<StateReadStatus>('pending');
let stateRead = 0;
async function readState() {
  const read = (stateRead += 1);
  stateStatus.value = 'pending';
  try {
    await store.fetchState(agentId);
    if (read === stateRead) stateStatus.value = 'success';
  } catch (error) {
    if (read === stateRead) stateStatus.value = 'error';
    agentGone(error);
  }
}

// The list with the state: a change made elsewhere (another tab, the admin
// console, the assistant) must not leave a row that contradicts itself.
function reread() {
  void readList();
  void readState();
}

onMounted(reread);

watch(
  () => agentRef.value.status,
  (now, before) => {
    // While a change is applied the plan reads the state itself. And what to
    // do next was entered on an answer that said connected: a read drops
    // what the view is written from, so none is made under it.
    if (
      now !== before &&
      (now === 'running' || now === 'failed') &&
      !applying.value &&
      view.value !== 'next'
    ) {
      reread();
    }
  },
);

// The restart is shown with the launch steps the console already has, drawn
// without their Restart button: nobody is asked to restart anything here.
const restarting = ref(false);
const { launch, expectLaunch } = useAgentLaunch(agentId, agentRef, restarting);
const starting = computed(() => restarting.value || isStarting(agentRef.value.status));

async function restart() {
  // Read before the store flips the status optimistically.
  expectLaunch(agentRef.value.status);
  restarting.value = true;
  try {
    await agentStore.restart(agentId);
  } finally {
    restarting.value = false;
  }
}

/**
 * Applies a change: `save` is the connect, the new token or the disconnect;
 * left out, a change that is saved already and waits for the agent. `first`
 * is a first connect, which ends on what to do next.
 */
async function apply(save?: () => Promise<void>, first = false) {
  if (applying.value) return;
  applying.value = true;
  said.value = null;
  const about = type.value;
  const outcome = await applyPlan({
    save,
    // Read off the store, so the plan goes on if the window is closed.
    status: () => agentStore.byId(agentId)?.status,
    restart,
    settled: async () => {
      await until(() => agentStore.byId(agentId)?.status).toMatch((status) => !isStarting(status));
    },
    readState: async () => {
      await readState();
      return state.value?.channels.find((c) => c.type === about)?.state ?? null;
    },
    at: (step) => {
      saving.value = step === 'save';
      // The save was taken: from here the window shows the agent taking it.
      if (step === 'restart' || step === 'follow') {
        confirming.value = null;
        view.value = 'applying';
      }
    },
  });
  saving.value = false;
  applying.value = false;

  if (outcome.kind === 'refused') {
    // The view is the one the save was asked from: it says the refusal.
    if (!agentGone(outcome.error)) said.value = refusalSaid(outcome.error, 'channel.save_failed');
    return;
  }
  confirming.value = null;
  if (outcome.kind === 'restart_failed' && !agentGone(outcome.error)) {
    // The change is saved and waits: the row says so, and this line why.
    said.value = { key: 'chat.restart_failed', message: serverSaid(outcome.error) };
    // The save dropped what was read: without this read the row could only
    // say that it could not check, and would offer no Restart.
    await readState();
  }
  view.value =
    outcome.kind === 'applied' && first && outcome.state === 'connected' ? 'next' : 'list';
}

function toList() {
  said.value = null;
  confirming.value = null;
  view.value = 'list';
}

function openStep(messengerType: MessengerType) {
  said.value = null;
  confirming.value = null;
  type.value = messengerType;
  editing.value = channels.value?.some((c) => c.type === messengerType) ?? false;
  view.value = 'step';
}

function onSubmit(botToken: string) {
  const messengerType = type.value;
  void apply(
    () => store.save(agentId, { type: messengerType, config: { botToken } }),
    !editing.value,
  );
}

function askDisconnect(messengerType: MessengerType) {
  said.value = null;
  type.value = messengerType;
  confirming.value = messengerType;
}

function onDisconnect() {
  const messengerType = type.value;
  void apply(() => store.disconnect(agentId, messengerType));
}

function onRestart(messengerType: MessengerType) {
  type.value = messengerType;
  void apply();
}

// A refusal is said in this window, so it does not close under a save that
// is on its way.
function onOpenChange(open: boolean) {
  if (!open && !saving.value) emit('close', false);
}

// A view replaces the one before it, and the button that was pressed with
// it: the focus goes to the window, so a keyboard goes on from its top.
watch(shown, () => {
  void nextTick(() =>
    document.querySelector<HTMLElement>('[data-connections-window]')?.focus(),
  );
});

const MAIN =
  'inline-flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[#ffb887]';
</script>

<template>
  <DialogRoot :open="true" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-[rgba(9,6,12,0.7)]" />
      <!-- A column: the header and a view's buttons stay in place and what is
           between them scrolls, so on a phone the buttons stay in reach. -->
      <DialogContent
        class="fixed left-1/2 top-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-24px)] max-w-[520px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[18px] border border-white/12 bg-[#1b1421] text-foreground shadow-xl outline-none"
        data-connections-window
        :data-connections-view="shown"
      >
        <div class="flex shrink-0 items-center gap-3 border-b border-white/[0.07] py-3 pl-5 pr-3">
          <span
            v-if="shown === 'step'"
            class="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-white/[0.06] text-primary"
          >
            <AgentChannelMark :type="type" />
          </span>
          <div class="min-w-0 flex-1">
            <DialogTitle class="m-0 truncate text-[17px] font-semibold leading-snug">
              {{ shown === 'step' ? $t('channel.connect_to', names) : $t('channel.title') }}
            </DialogTitle>
            <!-- The bot's username as the provider reports it, on an edit;
                 otherwise which agent this is, as it is named. -->
            <DialogDescription class="m-0 line-clamp-2 break-words text-[13px] text-muted-foreground">
              <template v-if="shown === 'step' && editing && handle">
                @{{ handle }} · {{ $t('channel.as_reported', names) }}
              </template>
              <template v-else>{{ agentRef.name }}</template>
            </DialogDescription>
          </div>
          <DialogClose
            class="grid h-10 w-10 shrink-0 place-items-center rounded-[11px] text-[#cfc5d3] transition hover:bg-white/[0.07] disabled:opacity-50"
            :aria-label="$t('channel.close')"
            :disabled="saving"
          >
            <Icon name="x" :size="18" />
          </DialogClose>
        </div>

        <template v-if="shown === 'gone'">
          <!-- The server's own sentence, shown as received. -->
          <p role="alert" class="m-0 break-words px-5 py-5 text-sm" data-connections-gone>
            {{ gone?.message || $t('channel.gone') }}
          </p>
          <div class="flex shrink-0 justify-end border-t border-white/[0.07] px-5 py-4">
            <button type="button" :class="MAIN" @click="emit('close', false)">
              {{ $t('channel.close') }}
            </button>
          </div>
        </template>

        <div
          v-else-if="shown === 'list'"
          class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4"
        >
          <!-- One tab today. The next thing an agent connects to gets a tab
               beside it, as in the admin console's section. -->
          <div role="tablist" class="flex shrink-0 gap-1 self-start rounded-xl bg-white/[0.05] p-1">
            <button
              type="button"
              role="tab"
              aria-selected="true"
              class="h-8 rounded-[9px] bg-white/[0.09] px-3 text-[13px] font-medium"
            >
              {{ $t('channel.tab_channels') }}
            </button>
          </div>
          <p class="m-0 text-[13px] text-muted-foreground">{{ $t('channel.description') }}</p>
          <p
            v-if="listFailed"
            class="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-rose-400"
            role="alert"
          >
            <span>{{ $t('channel.load_failed') }}</span>
            <button
              type="button"
              class="rounded-full border border-current/30 px-2.5 py-1 text-xs font-medium transition hover:bg-rose-500/10"
              @click="readList"
            >
              {{ $t('channel.retry') }}
            </button>
          </p>
          <!-- The shape of the row that is coming. -->
          <div
            v-else-if="!channels"
            class="h-[62px] shrink-0 animate-pulse rounded-[14px] bg-white/[0.05] motion-reduce:animate-none"
            aria-busy="true"
          />
          <AgentChannelList
            v-else
            :agent-id="agentId"
            :state-status="stateStatus"
            :can-connect="canConnect"
            :starting="starting"
            :busy="applying"
            :confirming="confirming"
            @connect="openStep"
            @edit="openStep"
            @restart="onRestart"
            @recheck="reread"
            @disconnect="askDisconnect"
            @confirm="onDisconnect"
            @cancel="toList"
          />
          <!-- What a disconnect or a restart could not do. The server's own
               sentence is shown as received, after this console's words. -->
          <p v-if="said" role="alert" class="m-0 break-words text-sm text-rose-400" data-submit-error>
            {{ [said.key ? $t(said.key, names) : '', said.message].filter(Boolean).join(': ') }}
          </p>
        </div>

        <AgentChannelDialog
          v-else-if="shown === 'step'"
          :messenger="messenger"
          :editing="editing"
          :answers="state?.answers ?? null"
          :busy="applying"
          :refusal="said"
          @submit="onSubmit"
          @typed="said = null"
          @back="toList"
        />

        <div
          v-else-if="shown === 'applying'"
          class="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-5 py-4"
          data-connections-applying
        >
          <AgentLaunchSteps v-if="launch" :launch="launch" :can-manage="false" :restarting="false" />
        </div>

        <template v-else>
          <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4" data-connections-next>
            <p class="m-0 flex items-center gap-2 text-sm font-medium" data-connection-connected>
              <span class="h-2 w-2 flex-none rounded-full bg-emerald-500" aria-hidden="true" />
              <span class="min-w-0 break-words">{{ $t('channel.connected_as', { bot: botLabel }) }}</span>
            </p>
            <template v-if="state?.answers.rule === 'let_in'">
              <p class="m-0 text-base font-semibold">{{ $t('channel.next_let_in_title') }}</p>
              <ol class="m-0 list-decimal space-y-1.5 pl-5 text-sm">
                <li>
                  <!-- i18n-t keeps the sentence one translatable string with
                       the bot as a link inside it: translators reorder words. -->
                  <i18n-t keypath="channel.next_let_in_open" tag="span">
                    <template #bot>
                      <a
                        v-if="botUrl"
                        :href="botUrl"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="break-all rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                        data-connection-bot-link
                      >{{ botLabel }}<span class="sr-only"> {{ $t('channel.opens_new_tab') }}</span></a>
                      <template v-else>{{ botLabel }}</template>
                    </template>
                    <template #name>{{ messenger.name }}</template>
                  </i18n-t>
                </li>
                <li>{{ $t('channel.next_let_in_code') }}</li>
                <li>{{ $t('channel.next_let_in_send', { agent: agentRef.name }) }}</li>
              </ol>
              <!-- A chat an operator listed as the bot's administrator is
                   answered at once and given no code; this console is not
                   told which chats those are. -->
              <p class="m-0 text-xs text-muted-foreground">
                {{ $t('channel.next_let_in_already', { bot: botLabel }) }}
              </p>
            </template>
            <p v-else-if="state?.answers.rule === 'everyone'" class="m-0 text-sm">
              {{ $t('channel.next_everyone', { bot: botLabel }) }}
            </p>
            <!-- The rule's name is the runtime's own: shown as received. -->
            <p v-else-if="state" class="m-0 break-words text-sm">
              {{ $t(answersKey(state.answers), { rule: state.answers.runtimeName ?? $t('channel.unnamed') }) }}
            </p>
          </div>
          <div class="flex shrink-0 justify-end border-t border-white/[0.07] px-5 py-4">
            <button
              v-if="state?.answers.rule === 'let_in'"
              type="button"
              :class="MAIN"
              data-connection-open-chat
              @click="emit('close', true)"
            >
              <Icon name="message-circle" :size="15" />
              {{ $t('launch.open_chat') }}
            </button>
            <button v-else type="button" :class="MAIN" @click="emit('close', false)">
              {{ $t('channel.done') }}
            </button>
          </div>
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
