<script setup lang="ts">
import { AGENT_NAME_MAX } from '#agent/utils/agentCreate';
import type { ITemplateCard } from '#template/domain/templateCard.types';
import { templateCover } from '#template/utils/templateCover';

/** The agent's name, seen at once in a sample of its chat. */
const props = defineProps<{
  template: ITemplateCard;
  ini: string;
  /** A refusal of the name, said by the API when the agent was to be made. */
  errorKey: string | null;
}>();
const emit = defineEmits<{ next: []; back: [] }>();
const name = defineModel<string>({ required: true });

const color = computed(() => templateCover(props.template.id, props.template.useCase).main);
</script>

<template>
  <form novalidate @submit.prevent="name.trim() && emit('next')">
    <h1 tabindex="-1">{{ $t('onboarding.agent.title') }}</h1>
    <div class="ob-cols">
      <div>
        <label for="ob-name">{{ $t('create.name_label') }}</label>
        <input
          id="ob-name"
          v-model="name"
          class="ob-field"
          :maxlength="AGENT_NAME_MAX"
          autocomplete="off"
          :placeholder="$t('create.name_placeholder')"
          :aria-invalid="errorKey ? 'true' : undefined"
          :aria-describedby="errorKey ? 'ob-name-error' : undefined"
        />
        <p v-if="errorKey" id="ob-name-error" role="alert" class="ob-error ob-error--field">
          {{ $t(errorKey, { max: AGENT_NAME_MAX }) }}
        </p>
        <section class="ob-chat" :aria-label="$t('onboarding.agent.sample_label')">
          <div class="ob-chat__head">
            <span class="ob-node ob-chat__ava" :style="{ borderColor: color }">{{ ini }}</span>
            <strong>{{ name.trim() || $t('onboarding.agent.yours') }}</strong>
            <span class="ob-chat__sample">{{ $t('onboarding.agent.sample') }}</span>
          </div>
          <div class="ob-chat__body">
            <div class="ob-chat__me">{{ $t('onboarding.agent.sample_question') }}</div>
            <div class="ob-chat__step"><Icon name="sparkle" :size="15" />{{ $t('onboarding.agent.sample_step') }}</div>
            <div class="ob-chat__it">
              {{ $t('onboarding.agent.sample_answer', { name: name.trim() || $t('onboarding.agent.yours'), what: template.description }) }}
            </div>
          </div>
        </section>
      </div>
      <aside class="ob-aside">
        <section>
          <h2>{{ $t('onboarding.agent.from_template') }}</h2>
          <OnboardingInside :template="template" />
          <p class="ob-note">{{ $t('onboarding.agent.from_template_note', { template: template.name }) }}</p>
        </section>
        <section>
          <h2>{{ $t('onboarding.agent.where') }}</h2>
          <div class="ob-chips">
            <span class="ob-chip"><Icon name="message-circle" :size="15" />{{ $t('onboarding.agent.where_console') }}</span>
            <span class="ob-chip"><Icon name="link" :size="15" />{{ $t('onboarding.agent.where_link') }}</span>
          </div>
          <p class="ob-note">{{ $t('onboarding.agent.where_note') }}</p>
        </section>
        <section>
          <h2>{{ $t('onboarding.agent.access') }}</h2>
          <span class="ob-chip"><Icon name="lock" :size="15" />{{ $t('onboarding.agent.private') }}</span>
          <p class="ob-note">{{ $t('onboarding.agent.private_note') }}</p>
        </section>
      </aside>
    </div>
    <div class="ob-actions">
      <button type="button" class="ob-ghost" @click="emit('back')">{{ $t('onboarding.back') }}</button>
      <button type="submit" class="ob-primary" :aria-disabled="!name.trim()">
        {{ $t(name.trim() ? 'onboarding.next' : 'onboarding.agent.missing') }}
      </button>
    </div>
  </form>
</template>
