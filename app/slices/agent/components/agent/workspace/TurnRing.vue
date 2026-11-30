<script setup lang="ts">
import type { ActivityForms, ActivityTones } from '#agent/utils/activityKinds';

/**
 * The ring around an agent's tile while it has a turn to show (CLEAN-285).
 *
 * The ring's form says the kind: dashed while the agent has not taken the
 * message, dotted while it works through steps, solid while it writes, and
 * so on. Each step the agent finished stands on the ring as a mark, starting
 * at twelve o'clock; the step in progress is one more mark, and it breathes.
 * Marks never travel: the research behind this (motion on the edge of
 * vision) puts moving objects in the most distracting class, and a mark that
 * stands and breathes says "still working" without pulling the eye.
 *
 * A count without a denominator: it shows how many steps are done and
 * promises nothing about how many are left.
 *
 * Decoration only. The words are the status line's; this is `aria-hidden`.
 */
const props = withDefaults(
  defineProps<{
    /** Null: no turn to show, and the ring is not drawn. */
    form: ActivityForms | null;
    tone?: ActivityTones;
    /** Work in progress: something may breathe. */
    moves?: boolean;
    stepsDone?: number;
    stepActive?: boolean;
    /** How far outside the tile the ring stands, in px. */
    gap?: number;
  }>(),
  { tone: 'work', moves: false, stepsDone: 0, stepActive: false, gap: 5 },
);

/** Above this the marks would touch; the count is shown as a number. */
const MAX_MARKS = 12;

const total = computed(() => props.stepsDone + (props.stepActive ? 1 : 0));
const asNumber = computed(() => total.value > MAX_MARKS);
const marks = computed(() => {
  if (asNumber.value) return [];
  const list: { angle: number; active: boolean }[] = [];
  for (let i = 0; i < total.value; i++) {
    list.push({
      angle: (360 / MAX_MARKS) * i,
      active: props.stepActive && i === total.value - 1,
    });
  }
  return list;
});
</script>

<template>
  <span class="turn-ring-host relative inline-flex">
    <slot />
    <span
      v-if="form"
      class="turn-ring"
      aria-hidden="true"
      :data-form="form"
      :data-tone="tone"
      :data-moves="moves && !stepActive ? '' : undefined"
      :style="{ inset: `-${gap}px` }"
      data-turn-ring
    >
      <span
        v-for="mark in marks"
        :key="mark.angle"
        class="turn-ring__spoke"
        :style="{ transform: `rotate(${mark.angle}deg)` }"
      >
        <i
          class="turn-ring__mark"
          :data-active="mark.active && moves ? '' : undefined"
          :data-open="mark.active ? '' : undefined"
          data-turn-mark
        />
      </span>
      <b v-if="asNumber" class="turn-ring__count" data-turn-count>{{ total }}</b>
    </span>
  </span>
</template>

<style scoped>
.turn-ring {
  --turn-color: #c9a1e4;
  position: absolute;
  border-radius: 18px;
  border: 1.5px solid var(--turn-color);
  pointer-events: none;
  transition:
    border-color 0.3s,
    opacity 0.3s;
}
.turn-ring[data-tone='you'] {
  --turn-color: var(--primary);
}
.turn-ring[data-tone='bad'] {
  --turn-color: #e5645b;
}
.turn-ring[data-tone='muted'] {
  --turn-color: #7e7488;
}

/* The form is the kind: a state is never told by colour alone. */
.turn-ring[data-form='dashed'] {
  border-style: dashed;
}
.turn-ring[data-form='dotted'] {
  border-style: dotted;
  border-width: 2px;
}
.turn-ring[data-form='thin'] {
  border-width: 1px;
  opacity: 0.7;
}
.turn-ring[data-form='mark'],
.turn-ring[data-form='cross'] {
  border-width: 2px;
}
.turn-ring[data-form='gap'] {
  border-style: dashed;
  border-width: 1px;
  opacity: 0.7;
}

/* A reply nobody has seen: a thin ring with one filled dot on its corner,
   so it is told from the solid ring of writing by form and not by motion
   alone. */
.turn-ring[data-form='dot'] {
  border-width: 1px;
}
.turn-ring[data-form='dot']::after {
  content: '';
  position: absolute;
  top: -4px;
  right: -4px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--turn-color);
}

/* Work with no step to mark (writing): the ring itself breathes. */
.turn-ring[data-moves] {
  animation: turn-breathe 3.4s ease-in-out infinite;
}

.turn-ring__spoke {
  position: absolute;
  inset: -4px;
  display: block;
}
.turn-ring__mark {
  position: absolute;
  top: 0;
  left: 50%;
  width: 6px;
  height: 6px;
  margin-left: -3px;
  border-radius: 50%;
  background: var(--turn-color);
}
/* The step in progress: hollow, so it differs from a finished one in form. */
.turn-ring__mark[data-open] {
  background: var(--background, #0c0910);
  box-shadow: inset 0 0 0 1.5px var(--turn-color);
}
.turn-ring__mark[data-active] {
  animation: turn-breathe 3.4s ease-in-out infinite;
}

.turn-ring__count {
  position: absolute;
  right: -7px;
  bottom: -7px;
  min-width: 18px;
  padding: 0 4px;
  border-radius: 999px;
  border: 1px solid var(--turn-color);
  background: var(--background, #0c0910);
  color: var(--turn-color);
  font: 500 10px/16px 'Geist Mono', monospace;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 3.4 s a cycle is about 18 a minute: the pace of a breath at rest. */
@keyframes turn-breathe {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

/* Paused motion (the console's own switch, or the system's setting): every
   form above still stands; nothing breathes. */
html[data-motion='off'] .turn-ring,
html[data-motion='off'] .turn-ring__mark {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .turn-ring,
  .turn-ring__mark {
    animation: none;
    transition: none;
  }
}
/* Forced colours drop custom colours: the border keeps its style and takes
   the system's text colour, so the ring and its form remain. */
@media (forced-colors: active) {
  .turn-ring {
    border-color: CanvasText;
  }
  .turn-ring__mark {
    background: CanvasText;
    forced-color-adjust: none;
  }
}
</style>
