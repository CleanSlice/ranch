<script setup lang="ts">
import { AGENT_GUIDE_URL, agentPromptParams } from '#common/utils/installSetup';

const { t } = useI18n();

/**
 * The other way in (RANCH-27): the same prompt the landing's first screen
 * copies (RANCH-74), for a visitor who would rather hand the steps below to a
 * coding agent. The prompt points to AGENTS.md, so the steps the agent runs
 * stay in one place.
 */
const prompt = computed(() => t('hero.agent_prompt', { ...agentPromptParams() }));

const copied = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
async function copy() {
  try {
    await navigator.clipboard.writeText(prompt.value);
  } catch {
    // No clipboard (insecure origin, denied permission): the text stays selectable.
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
  <div class="land-inst-agent land-card" data-install-agent>
    <div class="land-inst-agent__head">
      <Icon name="bot" :size="16" class="land-inst-agent__icon" />
      <p class="land-inst-agent__title">{{ $t('install.agent_title') }}</p>
      <button type="button" class="land-inst-agent__copy" data-install-agent-copy @click="copy">
        <Icon :name="copied ? 'check' : 'copy'" :size="14" />
        <span>{{ $t(copied ? 'install.copied' : 'install.agent_copy') }}</span>
      </button>
    </div>
    <p class="land-inst-agent__body">{{ $t('install.agent_body') }}</p>
    <!-- The whole prompt is here and selectable; three lines show its start. -->
    <p class="land-inst-agent__prompt" :title="prompt" :aria-label="$t('install.agent_label')">
      <span class="land-inst-agent__clamp"><span aria-hidden="true" class="land-inst-agent__mark">›</span>{{ prompt }}</span>
    </p>
    <a :href="AGENT_GUIDE_URL" target="_blank" rel="noopener" class="land-inst-agent__guide">
      {{ $t('install.agent_guide') }}<Icon name="arrow-up-right" :size="13" />
    </a>
    <span class="land-inst-agent__sr" aria-live="polite">{{ copied ? $t('install.copied') : '' }}</span>
  </div>
</template>

<style scoped>
.land-inst-agent {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  width: 100%;
  max-width: 40rem;
  padding: 1rem 1.1rem 1.1rem;
}
.land-inst-agent__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}
.land-inst-agent__icon {
  flex: none;
  color: var(--land-orange);
}
/* Narrow screens put the copy button on its own line rather than squeeze the title. */
.land-inst-agent__title {
  flex: 1 1 14rem;
  min-width: 0;
  margin: 0;
  font-size: 0.98rem;
  font-weight: 600;
  color: var(--land-text);
}
.land-inst-agent__copy {
  flex: none;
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
.land-inst-agent__copy:hover {
  color: var(--land-text);
  border-color: var(--land-border-2);
}
.land-inst-agent__copy:focus-visible,
.land-inst-agent__guide:focus-visible {
  outline: 2px solid var(--land-orange);
  outline-offset: 2px;
}
.land-inst-agent__body {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.55;
  color: var(--land-text-2);
}
.land-inst-agent__prompt {
  margin: 0;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--land-border);
  border-radius: 0.75rem;
  background: rgba(19, 14, 25, 0.55);
  font-family: var(--land-mono);
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--land-text-3);
}
/* The clamp sits inside the padding, so no half line shows under the third. */
.land-inst-agent__clamp {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.land-inst-agent__mark {
  margin-right: 0.45rem;
  color: var(--land-orange);
  user-select: none;
}
.land-inst-agent__guide {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  align-self: flex-start;
  font-size: 0.84rem;
  color: var(--land-text-3);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.land-inst-agent__guide:hover {
  color: var(--land-text);
}
.land-inst-agent__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
