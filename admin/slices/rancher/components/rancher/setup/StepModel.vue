<script setup lang="ts">
import type { ILlmCredentialInput } from '#llm/stores/llm';

// Step 1 of first-run setup (RANCH-31): connect a model, here. The step used
// to be a button to LLMs › New credential, which saved and stayed in LLMs.
// The form is the same one that page uses; a model that is already connected
// is reopened with its values, and its key stays write-only.
const props = defineProps<{
  /** The step is done and was reopened to change what is connected. */
  done: boolean;
}>();

const emit = defineEmits<{ saved: [] }>();

const { t } = useI18n();
const rancherStore = useRancherStore();
const llmStore = useLlmStore();

if (import.meta.client && props.done) {
  onMounted(() => void llmStore.fetchAll());
}

// What "Change" edits: the model the Rancher uses or would get, which is the
// one the done line names.
const current = computed(() => {
  if (!props.done) return null;
  const id = rancherStore.status?.rancherLlm?.id;
  return (
    llmStore.items.find((c) => c.id === id) ??
    llmStore.items.find((c) => c.status === 'active') ??
    null
  );
});

const initialValues = computed<ILlmCredentialInput>(() =>
  current.value
    ? {
        provider: current.value.provider,
        model: current.value.model,
        fallbackModel: current.value.fallbackModel ?? undefined,
        label: current.value.label ?? undefined,
        apiKey: '',
        status: current.value.status,
        supportsChat: current.value.supportsChat,
        supportsEmbedding: current.value.supportsEmbedding,
      }
    : {
        provider: 'claude',
        model: '',
        apiKey: '',
        supportsChat: true,
        supportsEmbedding: false,
      },
);

const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function onSubmit(values: ILlmCredentialInput) {
  if (submitting.value) return;
  submitting.value = true;
  errorMessage.value = null;
  try {
    if (current.value) {
      // An empty key keeps the stored one.
      const { apiKey, ...rest } = values;
      await llmStore.update(current.value.id, apiKey ? values : rest);
    } else {
      const created = await llmStore.create(values);
      if (!created) throw new Error('The model was not saved');
    }
    // Done only when the server says so: the step folds on its answer.
    await rancherStore.fetchStatus();
    emit('saved');
  } catch (err: unknown) {
    const e = err as { response?: { data?: { message?: string } }; message?: string };
    errorMessage.value = e?.response?.data?.message ?? e?.message ?? 'The model was not saved';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p v-if="errorMessage" class="text-sm text-destructive" data-step-error>
      {{ errorMessage }}
    </p>
    <LlmItemForm
      :key="current?.id ?? 'new'"
      compact
      :initial-values="initialValues"
      :api-key-set="current ? current.apiKeySet : undefined"
      :submitting="submitting"
      :submit-label="current ? t('rancher.setup.model.save') : t('rancher.setup.model.submit')"
      @submit="onSubmit"
    />
  </div>
</template>
