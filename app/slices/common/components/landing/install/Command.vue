<script setup lang="ts">
import { installCommand, type PackageManager } from '#common/utils/installSetup';

const managers: PackageManager[] = ['bun', 'npm'];
const pm = ref<PackageManager>('bun');
const command = computed(() => installCommand(pm.value));

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  try {
    await navigator.clipboard.writeText(command.value);
  } catch {
    // No clipboard (insecure origin, denied permission): the line stays selectable.
    return;
  }
  copied.value = true;
  trackEvent('install_prompt_copied'); // RANCH-89; a no-op with analytics off
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => (copied.value = false), 2000);
}
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <div class="land-cmd land-card">
    <div class="land-cmd__bar">
      <div class="land-cmd__tabs" role="tablist" :aria-label="$t('install.pm_label')">
        <button
          v-for="option in managers"
          :key="option"
          type="button"
          role="tab"
          class="land-cmd__tab"
          :aria-selected="pm === option"
          @click="pm = option"
        >
          {{ option }}
        </button>
      </div>
      <button type="button" class="land-cmd__copy" @click="copy">
        <Icon :name="copied ? 'check' : 'copy'" :size="14" />
        <span>{{ $t(copied ? 'install.copied' : 'install.copy') }}</span>
      </button>
    </div>
    <pre class="land-cmd__line"><code><span class="land-cmd__prompt" aria-hidden="true">$ </span>{{ command }}</code></pre>
    <!-- Announces the copy result; the button's own label changes for sighted readers. -->
    <span class="land-cmd__sr" aria-live="polite">{{ copied ? $t('install.copied') : '' }}</span>
  </div>
</template>

<style scoped>
.land-cmd {
  overflow: hidden;
}
.land-cmd__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 0.5rem 0.5rem 0.75rem;
  border-bottom: 1px solid var(--land-border);
}
.land-cmd__tabs {
  display: inline-flex;
  gap: 0.125rem;
}
.land-cmd__tab {
  min-height: 2rem;
  padding: 0 0.75rem;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--land-text-3);
  font-family: var(--land-mono);
  font-size: 0.78rem;
  cursor: pointer;
  transition: background-color 0.2s var(--land-ease), color 0.2s var(--land-ease);
}
.land-cmd__tab:hover {
  color: var(--land-text);
}
.land-cmd__tab[aria-selected='true'] {
  background: rgba(255, 255, 255, 0.08);
  color: var(--land-text);
}
.land-cmd__copy {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 2rem;
  padding: 0 0.85rem;
  border: 1px solid var(--land-border);
  border-radius: 999px;
  background: none;
  color: var(--land-text-2);
  font-size: 0.8rem;
  cursor: pointer;
  transition: color 0.2s var(--land-ease), border-color 0.2s var(--land-ease);
}
.land-cmd__copy:hover {
  color: var(--land-text);
  border-color: var(--land-border-2);
}
.land-cmd__tab:focus-visible,
.land-cmd__copy:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-cmd__line {
  margin: 0;
  padding: 1.1rem 1.25rem 1.2rem;
  overflow-x: auto;
  font-family: var(--land-mono);
  font-size: clamp(0.85rem, 0.8rem + 0.25vw, 1rem);
  color: var(--land-text);
}
.land-cmd__prompt {
  color: var(--land-orange);
  user-select: none;
}
.land-cmd__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
