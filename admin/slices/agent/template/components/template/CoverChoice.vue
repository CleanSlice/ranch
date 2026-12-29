<script setup lang="ts">
import { TEMPLATE_USE_CASES, type TemplateUseCase } from '#template/utils/templateCover';
import { TEMPLATE_USE_CASE_LABEL } from '#template/utils/templateFormat';

/**
 * What a template is for, picked by its cover (RANCH-117). Each tile is the
 * cover this very template would have, so the choice is what people will see.
 */
const model = defineModel<TemplateUseCase | null>({ required: true });
defineProps<{
  /** Null while the template is being created: the covers have a neutral light. */
  templateId: string | null;
}>();

const name = useId();
</script>

<template>
  <!-- A fieldset is as wide as its content by default: min-w-0 lets it shrink on a phone. -->
  <fieldset class="@container min-w-0" :aria-describedby="`${name}-hint`" data-template-cover-choice>
    <legend class="mb-2 text-sm font-medium leading-none">Use case</legend>
    <div class="grid grid-cols-2 gap-x-3 gap-y-3.5 @md:grid-cols-5">
      <label
        v-for="useCase in TEMPLATE_USE_CASES"
        :key="useCase"
        class="group relative flex cursor-pointer flex-col gap-1.5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
      >
        <input v-model="model" type="radio" class="peer sr-only" :name="name" :value="useCase" />
        <TemplateCover
          :id="templateId"
          :use-case="useCase"
          class="rounded-lg outline-offset-4 outline-ring ring-primary ring-offset-2 ring-offset-card peer-checked:ring-2 peer-focus-visible:outline-2 forced-colors:peer-checked:border-4"
        />
        <span class="text-xs text-muted-foreground group-hover:text-foreground peer-checked:font-medium peer-checked:text-foreground">
          {{ TEMPLATE_USE_CASE_LABEL[useCase] }}
        </span>
      </label>
    </div>
    <p :id="`${name}-hint`" class="mt-2 text-xs text-muted-foreground">
      Gives the template its cover and the label on it.
    </p>
  </fieldset>
</template>
