<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import { agentStatusMeta } from '#agent/utils/agentStatus';

/**
 * The chat's header (RANCH-137): the agent's status dot and name, the open
 * conversation's title, Share, and the buttons for the columns that are not
 * on screen. On a phone it is the top bar: the agents, the conversations,
 * the configuration and the small orbit, each one tap away.
 */
const props = defineProps<{
  agent: IAgentData | null | undefined;
  /** The open conversation's title; null shows "New chat". */
  title: string | null;
  canShare: boolean;
  /** The conversations column is not on screen: offer the button. */
  threadsHidden: boolean;
  /** Whether the configuration column is shown (pressed state). */
  configShown: boolean;
  phone?: boolean;
  /** The full orbit is open: it took the small one's place. */
  orbitOpen?: boolean;
}>();
const emit = defineEmits<{
  agents: [];
  threads: [];
  config: [];
  orbit: [];
}>();

const meta = computed(() => agentStatusMeta(props.agent?.status));
const statusWord = computed(() => {
  const m = meta.value;
  return m.labelKey ?? null;
});
</script>

<template>
  <div
    class="chat-bar relative flex shrink-0 items-center gap-1 border-b border-white/[0.06]"
    :class="phone ? 'h-14 px-2' : 'h-[52px] pl-3 pr-2'"
    data-chat-bar
  >
    <button
      v-if="phone"
      type="button"
      class="chat-bar__btn"
      :aria-label="$t('console.open_nav')"
      data-nav-open
      @click="emit('agents')"
    >
      <Icon name="menu" :size="20" />
    </button>
    <button
      v-if="threadsHidden"
      type="button"
      class="chat-bar__btn"
      :aria-label="$t('workspace.show_threads')"
      :title="$t('workspace.show_threads')"
      data-threads-open
      @click="emit('threads')"
    >
      <Icon name="messages-square" :size="18" />
    </button>

    <div class="flex min-w-0 flex-1 items-center gap-2 px-1.5">
      <span
        class="h-2 w-2 shrink-0 rounded-full"
        :style="{ background: meta.color }"
        role="img"
        :aria-label="statusWord ? $t(statusWord) : (agent?.status ?? '')"
      />
      <strong class="min-w-0 truncate text-[15px] font-semibold" :class="!phone && 'max-w-[45%] shrink-0'" :title="agent?.name">
        {{ agent?.name ?? '' }}
      </strong>
      <template v-if="!phone">
        <span class="shrink-0 text-muted-foreground/60" aria-hidden="true">/</span>
        <span class="min-w-0 truncate text-[15px] text-muted-foreground" :title="title ?? undefined" data-chat-title>
          {{ title ?? $t('workspace.new_chat_title') }}
        </span>
      </template>
    </div>

    <span v-if="canShare && agent && !phone" class="chat-bar__share inline-flex" data-sheet-share>
      <SharePanelProvider :agent-id="agent.id" />
    </span>
    <button
      type="button"
      class="chat-bar__btn"
      :aria-pressed="configShown"
      :aria-label="$t(configShown ? 'workspace.collapse_config' : 'workspace.show_config')"
      :title="$t(configShown ? 'workspace.collapse_config' : 'workspace.show_config')"
      data-config-toggle
      @click="emit('config')"
    >
      <Icon name="panel-right" :size="18" />
    </button>
    <!-- Without the configuration column the orbit does not go: it stands
         here, small, as on a phone (the prototype). -->
    <button
      v-if="phone || !configShown"
      type="button"
      class="ml-1 h-10 shrink-0 overflow-hidden rounded-[12px] border border-white/10 bg-[#221929] transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-primary"
      :class="[phone ? 'w-[88px]' : 'w-[132px]', orbitOpen && 'invisible']"
      :aria-label="$t('orbit.open')"
      data-orbit-mini
      @click="emit('orbit')"
    >
      <slot name="orbit" />
    </button>
  </div>
</template>

<style scoped>
.chat-bar__btn {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: var(--muted-foreground);
  transition: background-color 150ms, color 150ms;
}
.chat-bar__btn:hover {
  background: rgba(255, 255, 255, 0.07);
  color: var(--foreground);
}
.chat-bar__btn[aria-pressed='true'] {
  color: var(--primary);
}
/* Share keeps its own trigger (it owns the popover); in the bar it reads as
   a quiet word with its icon, like the prototype. */
.chat-bar__share :deep(button[aria-haspopup='dialog']) {
  border-color: transparent;
  background: transparent;
  font-size: 14px;
  color: var(--muted-foreground);
}
.chat-bar__share :deep(button[aria-haspopup='dialog']:hover) {
  background: rgba(255, 255, 255, 0.07);
  color: var(--foreground);
}
</style>
