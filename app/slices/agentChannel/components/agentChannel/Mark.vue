<script setup lang="ts">
import type { MessengerType } from '#agentChannel/utils/messengers';

/**
 * A messenger's mark, in one colour (RANCH-126). The admin console takes its
 * marks from an icon library; this one draws a path, so the next messenger
 * is one more entry here.
 *
 * Telegram is simple-icons 16.42.0 (CC0, see NOTICE), copied by hand as the
 * landing's product marks are.
 */
const MARKS: Record<MessengerType, string> = {
  telegram:
    'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
};

withDefaults(defineProps<{ type: MessengerType; size?: number }>(), { size: 20 });
</script>

<template>
  <!-- The words beside it carry the name. -->
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="currentColor" class="shrink-0" aria-hidden="true">
    <path :d="MARKS[type]" />
  </svg>
</template>
