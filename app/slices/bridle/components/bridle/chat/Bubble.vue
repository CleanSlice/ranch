<script setup lang="ts">
/**
 * The bubble a chat message sits in (CLEAN-137): the fill, the corners, the
 * padding, and `chat-md` on an agent's bubble so its rendered markdown picks
 * up `assets/chat-md.css`. Shared by the live chat and the chat history;
 * what goes inside is the caller's.
 */
withDefaults(
  defineProps<{
    user?: boolean;
    /** On its way and not confirmed yet: drawn fainter. */
    dimmed?: boolean;
    /**
     * `console` (RANCH-137, the console's prototype): the person's message
     * in a warm brown bubble with a copper hairline, the agent's answer as
     * bare text. `classic`: the copper bubble and the muted one, kept by
     * the landing's demo agent.
     */
    look?: 'console' | 'classic';
  }>(),
  { look: 'console' },
);
</script>

<template>
  <!-- The console's values are the prototype's: #4a2f27, copper at 28 %,
       18 px corners with 5 px at the bottom right, 11 / 15 px padding. -->
  <div
    class="max-w-full wrap-break-word leading-relaxed transition-opacity"
    :class="[
      look === 'classic'
        ? [
            'px-4 py-2.5 text-sm shadow-sm',
            user
              ? 'whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary text-primary-foreground'
              : 'chat-md rounded-2xl rounded-tl-md bg-muted text-foreground',
          ]
        : user
          ? 'whitespace-pre-wrap rounded-[18px] rounded-br-[5px] border border-[rgba(242,163,110,0.28)] bg-[#4a2f27] px-[15px] py-[11px] text-[15px] text-foreground'
          : 'chat-md text-[15px] text-foreground',
      dimmed && 'opacity-70',
    ]"
  >
    <slot />
  </div>
</template>
