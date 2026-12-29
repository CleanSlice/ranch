<script setup lang="ts">
import type { ITemplateData } from '#template/domain';
import { TEMPLATE_USE_CASE_LABEL } from '#template/utils/templateFormat';

/**
 * A template as a person choosing one sees it (RANCH-117): what it is and what
 * it is for, never its size or a zero. It only displays, and only with `span`,
 * so that a form can wrap it in a button; the caller marks the chosen one with
 * a `class`.
 */
defineProps<{
  /** `id` is null while the template is being created. */
  template: Pick<ITemplateData, 'name' | 'description' | 'useCase'> & { id: string | null };
}>();
</script>

<template>
  <span
    class="flex h-full w-full flex-col overflow-hidden rounded-[14px] border bg-card text-left text-card-foreground shadow-xs"
    data-template-face
  >
    <span class="relative block">
      <TemplateCover :id="template.id" :use-case="template.useCase" />
      <span
        v-if="template.useCase"
        class="absolute bottom-3 left-4 rounded-md bg-[#140e18] px-2 py-1 text-xs font-medium leading-none text-[#f6f1f5]"
        data-template-use-case
      >
        {{ TEMPLATE_USE_CASE_LABEL[template.useCase] }}
      </span>
    </span>
    <span class="flex flex-col gap-1 p-4">
      <span class="line-clamp-2 text-[14.5px] font-semibold leading-snug tracking-tight wrap-anywhere">{{ template.name }}</span>
      <span
        v-if="template.description"
        class="line-clamp-3 text-[13px] leading-normal text-muted-foreground wrap-anywhere"
      >{{ template.description }}</span>
    </span>
  </span>
</template>
