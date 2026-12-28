<script setup lang="ts">
// Product and project names: not copy, so they stay as written.
const stack = [
  { name: 'Kubernetes', icon: 'boxes', url: 'https://kubernetes.io/' },
  { name: 'Argo Workflows', icon: 'workflow', url: 'https://argoproj.github.io/workflows/' },
  { name: 'Docker', icon: 'container', url: 'https://www.docker.com/' },
  { name: 'Socket.IO', icon: 'radio', url: 'https://socket.io/' },
  { name: 'Bridle', icon: 'bot', url: 'https://bridle.cleanslice.org/' },
];

// The marquee is a loop: it holds while the row is off screen or the tab is
// hidden (useFxPause), and under the pointer (pauseOnHover).
const fxRoot = ref<HTMLElement | null>(null);
useFxPause(fxRoot);
</script>

<template>
  <!-- What RANCH is built on, as a slow monochrome row before the closing call
       to action. Only real foundations, never customers (FR-013); the marks
       are icon + name in the current colour, no third-party logo files. Each
       name opens its project's site; the repeated sets do too, but by mouse
       only (RANCH-117). -->
  <section ref="fxRoot" class="land-stack" :aria-label="$t('stack.caption')">
    <div class="land-wrap land-stack__inner" data-reveal>
      <p class="land-eyebrow land-stack__caption">{{ $t('stack.caption') }}</p>
      <Marquee v-slot="{ copy }" pause-on-hover :repeat="3" class="land-stack__marquee">
        <a
          v-for="item in stack"
          :key="item.name"
          :href="item.url"
          target="_blank"
          rel="noopener"
          class="land-stack__item"
          :tabindex="copy ? -1 : undefined"
        >
          <Icon :name="item.icon" :size="18" aria-hidden="true" />
          <span>{{ item.name }}</span>
        </a>
      </Marquee>
    </div>
  </section>
</template>

<style scoped>
.land-stack {
  padding: clamp(2.5rem, 6vw, 4rem) 0;
  border-top: 1px solid transparent;
  border-image: var(--land-horizon) 1;
}
.land-stack__inner {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  align-items: center;
}
.land-stack__caption {
  color: var(--land-text-3);
}
.land-stack__marquee {
  width: 100%;
  mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent);
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent);
}
/* Without the faded edges a name is readable wherever it stands. */
.land-stack__marquee:has(:focus-visible) {
  mask-image: none;
  -webkit-mask-image: none;
}
@media (prefers-reduced-motion: reduce) {
  .land-stack__marquee {
    mask-image: none;
    -webkit-mask-image: none;
  }
}
.land-stack__item {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.5rem 1.75rem;
  border-radius: 0.5rem;
  font-family: var(--land-mono);
  font-size: 0.85rem;
  letter-spacing: 0.04em;
  color: var(--land-text-2);
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.2s var(--land-ease);
}
.land-stack__item:hover {
  color: var(--land-text);
}
.land-stack__item:focus-visible {
  color: var(--land-text);
  outline: 2px solid var(--land-text);
  outline-offset: -2px;
}
.land-stack__item :deep(svg) {
  color: var(--land-text-3);
}
</style>
