<script setup lang="ts">
/** The section's number among the landing's; a page without numbered sections has none. */
defineProps<{ number?: string }>();
// Signed-out on the server and in the first browser render, so the two agree
// (RANCH-46): `useSignedInView`.
const signedIn = useSignedInView();
const { to: accountRoute, labelKey: accountKey } = useAccountEntry();
</script>

<template>
  <section class="land-cta" :aria-label="$t('final.region')">
    <div class="land-wrap land-cta__inner">
      <p v-if="number" class="land-eyebrow" data-reveal>
        <span class="land-num">{{ number }}</span>{{ $t('final.eyebrow') }}
      </p>
      <h2 class="land-h2 land-cta__title land-reveal--blur" data-reveal style="--reveal-delay: 80ms">{{ $t('final.title') }}</h2>
      <p class="land-lede land-cta__lede" data-reveal style="--reveal-delay: 160ms">{{ $t('final.lede') }}</p>
      <div class="land-cta__action" data-reveal style="--reveal-delay: 240ms">
        <LandingCtaPrompt />
        <!-- Under the button, not beside it: its words change when the session
             and the registration setting arrive, and the button must not move.
             The arrow says that it leaves the page and does not scroll it. -->
        <NuxtLinkLocale :to="signedIn ? '/agents' : accountRoute" class="land-cta__link" data-closing-link>
          {{ $t(signedIn ? 'landing_nav.open_console' : accountKey) }}
          <Icon name="arrow-up-right" :size="18" aria-hidden="true" />
        </NuxtLinkLocale>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* No `overflow: hidden` and no `isolation: isolate` here: the first would cut
   the preview of the prompt, which rises above the button, the second would
   keep it under the demo chat. For the same reason the light is this
   element's own background and not a layer behind it. From the bottom up: the
   orange, the grain on it, and the page's colour, open at the lower edge like
   the horizon in the hero. In a gradient's size `min()` takes no percentage
   next to a length: Chrome then drops the whole background. */
.land-cta {
  /* A step lighter than on the plain page: the small text stands in the light. */
  --land-text-2: #c9c0d0;
  /* The light rises from this space and fades before it reaches the words. */
  --land-cta-foot: clamp(6rem, 13vw, 11rem);
  position: relative;
  padding: clamp(6rem, 12vw, 10rem) 0 var(--land-cta-foot);
  border-top: 1px solid transparent;
  border-image: var(--land-horizon) 1;
  background:
    radial-gradient(
      ellipse min(52rem, 100vw) calc(var(--land-cta-foot) * 1.85) at 50% 100%,
      rgba(9, 7, 13, 0.18) 0%,
      rgba(9, 7, 13, 0.62) 42%,
      rgba(9, 7, 13, 0.9) 74%,
      var(--land-bg) 100%
    ),
    var(--land-grain),
    var(--land-orange);
}
.land-cta__inner {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 1.25rem;
}
.land-cta__title {
  max-width: 24ch;
  /* The longest line that may not break, in Russian, fits a 320 px screen. */
  font-size: clamp(1.5rem, 7.4vw, 4.25rem);
}
.land-cta__lede {
  text-align: center;
}
.land-cta__action {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.25rem;
  max-width: 100%;
  margin-top: 0.75rem;
}
.land-cta__link {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  /* A finger's height; the margin gives the space back. */
  height: 2.75rem;
  margin-block: -0.75rem;
  padding: 0 1rem;
  border-radius: 999px;
  font-size: 1rem;
  font-weight: 500;
  color: var(--land-text-2);
  text-decoration: none;
  transition: color 0.2s var(--land-ease);
}
.land-cta__link:hover {
  color: var(--land-text);
}
.land-cta__link:focus-visible {
  outline: 2px solid var(--land-text);
}
</style>
