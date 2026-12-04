<script setup lang="ts">
import type { ICreateAgentData } from '#agent/stores/agent';
import { useAgentCreate } from '#agent/composables/useAgentCreate';

// The full form. What it loads, the model it starts on, the notices and the
// submit are shared with the first-agent form (RANCH-31): `useAgentCreate`.
const create = useAgentCreate('agent-create');
const {
  pending,
  templates,
  knowledges,
  llms,
  knowledgeServiceEnabled,
  defaultLlmId,
  notices,
  submitting,
  errorMessage,
} = create;
await create.ready;

// "Spawn agent" on a template page lands here with `?templateId=` (CLEAN-130):
// that template is preselected and its resource defaults fill the form, the
// same as picking it in the select would.
const route = useRoute();
const initialValues = computed<ICreateAgentData | undefined>(() => {
  const id = route.query.templateId;
  const preset = typeof id === 'string' ? templates.value?.find((t) => t.id === id) : undefined;
  if (!preset) return undefined;
  return {
    name: '',
    templateId: preset.id,
    resources: { ...preset.defaultResources },
  };
});

function onCancel() {
  navigateTo('/agents');
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <PageBreadcrumbs :items="[{ label: 'Agents', to: '/agents' }, { label: 'New agent' }]" />

    <div>
      <h1 class="text-2xl font-semibold">New agent</h1>
      <p class="text-sm text-muted-foreground">Spawn a new runtime instance.</p>
    </div>

    <div v-if="pending" class="text-sm text-muted-foreground">Loading…</div>

    <AgentItemForm
      v-else
      :templates="templates ?? []"
      :llms="llms"
      :knowledges="knowledges ?? []"
      :knowledge-service-enabled="knowledgeServiceEnabled"
      :initial-values="initialValues"
      :default-llm-id="defaultLlmId"
      :notices="notices"
      :error-message="errorMessage"
      :submitting="submitting"
      submit-label="Create agent"
      @submit="create.submit"
      @cancel="onCancel"
    />
  </div>
</template>
