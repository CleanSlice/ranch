<script setup lang="ts">
import { cpuCores, memoryGb } from '#common/utils/podResources';

/**
 * What the new agent is made of (RANCH-64): template, resources, access.
 * Shared by the New agent page and the first launch screen, so the two say
 * it the same way. The template's name is the operator's, shown as received.
 */
const props = defineProps<{
  /** Null while no template is picked. */
  templateName: string | null;
  /** For the hint over the name. */
  templateId?: string;
  resources: { cpu: string; memory: string } | null;
  isPublic?: boolean;
}>();

const format = useFormat();
const cores = computed(() => cpuCores(props.resources?.cpu));
const gb = computed(() => memoryGb(props.resources?.memory));
</script>

<template>
  <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]" data-create-summary>
    <dt class="text-muted-foreground">{{ $t('create.summary_template') }}</dt>
    <dd
      class="m-0 truncate text-right font-medium"
      :class="!templateName && 'text-muted-foreground'"
      :title="templateId"
    >
      {{ templateName ?? $t('create.summary_none') }}
    </dd>

    <dt class="text-muted-foreground">{{ $t('create.summary_resources') }}</dt>
    <dd class="m-0 text-right font-mono text-[12px]">
      <template v-if="!resources">—</template>
      <template v-else-if="cores !== null && gb !== null">
        {{ $t('stage.resources', { cpu: format.number(cores), memory: format.number(gb) }) }}
      </template>
      <template v-else>{{ resources.cpu }} · {{ resources.memory }}</template>
    </dd>

    <dt class="text-muted-foreground">{{ $t('create.summary_access') }}</dt>
    <dd class="m-0 flex items-center justify-end gap-1.5 text-right font-medium">
      <Icon :name="isPublic ? 'globe' : 'lock'" :size="12" class="text-muted-foreground" />
      {{ $t(isPublic ? 'sheet.access_public' : 'sheet.access_private') }}
    </dd>
  </dl>
</template>
