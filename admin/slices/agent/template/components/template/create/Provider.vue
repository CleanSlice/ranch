<script setup lang="ts">
import type { ICreateTemplateData, TemplateAudienceTypes } from '#template/stores/template';
import TemplateAudienceChoice from '../AudienceChoice.vue';

const templateStore = useTemplateStore();
const knowledgeStore = useKnowledgeStore();
const llmStore = useLlmStore();
const submitting = ref(false);
// Private first (RANCH-61): sharing a template is a choice, not a default.
const audience = ref<TemplateAudienceTypes>('private');

// Not waited for (RANCH-40): the form is on screen at once and the list of
// knowledge bases fills in.
const { data: knowledges } = useAsyncData(
  'template-create-knowledges',
  () => knowledgeStore.fetchAll(),
  { lazy: true },
);
useAsyncData('template-create-knowledge-status', () => knowledgeStore.fetchStatus(), {
  lazy: true,
});
// The models the template can name (RANCH-64).
useAsyncData('template-create-llms', () => llmStore.fetchAll(), { lazy: true });

async function onSubmit(values: ICreateTemplateData): Promise<void> {
  submitting.value = true;
  const created = await templateStore.create({ ...values, audience: audience.value });
  submitting.value = false;
  await navigateTo(`/templates/${created.id}`);
}

function onCancel(): void {
  navigateTo('/templates');
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <PageBreadcrumbs :items="[{ label: 'Templates', to: '/templates' }, { label: 'New template' }]" />

    <div>
      <h1 class="text-2xl font-semibold">New template</h1>
      <p class="text-sm text-muted-foreground">Define a blueprint for spawning agents.</p>
    </div>

    <TemplateAudienceChoice v-model="audience" :disabled="submitting" />

    <TemplateItemForm
      :knowledges="knowledges ?? []"
      :llms="llmStore.items"
      :knowledge-service-enabled="knowledgeStore.enabled"
      :submitting="submitting"
      submit-label="Create template"
      @submit="onSubmit"
      @cancel="onCancel"
    />
  </div>
</template>
