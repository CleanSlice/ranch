<script setup lang="ts">
import { formKey } from '#setting/utils/formChanges';
import { STORAGE_FIELDS, isBundledStorage } from '#setting/utils/storageFields';
import type { SetupStepId } from '#rancher/utils/setupSteps';

// First-run setup (RANCH-31): the three things a Ranch needs before its
// first agent can answer, done on this page. The page used to be four cards
// that each led to another section and left the person there.
//
// What is done is the store's (`steps`, from the status the API answers):
// nothing here marks a step done. This component only decides which step is
// showing its body: the first unfinished one, unless the person opened
// another.
const emit = defineEmits<{ ready: [] }>();

const { t } = useI18n();
const rancherStore = useRancherStore();
const settingStore = useSettingStore();

const { steps, doneCount, stepTotal, openStepId, status, createPressedAt } =
  storeToRefs(rancherStore);

// The storage line reads the settings; the load is tracked here, the values
// live in the setting store.
useAsyncData('rancher-setup-settings', () => settingStore.fetchAll(), { lazy: true });

// The step the person opened by hand, if any. It gives way as soon as the
// count changes: a finished step folds, and the next one opens.
const picked = ref<SetupStepId | null>(null);
watch(doneCount, () => {
  picked.value = null;
});
const expandedId = computed<SetupStepId | null>(() => {
  // A run being watched keeps the last step open, done or not.
  if (createPressedAt.value !== null) return 'rancher';
  return picked.value ?? openStepId.value;
});

const stepOf = (id: SetupStepId) => steps.value.find((step) => step.id === id);

const modelSummary = computed(() => {
  const llm = status.value?.rancherLlm;
  return llm
    ? `${llm.provider} · ${llm.model}${llm.label ? ` (${llm.label})` : ''}`
    : t('rancher.setup.model.done');
});

const storageSummary = computed(() => {
  const stored: Record<string, string | undefined> = {};
  for (const f of STORAGE_FIELDS) {
    const value = settingStore.get(f.group, f.name)?.value;
    stored[formKey(f.group, f.name)] = typeof value === 'string' ? value : undefined;
  }
  if (isBundledStorage(stored)) return t('rancher.setup.storage.doneBundled');
  const bucket = stored[formKey('integrations', 's3_bucket')];
  return bucket ? t('rancher.setup.storage.doneOwn', { bucket }) : '';
});

const rancherSummary = computed(() => status.value?.admin?.name ?? t('rancher.setup.rancher.done'));

function open(id: SetupStepId) {
  picked.value = id;
}
function close() {
  picked.value = null;
}
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-2xl flex-col gap-4"
    data-setup
    :data-setup-open="expandedId ?? ''"
    :data-setup-done="`${doneCount}/${stepTotal}`"
  >
    <div class="flex flex-col gap-3">
      <div>
        <h1 class="text-2xl font-semibold">{{ t('rancher.setup.title') }}</h1>
        <p class="mt-1 text-sm text-muted-foreground" data-setup-about>
          {{ t('rancher.setup.about') }}
        </p>
      </div>
      <div class="flex items-center gap-3">
        <!-- One segment per step, with a gap between them: three things to
             do, not a quantity that fills up. -->
        <div
          class="flex flex-1 gap-1.5"
          role="progressbar"
          :aria-valuenow="doneCount"
          aria-valuemin="0"
          :aria-valuemax="stepTotal"
        >
          <span
            v-for="step in steps"
            :key="step.id"
            class="h-1.5 flex-1 rounded-full transition-colors duration-300"
            :class="step.state === 'done' ? 'bg-primary' : 'bg-muted'"
            :data-setup-segment="step.state === 'done' ? 'done' : 'todo'"
          />
        </div>
        <span class="shrink-0 text-xs text-muted-foreground tabular-nums" data-setup-count>
          {{ t('rancher.setup.progress', { done: doneCount, total: stepTotal }) }}
        </span>
      </div>
    </div>

    <template v-if="stepOf('model')">
      <RancherSetupStep
        id="model"
        :number="stepOf('model')!.number"
        :state="stepOf('model')!.state"
        :title="t('rancher.setup.model.title')"
        :text="t('rancher.setup.model.text')"
        :summary="modelSummary"
        :expanded="expandedId === 'model'"
        changeable
        @open="open('model')"
        @close="close"
      >
        <RancherSetupStepModel :done="stepOf('model')!.state === 'done'" @saved="close" />
        <template #details>
          {{ t('rancher.setup.model.details') }}
          <NuxtLink to="/llms" class="underline underline-offset-2">LLMs</NuxtLink>
        </template>
      </RancherSetupStep>

      <RancherSetupStep
        id="storage"
        :number="stepOf('storage')!.number"
        :state="stepOf('storage')!.state"
        :title="t('rancher.setup.storage.title')"
        :text="t('rancher.setup.storage.text')"
        :summary="storageSummary"
        :expanded="expandedId === 'storage'"
        changeable
        @open="open('storage')"
        @close="close"
      >
        <RancherSetupStepStorage @saved="close" />
        <template #details>
          {{ t('rancher.setup.storage.details') }}
          <NuxtLink to="/settings/storage" class="underline underline-offset-2">Settings › Storage</NuxtLink>
        </template>
      </RancherSetupStep>

      <RancherSetupStep
        id="rancher"
        :number="stepOf('rancher')!.number"
        :state="stepOf('rancher')!.state"
        :title="t('rancher.setup.rancher.title')"
        :text="t('rancher.setup.rancher.text')"
        :summary="rancherSummary"
        :expanded="expandedId === 'rancher'"
      >
        <RancherSetupStepRancher @ready="emit('ready')" />
        <template #blocked>
          <!-- Which step is missing, and the way to it: not a greyed button. -->
          <div class="flex flex-wrap gap-x-4 gap-y-1">
            <button
              v-if="stepOf('rancher')!.missing.includes('model')"
              type="button"
              class="underline underline-offset-2"
              data-action="go-to-model"
              @click="open('model')"
            >
              {{ t('rancher.setup.rancher.needModel') }}
            </button>
            <button
              v-if="stepOf('rancher')!.missing.includes('storage')"
              type="button"
              class="underline underline-offset-2"
              data-action="go-to-storage"
              @click="open('storage')"
            >
              {{ t('rancher.setup.rancher.needStorage') }}
            </button>
          </div>
        </template>
        <template #details>
          {{ t('rancher.setup.rancher.details') }}
          <NuxtLink to="/templates" class="underline underline-offset-2">Templates</NuxtLink>
        </template>
      </RancherSetupStep>
    </template>
  </div>
</template>
