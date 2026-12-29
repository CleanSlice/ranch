<script setup lang="ts">
import type { ICreateTemplateData } from '#template/stores/template';
import type { IKnowledge } from '#reins/stores/knowledge';
import type { ILlmCredentialData } from '#llm/stores/llm';
import { cpuProblem, memoryProblem } from '#agent/utils/agentResourceFloor';
import { focusFirstInvalid } from '#common/utils/focusInvalid';
import { TEMPLATE_USE_CASES, type TemplateUseCase } from '#template/utils/templateCover';
import { linesProblem, linesText, textLines } from '#template/utils/templateForm';
import { TEMPLATE_USE_CASE_LABEL } from '#template/utils/templateFormat';

const props = defineProps<{
  /** Draws the template's own cover in the preview; none while it is being created. */
  templateId?: string;
  knowledges: IKnowledge[];
  /** The LLM credentials a template's model is picked from (RANCH-64). */
  llms: ILlmCredentialData[];
  knowledgeServiceEnabled: boolean;
  initialValues?: ICreateTemplateData;
  submitLabel?: string;
  submitting?: boolean;
  /** Shown to look at, not to change: no Save (CLEAN-271). The caller disables the fields. */
  readOnly?: boolean;
}>();

const emit = defineEmits<{
  submit: [values: ICreateTemplateData];
  cancel: [];
}>();

// Reka UI disallows empty-string <SelectItem value="">, so "None" uses a
// sentinel that is mapped to null on submit.
const LLM_NONE = '__none__';
const USE_CASE_NONE = '__none__';

const form = reactive<{
  name: string;
  description: string;
  useCase: TemplateUseCase | typeof USE_CASE_NONE;
  longDescription: string;
  /** One per line. */
  needs: string;
  image: string;
  defaultResources: { cpu: string; memory: string };
  defaultKnowledgeIds: string[];
  /** One per line. */
  exampleQuestions: string;
  llmCredentialId: string;
}>({
  name: props.initialValues?.name ?? '',
  description: props.initialValues?.description ?? '',
  useCase: props.initialValues?.useCase ?? USE_CASE_NONE,
  longDescription: props.initialValues?.longDescription ?? '',
  needs: linesText(props.initialValues?.needs ?? []),
  image: props.initialValues?.image ?? 'ghcr.io/cleanslice/runtime:latest',
  defaultResources: {
    cpu: props.initialValues?.defaultResources?.cpu ?? '2000m',
    memory: props.initialValues?.defaultResources?.memory ?? '2Gi',
  },
  defaultKnowledgeIds: [...(props.initialValues?.defaultKnowledgeIds ?? [])],
  exampleQuestions: linesText(props.initialValues?.exampleQuestions ?? []),
  llmCredentialId: props.initialValues?.llmCredentialId ?? LLM_NONE,
});

// The same limits the API checks (RANCH-108, RANCH-117).
const QUESTIONS_MAX = 4;
const NEEDS_MAX = 6;
const LONG_DESCRIPTION_MAX = 2000;
const questions = computed(() => textLines(form.exampleQuestions));
const needs = computed(() => textLines(form.needs));

// The card a person will choose from, as it would be saved now.
const card = computed(() => ({
  id: props.templateId ?? null,
  name: form.name.trim() || 'Template name',
  description: form.description.trim(),
  useCase: form.useCase === USE_CASE_NONE ? null : form.useCase,
}));

// The models an agent can run on: active ones that chat. The one the
// template already names stays listed whatever its state, so an edit shows
// it rather than an empty select.
const modelOptions = computed(() =>
  props.llms.filter(
    (l) =>
      l.supportsChat &&
      (l.status === 'active' || l.id === props.initialValues?.llmCredentialId),
  ),
);

function modelLabel(l: ILlmCredentialData): string {
  const name = `${l.provider} · ${l.model}${l.label ? ` (${l.label})` : ''}`;
  return l.status === 'active' ? name : `${name} — ${l.status}`;
}

const errors = reactive<Partial<Record<'name' | 'needs' | 'image' | 'cpu' | 'memory' | 'questions', string>>>({});

function validate(): boolean {
  errors.name = form.name.trim() ? undefined : 'Name is required';
  errors.image = form.image.trim() ? undefined : 'Image is required';
  // Below the pod's request an agent from it would never start (RANCH-67).
  errors.cpu = cpuProblem(form.defaultResources.cpu) ?? undefined;
  errors.memory = memoryProblem(form.defaultResources.memory) ?? undefined;
  errors.questions = linesProblem(questions.value, QUESTIONS_MAX, 'question');
  errors.needs = linesProblem(needs.value, NEEDS_MAX, 'need');
  return !Object.values(errors).some(Boolean);
}

function toggleKnowledge(id: string, checked: boolean | 'indeterminate'): void {
  if (checked === true) {
    if (!form.defaultKnowledgeIds.includes(id)) {
      form.defaultKnowledgeIds.push(id);
    }
  } else {
    form.defaultKnowledgeIds = form.defaultKnowledgeIds.filter(
      (x) => x !== id,
    );
  }
}

function onSubmit(event: Event): void {
  if (!validate()) return void focusFirstInvalid(event);
  emit('submit', {
    name: form.name.trim(),
    description: form.description.trim(),
    useCase: card.value.useCase,
    longDescription: form.longDescription.trim(),
    needs: needs.value,
    image: form.image.trim(),
    defaultResources: {
      cpu: form.defaultResources.cpu.trim() || '2000m',
      memory: form.defaultResources.memory.trim() || '2Gi',
    },
    defaultKnowledgeIds: [...form.defaultKnowledgeIds],
    exampleQuestions: questions.value,
    llmCredentialId:
      form.llmCredentialId && form.llmCredentialId !== LLM_NONE
        ? form.llmCredentialId
        : null,
  });
}
</script>

<template>
  <form class="flex flex-col gap-6" @submit.prevent="onSubmit">
    <Card>
      <CardHeader>
        <CardTitle>Template details</CardTitle>
        <CardDescription>Name and describe the blueprint.</CardDescription>
      </CardHeader>
      <CardContent class="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,36rem)_18rem]">
        <div class="grid gap-4">
          <div class="grid gap-2">
            <Label for="name">Name</Label>
            <Input id="name" v-model="form.name" placeholder="researcher" :aria-invalid="!!errors.name" />
            <p v-if="errors.name" class="text-xs text-destructive">{{ errors.name }}</p>
          </div>
          <div class="grid gap-2">
            <Label for="description">Description</Label>
            <Input id="description" v-model="form.description" placeholder="Short summary" />
          </div>
          <div class="grid gap-2">
            <Label for="use-case">Use case</Label>
            <Select v-model="form.useCase">
              <SelectTrigger id="use-case" class="w-full" data-template-use-case-select>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem :value="USE_CASE_NONE">Not set</SelectItem>
                <SelectItem v-for="useCase in TEMPLATE_USE_CASES" :key="useCase" :value="useCase">
                  {{ TEMPLATE_USE_CASE_LABEL[useCase] }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="grid gap-2">
            <Label for="long-description">Longer description</Label>
            <Textarea
              id="long-description"
              v-model="form.longDescription"
              :rows="5"
              :maxlength="LONG_DESCRIPTION_MAX"
              placeholder="What an agent from this template does, and how it works"
              aria-describedby="long-description-hint"
            />
            <p id="long-description-hint" class="text-xs text-muted-foreground">
              Plain text, up to {{ LONG_DESCRIPTION_MAX }} characters.
            </p>
          </div>
          <div class="grid gap-2">
            <Label for="needs">What it needs</Label>
            <Textarea
              id="needs"
              v-model="form.needs"
              :rows="3"
              placeholder="A knowledge base with your documents"
              aria-describedby="needs-hint"
              :aria-invalid="!!errors.needs"
            />
            <p v-if="errors.needs" class="text-xs text-destructive" data-field-error="needs">{{ errors.needs }}</p>
            <p id="needs-hint" class="text-xs text-muted-foreground">
              What to prepare before an agent is useful. One per line, up to {{ NEEDS_MAX }}.
            </p>
          </div>
          <p class="text-xs text-muted-foreground" data-template-texts-hint>
            People choosing a template read these texts.
          </p>
        </div>
        <div class="grid w-full max-w-sm gap-2" data-template-preview>
          <p class="text-sm font-medium leading-none">Preview</p>
          <TemplateCard :template="card" />
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Example questions</CardTitle>
        <CardDescription>
          Shown as buttons in an empty chat with an agent from this template, on share pages too.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-2">
        <Label for="example-questions">Questions</Label>
        <Textarea
          id="example-questions"
          v-model="form.exampleQuestions"
          :rows="4"
          placeholder="Where is my order?"
          aria-describedby="example-questions-hint"
          :aria-invalid="!!errors.questions"
        />
        <p v-if="errors.questions" class="text-xs text-destructive" data-field-error="questions">{{ errors.questions }}</p>
        <p id="example-questions-hint" class="text-xs text-muted-foreground">
          One per line, up to {{ QUESTIONS_MAX }}. A click puts the question into the message box; the person sends it.
        </p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Runtime</CardTitle>
        <CardDescription>Container image and default resources.</CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl grid-cols-1 gap-4">
        <div class="grid gap-2">
          <Label for="image">Image</Label>
          <Input id="image" v-model="form.image" placeholder="ghcr.io/org/agent:tag" :aria-invalid="!!errors.image" />
          <p v-if="errors.image" class="text-xs text-destructive">{{ errors.image }}</p>
        </div>
        <div class="grid items-start gap-4 sm:grid-cols-2">
          <div class="grid gap-2">
            <Label for="cpu">Default CPU</Label>
            <Input id="cpu" v-model="form.defaultResources.cpu" placeholder="2000m" :aria-invalid="!!errors.cpu" />
          <p v-if="errors.cpu" class="text-xs text-destructive" data-field-error="cpu">{{ errors.cpu }}</p>
          </div>
          <div class="grid gap-2">
            <Label for="memory">Default memory</Label>
            <Input id="memory" v-model="form.defaultResources.memory" placeholder="2Gi" :aria-invalid="!!errors.memory" />
          <p v-if="errors.memory" class="text-xs text-destructive" data-field-error="memory">{{ errors.memory }}</p>
          </div>
        </div>
        <div class="grid grid-cols-1 gap-2">
          <Label for="template-llm">Model</Label>
          <Select v-model="form.llmCredentialId">
            <SelectTrigger id="template-llm" class="max-w-full" data-template-llm-select>
              <SelectValue placeholder="None — the agent picks one when it is created" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem :value="LLM_NONE">None — the agent picks one when it is created</SelectItem>
              <SelectItem v-for="l in modelOptions" :key="l.id" :value="l.id">
                {{ modelLabel(l) }}
              </SelectItem>
            </SelectContent>
          </Select>
          <p class="text-xs text-muted-foreground">
            The LLM credential agents created from this template run on. With none, an agent gets
            the Rancher's model, or the earliest active one. Manage entries in
            <NuxtLink to="/llms" class="underline">LLMs</NuxtLink>.
          </p>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Knowledges</CardTitle>
        <CardDescription>
          Knowledge bases agents spawned from this template can query at runtime.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl gap-3">
        <p
          v-if="!knowledgeServiceEnabled"
          class="text-xs text-muted-foreground"
        >
          Knowledge service is disabled. Configure the URL in
          <NuxtLink to="/settings" class="underline">Settings</NuxtLink>
          to attach knowledges.
        </p>
        <p
          v-else-if="!knowledges.length"
          class="text-xs text-muted-foreground"
        >
          No knowledges yet. Create one in
          <NuxtLink to="/knowledges" class="underline">Knowledges</NuxtLink>.
        </p>
        <div
          v-else
          class="flex max-h-64 flex-col gap-2 overflow-auto rounded-md border p-3"
        >
          <label
            v-for="k in knowledges"
            :key="k.id"
            class="flex cursor-pointer items-start gap-3"
          >
            <Checkbox
              :model-value="form.defaultKnowledgeIds.includes(k.id)"
              @update:model-value="(v) => toggleKnowledge(k.id, v)"
            />
            <div class="grid gap-0.5">
              <span class="text-sm font-medium">{{ k.name }}</span>
              <span
                v-if="k.description"
                class="text-xs text-muted-foreground"
              >{{ k.description }}</span>
              <span
                v-if="k.indexStatus !== 'ready'"
                class="text-xs text-muted-foreground"
              >Index: {{ k.indexStatus }}</span>
            </div>
          </label>
        </div>
      </CardContent>
    </Card>

    <div v-if="!readOnly" class="flex items-center gap-3">
      <Button type="submit" :disabled="submitting">
        {{ submitting ? 'Saving…' : (submitLabel ?? 'Create template') }}
      </Button>
      <Button type="button" variant="ghost" @click="emit('cancel')">Cancel</Button>
    </div>
  </form>
</template>
