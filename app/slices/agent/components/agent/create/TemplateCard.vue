<script setup lang="ts">
import type { IAgentOfferTemplate } from '#agent/domain';
import { cpuCores, memoryGb } from '#common/utils/podResources';

/**
 * One offered template (RANCH-64): a button that works like a radio, so the
 * pick is `aria-pressed` and the keyboard reaches it like any button. The
 * name and the description are the operator's words, shown as received; a
 * template with no description shows its name and what it brings.
 */
const props = defineProps<{
  template: IAgentOfferTemplate;
  picked: boolean;
}>();

defineEmits<{ pick: [] }>();

const format = useFormat();

// "1 CPU · 2 GB", not the stored "1000m · 2Gi" (RANCH-15); a quantity this
// cannot read is shown as stored.
const cores = computed(() => cpuCores(props.template.cpu));
const gb = computed(() => memoryGb(props.template.memory));
</script>

<template>
  <button
    type="button"
    class="agent-create-card group relative flex h-full w-full flex-col gap-2 rounded-2xl border bg-card p-4 pr-10 text-left transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    :class="picked && 'agent-create-card--picked border-primary/70'"
    :aria-pressed="picked"
    :data-template-id="template.id"
    @click="$emit('pick')"
  >
    <!-- The check dot: an empty ring, filled when this card is the pick. -->
    <span
      class="absolute right-4 top-4 flex h-4 w-4 items-center justify-center rounded-full border transition"
      :class="picked ? 'border-primary bg-primary' : 'border-muted-foreground/40'"
      aria-hidden="true"
    >
      <span v-if="picked" class="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
    </span>

    <span class="text-sm font-semibold leading-snug">{{ template.name }}</span>
    <span
      v-if="template.description"
      class="line-clamp-3 text-[13px] leading-relaxed text-muted-foreground"
    >
      {{ template.description }}
    </span>

    <span class="mt-auto flex flex-col gap-1 pt-1 font-mono text-[11px] text-muted-foreground">
      <span data-template-resources>
        <template v-if="cores !== null && gb !== null">
          {{ $t('stage.resources', { cpu: format.number(cores), memory: format.number(gb) }) }}
        </template>
        <template v-else>{{ template.cpu }} · {{ template.memory }}</template>
      </span>
      <span>
        {{ $t('create.skills', { count: format.number(template.skills) }, template.skills) }}
        ·
        {{ $t('create.tool_servers', { count: format.number(template.mcpServers) }, template.mcpServers) }}
        ·
        {{
          $t(
            'create.knowledge_bases',
            { count: format.number(template.knowledgeBases) },
            template.knowledgeBases,
          )
        }}
      </span>
    </span>
  </button>
</template>

<style scoped>
.agent-create-card--picked {
  box-shadow:
    0 0 0 3px rgba(245, 161, 107, 0.18),
    0 10px 28px rgba(0, 0, 0, 0.25);
}
</style>
