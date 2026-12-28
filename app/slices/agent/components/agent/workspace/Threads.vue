<script setup lang="ts">
import type { IBridleConversation } from '#bridle/domain';

/**
 * The conversations column (RANCH-137): one agent's conversations beside its
 * chat — New chat with its confirmation, the search, the one going on now
 * and the closed ones by time. The list is the history's own
 * (`ChatHistoryList`); this adds the column's header and New chat.
 */
const props = defineProps<{
  agentId: string;
  /** The closed conversation open in the middle, if any. */
  openId: string | null;
  /** The running conversation is the one in the middle. */
  liveShown: boolean;
  /** On a phone: a panel with a close button instead of a fold. */
  panel?: boolean;
}>();
const emit = defineEmits<{ open: [chatId: string]; 'to-chat': []; collapse: [] }>();

const conversation = computed<IBridleConversation>(() => ({
  key: props.agentId,
  agentId: props.agentId,
}));

const list = ref<{ sync: () => Promise<void>; syncing: boolean } | null>(null);
const syncing = computed(() => list.value?.syncing ?? false);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex h-[52px] shrink-0 items-center gap-0.5 pl-4 pr-2">
      <h2 class="m-0 flex-1 text-sm font-semibold">{{ $t('workspace.threads_label') }}</h2>
      <button
        type="button"
        class="grid h-9 w-9 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground disabled:opacity-60"
        :aria-label="$t('workspace.sync')"
        :title="$t('workspace.sync')"
        :disabled="syncing"
        data-history-sync
        @click="list?.sync()"
      >
        <Icon name="refresh-cw" :size="16" :class="syncing ? 'animate-spin' : undefined" />
      </button>
      <button
        type="button"
        class="grid h-9 w-9 place-items-center rounded-[10px] text-muted-foreground transition hover:bg-white/[0.07] hover:text-foreground"
        :aria-label="$t(panel ? 'console.close_panel' : 'workspace.collapse_threads')"
        :title="$t(panel ? 'console.close_panel' : 'workspace.collapse_threads')"
        data-threads-collapse
        @click="emit('collapse')"
      >
        <Icon :name="panel ? 'x' : 'chevron-left'" :size="17" />
      </button>
    </div>

    <div class="threads__new relative shrink-0 px-2.5 pb-2">
      <BridleChatNewChat :conversation="conversation" @confirmed="emit('to-chat')" />
    </div>

    <div class="min-h-0 flex-1">
      <ChatHistoryList
        ref="list"
        :agent-id="agentId"
        column
        :open-id="openId"
        :live-shown="liveShown"
        @open="emit('open', $event)"
        @to-chat="emit('to-chat')"
      />
    </div>
  </div>
</template>

<style scoped>
/* New chat as the column's first row, as wide as the column (the prototype):
   the trigger is the bridle's own button, so only its shape is changed. */
.threads__new :deep(button[aria-haspopup='dialog']) {
  width: 100%;
  height: 40px;
  justify-content: flex-start;
  gap: 9px;
  padding: 0 12px;
  border-radius: 11px;
  border-color: rgba(255, 255, 255, 0.1);
  background: #221929;
  font-size: 14px;
}
.threads__new :deep(button[aria-haspopup='dialog']:hover) {
  background: #2a2131;
}
/* Its confirmation, as wide as the column and under the button, instead of
   hanging off the column's left edge over the agents. */
.threads__new :deep([role='dialog']) {
  left: 10px;
  right: 10px;
  width: auto;
}
</style>
