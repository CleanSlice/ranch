<script setup lang="ts">
import type { AssistantReason } from '#onboarding/utils/wizard';

/**
 * In place of a first agent: the Ranch assistant, already on the person's
 * orbit, and why there is no agent of their own. An account the assistant is
 * closed to is told the reason alone.
 */
defineProps<{
  reason: AssistantReason;
  /** Null: this account does not reach the assistant. */
  name: string | null;
  ini: string;
}>();
const emit = defineEmits<{ open: []; back: [] }>();
</script>

<template>
  <div>
    <h1 tabindex="-1" class="ob-h1--lede">
      {{ name ? $t('onboarding.assistant.title', { name }) : $t('onboarding.assistant.title_none') }}
    </h1>
    <p class="ob-lede">
      {{ name ? $t(`onboarding.assistant.${reason}`, { name }) : $t(`onboarding.assistant.none_${reason}`) }}
    </p>
    <div v-if="name" class="ob-cols">
      <OnboardingStage :label="$t('onboarding.assistant.orbit_label', { name })" :ini="ini" :name="name" lit />
      <aside class="ob-aside">
        <section>
          <h2>{{ $t('onboarding.assistant.ask') }}</h2>
          <ul class="ob-asks">
            <li v-for="i in 3" :key="i">{{ $t(`onboarding.assistant.ask_${i}`) }}</li>
          </ul>
        </section>
        <section>
          <h2>{{ $t('onboarding.assistant.own_title') }}</h2>
          <p class="ob-note">{{ $t(`onboarding.assistant.own_${reason === 'no_room' ? 'no_room' : 'other'}`, { name }) }}</p>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <button type="button" class="ob-ghost" @click="emit('back')">{{ $t('onboarding.back') }}</button>
      <button type="button" class="ob-primary" @click="emit('open')">
        {{ $t(name ? 'onboarding.assistant.open_chat' : 'onboarding.assistant.open_ranch') }}
        <Icon name="arrow-right" :size="17" />
      </button>
    </div>
  </div>
</template>
