<script setup lang="ts">
import { IconChevronDown } from '@tabler/icons-vue';
import type { ICreateAgentData } from '#agent/stores/agent';
import type { ICreateNotice } from '#agent/utils/createNotices';
import { cpuProblem, memoryProblem } from '#agent/utils/agentResourceFloor';
import type { ITemplateData } from '#template/stores/template';
import type { IKnowledge } from '#reins/stores/knowledge';

// The form for CREATING an agent. An existing agent is edited in place on its
// Overview (CLEAN-228); the Edit page that also used this form is retired, and
// its edit-only props went with it.
//
// Two layouts over one set of values and one submit (RANCH-31):
//   - `full`, the page at /agents/create: every section open, as it was;
//   - `first`, what an empty Agents page shows: a name, the template as
//     cards, the model, and the rest folded into rows that print what they
//     hold, so a first agent is a name and one button.
const props = withDefaults(
  defineProps<{
    templates: ITemplateData[];
    llms: { id: string; provider: string; model: string; label: string | null; status: string }[];
    knowledges: IKnowledge[];
    knowledgeServiceEnabled: boolean;
    initialValues?: ICreateAgentData;
    submitLabel?: string;
    submitting?: boolean;
    variant?: 'full' | 'first';
    /**
     * The model the form starts on when `initialValues` names none: the rule
     * is the caller's (`defaultLlm`). The form used to start on "None"
     * although a model was connected, and an agent without one does not
     * answer. "None" stays a choice.
     */
    defaultLlmId?: string | null;
    /** What is missing on the install, said above the fields. */
    notices?: ICreateNotice[];
    /** Why the last create was refused, in the server's words. */
    errorMessage?: string | null;
  }>(),
  { variant: 'full', defaultLlmId: null, notices: () => [], errorMessage: null },
);

const emit = defineEmits<{
  submit: [values: ICreateAgentData];
  cancel: [];
}>();

const first = computed(() => props.variant === 'first');
const firstTemplate = props.templates[0];

// Live headroom hint for the Resources fields. Values are burst limits, so
// the useful ceiling is the largest free chunk on one agent node — not a
// hard cap, just honest context while picking numbers.
const agentStore = useAgentStore();
const capacity = computed(() => agentStore.capacity);
onMounted(() => {
  void agentStore.fetchCapacity();
});

function formatCpuMilli(m: number): string {
  return m >= 1000 ? `${parseFloat((m / 1000).toFixed(1))} CPU` : `${m}m`;
}

function formatMemBytes(b: number): string {
  const gi = 1024 ** 3;
  if (b >= gi) return `${parseFloat((b / gi).toFixed(1))}Gi`;
  return `${Math.round(b / 1024 ** 2)}Mi`;
}

// Reka UI disallows empty-string <SelectItem value="">, so the "None"
// option uses a sentinel that we map to/from null at the edges.
const LLM_NONE = '__none__';

const form = reactive<
  Required<Pick<ICreateAgentData, 'name' | 'templateId'>> & {
    description: string;
    llmCredentialId: string;
    resources: { cpu: string; memory: string };
    knowledgeIds: string[];
  }
>({
  name: props.initialValues?.name ?? '',
  description:
    typeof props.initialValues?.config?.description === 'string'
      ? props.initialValues.config.description
      : '',
  templateId: props.initialValues?.templateId ?? firstTemplate?.id ?? '',
  llmCredentialId:
    props.initialValues?.llmCredentialId ?? props.defaultLlmId ?? LLM_NONE,
  resources: {
    cpu: props.initialValues?.resources?.cpu ?? firstTemplate?.defaultResources.cpu ?? '500m',
    memory: props.initialValues?.resources?.memory ?? firstTemplate?.defaultResources.memory ?? '512Mi',
  },
  knowledgeIds: [...(props.initialValues?.knowledgeIds ?? [])],
});

// The default may arrive after the form is drawn (the setup status says
// which model the Rancher uses). It is taken only while the person has not
// chosen anything themselves.
const llmTouched = ref(false);
watch(
  () => props.defaultLlmId,
  (id) => {
    if (llmTouched.value || props.initialValues?.llmCredentialId) return;
    form.llmCredentialId = id ?? LLM_NONE;
  },
);

watch(
  () => form.templateId,
  (id) => {
    const template = props.templates.find((t) => t.id === id);
    if (!template) return;
    form.resources.cpu = template.defaultResources.cpu;
    form.resources.memory = template.defaultResources.memory;
  },
);

// The folded rows of the first-agent layout: closed until asked for, each
// printing what it holds.
const open = reactive({ description: false, knowledge: false, resources: false });
const descriptionLine = computed(() => {
  const text = form.description.trim();
  if (!text) return 'From the template';
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
});
const knowledgeLine = computed(() =>
  form.knowledgeIds.length
    ? `${form.knowledgeIds.length} attached`
    : 'Inherited from the template',
);
const resourcesLine = computed(
  () => `${form.resources.cpu || '500m'} CPU · ${form.resources.memory || '512Mi'}`,
);

const errors = reactive<Partial<Record<'name' | 'templateId' | 'cpu' | 'memory', string>>>({});

function validate() {
  errors.name = form.name.trim() ? undefined : 'Name is required';
  errors.templateId = form.templateId ? undefined : 'Template is required';
  // Below the pod's request the agent would never start (RANCH-67).
  errors.cpu = cpuProblem(form.resources.cpu) ?? undefined;
  errors.memory = memoryProblem(form.resources.memory) ?? undefined;
  // A refusal inside the folded resources is shown, not hidden.
  if (errors.cpu || errors.memory) open.resources = true;
  return !errors.name && !errors.templateId && !errors.cpu && !errors.memory;
}

function onSubmit() {
  if (!validate()) return;
  const description = form.description.trim();
  const prevConfig =
    props.initialValues?.config && typeof props.initialValues.config === 'object'
      ? { ...props.initialValues.config }
      : {};
  // The A2A agent card (CLEAN-74) and the share page (CLEAN-237) read
  // config.description. Empty clears the override so both fall back to the
  // template description.
  if (description) prevConfig.description = description;
  else delete prevConfig.description;
  emit('submit', {
    name: form.name.trim(),
    templateId: form.templateId,
    llmCredentialId:
      form.llmCredentialId && form.llmCredentialId !== LLM_NONE
        ? form.llmCredentialId
        : null,
    config: prevConfig,
    resources: {
      cpu: form.resources.cpu.trim() || '500m',
      memory: form.resources.memory.trim() || '512Mi',
    },
    // Visibility is not this form's (CLEAN-224): an agent is created
    // private, and public / origins / limits are saved together on its
    // Overview (Access and Request limit).
    knowledgeIds: [...form.knowledgeIds],
  });
}
</script>

<template>
  <form id="agent-form" class="flex flex-col gap-6" @submit.prevent="onSubmit">
    <!-- What is missing on the install, before the person fills anything in
         (RANCH-31). A notice leads somewhere; it never forbids. -->
    <div v-if="notices.length" class="flex flex-col gap-2">
      <div
        v-for="notice in notices"
        :key="notice.id"
        class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm"
        :data-notice="notice.id"
      >
        <span>{{ notice.text }}</span>
        <NuxtLink :to="notice.to" class="shrink-0 text-xs font-medium underline underline-offset-2">
          {{ notice.linkLabel }}
        </NuxtLink>
      </div>
    </div>

    <Card>
      <CardHeader v-if="!first">
        <CardTitle>Agent details</CardTitle>
        <CardDescription>
          Name, what this agent does (shown on its A2A card and its share
          link), and template.
        </CardDescription>
      </CardHeader>
      <CardContent class="grid gap-4" :class="first ? 'pt-6' : 'max-w-xl'">
        <div class="grid max-w-xl gap-2">
          <Label for="name">Name</Label>
          <Input id="name" v-model="form.name" placeholder="Research bot #1" :aria-invalid="!!errors.name" />
          <p v-if="errors.name" class="text-xs text-destructive">{{ errors.name }}</p>
        </div>

        <div v-if="!first" class="grid gap-2">
          <Label for="description">Description</Label>
          <Textarea
            id="description"
            v-model="form.description"
            rows="3"
            maxlength="500"
            placeholder="Ranch Store policy expert — returns, refunds, delivery, promo codes."
          />
          <p class="text-xs text-muted-foreground">
            Shown on the agent card so peers know when to ask this one, and to
            people who open this agent's share link. Leave empty to fall back
            to the template description.
          </p>
        </div>

        <!-- First agent: the template is a choice between cards that say
             what each one is, not a name in a list. -->
        <div v-if="first" class="grid gap-2">
          <span class="text-sm font-medium leading-none">Template</span>
          <div class="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Template">
            <button
              v-for="template in templates"
              :key="template.id"
              type="button"
              role="radio"
              :aria-checked="form.templateId === template.id"
              class="rounded-lg border p-3 text-left transition-colors"
              :class="form.templateId === template.id ? 'border-primary bg-primary/5' : 'hover:bg-muted'"
              data-template-card
              :data-template-id="template.id"
              @click="form.templateId = template.id"
            >
              <span class="block text-sm font-medium [overflow-wrap:anywhere]">{{ template.name }}</span>
              <span class="mt-0.5 line-clamp-3 block text-xs text-muted-foreground">
                {{ template.description || 'No description.' }}
              </span>
            </button>
          </div>
          <p v-if="errors.templateId" class="text-xs text-destructive">{{ errors.templateId }}</p>
          <p class="text-xs text-muted-foreground">
            The template can't be changed after creation.
          </p>
        </div>

        <div v-else class="grid gap-2">
          <Label for="template">Template</Label>
          <Select v-model="form.templateId">
            <SelectTrigger id="template">
              <SelectValue placeholder="Choose a template" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="t in templates" :key="t.id" :value="t.id">
                {{ t.name }}
              </SelectItem>
            </SelectContent>
          </Select>
          <p v-if="errors.templateId" class="text-xs text-destructive">{{ errors.templateId }}</p>
          <p class="text-xs text-muted-foreground">
            The template can't be changed after creation.
          </p>
        </div>

        <div class="grid max-w-xl gap-2">
          <Label for="llm">{{ first ? 'Model' : 'LLM credential' }}</Label>
          <Select v-model="form.llmCredentialId" @update:model-value="llmTouched = true">
            <SelectTrigger id="llm" data-llm-select>
              <SelectValue placeholder="None (pod runs without LLM_* env)" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem :value="LLM_NONE">None</SelectItem>
              <SelectItem
                v-for="l in llms.filter((c) => c.status === 'active')"
                :key="l.id"
                :value="l.id"
              >
                {{ l.provider }} · {{ l.model }}{{ l.label ? ` (${l.label})` : '' }}
              </SelectItem>
            </SelectContent>
          </Select>
          <p v-if="first" class="text-xs text-muted-foreground">
            What the agent thinks with. More models are added in
            <NuxtLink to="/llms" class="underline">LLMs</NuxtLink>.
          </p>
          <p v-else class="text-xs text-muted-foreground">
            Picks which credential's provider/model/apiKey become
            <code>LLM_*</code> env vars on the pod. Manage entries in
            <NuxtLink to="/llms" class="underline">LLMs</NuxtLink>.
          </p>
        </div>
      </CardContent>
    </Card>

    <!-- First agent: everything that has a sensible default is a row that
         says what the default is, and opens on a click. -->
    <div v-if="first" class="divide-y rounded-lg border">
      <div data-fold="description">
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-3 text-left text-sm"
          :aria-expanded="open.description"
          @click="open.description = !open.description"
        >
          <span class="w-28 shrink-0 font-medium">Description</span>
          <span class="min-w-0 flex-1 truncate text-muted-foreground" data-fold-value>{{ descriptionLine }}</span>
          <IconChevronDown class="size-4 shrink-0 transition-transform" :class="open.description ? 'rotate-180' : ''" />
        </button>
        <div v-if="open.description" class="grid max-w-xl gap-2 px-4 pb-4">
          <Textarea
            v-model="form.description"
            rows="3"
            maxlength="500"
            aria-label="Description"
            placeholder="Ranch Store policy expert — returns, refunds, delivery, promo codes."
          />
          <p class="text-xs text-muted-foreground">
            What this agent does, for people and for other agents. Left empty,
            the template's description is used.
          </p>
        </div>
      </div>

      <div data-fold="knowledge">
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-3 text-left text-sm"
          :aria-expanded="open.knowledge"
          @click="open.knowledge = !open.knowledge"
        >
          <span class="w-28 shrink-0 font-medium">Knowledge</span>
          <span class="min-w-0 flex-1 truncate text-muted-foreground" data-fold-value>{{ knowledgeLine }}</span>
          <IconChevronDown class="size-4 shrink-0 transition-transform" :class="open.knowledge ? 'rotate-180' : ''" />
        </button>
        <div v-if="open.knowledge" class="grid max-w-xl gap-3 px-4 pb-4">
          <p v-if="!knowledgeServiceEnabled" class="text-xs text-muted-foreground">
            Knowledge service is disabled. Configure the URL in
            <NuxtLink to="/settings" class="underline">Settings</NuxtLink>
            to attach knowledges.
          </p>
          <p v-else-if="!knowledges.length" class="text-xs text-muted-foreground">
            No knowledges yet. Create one in
            <NuxtLink to="/knowledges" class="underline">Knowledges</NuxtLink>.
          </p>
          <AgentKnowledgeBindingPicker v-else v-model="form.knowledgeIds" :knowledges="knowledges" />
        </div>
      </div>

      <div data-fold="resources">
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-3 text-left text-sm"
          :aria-expanded="open.resources"
          @click="open.resources = !open.resources"
        >
          <span class="w-28 shrink-0 font-medium">Resources</span>
          <span class="min-w-0 flex-1 truncate text-muted-foreground" data-fold-value>{{ resourcesLine }}</span>
          <IconChevronDown class="size-4 shrink-0 transition-transform" :class="open.resources ? 'rotate-180' : ''" />
        </button>
        <div v-if="open.resources" class="grid max-w-xl items-start gap-4 px-4 pb-4 sm:grid-cols-2">
          <div class="grid gap-2">
            <Label for="cpu">CPU</Label>
            <Input id="cpu" v-model="form.resources.cpu" placeholder="500m" :aria-invalid="!!errors.cpu" />
          <p v-if="errors.cpu" class="text-xs text-destructive" data-field-error="cpu">{{ errors.cpu }}</p>
          </div>
          <div class="grid gap-2">
            <Label for="memory">Memory</Label>
            <Input id="memory" v-model="form.resources.memory" placeholder="512Mi" :aria-invalid="!!errors.memory" />
          <p v-if="errors.memory" class="text-xs text-destructive" data-field-error="memory">{{ errors.memory }}</p>
          </div>
        </div>
      </div>
    </div>

    <template v-else>
    <Card>
      <CardHeader>
        <CardTitle>Knowledge bases (override)</CardTitle>
        <CardDescription>
          Knowledge bases this agent can query at runtime. Leave empty to inherit from the template.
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
        <template v-else>
          <p class="text-xs text-muted-foreground">
            Leave empty to inherit from template.
          </p>
          <AgentKnowledgeBindingPicker
            v-model="form.knowledgeIds"
            :knowledges="knowledges"
          />
        </template>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Resources</CardTitle>
        <CardDescription>Overrides the template defaults.</CardDescription>
      </CardHeader>
      <CardContent class="grid max-w-xl items-start gap-4 sm:grid-cols-2">
        <div class="grid gap-2">
          <Label for="cpu">CPU</Label>
          <Input id="cpu" v-model="form.resources.cpu" placeholder="500m" :aria-invalid="!!errors.cpu" />
          <p v-if="errors.cpu" class="text-xs text-destructive" data-field-error="cpu">{{ errors.cpu }}</p>
        </div>
        <div class="grid gap-2">
          <Label for="memory">Memory</Label>
          <Input id="memory" v-model="form.resources.memory" placeholder="512Mi" :aria-invalid="!!errors.memory" />
          <p v-if="errors.memory" class="text-xs text-destructive" data-field-error="memory">{{ errors.memory }}</p>
        </div>
        <p v-if="capacity" class="sm:col-span-2 text-xs text-muted-foreground">
          These are burst limits — scheduling always reserves
          {{ formatCpuMilli(capacity.slotCpuMilli) }} /
          {{ formatMemBytes(capacity.slotMemBytes) }} per agent regardless.
          Free on agent nodes right now:
          <span class="font-medium text-foreground">
            {{ formatCpuMilli(capacity.maxNodeFreeCpuMilli) }}</span>
          ·
          <span class="font-medium text-foreground">
            {{ formatMemBytes(capacity.maxNodeFreeMemBytes) }}</span>
          ·
          <span
            :class="capacity.freeAgentSlots === 0 ? 'font-medium text-amber-600' : ''"
          >
            {{ capacity.freeAgentSlots }}
            {{ capacity.freeAgentSlots === 1 ? 'slot' : 'slots' }} free
          </span>
        </p>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Visibility</CardTitle>
        <CardDescription>
          A new agent starts private.
        </CardDescription>
      </CardHeader>
      <CardContent class="max-w-xl">
        <!-- The checkbox that lived here could make an agent public with no
             request limits. Public / private, the allowed origins and the
             limits a public agent must have are one save, in one place. -->
        <p class="text-sm text-muted-foreground" data-visibility-hint>
          Whether the agent is public, its allowed origins and its request
          limits are set together on the agent's Overview, in
          <span class="font-medium text-foreground">Access</span> and
          <span class="font-medium text-foreground">Request limit</span>.
        </p>
      </CardContent>
    </Card>
    </template>

    <!-- A refused create: the reason, as the server gave it, and the button
         back in the person's hands (RANCH-31). -->
    <p v-if="errorMessage" class="text-sm text-destructive [overflow-wrap:anywhere]" data-create-error>
      {{ errorMessage }}
    </p>

    <div class="flex items-center gap-3">
      <Button type="submit" :disabled="submitting" data-action="create-agent">
        {{ submitting ? 'Saving…' : (submitLabel ?? 'Create agent') }}
      </Button>
      <Button v-if="!first" type="button" variant="ghost" @click="emit('cancel')">Cancel</Button>
    </div>
  </form>
</template>
