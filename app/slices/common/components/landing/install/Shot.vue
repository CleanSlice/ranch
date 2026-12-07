<script setup lang="ts">
const props = defineProps<{
  /** Path under /public with `{locale}` where the language goes, e.g. `/landing/install/console.{locale}.webp`. */
  pattern: string;
  /** Languages that have their own image; any other falls back to the first. */
  locales: string[];
  question: string;
  alt: string;
  note?: string;
  width: number;
  height: number;
}>();

const { locale, t } = useI18n();
const src = computed(() => {
  const code = props.locales.includes(locale.value) ? locale.value : props.locales[0]!;
  return props.pattern.replace('{locale}', code);
});
const openLabel = computed(() => `${props.alt}. ${t('install.open_full')}`);
</script>

<template>
  <!-- One screenshot with the question it answers above it. The image is
       picked by language when a localized copy exists. -->
  <figure class="land-shot">
    <figcaption class="land-shot__q">
      <span class="land-shot__dot" aria-hidden="true" />{{ question }}
    </figcaption>
    <a :href="src" target="_blank" rel="noopener" class="land-shot__frame land-card" :aria-label="openLabel">
      <img :src="src" :alt="alt" :width="width" :height="height" loading="lazy" decoding="async">
    </a>
    <p v-if="note" class="land-shot__note">{{ note }}</p>
  </figure>
</template>

<style scoped>
.land-shot {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.land-shot__q {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  font-family: var(--land-mono);
  font-size: 0.74rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--land-text-2);
}
.land-shot__dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
  background: var(--land-orange);
  box-shadow: 0 0 10px rgba(245, 161, 107, 0.8);
}
.land-shot__frame {
  display: block;
  overflow: hidden;
  padding: 0.35rem;
  transition: border-color 0.3s var(--land-ease), transform 0.4s var(--land-ease);
}
.land-shot__frame:hover {
  border-color: rgba(255, 255, 255, 0.22);
  transform: translateY(-2px);
}
.land-shot__frame:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 3px;
}
.land-shot__frame img {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 0.95rem;
}
.land-shot__note {
  margin: 0;
  font-size: 0.8rem;
  color: var(--land-text-3);
}
</style>
