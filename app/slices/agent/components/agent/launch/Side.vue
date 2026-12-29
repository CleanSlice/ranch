<script setup lang="ts">
import { launchStepNumber } from '#agent/utils/firstLaunch';
import type { LaunchStep, LaunchView } from '#agent/utils/launchSteps';

/**
 * The right-hand side of an agent's first launch (RANCH-64, RANCH-73): "Step
 * N of 5", the title, the steps with their state and what the agent is made
 * of. Drawn by the launch screen, and by the New agent page the moment Put
 * on the orbit is pressed, before the server has answered (`pendingLaunch`),
 * so the two are the same column and the change of page is not seen.
 *
 * It shows; it decides nothing. The default slot is what comes under it:
 * the launch screen's buttons and notes.
 */
const props = withDefaults(
  defineProps<{
    view: LaunchView | null;
    name: string;
    titleKey: string;
    templateName: string | null;
    templateId?: string;
    resources: { cpu: string; memory: string } | null;
    isPublic?: boolean;
    stale?: boolean;
    /** Come in from the right; off when it is already on screen. */
    enter?: boolean;
  }>(),
  { isPublic: false, stale: false, enter: true },
);

const stepOf = computed(() => (props.view ? launchStepNumber(props.view) : null));
const stepKey = (step: LaunchStep) =>
  `launch.step_${step.id}_${step.state === 'done' ? 'done' : 'doing'}`;
</script>

<template>
  <div
    class="agent-launch-side flex min-w-0 flex-col gap-5"
    :class="enter && 'agent-launch-side--enter'"
    data-launch-side
  >
    <div class="flex flex-col gap-2">
      <p
        v-if="stepOf"
        class="font-mono text-[11px] uppercase tracking-wider text-primary"
        data-first-launch-step
      >
        {{ $t('launch.step_of', { step: stepOf.step, total: stepOf.total }) }}
      </p>
      <h1 class="text-2xl font-semibold tracking-tight" aria-live="polite">
        {{ $t(titleKey, { name }) }}
      </h1>
    </div>

    <ol
      v-if="view"
      class="flex flex-col gap-0.5 rounded-2xl border bg-card p-2"
      :aria-label="$t('launch.steps_label')"
    >
      <li
        v-for="step in view.steps"
        :key="step.id"
        class="flex items-start gap-3 rounded-xl px-3 py-2.5"
        :class="step.state === 'current' && 'bg-muted/60'"
        :data-step="step.id"
        :data-step-state="step.state"
        :aria-current="step.state === 'current' ? 'step' : undefined"
      >
        <span
          class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
          :class="{
            'border-primary bg-primary text-primary-foreground': step.state === 'done',
            'border-primary text-primary': step.state === 'current',
            'border-rose-500 bg-rose-500/15 text-rose-500': step.state === 'failed',
            'border-muted-foreground/30': step.state === 'upcoming',
          }"
          aria-hidden="true"
        >
          <Icon v-if="step.state === 'done'" name="check" :size="11" :stroke-width="3" />
          <Icon v-else-if="step.state === 'failed'" name="x" :size="11" :stroke-width="3" />
          <span
            v-else-if="step.state === 'current'"
            class="h-1.5 w-1.5 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
          />
        </span>
        <span class="flex min-w-0 flex-col gap-0.5">
          <span
            class="text-sm"
            :class="step.state === 'upcoming' ? 'text-muted-foreground' : 'font-medium'"
          >
            {{ $t(stepKey(step)) }}
          </span>
          <!-- The server's own words, shown as received. -->
          <span
            v-if="step.state === 'failed'"
            class="break-words font-mono text-[11.5px] text-rose-600 dark:text-rose-400"
          >
            {{ step.reason ?? $t('launch.no_reason') }}
          </span>
        </span>
      </li>
    </ol>
    <p v-if="stale" class="text-xs text-muted-foreground">{{ $t('launch.stale') }}</p>

    <div class="rounded-2xl border bg-card/60 p-4">
      <AgentCreateSummary
        :template-name="templateName"
        :template-id="templateId"
        :resources="resources"
        :is-public="isPublic"
      />
    </div>

    <slot />
  </div>
</template>

<style scoped>
/* The steps come in beside the orbit. Nothing moves for a person who asked
   for less. */
.agent-launch-side--enter {
  animation: agent-launch-side-in 450ms cubic-bezier(0.22, 0.7, 0.2, 1) both;
}
@keyframes agent-launch-side-in {
  from {
    opacity: 0;
    transform: translateX(32px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .agent-launch-side--enter {
    animation: none;
  }
}
</style>
