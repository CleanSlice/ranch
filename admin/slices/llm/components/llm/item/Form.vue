<script setup lang="ts">
import type { ILlmCredentialInput } from '#llm/stores/llm';
import {
  PROVIDERS,
  getProvider,
  getModel,
  isKnownProvider,
} from '#llm/data/providers';

const props = defineProps<{
  initialValues?: ILlmCredentialInput;
  submitLabel?: string;
  submitting?: boolean;
  /** Shown to look at, not to change: no Save (CLEAN-271). The caller disables the fields. */
  readOnly?: boolean;
  /**
   * Editing a stored credential: whether it holds a key. The key is
   * write-only (CLEAN-275), so the field starts empty either way; left empty
   * it keeps the stored key, typed into it replaces it. Undefined: creating.
   */
  apiKeySet?: boolean;
  /**
   * Embedded in another page's step (first-run setup, RANCH-31): no card
   * heading of its own and no Cancel, the host has both.
   */
  compact?: boolean;
}>();

const editing = computed(() => props.apiKeySet !== undefined);

const emit = defineEmits<{
  submit: [values: ILlmCredentialInput];
  cancel: [];
}>();

const initialProvider = props.initialValues?.provider ?? 'claude';
const initialModel = props.initialValues?.model ?? '';
const initialFallback = props.initialValues?.fallbackModel ?? '';

const form = reactive({
  provider: initialProvider,
  model: initialModel,
  fallbackModel: initialFallback,
  label: props.initialValues?.label ?? '',
  // Never prefilled: the API does not return a stored key (CLEAN-275).
  apiKey: '',
  status: props.initialValues?.status ?? 'active',
  supportsChat: props.initialValues?.supportsChat ?? true,
  supportsEmbedding: props.initialValues?.supportsEmbedding ?? false,
});

const errors = reactive<
  Partial<Record<'provider' | 'model' | 'apiKey' | 'capabilities', string>>
>({});

// A complaint about a field goes away once the field is filled in, not only
// at the next press of the button.
watch(
  () => form.model,
  (value) => {
    if (value.trim()) errors.model = undefined;
  },
);
watch(
  () => form.apiKey,
  (value) => {
    if (value.trim()) errors.apiKey = undefined;
  },
);

const providerHasCustom = computed(() => !isKnownProvider(form.provider));

const modelOptions = computed(() => {
  const provider = getProvider(form.provider);
  if (provider === null) return [];
  return provider.models.map((m) => ({
    id: m.id,
    label: m.label,
  }));
});


function onProviderChange(): void {
  form.model = '';
  form.fallbackModel = '';
}

function onModelChange(): void {
  const def = getModel(form.provider, form.model);
  if (def === null) return;
  form.supportsChat = def.capabilities.chat;
  form.supportsEmbedding = def.capabilities.embedding;
}

function validate(): boolean {
  errors.provider = form.provider.trim() ? undefined : 'Provider is required';
  errors.model = form.model.trim() ? undefined : 'Model is required';
  // A stored key is kept when the field is left empty.
  errors.apiKey =
    form.apiKey.trim() || props.apiKeySet === true
      ? undefined
      : 'API key is required';
  errors.capabilities =
    !form.supportsChat && !form.supportsEmbedding
      ? 'Pick at least one capability'
      : undefined;
  return (
    !errors.provider && !errors.model && !errors.apiKey && !errors.capabilities
  );
}

function onSubmit(): void {
  // In first-run setup the model is for agents to talk with, the Rancher
  // first of all: it is a chat model and it is switched on, whatever the
  // model list knows about it. The person is not asked.
  if (props.compact) {
    form.supportsChat = true;
    form.status = 'active';
  }
  if (!validate()) return;
  emit('submit', {
    provider: form.provider.trim(),
    model: form.model.trim(),
    fallbackModel: form.fallbackModel.trim() || undefined,
    apiKey: form.apiKey.trim(),
    label: form.label.trim() || undefined,
    status: form.status,
    supportsChat: form.supportsChat,
    supportsEmbedding: form.supportsEmbedding,
  });
}
</script>

<template>
  <form class="flex flex-col gap-6" autocomplete="off" @submit.prevent="onSubmit">
    <Card :class="compact ? 'border-0 py-0 shadow-none' : undefined">
      <CardHeader v-if="!compact">
        <CardTitle>Credential</CardTitle>
        <CardDescription>
          The API key is write-only: once saved it is never shown again,
          to anybody. When assigned to an agent, these values
          are injected as <code>LLM_PROVIDER</code>, <code>LLM_MODEL</code>,
          <code>LLM_FALLBACK_MODEL</code>, <code>LLM_API_KEY</code> on the pod.
          Mark which task this credential is for: chat (LLM completions) or
          embedding (vector search). Knowledge service picks credentials by
          these flags.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-4" :class="compact ? 'px-0' : undefined">
        <div class="grid gap-4 sm:grid-cols-2">
          <div class="grid content-start gap-2">
            <Label for="provider">Provider</Label>
            <select
              id="provider"
              v-model="form.provider"
              class="h-9 rounded-md border bg-background px-3 text-sm"
              :aria-invalid="!!errors.provider"
              @change="onProviderChange"
            >
              <option v-for="p in PROVIDERS" :key="p.id" :value="p.id">
                {{ p.label }}
              </option>
              <option v-if="providerHasCustom" :value="form.provider">
                {{ form.provider }} (custom)
              </option>
            </select>
            <p v-if="errors.provider" class="text-xs text-destructive">
              {{ errors.provider }}
            </p>
          </div>
          <div class="grid content-start gap-2">
            <Label for="model">Model</Label>
            <input
              id="model"
              list="model-list"
              v-model="form.model"
              class="h-9 rounded-md border bg-background px-3 text-sm"
              :aria-invalid="!!errors.model"
              placeholder="Pick a model or type custom"
              @change="onModelChange"
            />
            <datalist id="model-list">
              <option v-for="m in modelOptions" :key="m.id" :value="m.id">
                {{ m.label }}
              </option>
            </datalist>
            <p v-if="errors.model" class="text-xs text-destructive">
              {{ errors.model }}
            </p>
          </div>
        </div>

        <!-- Embedded in first-run setup (`compact`) the form asks for what a
             first model needs and nothing else: a provider, a model, a key.
             A fallback, a label, what the model is used for and whether it
             is switched on are for somebody managing several models, on the
             LLMs page. -->
        <div v-if="!compact" class="grid gap-4 sm:grid-cols-2">
          <div class="grid gap-2">
            <Label for="fallbackModel">Fallback model (optional)</Label>
            <input
              id="fallbackModel"
              list="fallback-model-list"
              v-model="form.fallbackModel"
              class="h-9 rounded-md border bg-background px-3 text-sm"
              placeholder="Pick a fallback or type custom"
            />
            <datalist id="fallback-model-list">
              <option v-for="m in modelOptions" :key="m.id" :value="m.id">
                {{ m.label }}
              </option>
            </datalist>
          </div>
          <div class="grid gap-2">
            <Label for="label">Label (optional)</Label>
            <Input
              id="label"
              v-model="form.label"
              name="credential-label"
              autocomplete="off"
              placeholder="primary"
            />
          </div>
        </div>

        <div v-if="!compact" class="grid gap-2">
          <Label>Capabilities</Label>
          <label class="flex items-center gap-2 text-sm" for="cap-chat">
            <Checkbox
              id="cap-chat"
              :model-value="form.supportsChat"
              @update:model-value="
                (v: boolean | 'indeterminate') => (form.supportsChat = v === true)
              "
            />
            Use for chat (agent invocations)
          </label>
          <label class="flex items-center gap-2 text-sm" for="cap-embedding">
            <Checkbox
              id="cap-embedding"
              :model-value="form.supportsEmbedding"
              @update:model-value="
                (v: boolean | 'indeterminate') =>
                  (form.supportsEmbedding = v === true)
              "
            />
            Use for embedding (Knowledge / RAG)
          </label>
          <p v-if="errors.capabilities" class="text-xs text-destructive">
            {{ errors.capabilities }}
          </p>
          <p class="text-xs text-muted-foreground">
            Picking a model from the dropdown auto-fills these flags from the
            model's known capabilities. Override here if needed.
          </p>
        </div>

        <div v-if="!compact" class="grid gap-2">
          <Label for="status">Status</Label>
          <select
            id="status"
            v-model="form.status"
            class="h-9 rounded-md border bg-background px-3 text-sm max-w-xs"
          >
            <option value="active">active</option>
            <option value="disabled">disabled</option>
          </select>
        </div>

        <div class="grid gap-2">
          <div class="flex items-center justify-between gap-2">
            <Label for="apiKey">API key</Label>
            <SecretState v-if="editing" :set="apiKeySet === true" />
          </div>
          <Input
            id="apiKey"
            v-model="form.apiKey"
            type="password"
            name="credential-api-key"
            autocomplete="new-password"
            data-secret-field="apiKey"
            :placeholder="
              !editing
                ? 'sk-ant-… / sk-…'
                : apiKeySet
                  ? 'Set · replace'
                  : 'Not set'
            "
            :aria-invalid="!!errors.apiKey"
          />
          <p v-if="editing && apiKeySet" class="text-xs text-muted-foreground">
            Leave empty to keep the stored key; a new one replaces it.
          </p>
          <p v-if="errors.apiKey" class="text-xs text-destructive">
            {{ errors.apiKey }}
          </p>
        </div>
      </CardContent>
    </Card>

    <div v-if="!readOnly" class="flex items-center gap-3">
      <Button type="submit" :disabled="submitting">
        {{ submitting ? 'Saving…' : (submitLabel ?? 'Create credential') }}
      </Button>
      <Button v-if="!compact" type="button" variant="ghost" @click="emit('cancel')">Cancel</Button>
    </div>
  </form>
</template>
