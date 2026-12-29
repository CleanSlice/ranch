<script setup lang="ts">
import type { ITemplateCard } from '#template/domain/templateCard.types';
import { cpuCores, memoryGb } from '#common/utils/podResources';

/**
 * Everything a person reads before choosing a template (RANCH-117), in the
 * order they need it. The caller puts its button into the slot `action`. The
 * only place in choosing that shows the size. The template's own texts are
 * shown as written: plain text, line breaks kept, never markup.
 */
const props = defineProps<{ template: ITemplateCard }>();

const format = useFormat();

const inside = computed(() =>
  [
    { key: 'details.skills', count: props.template.skills },
    { key: 'details.tool_servers', count: props.template.mcpServers },
    { key: 'details.knowledge_bases', count: props.template.knowledgeBases },
  ].filter((part) => part.count > 0),
);

// "1 CPU · 2 GB", not the stored "1000m · 2Gi" (RANCH-15); a quantity this
// cannot read is shown as stored.
const cores = computed(() => cpuCores(props.template.cpu));
const gb = computed(() => memoryGb(props.template.memory));
const storedSize = computed(() =>
  [props.template.cpu, props.template.memory].filter(Boolean).join(' · '),
);
</script>

<template>
  <div class="flex flex-col gap-6 text-sm leading-relaxed wrap-anywhere" data-template-details>
    <div class="overflow-hidden rounded-2xl border">
      <TemplateCover :id="template.id" :use-case="template.useCase" />
    </div>

    <div class="flex flex-col items-start gap-2">
      <h3 class="text-xl font-semibold leading-tight tracking-tight">{{ template.name }}</h3>
      <p v-if="template.description" class="text-muted-foreground">{{ template.description }}</p>
      <span
        v-if="template.useCase"
        class="rounded-md bg-muted px-2 py-1 text-xs font-medium leading-none"
        data-template-use-case
      >
        {{ $t(`use_case.${template.useCase}`) }}
      </span>
    </div>

    <section v-if="template.longDescription" class="flex flex-col gap-1.5">
      <h4 class="font-semibold">{{ $t('details.what_it_does') }}</h4>
      <p class="whitespace-pre-line text-muted-foreground">{{ template.longDescription }}</p>
    </section>

    <section v-if="template.needs.length" class="flex flex-col gap-1.5">
      <h4 class="font-semibold">{{ $t('details.what_it_needs') }}</h4>
      <ul class="list-disc space-y-1 pl-4.5 text-muted-foreground">
        <li v-for="(need, i) in template.needs" :key="i">{{ need }}</li>
      </ul>
    </section>

    <slot name="action" />

    <section v-if="template.exampleQuestions.length" class="flex flex-col gap-1.5">
      <h4 class="font-semibold">{{ $t('details.example_questions') }}</h4>
      <ul class="list-disc space-y-1 pl-4.5 text-muted-foreground">
        <li v-for="(question, i) in template.exampleQuestions" :key="i">{{ question }}</li>
      </ul>
    </section>

    <section v-if="inside.length" class="flex flex-col gap-1.5">
      <h4 class="font-semibold">{{ $t('details.inside') }}</h4>
      <p class="text-muted-foreground" data-template-inside>
        <template v-for="(part, i) in inside" :key="part.key">
          <template v-if="i > 0"> · </template>{{ $t(part.key, { count: format.number(part.count) }, part.count) }}
        </template>
      </p>
    </section>

    <section v-if="storedSize" class="flex flex-col gap-1.5">
      <h4 class="font-semibold">{{ $t('details.size') }}</h4>
      <p class="text-muted-foreground" data-template-size>
        <template v-if="cores !== null && gb !== null">
          {{ $t('stage.resources', { cpu: format.number(cores), memory: format.number(gb) }) }}
        </template>
        <template v-else>{{ storedSize }}</template>
      </p>
    </section>
  </div>
</template>
