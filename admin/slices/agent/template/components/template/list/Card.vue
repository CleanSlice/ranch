<script setup lang="ts">
import type { ITemplateData } from '#template/domain';
import { agentsLabel, imageTag, TEMPLATE_USE_CASE_LABEL } from '#template/utils/templateFormat';
import { formatDate } from '#common/utils/format';
import TemplateListActions from './Actions.vue';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { templateMark } from '#template/utils/templateAudience';
import TemplateAudienceBadge from '../AudienceBadge.vue';

/**
 * One template in the cards view (CLEAN-130): the face people choose it by,
 * who sees it and whether anything runs on it. What it gives an agent is in
 * the table and on its own page (RANCH-117).
 */
const props = defineProps<{
  template: ITemplateData;
  running: number;
  managed: boolean;
}>();

defineEmits<{ restart: []; remove: [] }>();

const builtFrom = useBuiltFrom(() => props.template);
// Somebody else's template is theirs and the Owner's to change (RANCH-61).
const locked = computed(() => builtFrom.locked.value || !props.template.canManage);

const agents = computed(() => agentsLabel(props.running));
const tag = computed(() => imageTag(props.template.image));

// Whose it is (RANCH-61): the agents' mark, none for the Owner's own.
const auth = useAuthStore();
const mark = computed(() => templateMark(props.template, auth.user?.role));
</script>

<template>
  <NuxtLink
    :to="`/templates/${template.id}`"
    class="flex flex-col overflow-hidden rounded-[14px] border bg-card text-card-foreground shadow-xs transition-[box-shadow,border-color,transform] duration-150 hover:-translate-y-px hover:border-foreground/20 hover:shadow-[0_8px_24px_-8px_rgba(0,0,0,.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
  >
    <div class="relative">
      <TemplateCover :id="template.id" :use-case="template.useCase" />
      <div class="absolute bottom-3 left-4 flex items-center gap-2">
        <!-- Shift 0: the mark stands inside the cover's corner, in a place of its own beside the use case. -->
        <span v-if="mark" class="relative h-[17px] w-5" style="--owner-mark-shift: 0px">
          <AgentOwnerMark :mark="mark" />
        </span>
        <span
          v-if="template.useCase"
          class="rounded-md bg-[#140e18] px-2 py-1 text-xs font-medium leading-none text-[#f6f1f5]"
          data-template-use-case
        >
          {{ TEMPLATE_USE_CASE_LABEL[template.useCase] }}
        </span>
      </div>
    </div>

    <!-- 172 px with the two lines and the footer: the loading cards and the "New template" tile in the list are that high too. -->
    <div class="flex flex-1 flex-col p-4">
      <div class="flex h-7 items-center gap-1.5">
        <span class="truncate text-[14.5px] font-semibold tracking-tight">{{ template.name }}</span>
        <Badge v-if="managed" variant="outline" class="shrink-0 border-violet-200 bg-violet-50 px-1.5 text-[10.5px] text-violet-700 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-300">
          Managed
        </Badge>
        <TemplateListActions
          :template-id="template.id"
          :locked="locked"
          class="-mr-1.5 ml-auto"
          @restart="$emit('restart')"
          @remove="$emit('remove')"
        />
      </div>
      <div class="mt-0.5 flex h-5 items-center justify-between gap-2">
        <span class="truncate text-xs text-muted-foreground">Created {{ formatDate(template.createdAt) }}</span>
        <TemplateAudienceBadge :audience="template.audience" />
      </div>
      <p v-if="template.description" class="mt-2.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground wrap-anywhere">
        {{ template.description }}
      </p>
    </div>

    <div class="flex h-10 items-center gap-2 border-t px-4 text-[12.5px] text-muted-foreground">
      <span
        class="size-[7px] shrink-0 rounded-full"
        :class="running ? 'bg-emerald-500' : 'bg-muted-foreground/30'"
      />
      <span class="shrink-0">{{ agents }}</span>
      <code class="ml-auto truncate font-mono text-[11px]" :title="template.image">{{ tag }}</code>
    </div>
  </NuxtLink>
</template>
