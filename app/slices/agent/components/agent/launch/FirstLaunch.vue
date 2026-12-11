<script setup lang="ts">
import type { IAgentData } from '#agent/domain';
import { launchStepNumber } from '#agent/utils/firstLaunch';
import type { LaunchStep } from '#agent/utils/launchSteps';

/**
 * An agent's first launch as the prototype of specs/049 draws it (RANCH-64,
 * FR-010): the orbit with the new agent lighting up as it comes online on
 * the left; "Step N of 5", the steps, the summary and the way on to the chat
 * on the right.
 *
 * One source of launch state: the steps, their state and the outcome are
 * `useAgentLaunch`'s (specs/037), each ticked by a reported fact, never by a
 * timer. Only the look is new. A failure says so on the same screen, with
 * the reason as received and the way forward the chat overlay gives: start
 * again.
 */
const props = defineProps<{
  agent: IAgentData;
  /** Every agent the workspace holds; the person's own are drawn around. */
  agents: readonly IAgentData[];
}>();

const emit = defineEmits<{ 'open-chat': []; leave: [] }>();

const agentStore = useAgentStore();
const offerStore = useAgentOfferStore();

const agentRef = computed(() => agentStore.byId(props.agent.id) ?? props.agent);
const restarting = ref(false);
const restartFailed = ref(false);
const { launch, expectLaunch } = useAgentLaunch(props.agent.id, agentRef, restarting);

const view = computed(() => launch.value?.view ?? null);
const outcome = computed(() => view.value?.outcome ?? 'running');
const stepOf = computed(() => (view.value ? launchStepNumber(view.value) : null));

const orbitState = computed(() =>
  outcome.value === 'ready' ? 'ready' : outcome.value === 'failed' ? 'failed' : 'launching',
);

// Copy decided in script travels as a key (docs/i18n.md).
const titleKey = computed(() =>
  outcome.value === 'ready'
    ? 'launch.first_ready_title'
    : outcome.value === 'failed'
      ? 'launch.first_failed_title'
      : 'launch.first_title',
);
const stepKey = (step: LaunchStep) =>
  `launch.step_${step.id}_${step.state === 'done' ? 'done' : 'doing'}`;

const own = computed(() =>
  props.agents.filter((a) => a.createdByMe && a.id !== props.agent.id),
);

// The template's name when the offer knows it; its id otherwise, as the
// sheet shows it.
const templateName = computed(
  () =>
    offerStore.offer?.templates.find((t) => t.id === agentRef.value.templateId)?.name ??
    agentRef.value.templateId,
);

async function onRestart() {
  if (restarting.value) return;
  expectLaunch(agentRef.value.status);
  restarting.value = true;
  restartFailed.value = false;
  try {
    await agentStore.restart(props.agent.id);
  } catch {
    restartFailed.value = true;
  } finally {
    restarting.value = false;
  }
}
</script>

<template>
  <section
    class="agent-first-launch overflow-y-auto bg-background"
    :data-first-launch="outcome"
    :aria-label="$t('launch.orbit_label')"
  >
    <div
      class="mx-auto grid min-h-full w-full max-w-[1180px] items-center gap-8 px-4 py-8 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-12 lg:px-8"
    >
      <div class="mx-auto w-full max-w-[560px]">
        <AgentCreateOrbitPreview
          :agents="own"
          :resources="agentRef.resources"
          :name="agentRef.name"
          :state="orbitState"
          :label="$t('launch.orbit_label')"
        />
      </div>

      <div class="agent-first-launch__side flex min-w-0 flex-col gap-5">
        <div class="flex flex-col gap-2">
          <p
            v-if="stepOf"
            class="font-mono text-[11px] uppercase tracking-wider text-primary"
            data-first-launch-step
          >
            {{ $t('launch.step_of', { step: stepOf.step, total: stepOf.total }) }}
          </p>
          <h1 class="text-2xl font-semibold tracking-tight" aria-live="polite">
            {{ $t(titleKey, { name: agentRef.name }) }}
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
        <p v-if="launch?.stale" class="text-xs text-muted-foreground">{{ $t('launch.stale') }}</p>

        <div class="rounded-2xl border bg-card/60 p-4">
          <AgentCreateSummary
            :template-name="templateName"
            :resources="agentRef.resources"
            :is-public="agentRef.isPublic"
          />
        </div>

        <p v-if="restartFailed" class="text-xs text-rose-600 dark:text-rose-400" role="alert">
          {{ $t('chat.restart_failed') }}
        </p>

        <div class="flex flex-wrap items-center gap-3">
          <button
            v-if="outcome === 'ready'"
            type="button"
            class="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-95"
            data-first-launch-action="open-chat"
            @click="emit('open-chat')"
          >
            <Icon name="message-circle" :size="15" />
            {{ $t('launch.open_chat') }}
          </button>
          <button
            v-else-if="outcome === 'failed'"
            type="button"
            class="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-95 disabled:opacity-60"
            :disabled="restarting"
            data-first-launch-action="retry"
            @click="onRestart"
          >
            <Icon
              :name="restarting ? 'loader-2' : 'refresh-cw'"
              :size="15"
              :class="restarting ? 'animate-spin' : undefined"
            />
            {{ $t(restarting ? 'chat.restarting' : 'chat.restart') }}
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-2.5 text-sm font-medium transition hover:bg-muted"
            data-first-launch-action="leave"
            @click="emit('leave')"
          >
            <Icon name="arrow-left" :size="14" />
            {{ $t('launch.back') }}
          </button>
        </div>

        <p v-if="outcome === 'running'" class="text-xs text-muted-foreground">
          {{ $t('launch.first_note') }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* RANCH-70: the orbit arrives from the create page already in place; the
   steps come in beside it. Nothing moves for a person who asked for less. */
.agent-first-launch__side {
  animation: first-launch-side-in 450ms cubic-bezier(0.22, 0.7, 0.2, 1) both;
}
@keyframes first-launch-side-in {
  from {
    opacity: 0;
    transform: translateX(24px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .agent-first-launch__side {
    animation: none;
  }
}
</style>
