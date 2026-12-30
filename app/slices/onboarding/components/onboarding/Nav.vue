<script setup lang="ts">
import { arcY, stopX, type OnboardingStep } from '#onboarding/utils/wizard';

/**
 * The arc over the card: the way so far in copper, a stop per step, and the
 * rider that slides along it. The rider is the person first (round) and their
 * agent from then on.
 */
const props = defineProps<{
  steps: readonly OnboardingStep[];
  current: OnboardingStep;
  /** Stops up to this one may be gone back to; -1 when there is no way back. */
  furthest: number;
  /** What the rider wears. */
  rider: string;
  person: boolean;
}>();
const emit = defineEmits<{ go: [step: OnboardingStep] }>();

const at = computed(() => props.steps.indexOf(props.current));
const stops = computed(() =>
  props.steps.map((step, i) => {
    const x = stopX(i, props.steps.length);
    return {
      step,
      x: `${x}%`,
      y: `${arcY(x)}px`,
      done: i < at.value,
      now: i === at.value,
      open: i <= props.furthest,
    };
  }),
);
const riderX = computed(() => stopX(at.value, props.steps.length));
</script>

<template>
  <nav class="ob-nav" :aria-label="$t('onboarding.steps_label')">
    <svg aria-hidden="true" viewBox="0 0 100 118" preserveAspectRatio="none" class="ob-arc">
      <path d="M0 60 Q50 8 100 60" fill="none" stroke="#c9a1e4" stroke-opacity=".5" stroke-width="1.5" stroke-dasharray="2 7" vector-effect="non-scaling-stroke" />
    </svg>
    <svg
      aria-hidden="true"
      viewBox="0 0 100 118"
      preserveAspectRatio="none"
      class="ob-arc ob-arc--done"
      :style="{ clipPath: `inset(0 ${100 - riderX}% 0 0)` }"
    >
      <path d="M0 60 Q50 8 100 60" fill="none" stroke="#f5a16b" stroke-width="2.5" vector-effect="non-scaling-stroke" />
    </svg>
    <ol>
      <li v-for="s in stops" :key="s.step">
        <button
          type="button"
          class="ob-stop"
          :class="{ 'is-open': s.done && s.open }"
          :style="{ left: s.x, top: s.y }"
          :aria-current="s.now ? 'step' : undefined"
          :aria-disabled="!s.open"
          :aria-label="
            s.done
              ? $t('onboarding.step_done', { step: $t(`onboarding.step_${s.step}`) })
              : s.now
                ? $t('onboarding.step_current', { step: $t(`onboarding.step_${s.step}`) })
                : $t(`onboarding.step_${s.step}`)
          "
          @click="s.open && emit('go', s.step)"
        >
          <span class="ob-dot" :class="{ 'is-done': s.done }">
            <Icon v-if="s.done" name="check" :size="14" :stroke-width="2.6" />
          </span>
        </button>
        <span aria-hidden="true" class="ob-lab" :class="{ 'is-now': s.now, 'is-done': s.done }" :style="{ left: s.x }">
          {{ $t(`onboarding.step_${s.step}`) }}
        </span>
      </li>
    </ol>
    <span
      aria-hidden="true"
      class="ob-node ob-rider"
      :class="{ 'is-person': person }"
      :style="{ left: `${riderX}%`, top: `${arcY(riderX)}px` }"
    >{{ rider }}</span>
  </nav>
</template>
