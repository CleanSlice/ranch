<script setup lang="ts">
import { IconCheck, IconChevronDown } from '@tabler/icons-vue';
import type { SetupStepId, SetupStepState } from '#rancher/utils/setupSteps';

// One step of first-run setup (RANCH-31): a line when it is done or waiting,
// a card with its body when it is the one being worked on. What a step says
// is what it gives the person; the configuration names behind it are under
// "Details", closed until asked for.
const props = defineProps<{
  id: SetupStepId;
  number: number;
  state: SetupStepState;
  title: string;
  /** What the step gives, in a sentence or two. Shown while it is expanded. */
  text: string;
  /** What was chosen, once done. */
  summary?: string;
  /** Showing its body. The parent decides: one step at a time. */
  expanded: boolean;
  /** A done step can be reopened. Not the last one: the page is its chat then. */
  changeable?: boolean;
}>();

const emit = defineEmits<{ open: []; close: [] }>();

const { t } = useI18n();
const detailsOpen = ref(false);
const done = computed(() => props.state === 'done');
// A step somebody else has to do, or one that waits for another, shows its
// reason in place of a body and cannot be opened into inputs.
const actionable = computed(
  () => props.state === 'open' || props.state === 'upcoming' || props.state === 'done',
);
const showsBody = computed(() => props.expanded && actionable.value);
</script>

<template>
  <section
    class="rounded-lg border bg-card text-card-foreground"
    :class="showsBody ? 'border-primary/40 shadow-sm' : ''"
    :data-setup-step="id"
    :data-step-state="state"
    :data-step-expanded="showsBody ? 'true' : 'false'"
  >
    <div class="flex items-start gap-3 p-4">
      <div
        class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full border"
        :class="
          done
            ? 'border-primary bg-primary text-primary-foreground'
            : showsBody
              ? 'border-primary text-primary'
              : 'border-muted-foreground/40 text-muted-foreground'
        "
        aria-hidden="true"
      >
        <IconCheck v-if="done" class="size-4" />
        <span v-else class="text-xs font-semibold">{{ number }}</span>
      </div>

      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 class="text-base font-medium" :class="done && !showsBody ? 'text-muted-foreground' : ''">
            {{ title }}
          </h2>
          <span
            v-if="done && summary && !showsBody"
            class="min-w-0 text-sm [overflow-wrap:anywhere]"
            data-step-summary
          >
            {{ summary }}
          </span>
        </div>
        <p v-if="showsBody || state === 'blocked' || state === 'ownerOnly'" class="mt-1 text-sm text-muted-foreground">
          {{ text }}
        </p>
      </div>

      <Button
        v-if="done && changeable && !showsBody"
        type="button"
        variant="ghost"
        size="sm"
        class="shrink-0"
        data-action="change-step"
        @click="emit('open')"
      >
        {{ t('rancher.setup.change') }}
      </Button>
      <Button
        v-else-if="state === 'upcoming' && !showsBody"
        type="button"
        variant="ghost"
        size="sm"
        class="shrink-0"
        data-action="open-step"
        @click="emit('open')"
      >
        {{ t('rancher.setup.open') }}
      </Button>
      <Button
        v-else-if="done && showsBody"
        type="button"
        variant="ghost"
        size="sm"
        class="shrink-0"
        data-action="close-step"
        @click="emit('close')"
      >
        Close
      </Button>
    </div>

    <div v-if="state === 'ownerOnly'" class="px-4 pb-4 pl-14 text-sm text-muted-foreground" data-step-owner-only>
      {{ t('rancher.setup.ownerOnly') }}
    </div>

    <div v-else-if="state === 'blocked'" class="px-4 pb-4 pl-14 text-sm" data-step-blocked>
      <slot name="blocked" />
    </div>

    <div v-else-if="showsBody" class="flex flex-col gap-4 px-4 pb-4 sm:pl-14">
      <slot />

      <div v-if="$slots.details" class="border-t pt-3">
        <button
          type="button"
          class="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          :aria-expanded="detailsOpen"
          data-action="toggle-step-details"
          @click="detailsOpen = !detailsOpen"
        >
          <IconChevronDown class="size-3.5 transition-transform" :class="detailsOpen ? 'rotate-180' : ''" />
          {{ t('rancher.setup.details') }}
        </button>
        <div v-if="detailsOpen" class="mt-2 text-xs leading-relaxed text-muted-foreground" data-step-details>
          <slot name="details" />
        </div>
      </div>
    </div>
  </section>
</template>
