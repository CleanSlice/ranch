<script setup lang="ts">
import { templateCover, type TemplateUseCase } from '#template/utils/templateCover';

/**
 * The drawn cover of a template: decoration, so nothing here is read aloud or
 * can be pressed, and only `span` and `svg`, because it stands inside buttons.
 *
 * Twin: admin and app carry the same text (scripts/template-cover-twin.test.ts).
 */
// A blurred line without a filter: strokes whose sum follows the curve of a blur.
const GLOW = [6.2, 5, 4.3, 3.8, 3.5, 3.1, 2.8, 2.6, 2.3, 2.1, 1.8, 1.6, 1.4, 1.1];

const props = defineProps<{ id: string | null; useCase: TemplateUseCase | null }>();

const cover = computed(() => templateCover(props.id, props.useCase));
const light = computed(() => ({
  '--cover-main': cover.value.main,
  '--cover-second': cover.value.second,
  '--cover-x': `${(cover.value.x / 640) * 100}%`,
  '--cover-y': `${(cover.value.y / 340) * 100}%`,
  '--cover-tilt': `${90 + cover.value.tilt}deg`,
}));
</script>

<template>
  <span
    class="template-cover"
    :style="light"
    :data-template-cover="`${cover.pattern} ${cover.x} ${cover.y} ${cover.tilt}`"
    aria-hidden="true"
  >
    <svg viewBox="0 0 640 340" fill="none" stroke="#f6f1f5" stroke-opacity=".13">
      <template v-if="cover.pattern === 'rings'">
        <circle v-for="r in [70, 118, 170, 226, 286]" :key="r" cx="320" cy="170" :r="r" />
      </template>
      <template v-else-if="cover.pattern === 'diagonals'">
        <path v-for="i in 11" :key="i" :d="`M${76 * i - 136} -40L${76 * i - 16} 400`" />
      </template>
      <template v-else>
        <ellipse
          v-for="i in 6"
          :key="i"
          cx="320"
          :cy="405 - 10 * i"
          :rx="436 - 46 * i"
          :ry="284 - 34 * i"
        />
      </template>
    </svg>
    <svg class="template-cover__icon" viewBox="0 0 640 340" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <g transform="translate(248 98) scale(6)">
        <g :stroke="cover.main" stroke-opacity=".07">
          <path v-for="width in GLOW" :key="width" :d="cover.icon" :stroke-width="width" />
        </g>
        <path :d="cover.icon" stroke="#fff6ef" stroke-width="1.05" />
      </g>
    </svg>
  </span>
</template>

<style scoped>
/* One grain tile for every cover: a filter in each card would run 30 times on a page of 30. */
.template-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 640 / 340;
  overflow: hidden;
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n' x='0' y='0' width='100%25' height='100%25'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.82' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1.5 -.62'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23n)' opacity='.34'/%3E%3C/svg%3E") 0 0 / 31.25% auto,
    radial-gradient(
      60.94% 73.53% at var(--cover-x) var(--cover-y),
      color-mix(in srgb, var(--cover-main) 95%, transparent),
      color-mix(in srgb, var(--cover-main) 34%, transparent) 45%,
      color-mix(in srgb, var(--cover-main) 0%, transparent)
    ),
    radial-gradient(
      46.88% 55.88% at calc(100% - var(--cover-x)) 8.82%,
      color-mix(in srgb, var(--cover-second) 50%, transparent),
      color-mix(in srgb, var(--cover-second) 0%, transparent)
    ),
    linear-gradient(var(--cover-tilt), #140e18, #2a1c31);
  background-blend-mode: overlay, normal, normal, normal;
}

.template-cover svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

/* The dark centre keeps the icon readable on a light that stands right behind it. */
.template-cover__icon {
  background: radial-gradient(23.44% 44.12% at 50% 50%, rgb(20 14 24 / 0.62), rgb(20 14 24 / 0));
}
</style>
