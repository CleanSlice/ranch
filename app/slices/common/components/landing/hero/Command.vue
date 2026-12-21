<script setup lang="ts">
import {
  agentPromptParams,
  quickStartCommand,
  type InstallModes,
  type PackageManager,
} from '#common/utils/installSetup';

const { t } = useI18n();

/**
 * Two ways in (RANCH-74). The prompt is the default: pasted into a coding
 * agent it clones the repository, checks the tools and starts Ranch, so the
 * visitor's part is one paste. The manual line is the shell command for those
 * who would rather type it themselves.
 */
const modes: InstallModes[] = ['prompt', 'manual'];
const mode = ref<InstallModes>('prompt');
const pm = ref<PackageManager>('bun');

const prompt = computed(() => t('hero.agent_prompt', { ...agentPromptParams() }));
const command = computed(() => quickStartCommand(pm.value));

function pick(next: InstallModes) {
  mode.value = next;
  copied.value = false;
}

function flipPm() {
  pm.value = pm.value === 'bun' ? 'npm' : 'bun';
  copied.value = false;
}

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  try {
    await navigator.clipboard.writeText(mode.value === 'prompt' ? prompt.value : command.value);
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
  <!-- The way to install Ranch, under the hero's buttons: a prompt for a
       coding agent or the shell line, copied without leaving the first
       screen. The step-by-step version is /install. -->
  <div class="land-hero-cmd" :data-install-mode="mode">
    <div class="land-hero-cmd__bar land-glass">
      <div class="land-hero-cmd__modes" role="group" :aria-label="$t('hero.install_label')">
        <button
          v-for="option in modes"
          :key="option"
          type="button"
          class="land-hero-cmd__mode"
          :aria-pressed="mode === option ? 'true' : 'false'"
          :data-install-pick="option"
          @click="pick(option)"
        >
          {{ $t(option === 'prompt' ? 'hero.install_prompt' : 'hero.install_manual') }}
        </button>
      </div>

      <!-- The whole prompt is in the line; the bar shows its start. -->
      <p v-if="mode === 'prompt'" class="land-hero-cmd__line" :title="prompt">
        <span class="land-hero-cmd__mark" aria-hidden="true">›</span>
        <span class="land-hero-cmd__text">{{ prompt }}</span>
      </p>
      <div v-else class="land-hero-cmd__line">
        <!-- bun or npm, as on the install page: the same two, the same default. -->
        <button
          type="button"
          class="land-hero-cmd__pm"
          :aria-label="`${$t('install.pm_label')}: ${pm}`"
          data-install-pm
          @click="flipPm"
        >
          {{ pm }}
          <Icon name="arrow-left-right" :size="11" aria-hidden="true" />
        </button>
        <code class="land-hero-cmd__text"><span class="land-hero-cmd__mark" aria-hidden="true">$ </span>{{ command }}</code>
      </div>

      <button
        type="button"
        class="land-hero-cmd__copy"
        :class="{ 'is-lit': mode === 'prompt' }"
        data-install-copy
        @click="copy"
      >
        <Icon :name="copied ? 'check' : 'copy'" :size="14" aria-hidden="true" />
        <!-- Every label in one cell, one shown: the button keeps the width of
             the longest, so the bar does not jump when the mode changes. -->
        <span class="land-hero-cmd__labels">
          <span :class="{ 'is-on': !copied && mode === 'prompt' }">{{ $t('hero.copy_prompt') }}</span>
          <span :class="{ 'is-on': !copied && mode === 'manual' }">{{ $t('hero.copy_cmd') }}</span>
          <span :class="{ 'is-on': copied }">{{ $t('hero.copied') }}</span>
        </span>
      </button>
    </div>

    <p class="land-hero-cmd__caption">
      {{ $t(mode === 'prompt' ? 'hero.caption_prompt' : 'hero.caption_manual') }}
      <NuxtLinkLocale to="/install" class="land-hero-cmd__more">
        {{ $t('hero.cmd_guide') }}
        <Icon name="arrow-right" :size="13" aria-hidden="true" />
      </NuxtLinkLocale>
    </p>
    <!-- Announces the copy result to a screen reader. -->
    <span class="land-hero-cmd__sr" aria-live="polite">{{ copied ? $t('hero.copied') : '' }}</span>
  </div>
</template>

<style scoped>
.land-hero-cmd {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.65rem;
  max-width: 100%;
}
.land-hero-cmd__bar {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  max-width: 100%;
  min-height: 2.875rem;
  padding: 0 0.375rem;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4);
}
.land-hero-cmd__modes {
  flex: none;
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
}
.land-hero-cmd__mode {
  height: 2rem;
  padding: 0 0.875rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--land-text-3);
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 0.2s var(--land-ease),
    color 0.2s var(--land-ease);
}
.land-hero-cmd__mode:hover {
  color: var(--land-text);
}
.land-hero-cmd__mode[aria-pressed='true'] {
  background: var(--land-text);
  color: #160f19;
}
.land-hero-cmd__line {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 29.375rem;
  min-width: 0;
  margin: 0;
  font-family: var(--land-mono);
  font-size: 0.8125rem;
  color: var(--land-text-2);
  white-space: nowrap;
}
.land-hero-cmd__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: inherit;
}
.land-hero-cmd__mark {
  color: var(--land-orange);
}
p.land-hero-cmd__line .land-hero-cmd__mark {
  flex: none;
}
.land-hero-cmd__pm {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.625rem;
  padding: 0 0.5625rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: transparent;
  color: var(--land-text-3);
  font: 500 0.75rem var(--land-mono);
  cursor: pointer;
  transition:
    color 0.2s var(--land-ease),
    border-color 0.2s var(--land-ease);
}
.land-hero-cmd__pm:hover {
  color: var(--land-text);
  border-color: rgba(255, 255, 255, 0.24);
}
.land-hero-cmd__copy {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  height: 2.125rem;
  padding: 0 0.875rem;
  border: 0;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--land-text);
  font-size: 0.8125rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.2s var(--land-ease),
    color 0.2s var(--land-ease),
    filter 0.2s var(--land-ease);
}
.land-hero-cmd__labels {
  display: grid;
  justify-items: center;
}
.land-hero-cmd__labels > span {
  grid-area: 1 / 1;
  visibility: hidden;
}
.land-hero-cmd__labels > span.is-on {
  visibility: visible;
}
.land-hero-cmd__copy:hover {
  background: rgba(255, 255, 255, 0.14);
}
.land-hero-cmd__copy.is-lit {
  background: var(--land-orange);
  color: #1a1220;
}
.land-hero-cmd__copy.is-lit:hover {
  filter: brightness(1.08);
}
.land-hero-cmd__mode:focus-visible,
.land-hero-cmd__pm:focus-visible,
.land-hero-cmd__copy:focus-visible,
.land-hero-cmd__more:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-hero-cmd__caption {
  margin: 0;
  max-width: 40rem;
  font-size: 0.8125rem;
  line-height: 1.5;
  /* Over the hero's light: the brighter text tone and a soft shadow keep it
     readable where the beam crosses it. */
  color: var(--land-text-2);
  text-shadow: 0 1px 10px rgba(11, 8, 14, 0.9);
  text-align: center;
  text-wrap: balance;
}
.land-hero-cmd__more {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--land-text-2);
  text-decoration: underline;
  text-underline-offset: 3px;
  white-space: nowrap;
  transition: color 0.2s var(--land-ease);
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
/* Narrow screens: the switch, the line and the copy button, one row each,
   all full width. */
@media (max-width: 760px) {
  .land-hero-cmd,
  .land-hero-cmd__bar {
    width: 100%;
  }
  .land-hero-cmd__bar {
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
    padding: 0.375rem;
    border-radius: 1.375rem;
  }
  .land-hero-cmd__mode {
    flex: 1;
  }
  .land-hero-cmd__line {
    width: auto;
    min-height: 2.5rem;
    padding: 0 0.5rem;
  }
  .land-hero-cmd__copy {
    justify-content: center;
    height: 2.5rem;
  }
  /* Full width already: only the shown label takes room. */
  .land-hero-cmd__labels > span:not(.is-on) {
    display: none;
  }
}
</style>
