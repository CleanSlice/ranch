<script setup lang="ts">
import { toolServersFor, type ToolServerStates } from '#agent/utils/toolServers';

/**
 * "Tool servers" in an agent's configuration (RANCH-137): how many answer
 * out of all, and each server with its state, for whoever manages the agent
 * (RANCH-126). The rows are the tool state the agent store holds for it;
 * while the agent does not run, or has reported nothing, the block says
 * there is nothing to show.
 */
const props = defineProps<{ agentId: string; canManage: boolean; running: boolean }>();

const agentStore = useAgentStore();
const rows = computed(() =>
  props.canManage && props.running ? toolServersFor(agentStore.toolStateFor(props.agentId)) : [],
);
const connected = computed(() => rows.value.filter((r) => r.state === 'connected').length);

// The first report of an agent whose servers all answer changes nothing
// watched below, and an agent reports within seconds of connecting.
const READ_AGAIN_MS = 5_000;
const READ_AGAIN_TIMES = 3;
let again: ReturnType<typeof setTimeout> | null = null;
// Bumped by every change and on leaving: a read that began before it stops there.
let round = 0;

function stop() {
  round += 1;
  if (again) clearTimeout(again);
  again = null;
}

async function read(id: string, left: number, mine: number) {
  await agentStore.fetchToolState(id);
  if (mine !== round || left === 0 || !props.running || agentStore.toolStateFor(id)) return;
  again = setTimeout(() => void read(id, left - 1, mine), READ_AGAIN_MS);
}

// No poller of its own: the tool-state word arrives with the agent's record.
watch(
  [
    () => props.agentId,
    () => props.canManage,
    () => props.running,
    () => agentStore.byId(props.agentId)?.toolState,
  ],
  ([id, mayManage, running]) => {
    stop();
    if (!mayManage || !import.meta.client) return;
    if (running) void read(id, READ_AGAIN_TIMES, round);
    // Not read: the API would answer with the report of the run that is ending.
    else agentStore.dropToolState(id);
  },
  { immediate: true },
);
onBeforeUnmount(stop);

// Copy decided in script travels as a key (docs/i18n.md).
const STATE: Record<ToolServerStates, { key: string; dot: string; text: string }> = {
  connected: { key: 'workspace.tool_connected', dot: 'bg-emerald-500', text: 'text-muted-foreground' },
  retrying: { key: 'workspace.tool_retrying', dot: 'bg-primary', text: 'text-primary' },
  refused: { key: 'workspace.tool_refused', dot: 'bg-rose-500', text: 'text-rose-400' },
};
</script>

<template>
  <section aria-labelledby="agent-tool-servers" data-tool-servers>
    <div class="mb-2 flex items-center gap-2">
      <Icon name="plug" :size="16" class="text-muted-foreground" aria-hidden="true" />
      <h3 id="agent-tool-servers" class="m-0 flex-1 text-sm font-semibold">
        {{ $t('workspace.tool_servers') }}
      </h3>
      <span v-if="rows.length" class="font-mono text-xs text-muted-foreground" data-tool-servers-count>
        {{ $t('workspace.tool_servers_count', { connected, total: rows.length }) }}
      </span>
    </div>
    <ul v-if="rows.length" class="m-0 flex list-none flex-col p-0">
      <li v-for="row in rows" :key="row.name" class="flex items-center gap-2.5 py-1.5 text-[13.5px]">
        <span class="h-2 w-2 shrink-0 rounded-full" :class="STATE[row.state].dot" aria-hidden="true" />
        <span class="min-w-0 flex-1 truncate font-mono">{{ row.name }}</span>
        <span class="shrink-0 text-xs" :class="STATE[row.state].text">{{ $t(STATE[row.state].key) }}</span>
      </li>
    </ul>
    <p v-else class="m-0 text-[13px] text-muted-foreground" data-tool-servers-empty>
      {{ $t('workspace.tool_servers_empty') }}
    </p>
  </section>
</template>
