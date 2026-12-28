<script lang="ts" setup>
import { cn } from '#theme/utils';

/**
 * A row that scrolls its children sideways forever. Adapted from Inspira
 * UI's marquee: the theme's `cn`, and the keyframes live here instead of a
 * Tailwind `animate-marquee` utility so the component works from any
 * stylesheet. Speed comes from --land-fx-marquee-duration; `pauseOnHover`
 * holds it under the pointer; useFxPause holds it off screen; `land-fx`
 * lets the reduced-motion rule stop it.
 *
 * The children may be links. Only the first set is real: the repeats are
 * hidden from a screen reader, and the slot's `copy` tells the caller to keep
 * them out of the tab order. While a child has keyboard focus the first set
 * stands at its start, and with less motion it is the only one, wrapped.
 */
withDefaults(
  defineProps<{
    class?: string;
    reverse?: boolean;
    pauseOnHover?: boolean;
    /** How many times the slot content is repeated so the loop has no gap. */
    repeat?: number;
  }>(),
  {
    pauseOnHover: false,
    repeat: 4,
  },
);

// A browser leaves a focused child alone when half of it already shows. By
// keyboard only: under a pointer the child must not move before the click.
function onFocusin(event: FocusEvent) {
  const child = event.target as HTMLElement;
  if (child.matches(':focus-visible')) child.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// Without focus the row has to start where the loop starts.
function onFocusout(event: FocusEvent) {
  (event.currentTarget as HTMLElement).scrollLeft = 0;
}
</script>

<template>
  <div
    :class="cn('marquee land-fx group flex overflow-hidden p-2', pauseOnHover && 'marquee--pause-on-hover', $props.class)"
    @focusin="onFocusin"
    @focusout="onFocusout"
  >
    <div
      v-for="index in repeat"
      :key="index"
      class="marquee__track flex shrink-0 justify-around"
      :aria-hidden="index > 1 ? 'true' : undefined"
      :style="{ animationDirection: reverse ? 'reverse' : 'normal' }"
    >
      <slot :copy="index > 1" />
    </div>
  </div>
</template>

<style scoped>
.marquee {
  --gap: 1rem;
  --duration: var(--land-fx-marquee-duration, 40s);
  gap: var(--gap);
}

.marquee__track {
  gap: var(--gap);
  animation: land-marquee var(--duration) linear infinite;
}

.marquee--pause-on-hover:hover .marquee__track {
  animation-play-state: paused;
}

/* Dropped, not paused: the first set goes back to its start, so the focused
   child is never off the screen. */
.marquee:has(:focus-visible) .marquee__track {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .marquee {
    justify-content: center;
  }
  .marquee__track {
    flex-shrink: 1;
    flex-wrap: wrap;
    justify-content: center;
  }
  .marquee__track[aria-hidden] {
    display: none;
  }
}

@keyframes land-marquee {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(calc(-100% - var(--gap)));
  }
}
</style>
