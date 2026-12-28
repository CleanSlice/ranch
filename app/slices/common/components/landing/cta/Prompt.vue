<script setup lang="ts">
/**
 * The closing section's one action: the install prompt, copied (RANCH-117).
 *
 * What will be copied is shown above the button, under the pointer and on
 * keyboard focus. Plain CSS opens the panel: the installed tooltip and hover
 * card close when the page scrolls, and tabbing to a button below the fold
 * scrolls the page. Escape closes it until the pointer or the focus comes
 * again. A touch screen has a line under the button instead.
 */
const { prompt, copied, failed, copy } = useInstallPrompt('closing');
const tools = ['claude-code', 'codex', 'cursor'] as const;

const uid = useId();
const pasteId = `land-cta-paste-${uid}`;
const failedId = `land-cta-failed-${uid}`;

const dismissed = ref(false);
const field = ref<HTMLTextAreaElement | null>(null);

async function onCopy() {
  await copy();
  if (!failed.value) return;
  // The browser refused: hand over the text itself, ready to be copied.
  await nextTick();
  field.value?.focus();
  field.value?.select();
  field.value?.scrollTo(0, 0);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') dismissed.value = true;
}
// On the window: a panel opened by the pointer has no focus in it.
onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="land-cta-prompt">
    <div
      class="land-cta-prompt__anchor"
      :class="{ 'is-dismissed': dismissed }"
      @pointerenter="dismissed = false"
      @focusin="dismissed = false"
    >
      <button
        type="button"
        class="land-btn land-btn--main"
        :aria-describedby="pasteId"
        data-closing-copy
        @click="onCopy"
      >
        <span class="land-cta-prompt__marks">
          <LandingBrandMark v-for="tool in tools" :key="tool" :name="tool" :size="18" />
        </span>
        <!-- Both labels in one cell, one shown: the button keeps its width. -->
        <span class="land-cta-prompt__labels">
          <span :class="{ 'is-on': !copied }">{{ $t('final.copy') }}</span>
          <span :class="{ 'is-on': copied }">{{ $t('hero.copied') }}</span>
        </span>
      </button>
      <!-- The padding under the panel belongs to it, so the pointer can go from
           the button into the panel without leaving either. -->
      <div class="land-cta-prompt__preview" data-closing-preview>
        <div class="land-cta-prompt__panel">
          <p class="land-cta-prompt__title">{{ $t('final.preview_title') }}</p>
          <p class="land-cta-prompt__text">{{ prompt }}</p>
          <p :id="pasteId" class="land-cta-prompt__paste">{{ $t('final.paste') }}</p>
        </div>
      </div>
    </div>

    <p class="land-cta-prompt__touch">{{ $t('final.touch_hint') }} {{ $t('final.paste') }}</p>

    <div v-if="failed" class="land-cta-prompt__failed">
      <p :id="failedId">{{ $t('final.copy_failed') }}</p>
      <textarea
        ref="field"
        class="land-cta-prompt__field"
        readonly
        rows="6"
        :value="prompt"
        :aria-label="$t('final.preview_title')"
        :aria-describedby="failedId"
      />
    </div>
    <!-- Announces the copy result to a screen reader. -->
    <span class="land-cta-prompt__sr" aria-live="polite">{{ copied ? $t('hero.copied') : '' }}</span>
  </div>
</template>

<style scoped>
.land-cta-prompt {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  max-width: 100%;
}
.land-cta-prompt__anchor {
  position: relative;
}
.land-cta-prompt__marks {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}
.land-cta-prompt__labels {
  display: grid;
  justify-items: center;
}
.land-cta-prompt__labels > span {
  grid-area: 1 / 1;
  visibility: hidden;
}
.land-cta-prompt__labels > span.is-on {
  visibility: visible;
}
/* Above the demo chat and the cookie notice (60) and the open video (70). */
.land-cta-prompt__preview {
  position: absolute;
  z-index: 80;
  bottom: 100%;
  left: 50%;
  width: min(30rem, 100vw - 2rem);
  padding-bottom: 0.875rem;
  transform: translateX(-50%);
  visibility: hidden;
  opacity: 0;
  transition:
    opacity 0.15s var(--land-ease),
    visibility 0.15s;
}
/* A pointer that only passes by does not flash the panel. */
.land-cta-prompt__anchor:not(.is-dismissed):hover .land-cta-prompt__preview {
  visibility: visible;
  opacity: 1;
  transition-delay: 120ms;
}
.land-cta-prompt__anchor:not(.is-dismissed) .land-btn:focus-visible ~ .land-cta-prompt__preview {
  visibility: visible;
  opacity: 1;
  transition-delay: 0ms;
}
.land-cta-prompt__panel {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 1rem 1.1rem 1.1rem;
  border: 1px solid var(--land-border-2);
  border-radius: 1rem;
  background: var(--land-surface);
  box-shadow:
    var(--land-rim),
    0 -8px 32px -4px rgba(0, 0, 0, 0.6);
  text-align: left;
}
.land-cta-prompt__title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--land-text);
}
.land-cta-prompt__text {
  display: -webkit-box;
  -webkit-line-clamp: 6;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  margin: 0;
  font-family: var(--land-mono);
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--land-text-2);
}
.land-cta-prompt__paste,
.land-cta-prompt__touch {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--land-text-2);
}
.land-cta-prompt__touch {
  display: none;
  max-width: 24rem;
  text-align: center;
  text-wrap: balance;
}
@media (hover: none) {
  .land-cta-prompt__preview {
    display: none;
  }
  .land-cta-prompt__touch {
    display: block;
  }
}
.land-cta-prompt__failed {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  width: min(36rem, 100%);
  font-size: 0.875rem;
  color: var(--land-text);
}
.land-cta-prompt__failed p {
  margin: 0;
}
.land-cta-prompt__field {
  width: 100%;
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--land-border-2);
  border-radius: 0.75rem;
  background: var(--land-bg-2);
  color: var(--land-text);
  font-family: var(--land-mono);
  font-size: 0.78rem;
  line-height: 1.5;
  resize: vertical;
}
.land-cta-prompt__field:focus-visible {
  outline: 2px solid var(--land-text);
  outline-offset: 2px;
}
.land-cta-prompt__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
