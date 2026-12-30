<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { AnswerRule } from '#agentChannel/stores/agentChannel';
import { connectionView } from '#agentChannel/utils/connectionView';
import { MESSENGERS, type MessengerType } from '#agentChannel/utils/messengers';
import {
  ANSWER_CHANGE_TITLE,
  answerChangeWords,
  disconnectWords,
} from '#agentChannel/utils/messengerCopy';
import { partState } from '#common/utils/partState';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#theme/components/ui/card';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '#theme/components/ui/tabs';

/**
 * The agent's Connections section (RANCH-126,
 * specs/055-agent-connections/contracts/ui.md): a tab bar with one tab,
 * Channels, and under it one row per messenger an agent can be connected to.
 * A messenger that is not connected is a row with a plus, so there is no
 * empty state and no Add button.
 */
const props = defineProps<{
  agentId: string;
}>();

const emit = defineEmits<{ restart: [] }>();

const agentStore = useAgentStore();
const store = useAgentChannelStore();

// Rows from the store, loading state from the requests (docs/state.md), and
// neither request is waited for. The list calls nobody.
const { status, error, refresh } = useAsyncData(
  `admin-agent-channels-${props.agentId}`,
  () => store.fetchForAgent(props.agentId).then(() => true),
  { lazy: true },
);
const channels = computed(() => store.channelsByAgent[props.agentId]);
const part = computed(() =>
  partState({ status: status.value, hasContent: channels.value !== undefined }),
);

// The state read asks the provider about the stored token, and the API caps
// those calls. So it is made when the section opens, after each save, and
// once when the agent has started or failed: never on a timer.
const { status: stateStatus, refresh: refreshState } = useAsyncData(
  `admin-agent-channel-state-${props.agentId}`,
  () => store.fetchState(props.agentId).then(() => true),
  { lazy: true },
);
const state = computed(() => store.stateByAgent[props.agentId]);

watch(
  () => agentStore.byId(props.agentId)?.status,
  (now, before) => {
    if (now !== before && (now === 'running' || now === 'failed')) {
      void refreshState();
    }
  },
);

const rows = computed(() =>
  MESSENGERS.map((messenger) => {
    const channel = channels.value?.find((c) => c.type === messenger.type) ?? null;
    const entry = state.value?.channels.find((c) => c.type === messenger.type);
    return {
      messenger,
      channel,
      // A messenger that is not connected has a state only when the server
      // names one: a bot whose removal the agent has not taken yet.
      view:
        channel || entry
          ? connectionView({
              channel,
              entry,
              status: stateStatus.value,
              name: messenger.name,
            })
          : null,
    };
  }),
);

// The page's banner offers the restart once a change is saved; the row has
// its own button only while that banner is not up (CLEAN-98), and not while
// the agent is already starting: a restart asked for then does nothing.
const restartOffered = computed(
  () =>
    !agentStore.isPendingRestart(props.agentId) &&
    agentStore.byId(props.agentId)?.status !== 'deploying',
);

// What the agent's runtime said when it last connected (RANCH-128): only
// such a runtime takes a code from a person who uses the agent in Ranch, and
// forgets at a disconnect who was let in. Two sentences are said only then.
const messengerAccess = computed(
  () =>
    agentStore.byId(props.agentId)?.runtimeCapabilities.includes('messenger_access') ?? false,
);

const dialogOpen = ref(false);
const dialogType = ref<MessengerType>(MESSENGERS[0].type);

function openDialog(type: MessengerType) {
  // The line of an earlier refusal does not stay under what the dialog saves.
  actionError.value = null;
  dialogType.value = type;
  dialogOpen.value = true;
}

// One confirmation for both things a row asks about. `rule` is the rule to
// change to; null is a disconnect. The words are fixed when it is asked, so
// that they do not move while the dialog closes.
const asked = ref<{
  type: MessengerType;
  rule: AnswerRule | null;
  title: string;
  description: string;
  confirmLabel: string;
} | null>(null);
const confirmOpen = ref(false);
const busyType = ref<MessengerType | null>(null);
const actionError = ref<string | null>(null);

function askDisconnect(type: MessengerType, name: string) {
  asked.value = {
    type,
    rule: null,
    title: `Disconnect ${name}?`,
    description: disconnectWords(messengerAccess.value),
    confirmLabel: 'Disconnect',
  };
  confirmOpen.value = true;
}

function askAnswers(type: MessengerType, rule: AnswerRule) {
  const answers = state.value?.answers;
  if (!answers) return;
  asked.value = {
    type,
    rule,
    title: ANSWER_CHANGE_TITLE[rule],
    description: answerChangeWords(rule, answers.alsoDecides),
    confirmLabel: 'Change',
  };
  confirmOpen.value = true;
}

async function onConfirm() {
  const ask = asked.value;
  if (!ask) return;
  busyType.value = ask.type;
  actionError.value = null;
  try {
    if (ask.rule === null) {
      await store.disconnect(props.agentId, ask.type);
      void refreshState();
    } else {
      await store.setAnswers(props.agentId, ask.rule);
      // A state read already on its way may have been answered before the
      // choice was recorded, and would land over it: ask again instead.
      if (stateStatus.value === 'pending') void refreshState();
    }
  } catch (err) {
    actionError.value = (err as Error).message || 'Save failed';
  } finally {
    busyType.value = null;
  }
}
</script>

<template>
  <div data-connections>
    <Card>
      <CardHeader>
        <CardTitle>Connections</CardTitle>
        <CardDescription>Messengers this agent is connected to.</CardDescription>
      </CardHeader>

      <CardContent>
        <Tabs default-value="channels" class="gap-3">
          <TabsList>
            <TabsTrigger value="channels" class="px-4">Channels</TabsTrigger>
          </TabsList>

          <TabsContent value="channels">
            <LoadingRows v-if="part.state === 'loading'" :rows="MESSENGERS.length" />

            <div v-else-if="part.state === 'failed'" class="flex flex-col gap-2">
              <LoadingFailed
                what="Connections"
                :busy="status === 'pending'"
                @retry="refresh()"
              />
              <!-- The API's own reason, as received. -->
              <p v-if="error" class="text-xs text-destructive">{{ error.message }}</p>
            </div>

            <div v-else class="flex flex-col gap-3" :data-load-state="part.state">
              <LoadingFailed
                v-if="part.refreshFailed"
                quiet
                :busy="status === 'pending'"
                @retry="refresh()"
              />
              <!-- A state read that failed is said by a connected row, with
                   Check again. With no such row nothing says it, and the
                   dialog would wait for the state without end. -->
              <LoadingFailed
                v-if="stateStatus === 'error' && !rows.some((row) => row.view)"
                quiet
                @retry="refreshState()"
              />

              <AgentChannelRow
                v-for="row in rows"
                :key="row.messenger.type"
                :messenger="row.messenger"
                :channel="row.channel"
                :view="row.view"
                :answers="state?.answers ?? null"
                :busy="busyType === row.messenger.type"
                :restart-offered="restartOffered"
                :messenger-access="messengerAccess"
                @connect="openDialog(row.messenger.type)"
                @edit="openDialog(row.messenger.type)"
                @disconnect="askDisconnect(row.messenger.type, row.messenger.name)"
                @answers="(rule: AnswerRule) => askAnswers(row.messenger.type, rule)"
                @restart="emit('restart')"
                @recheck="refreshState()"
              />

              <!-- A refused disconnect or change of rule has no dialog to say it in. -->
              <p
                v-if="actionError"
                role="alert"
                class="text-xs text-destructive"
                data-submit-error
              >
                {{ actionError }}
              </p>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>

    <AgentChannelDialog
      v-model:open="dialogOpen"
      :agent-id="agentId"
      :type="dialogType"
      @saved="refreshState()"
    />

    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="asked?.title"
      :description="asked?.description"
      :confirm-label="asked?.confirmLabel"
      :variant="asked?.rule === null ? 'destructive' : 'default'"
      :busy="busyType !== null"
      @confirm="onConfirm"
    />
  </div>
</template>
