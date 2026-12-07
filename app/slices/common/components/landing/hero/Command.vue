<template>
  <!-- The one line that installs and starts Ranch, under the hero's buttons:
       a visitor who came to try it can copy it without leaving the first
       screen. The step-by-step version is /install. -->
  <div class="land-hero-cmd land-glass">
    <code class="land-hero-cmd__line"><span class="land-hero-cmd__prompt" aria-hidden="true">$ </span>{{ command }}</code>
    <button type="button" class="land-hero-cmd__copy" :aria-label="$t('install.copy')" @click="copy">
      <Icon :name="copied ? 'check' : 'copy'" :size="14" />
    </button>
    <NuxtLink to="/install" class="land-hero-cmd__more">
      {{ $t('hero.cmd_guide') }}
      <Icon name="arrow-right" :size="13" />
    </NuxtLink>
    <!-- Announces the copy result; the icon alone says it to sighted readers. -->
    <span class="land-hero-cmd__sr" aria-live="polite">{{ copied ? $t('install.copied') : '' }}</span>
  </div>
</template>

<script setup lang="ts">
import { quickStartCommand } from '#common/utils/installSetup';

const command = quickStartCommand();

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  try {
    await navigator.clipboard.writeText(command);
  } catch {
    // No clipboard (insecure origin, denied permission): the line stays selectable.
    return;
  }
  copied.value = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => (copied.value = false), 2000);
}
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<style scoped>
.land-hero-cmd {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  max-width: 100%;
  min-height: 2.5rem;
  padding: 0.3rem 0.45rem 0.3rem 0.95rem;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 0.8rem;
}
.land-hero-cmd__line {
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
  font-family: var(--land-mono);
  color: var(--land-text);
  scrollbar-width: none;
}
.land-hero-cmd__line::-webkit-scrollbar {
  display: none;
}
.land-hero-cmd__prompt {
  color: var(--land-orange);
}
.land-hero-cmd__copy {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.9rem;
  height: 1.9rem;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--land-text-2);
  cursor: pointer;
  transition:
    color 0.3s var(--land-ease),
    background-color 0.3s var(--land-ease);
}
.land-hero-cmd__copy:hover {
  color: var(--land-text);
  background: rgba(255, 255, 255, 0.14);
}
.land-hero-cmd__copy:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-hero-cmd__more {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding-right: 0.55rem;
  color: var(--land-text-2);
  text-decoration: none;
  white-space: nowrap;
  transition: color 0.3s var(--land-ease);
}
.land-hero-cmd__more:hover {
  color: var(--land-text);
}
.land-hero-cmd__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
@media (max-width: 480px) {
  .land-hero-cmd {
    width: 100%;
    font-size: 0.74rem;
  }
  .land-hero-cmd__line {
    flex: 1;
  }
  .land-hero-cmd__more {
    display: none;
  }
}
</style>
