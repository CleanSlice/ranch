<script setup lang="ts">
import {
  connectionOffers,
  connectionView,
  type StateReadStatus,
} from '#agentChannel/utils/connectionView';
import { MESSENGERS, type MessengerType } from '#agentChannel/utils/messengers';

/**
 * The list of the Connections window (RANCH-126): one row per messenger an
 * agent can be connected to. A messenger that is not connected is a row with
 * a plus, so there is no empty state. Drawn once the agent's list has been
 * read; rows come from the store, and every action is the window's.
 */
const props = defineProps<{
  agentId: string;
  /** How the window's state read stands: a row says Checking until it answers. */
  stateStatus: StateReadStatus;
  /** `canConnectAgent`: without it a row keeps Disconnect only. */
  canConnect: boolean;
  /** The agent is on its way up: no row offers a restart. */
  starting: boolean;
  busy: boolean;
  /** The messenger whose disconnect is being asked about. */
  confirming: MessengerType | null;
}>();

const emit = defineEmits<{
  connect: [type: MessengerType];
  edit: [type: MessengerType];
  restart: [type: MessengerType];
  recheck: [];
  disconnect: [type: MessengerType];
  confirm: [];
  cancel: [];
}>();

const store = useAgentChannelStore();
const channels = computed(() => store.channelsByAgent[props.agentId]);
const state = computed(() => store.stateByAgent[props.agentId]);

const rows = computed(() =>
  MESSENGERS.map((messenger) => {
    const channel = channels.value?.find((c) => c.type === messenger.type) ?? null;
    const entry = state.value?.channels.find((c) => c.type === messenger.type);
    // A messenger that is not connected has a state only when the server
    // names one: a bot whose removal the agent has not taken yet.
    const view =
      channel || entry ? connectionView({ channel, entry, status: props.stateStatus }) : null;
    return {
      messenger,
      channel,
      view,
      offers: connectionOffers({
        connected: channel !== null,
        state: view?.state ?? null,
        canConnect: props.canConnect,
        starting: props.starting,
      }),
    };
  }),
);
</script>

<template>
  <div class="flex flex-col gap-3" data-connections-list>
    <!-- Whoever sees this window manages the agent, so `canConnect` here is
         the runtime's word alone: it named `messenger_access`. -->
    <AgentChannelRow
      v-for="row in rows"
      :key="row.messenger.type"
      :messenger="row.messenger"
      :channel="row.channel"
      :view="row.view"
      :answers="state?.answers ?? null"
      :offers="row.offers"
      :busy="busy"
      :confirming="confirming === row.messenger.type"
      :messenger-access="canConnect"
      @connect="emit('connect', row.messenger.type)"
      @edit="emit('edit', row.messenger.type)"
      @restart="emit('restart', row.messenger.type)"
      @recheck="emit('recheck')"
      @disconnect="emit('disconnect', row.messenger.type)"
      @confirm="emit('confirm')"
      @cancel="emit('cancel')"
    />
  </div>
</template>
