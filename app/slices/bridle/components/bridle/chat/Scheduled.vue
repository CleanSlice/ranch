<script setup lang="ts">
/**
 * The prompt of a scheduled job (RANCH-105). The transcript keeps it as a user
 * turn, but nobody typed it, so it is a note across the feed and not a bubble.
 * Shared by the live chat and the chat history.
 */
defineProps<{ text: string; time?: string }>();
</script>

<template>
  <div
    class="my-1 w-full rounded-xl border border-dashed bg-muted/30 px-3 py-2 text-sm"
  >
    <div class="flex items-center gap-2 text-muted-foreground">
      <Icon name="calendar-clock" :size="14" class="shrink-0" />
      <span class="font-medium">{{ $t('chat.scheduled') }}</span>
      <span v-if="time" class="ml-auto text-xs">{{ time }}</span>
    </div>
    <p class="mt-1 whitespace-pre-wrap wrap-break-word">{{ text }}</p>
  </div>
</template>
