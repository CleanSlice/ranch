<script setup lang="ts">
// Signed-out on the server and in the first browser render, so the two agree
// (RANCH-46): `useSignedInView`.
const signedIn = useSignedInView();
const { to: accountRoute, labelKey: accountKey } = useAccountEntry();

// The beam's loop holds while the stage is off screen or the tab is hidden.
// Registered before the first await: lifecycle hooks need the instance.
const stageWrapEl = ref<HTMLElement | null>(null);
useFxPause(stageWrapEl);

// Only the hero image is worth preloading; everything below the fold lazy-loads.
useHead({
  link: [
    {
      rel: 'preload',
      as: 'image',
      href: '/landing/hero-desktop-1600.webp',
      imagesrcset: '/landing/hero-desktop-1600.webp 1600w, /landing/hero-desktop-2560.webp 2560w',
      imagesizes: '100vw',
      media: '(min-width: 768px)',
    },
    {
      rel: 'preload',
      as: 'image',
      href: '/landing/hero-mobile-720.webp',
      imagesrcset: '/landing/hero-mobile-720.webp 720w, /landing/hero-mobile-1080.webp 1080w',
      imagesizes: '100vw',
      media: '(max-width: 767px)',
    },
  ],
});

// Which agent the page shows, and the page's own origin (`useFeaturedAgent`).
const { featured, origin, ready, settled } = useFeaturedAgent();
await ready;

const strip = ['hero.strip_configure', 'hero.strip_deploy', 'hero.strip_control'];
</script>

<template>
  <section class="land-hero" :aria-label="$t('hero.region')">
    <LandingHeroAtmosphere />

    <div class="land-hero__inner land-wrap">
      <div class="land-hero__copy">
        <p
          class="land-eyebrow land-hero__eyebrow land-enter"
          style="--enter-delay: 100ms; --enter-dur: 700ms"
        >
          <span class="land-hero__pulse" aria-hidden="true" />
          {{ $t('hero.eyebrow') }}
        </p>

        <h1 class="land-hero__title land-ink">
          <!-- No entrance animation on the headline or the lede: they are the
               page's largest text and must be on screen at first paint, not
               fade in behind the brand mark (LCP stays the hero, FR-007). -->
          <span class="land-hero__line">
            {{ $t('hero.title_line1') }}
          </span>
          <span class="land-hero__line">
            {{ $t('hero.title_line2') }}
          </span>
        </h1>

        <p class="land-lede land-hero__lede">
          {{ $t('hero.lede') }}
        </p>

        <LandingHeroCommand class="land-enter" style="--enter-delay: 500ms" />

        <!-- For a visitor the first action is the repository: a star is what
             the page is for (RANCH-14). The account comes second (RANCH-15).
             Signed in, the console is first. -->
        <div class="land-hero__cta land-enter" style="--enter-delay: 560ms">
          <template v-if="signedIn">
            <LandingActionConsole />
            <LandingActionRepo place="hero" look="second" />
          </template>
          <template v-else>
            <LandingActionRepo place="hero" look="main" />
            <NuxtLinkLocale :to="accountRoute" class="land-btn land-btn--second" data-hero-account>
              {{ $t(accountKey) }}
              <Icon name="arrow-right" :size="16" aria-hidden="true" />
            </NuxtLinkLocale>
          </template>
        </div>
      </div>

      <div id="demo" ref="stageWrapEl" class="land-hero__stage land-enter land-enter--stage" style="--enter-delay: 620ms; --enter-dur: 1000ms">
        <!-- A soft beam of light falls from above the headline and pools along
             the demo panel's top edge. It sits behind the copy and the panel, holds
             while the hero is off screen and is still under reduced motion. -->
        <span class="land-hero__beam land-fx" aria-hidden="true">
          <span class="land-hero__beam-haze" />
          <span class="land-hero__beam-glow" />
          <span class="land-hero__beam-pool" />
        </span>
        <LandingHeroStage :agent="featured" :origin="origin" :settled="settled" />
      </div>

      <ol class="land-hero__strip land-enter" style="--enter-delay: 800ms">
        <li v-for="(step, i) in strip" :key="step">
          <span class="land-num" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</span>
          {{ $t(step) }}
        </li>
      </ol>
    </div>
  </section>
</template>

<style scoped>
.land-hero {
  position: relative;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  isolation: isolate;
}
.land-hero__inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: clamp(6.5rem, 14vh, 9.5rem);
  padding-bottom: 2.5rem;
  gap: clamp(2.5rem, 6vh, 4.5rem);
}
.land-hero__copy {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 1.5rem;
  /* A definite width: the install command above the buttons does not wrap,
     and without it the column grew to that line and past a phone screen. */
  width: 100%;
  max-width: 74rem;
}
.land-hero__eyebrow {
  height: 2rem;
  padding: 0 0.9rem 0 0.75rem;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(19, 14, 25, 0.45);
  backdrop-filter: blur(10px);
  margin: 0;
}
.land-hero__pulse {
  position: relative;
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
  background: var(--land-orange);
  box-shadow: 0 0 10px rgba(245, 161, 107, 0.9);
}
.land-hero__pulse::after {
  content: '';
  position: absolute;
  inset: -0.3rem;
  border-radius: 999px;
  border: 1px solid rgba(245, 161, 107, 0.6);
  animation: land-pulse-ring 2.6s ease-out infinite;
}
.land-hero__title {
  margin: 0;
  /* Unbounded is about a third wider than Geist, so the size comes down to
     keep the second line on one row at 1440 (FR-007). */
  font-family: var(--land-display);
  font-size: clamp(1.85rem, 0.6rem + 3.2vw, 3.3rem);
  line-height: 1.04;
  letter-spacing: -0.025em;
  font-weight: 700;
  color: #fbf8fd;
  text-wrap: balance;
}
.land-hero__line {
  display: block;
}
/* Russian runs about a third longer than English for the same sentence, and
   each line of the headline has to stay one row on a desktop (FR-007). The
   page sets `lang` on <html>, so the smaller size follows the language. */
.land-hero__title:lang(ru) {
  font-size: clamp(1.7rem, 0.55rem + 2.9vw, 2.75rem);
}
.land-hero__lede {
  text-align: center;
  max-width: 38rem;
}
/* The columns depend on the window only, never on the words: the session, the
   registration setting and the star count arrive after the page is shown, and
   none of them may move anything. 17rem holds the longest label. */
.land-hero__cta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: 0.75rem;
  width: min(100%, 35.75rem);
}
/* The demo panel is a scroll target ("Try the live demo"): leave room for
   the floating header above it. */
.land-hero__stage {
  scroll-margin-top: 6rem;
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 820px;
}

/* ── The beam ────────────────────────────────────────────────────────
   Lives in the stage's stacking context at z-index -1: over the atmosphere,
   under the panel; the copy above it is lifted one level so the letters
   cover the light instead of being washed by it. */
.land-hero__beam {
  position: absolute;
  left: 50%;
  bottom: calc(100% - 1px);
  z-index: -1;
  width: min(46rem, 92%);
  height: 46rem;
  transform: translateX(-50%);
  pointer-events: none;
  animation: land-beam-breathe 4s ease-in-out infinite;
}
.land-hero__beam > * {
  position: absolute;
}
.land-hero__beam-haze {
  inset: 0;
  background: radial-gradient(
    ellipse 34% 58% at 50% 100%,
    rgba(201, 161, 228, 0.22) 0%,
    rgba(245, 161, 107, 0.1) 42%,
    rgba(245, 161, 107, 0) 74%
  );
}
.land-hero__beam-glow {
  left: 50%;
  top: 0;
  bottom: 0;
  width: 9rem;
  margin-left: -4.5rem;
  background: linear-gradient(
    to top,
    rgba(255, 226, 204, 0.7) 0%,
    rgba(245, 161, 107, 0.42) 22%,
    rgba(201, 161, 228, 0.26) 58%,
    rgba(201, 161, 228, 0) 100%
  );
  filter: blur(26px);
}
/* Where the beam lands, the light spreads along the panel's top edge: a soft
   glow and nothing sharper. A bright edge stuck out past the chat's sides
   (RANCH-38), and a thin line with sparks looked like drops falling on the
   panel (RANCH-117). */
.land-hero__beam-pool {
  left: 50%;
  bottom: -0.75rem;
  width: 150%;
  height: 12rem;
  transform: translateX(-50%);
  background: radial-gradient(
    ellipse 50% 100% at 50% 100%,
    rgba(255, 240, 228, 0.95) 0%,
    rgba(245, 161, 107, 0.6) 16%,
    rgba(201, 161, 228, 0.2) 46%,
    rgba(201, 161, 228, 0) 72%
  );
}
@keyframes land-beam-breathe {
  0%,
  100% {
    opacity: 0.86;
  }
  50% {
    opacity: 1;
  }
}
@media (max-width: 640px) {
  .land-hero__beam {
    height: 38rem;
  }
  .land-hero__beam-pool {
    width: 110%;
    height: 7rem;
  }
}
.land-hero__strip {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.75rem 1.75rem;
  font-family: var(--land-mono);
  font-size: 0.72rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--land-text-3);
}
.land-hero__strip li {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
}
.land-hero__strip li + li::before {
  content: '';
  width: 2.5rem;
  height: 1px;
  background: var(--land-border-2);
  margin-right: 1rem;
}
@media (max-width: 640px) {
  .land-hero__strip {
    gap: 0.6rem 1.25rem;
  }
  .land-hero__strip li + li::before {
    display: none;
  }
}
.land-hero__strip .land-num {
  font-family: var(--land-pixel);
  font-size: 0.85rem;
  letter-spacing: 0;
  color: var(--land-orange);
}
</style>
