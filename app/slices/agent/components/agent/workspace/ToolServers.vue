<script setup lang="ts">
import { toolServersFor, type ToolServerStates } from '#agent/utils/toolServers';

/**
 * "Tool servers" in an agent's configuration (RANCH-137): how many answer
 * out of all, and each server with its state. The rows come from
 * `toolServersFor`, a placeholder until the person can read the agent's tool
 * state; until then the block says there is nothing to show.
 */
const props = defineProps<{ agentId: string }>();

const rows = computed(() => toolServersFor(props.agentId));
const connected = computed(() => rows.value.filter((r) => r.state === 'connected').length);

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
