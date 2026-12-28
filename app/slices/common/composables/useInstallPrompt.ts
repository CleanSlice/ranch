import { computed } from 'vue';
import { trackEvent } from '#analytics/composables/useAnalytics';
import { agentPromptParams, type InstallPromptPlaces } from '#common/utils/installSetup';
import { useCopyText } from './useCopyText';

/**
 * The install prompt for a coding agent, in the language of the page, and the
 * one way to copy it (RANCH-117): the hero, the closing section and the
 * install guide give the same text, and a copy that worked is counted with
 * its place.
 */
export function useInstallPrompt(place: InstallPromptPlaces) {
  const { t } = useI18n();
  const prompt = computed(() => t('hero.agent_prompt', { ...agentPromptParams() }));
  const { copied, failed, copy: copyText, reset } = useCopyText();

  async function copy() {
    if (await copyText(prompt.value)) trackEvent('install_prompt_copied', { place });
  }

  return { prompt, copied, failed, copy, reset };
}
