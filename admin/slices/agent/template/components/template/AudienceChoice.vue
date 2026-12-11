<script setup lang="ts">
import type { TemplateAudienceTypes } from '#template/domain';
import {
  TEMPLATE_AUDIENCE_LABEL,
  TEMPLATE_AUDIENCE_MEANING,
  TEMPLATE_AUDIENCE_ORDER,
} from '#template/utils/templateAudience';

/**
 * "Who sees it" (RANCH-61): Private, Administrators, Users, narrowest first,
 * with one line saying what the chosen one means. A radio group, so the
 * arrow keys move the choice and a screen reader says which is chosen.
 */
const props = defineProps<{
  modelValue: TemplateAudienceTypes;
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: TemplateAudienceTypes] }>();

const name = useId();
</script>

<template>
  <fieldset class="flex flex-col gap-2" :disabled="disabled" data-template-audience-choice>
    <legend class="mb-2 text-sm font-medium">Who sees it</legend>
    <div class="inline-flex flex-wrap self-start rounded-lg border bg-background p-[3px]">
      <label
        v-for="audience in TEMPLATE_AUDIENCE_ORDER"
        :key="audience"
        class="relative inline-flex min-h-[38px] cursor-pointer items-center rounded-md px-3.5 text-[13px] font-medium text-muted-foreground transition-colors has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
      >
        <input
          type="radio"
          class="sr-only"
          :name="name"
          :value="audience"
          :checked="props.modelValue === audience"
          :data-audience-option="audience"
          @change="emit('update:modelValue', audience)"
        />
        {{ TEMPLATE_AUDIENCE_LABEL[audience] }}
      </label>
    </div>
    <p class="text-[12.5px] text-muted-foreground">{{ TEMPLATE_AUDIENCE_MEANING[props.modelValue] }}</p>
  </fieldset>
</template>
