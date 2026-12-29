<script setup lang="ts">
// Imported by hand: this file is called TemplateCard too, and by name it would draw itself.
import TemplateCard from '#template/components/template/Card.vue';
import type { ITemplateCard } from '#template/domain/templateCard.types';

/**
 * One offered template (RANCH-64, RANCH-117): a button that works like a
 * radio, so the pick is `aria-pressed` and the keyboard reaches it like any
 * button. Details stands beside it, over the room the card keeps for it at
 * the bottom: a button inside a button is not valid.
 */
defineProps<{
  template: ITemplateCard;
  picked: boolean;
}>();

defineEmits<{ pick: [] }>();
</script>

<template>
  <div class="relative">
    <button
      type="button"
      class="group block h-full w-full rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :aria-pressed="picked"
      :data-template-id="template.id"
      @click="$emit('pick')"
    >
      <TemplateCard
        :template="template"
        class="pb-9 transition"
        :class="picked ? 'agent-create-card--picked border-primary' : 'group-hover:border-primary/40'"
      />
      <!-- The check dot: an empty ring, filled when this card is the pick. On
           a dark disc, so that it is seen on any cover. -->
      <span
        class="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-[#140e18]"
        aria-hidden="true"
      >
        <span
          class="flex h-4 w-4 items-center justify-center rounded-full border transition"
          :class="picked ? 'border-primary bg-primary' : 'border-[#f6f1f5]/60'"
        >
          <span v-if="picked" class="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
        </span>
      </span>
    </button>
    <div class="absolute bottom-1.5 left-[9px]">
      <AgentCreateTemplateSheet :template="template" @use="$emit('pick')" />
    </div>
  </div>
</template>

<style scoped>
.agent-create-card--picked {
  box-shadow:
    0 0 0 3px rgba(245, 161, 107, 0.18),
    0 10px 28px rgba(0, 0, 0, 0.25);
}
</style>
