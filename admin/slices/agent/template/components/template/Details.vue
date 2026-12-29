<script setup lang="ts">
import type { ITemplateData } from '#template/domain';
import {
  cpuLabel,
  insideLabels,
  memoryLabel,
  TEMPLATE_USE_CASE_LABEL,
} from '#template/utils/templateFormat';

/**
 * Everything a person reads before choosing a template (RANCH-117), in the
 * order they need it. The caller puts its button into the slot `action`. The
 * only place in choosing that shows the size.
 */
const props = defineProps<{ template: ITemplateData }>();

const inside = computed(() =>
  insideLabels({
    skills: props.template.skillIds.length,
    mcpServers: props.template.mcpServerIds.length,
    knowledgeBases: props.template.defaultKnowledgeIds.length,
  }),
);
const size = computed(() => {
  const { cpu, memory } = props.template.defaultResources;
  return [cpu && cpuLabel(cpu), memory && memoryLabel(memory)].filter(Boolean).join(' · ');
});
</script>

<template>
  <div class="flex flex-col gap-6 text-sm leading-relaxed wrap-anywhere" data-template-details>
    <div class="overflow-hidden rounded-[14px] border">
      <TemplateCover :id="template.id" :use-case="template.useCase" />
    </div>

    <div class="flex flex-col items-start gap-2">
      <h2 class="text-xl font-semibold leading-tight tracking-tight">{{ template.name }}</h2>
      <p v-if="template.description" class="text-muted-foreground">{{ template.description }}</p>
      <Badge v-if="template.useCase" variant="secondary" data-template-use-case>
        {{ TEMPLATE_USE_CASE_LABEL[template.useCase] }}
      </Badge>
    </div>

    <section v-if="template.longDescription" class="flex flex-col gap-1.5">
      <h3 class="font-semibold">What it does</h3>
      <p class="whitespace-pre-line text-muted-foreground">{{ template.longDescription }}</p>
    </section>

    <section v-if="template.needs.length" class="flex flex-col gap-1.5">
      <h3 class="font-semibold">What it needs</h3>
      <ul class="list-disc space-y-1 pl-4.5 text-muted-foreground">
        <li v-for="(need, i) in template.needs" :key="i">{{ need }}</li>
      </ul>
    </section>

    <slot name="action" />

    <section v-if="template.exampleQuestions.length" class="flex flex-col gap-1.5">
      <h3 class="font-semibold">Example questions</h3>
      <ul class="list-disc space-y-1 pl-4.5 text-muted-foreground">
        <li v-for="(question, i) in template.exampleQuestions" :key="i">{{ question }}</li>
      </ul>
    </section>

    <section v-if="inside.length" class="flex flex-col gap-1.5">
      <h3 class="font-semibold">What is inside</h3>
      <p class="text-muted-foreground">{{ inside.join(' · ') }}</p>
    </section>

    <section v-if="size" class="flex flex-col gap-1.5">
      <h3 class="font-semibold">Size</h3>
      <p class="text-muted-foreground" data-template-size>{{ size }}</p>
    </section>
  </div>
</template>
