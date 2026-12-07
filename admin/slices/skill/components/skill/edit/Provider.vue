<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import type { ISkillInput } from '#skill/domain';
import { useSkillLayout } from '#skill/composables/useSkillLayout';
import { useBuiltFrom } from '#agent/composables/useBuiltFrom';
import { partState } from '#common/utils/partState';

/**
 * Edit skill (CLEAN-205): the same form as New skill with "Save changes",
 * the slug editable (with the rename warning), no local draft — the saved
 * record is the source of truth — and the existing "Redeploy N agents"
 * prompt after a save, which then returns to the library with this skill
 * selected.
 */
const props = defineProps<{ id: string }>();

const skillStore = useSkillStore();
const confirmStore = useConfirmStore();
const { isPhone } = useSkillLayout();

// Loading state from the request, the record from the store (docs/state.md).
// The request is not waited for (RANCH-40), so the page is on screen at once.
// The form takes its values when it mounts, so it is shown only once this
// request has answered: a record left in the store by the list is not what
// an edit should start from.
const { status, refresh: reload } = useAsyncData(
  `admin-skill-${props.id}-edit`,
  () => skillStore.fetchById(props.id),
  { lazy: true },
);
const skill = computed(() => skillStore.byId(props.id));
const part = computed(() =>
  partState({
    status: status.value,
    hasContent: status.value === 'success' && !!skill.value,
  }),
);

// A skill the Ranch assistant ships is the Owner's to change (CLEAN-271).
// For anybody else this page is where it is read: the same form with every
// field off, one line saying why, and no Save.
const { locked, note } = useBuiltFrom(skill);

interface FormHandle {
  submit: () => Promise<void>;
  valid: boolean;
  dirty: boolean;
}
const formRef = ref<FormHandle | null>(null);

const submitting = ref(false);
const serverError = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
let saved = false;
let savedName = '';

const modalOpen = ref(false);
const { agents, rows, redeploying, load, start } = useSkillRedeploy();

async function onSubmit(values: ISkillInput) {
  submitting.value = true;
  serverError.value = null;
  errorMessage.value = null;
  try {
    await skillStore.update(props.id, values);
    saved = true;
    savedName = values.name;
    await load(props.id);
    modalOpen.value = true;
  } catch (err: unknown) {
    const body = (err as { response?: { data?: { code?: string; message?: string } } }).response
      ?.data;
    if (body?.code === 'SKILL_EXISTS') serverError.value = 'This name is taken';
    else errorMessage.value = body?.message ?? (err as Error).message ?? 'Save failed';
  } finally {
    submitting.value = false;
  }
}

function backToSkills() {
  const name = savedName || skill.value?.name;
  void navigateTo({ path: '/skills', query: name ? { skill: name } : {} });
}

const leaveAsk = {
  title: 'Discard unsaved changes?',
  description: 'Your edits to this skill are not saved yet.',
  confirmLabel: 'Discard changes',
  cancelLabel: 'Stay',
  variant: 'destructive' as const,
};
onBeforeRouteLeave(async () => {
  if (saved || !formRef.value?.dirty) return true;
  return confirmStore.ask(leaveAsk);
});
useEventListener(
  () => (typeof window === 'undefined' ? null : window),
  'beforeunload',
  (e: BeforeUnloadEvent) => {
    if (saved || !formRef.value?.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  },
);
</script>

<template>
  <div class="flex flex-col gap-6" :class="isPhone && 'pb-24'">
    <PageBreadcrumbs :items="[{ label: 'Skills', to: '/skills' }, { label: skill?.title ?? '…' }]" />

    <Skeleton v-if="part.state === 'loading'" class="h-96" data-load-state="loading" />

    <LoadingFailed v-else-if="part.state === 'failed'" what="This skill" @retry="reload()" />

    <template v-else-if="part.state === 'shown' && skill">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h1 class="text-2xl font-semibold">{{ locked ? 'Skill' : 'Edit skill' }}</h1>
          <p class="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <code>{{ skill.name }}</code> · {{ skill.title }}
          </p>
        </div>
        <div v-if="locked" class="flex gap-2">
          <Button variant="outline" data-action="cancel" @click="backToSkills">Back to skills</Button>
        </div>
        <div v-else-if="!isPhone" class="flex gap-2">
          <Button variant="ghost" data-action="cancel" @click="backToSkills">Cancel</Button>
          <Button data-action="submit" :disabled="submitting || !formRef?.valid" @click="formRef?.submit()">
            {{ submitting ? 'Saving…' : 'Save changes' }}
          </Button>
        </div>
      </div>

      <p v-if="errorMessage" role="alert" class="text-xs text-destructive">{{ errorMessage }}</p>

      <AccessNote v-if="locked" data-built-from>{{ note }}</AccessNote>

      <fieldset :disabled="locked" class="contents">
      <SkillItemForm
        ref="formRef"
        :key="skill.id"
        mode="edit"
        :initial-values="{
          title: skill.title,
          name: skill.name,
          group: skill.group,
          description: skill.description ?? '',
          body: skill.body,
        }"
        :skill-id="skill.id"
        :original-name="skill.name"
        :templates="skill.templates"
        :submitting="submitting"
        :server-error="serverError"
        @submit="onSubmit"
      />
      </fieldset>

      <SkillEditFilesCard
        v-if="skill.files?.length"
        :files="skill.files"
        :source="skill.source ?? null"
      />

      <div
        v-if="isPhone && !locked"
        class="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <Button variant="outline" class="min-h-11 flex-1" data-action="cancel" @click="backToSkills">Cancel</Button>
        <Button class="min-h-11 flex-1" data-action="submit" :disabled="submitting || !formRef?.valid" @click="formRef?.submit()">
          {{ submitting ? 'Saving…' : 'Save changes' }}
        </Button>
      </div>
    </template>

    <div
      v-else
      class="rounded-md border border-dashed p-10 text-center text-sm text-muted-foreground"
    >
      Skill not found.
    </div>

    <SkillRedeployDialog
      :open="modalOpen"
      :agents="agents"
      :rows="rows"
      :redeploying="redeploying"
      title="Saved"
      close-label="Back to skills"
      @start="start"
      @close="backToSkills"
    />
  </div>
</template>
