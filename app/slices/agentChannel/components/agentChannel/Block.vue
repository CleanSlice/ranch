<script setup lang="ts">
import { canConnectAgent } from '#agent/utils/agentAccess';
import { MESSENGERS } from '#agentChannel/utils/messengers';

/**
 * "Connections" in an agent's configuration (RANCH-126): the messengers it
 * is connected to, by name and bot, and the button that opens the window.
 * Drawn by the sheet for whoever manages the agent, never for the Ranch
 * assistant.
 *
 * It reads the list, which asks no provider anything; what state a
 * connection is in is the window's to ask. The block is there where
 * connecting is offered, and also on an agent that already has a bot and
 * whose runtime does not offer it, to show that bot and let it be
 * disconnected (User Story 5.10).
 */
const props = defineProps<{ agentId: string }>();
defineEmits<{ open: [] }>();

const store = useAgentChannelStore();
const agentStore = useAgentStore();
const authStore = useAuthStore();

// A read that failed: the list stays unknown, and the window, which reads it
// again and says what went wrong, stays in reach.
const readFailed = ref(false);
watch(
  () => props.agentId,
  async (id) => {
    readFailed.value = false;
    try {
      await store.fetch(id);
    } catch {
      readFailed.value = true;
    }
  },
  { immediate: true },
);

const channels = computed(() => store.channelsByAgent[props.agentId]);
const connected = computed(() =>
  MESSENGERS.flatMap((messenger) => {
    const channel = channels.value?.find((c) => c.type === messenger.type);
    return channel ? [{ messenger, handle: channel.config.botName ?? null }] : [];
  }),
);

const canConnect = computed(() => {
  const agent = agentStore.byId(props.agentId);
  return agent ? canConnectAgent(authStore.role, agent) : false;
});
const offered = computed(() => canConnect.value || connected.value.length > 0);
</script>

<template>
  <section v-if="offered" aria-labelledby="agent-sheet-connections" data-sheet-connections>
    <!-- The height of the button from the first frame, so nothing under the
         block moves when the list answers. -->
    <div class="flex min-h-9 items-center gap-2">
      <Icon name="send" :size="16" class="text-muted-foreground" aria-hidden="true" />
      <h3 id="agent-sheet-connections" class="m-0 flex-1 text-sm font-semibold">
        {{ $t('channel.title') }}
      </h3>
      <!-- Not before the list is known: "Connect" on an agent that has a bot
           would say the wrong thing for a moment. -->
      <button
        v-if="channels || readFailed"
        type="button"
        class="inline-flex h-9 items-center justify-center rounded-[10px] border border-white/[0.08] bg-[#221929] px-3 text-[13.5px] font-medium text-foreground transition-colors hover:bg-[#2a2131]"
        data-connections-open
        @click="$emit('open')"
      >
        {{ $t(connected.length ? 'channel.manage' : 'channel.connect') }}
      </button>
    </div>
    <ul v-if="connected.length" class="m-0 mt-2 flex list-none flex-col p-0">
      <li
        v-for="row in connected"
        :key="row.messenger.type"
        class="flex items-center gap-2.5 py-1.5 text-[13.5px]"
        :data-connection="row.messenger.type"
      >
        <AgentChannelMark :type="row.messenger.type" :size="16" class="text-muted-foreground" />
        <span class="shrink-0">{{ row.messenger.name }}</span>
        <span v-if="row.handle" class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          @{{ row.handle }}
        </span>
      </li>
    </ul>
  </section>
</template>
