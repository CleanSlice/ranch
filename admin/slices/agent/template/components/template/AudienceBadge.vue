<script setup lang="ts">
import { IconLock, IconUsers, IconUsersGroup } from '@tabler/icons-vue';
import type { TemplateAudienceTypes } from '#template/domain';
import { TEMPLATE_AUDIENCE_LABEL } from '#template/utils/templateAudience';

/**
 * Who sees a template (RANCH-61), as a small badge on its card, row and
 * page. The three differ by icon and words, not by colour alone.
 */
defineProps<{ audience: TemplateAudienceTypes }>();
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[10.5px] font-medium"
    :class="{
      'border-border bg-muted text-muted-foreground': audience === 'private',
      'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300': audience === 'admins',
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300': audience === 'users',
    }"
    :data-template-audience="audience"
  >
    <IconLock v-if="audience === 'private'" class="size-3" aria-hidden="true" />
    <IconUsersGroup v-else-if="audience === 'admins'" class="size-3" aria-hidden="true" />
    <IconUsers v-else class="size-3" aria-hidden="true" />
    {{ TEMPLATE_AUDIENCE_LABEL[audience] }}
  </span>
</template>
