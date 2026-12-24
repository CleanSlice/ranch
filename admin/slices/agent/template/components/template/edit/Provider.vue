<script setup lang="ts">
import type { ICreateTemplateData } from '#template/stores/template';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';

const props = defineProps<{ id: string }>();

const templateStore = useTemplateStore();
const knowledgeStore = useKnowledgeStore();
const llmStore = useLlmStore();
const submitting = ref(false);

// The record is read from the store (docs/state.md); none of the requests is
// waited for (RANCH-40). The form below is mounted once the template is
// there, and takes its values then.
const template = computed(() => templateStore.byId(props.id));
const { status, refresh: reload } = useAsyncData(
  `admin-template-${props.id}-edit`,
  () => templateStore.fetchById(props.id),
  { lazy: true },
);
const { data: knowledges } = useAsyncData(
  `template-edit-knowledges-${props.id}`,
  () => knowledgeStore.fetchAll(),
  { lazy: true },
);
useAsyncData(`template-edit-knowledge-status-${props.id}`, () => knowledgeStore.fetchStatus(), {
  lazy: true,
});
// The models the template can name (RANCH-64).
useAsyncData(`template-edit-llms-${props.id}`, () => llmStore.fetchAll(), { lazy: true });
// Shown only once this request has answered: a template left in the store by
// the list is not what an edit should start from.
const part = computed(() =>
  partState({
    status: status.value,
    hasContent: status.value === 'success' && !!template.value,
  }),
);

// Reached by its address by somebody who is not the Owner, the template the
// Ranch assistant is built from is shown, not edited (CLEAN-271).
const { locked, note } = useBuiltFrom(template);

async function onSubmit(values: ICreateTemplateData): Promise<void> {
  submitting.value = true;
  await templateStore.update(props.id, values);
  submitting.value = false;
  await navigateTo(`/templates/${props.id}`);
}

function onCancel(): void {
  navigateTo(`/templates/${props.id}`);
}
</script>

<template>
  <div class="flex flex-col gap-6" :data-load-state="part.state">
    <PageBreadcrumbs :items="[{ label: 'Templates', to: '/templates' }, { label: template?.name ?? '…', to: `/templates/${id}` }, { label: 'Edit' }]" />

    <LoadingForm v-if="part.state === 'loading'" :fields="5" />

    <LoadingFailed v-else-if="part.state === 'failed'" what="This template" @retry="reload()" />

    <template v-else-if="part.state === 'shown' && template">
      <div>
        <h1 class="text-2xl font-semibold">{{ locked ? 'Template' : 'Edit template' }}</h1>
        <p class="text-sm text-muted-foreground">{{ template.name }}</p>
      </div>

      <AccessNote v-if="locked" data-built-from>{{ note }}</AccessNote>

      <fieldset :disabled="locked" class="contents">
      <TemplateItemForm
        :read-only="locked"
        :knowledges="knowledges ?? []"
        :llms="llmStore.items"
        :knowledge-service-enabled="knowledgeStore.enabled"
        :initial-values="{
          name: template.name,
          description: template.description,
          image: template.image,
          defaultConfig: template.defaultConfig,
          defaultResources: template.defaultResources,
          defaultKnowledgeIds: template.defaultKnowledgeIds,
          exampleQuestions: template.exampleQuestions,
          llmCredentialId: template.llmCredentialId,
        }"
        :submitting="submitting"
        submit-label="Save changes"
        @submit="onSubmit"
        @cancel="onCancel"
      />
      </fieldset>
    </template>

    <div v-else class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground">
      Template not found.
    </div>
  </div>
</template>
