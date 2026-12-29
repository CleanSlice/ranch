<script setup lang="ts">
import type { ITemplateCard } from '#template/domain/templateCard.types';

/**
 * A template as a person choosing one sees it (RANCH-117): what it is and what
 * it is for, never its size or a zero. It only displays, and only with `span`,
 * so that a caller can wrap it in a button or a link; the caller marks the
 * chosen one with a `class`. The name and the line are the template's own
 * words, shown as written.
 */
defineProps<{ template: ITemplateCard }>();
</script>

<template>
  <span
    class="flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-card text-left text-card-foreground"
    data-template-face
  >
    <span class="relative block">
      <TemplateCover :id="template.id" :use-case="template.useCase" />
      <span
        v-if="template.useCase"
        class="absolute bottom-3 left-4 rounded-md bg-[#140e18] px-2 py-1 text-xs font-medium leading-none text-[#f6f1f5]"
        data-template-use-case
      >
        {{ $t(`use_case.${template.useCase}`) }}
      </span>
    </span>
    <span class="flex flex-col gap-1.5 p-4">
      <span class="line-clamp-2 text-sm font-semibold leading-snug wrap-anywhere">{{ template.name }}</span>
      <span
        v-if="template.description"
        class="line-clamp-3 text-[13px] leading-relaxed text-muted-foreground wrap-anywhere"
      >{{ template.description }}</span>
    </span>
  </span>
</template>
