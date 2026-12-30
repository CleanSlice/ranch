<script setup lang="ts">
import type { IAgentAnswers } from '#agentChannel/domain';
import { isChannelTokenShape } from '#agentChannel/utils/channelTokenShape';
import {
  MESSENGER_COPY,
  willAnswerKey,
  type IRefusalSaid,
} from '#agentChannel/utils/messengerCopy';
import type { IMessenger } from '#agentChannel/utils/messengers';

/**
 * A messenger's step in the Connections window (RANCH-126): where its token
 * comes from, and the one field for it. It connects a messenger and replaces
 * the token of one that is connected. Nothing else is asked: admin chat ids
 * are an operator's, and who the bot answers is said, not chosen.
 *
 * The step saves nothing itself: the token goes up to the window, which
 * saves it and applies the change. A refused save is one line above the
 * buttons, and the step stays as it was.
 */
const props = defineProps<{
  messenger: IMessenger;
  /** The messenger is connected: an empty field keeps its token. */
  editing: boolean;
  /** null until the state read has answered. */
  answers: IAgentAnswers | null;
  /** The window is saving the token, or reading what became of it. */
  busy: boolean;
  refusal: IRefusalSaid | null;
}>();

const emit = defineEmits<{
  submit: [botToken: string];
  /** The token was changed: a refusal was about the one that was sent. */
  typed: [];
  back: [];
}>();

const copy = computed(() => MESSENGER_COPY[props.messenger.type]);
// Names and code, the same in every language: placeholders of the sentences.
const names = computed(() => ({
  name: props.messenger.name,
  provider: copy.value.provider,
  command: props.messenger.guideCommand,
}));

// The token is this step's alone, and only while it is on screen: the store
// never holds it, and the step is gone once the save is taken.
const token = ref('');

// Typed text that is not shaped like a token is not sent: the API would
// refuse it.
const misshaped = computed(() => {
  const typed = token.value.trim();
  return typed !== '' && !isChannelTokenShape(typed);
});
const canSubmit = computed(
  () => !props.busy && !misshaped.value && token.value.trim() !== '',
);

function onSubmit() {
  if (canSubmit.value) emit('submit', token.value.trim());
}
</script>

<template>
  <form class="flex min-h-0 flex-1 flex-col" novalidate data-connection-step @submit.prevent="onSubmit">
    <!-- What scrolls: the buttons below stay in reach on a phone. -->
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
      <div class="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
        <ol class="m-0 list-decimal space-y-1 pl-5">
          <li v-for="step in copy.guide" :key="step">{{ $t(step, names) }}</li>
        </ol>
        <a
          :href="messenger.guideUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-2.5 inline-flex min-h-9 items-center gap-1.5 rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <Icon name="external-link" :size="14" aria-hidden="true" />
          {{ $t(copy.guideLink, names) }}
          <span class="sr-only">{{ $t('channel.opens_new_tab') }}</span>
        </a>
      </div>

      <div class="flex flex-col gap-1.5">
        <label for="agent-channel-token" class="text-sm font-medium">
          {{ $t(copy.fieldLabel) }}
          <span v-if="!editing" class="text-rose-400" aria-hidden="true">*</span>
        </label>
        <!-- 16 px on a phone: a smaller field makes its browser zoom in. -->
        <input
          id="agent-channel-token"
          v-model="token"
          type="password"
          autocomplete="new-password"
          :data-secret-field="messenger.field"
          :required="!editing"
          :placeholder="editing ? undefined : copy.tokenSample"
          :disabled="busy"
          :aria-invalid="misshaped ? 'true' : undefined"
          :aria-describedby="misshaped ? 'agent-channel-token-error agent-channel-token-hint' : 'agent-channel-token-hint'"
          class="h-11 w-full rounded-[11px] border border-white/12 bg-[#120d17] px-3 font-mono text-base outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-primary/60 disabled:opacity-60 sm:text-sm"
          :class="misshaped && 'border-rose-500/60'"
          @input="emit('typed')"
        />
        <p v-if="misshaped" id="agent-channel-token-error" class="m-0 text-xs text-rose-400">
          {{ $t(copy.fieldMisshaped) }}
        </p>
        <p v-if="editing" class="m-0 text-xs text-muted-foreground" data-connection-token-stored>
          {{ $t('channel.token_stored') }}
        </p>
        <p id="agent-channel-token-hint" class="m-0 text-xs text-muted-foreground">
          {{ $t('channel.checked_first', names) }}
        </p>
      </div>

      <!-- Who the bot will answer, as the agent stands: connecting changes
           nothing of it. The rule's name is the runtime's, as received. -->
      <p v-if="answers" class="m-0 text-sm text-muted-foreground" data-connection-will-answer>
        {{ $t(willAnswerKey(answers), { rule: answers.runtimeName ?? $t('channel.unnamed') }) }}
      </p>
      <p class="m-0 text-sm text-muted-foreground">{{ $t('channel.away_connect') }}</p>
    </div>

    <div class="shrink-0 border-t border-white/[0.07] px-5 py-4">
      <!-- The server's own sentence is shown as received. -->
      <p v-if="refusal" role="alert" class="m-0 mb-3 break-words text-sm text-rose-400" data-submit-error>
        {{ refusal.key ? $t(refusal.key, names) : refusal.message }}
      </p>
      <div class="flex items-center justify-between gap-2">
        <button
          type="button"
          class="h-11 shrink-0 rounded-xl px-4 text-sm font-medium transition-colors hover:bg-white/[0.07] disabled:opacity-50"
          :disabled="busy"
          data-connection-back
          @click="emit('back')"
        >
          {{ $t('channel.back') }}
        </button>
        <button
          type="submit"
          class="inline-flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[#ffb887] disabled:opacity-50"
          :disabled="!canSubmit"
          data-connection-submit
        >
          <Icon v-if="busy" name="loader-2" :size="14" class="animate-spin" />
          <span class="truncate">
            {{ busy ? $t('channel.saving') : editing ? $t('channel.save') : $t('channel.connect_to', { name: messenger.name }) }}
          </span>
        </button>
      </div>
    </div>
  </form>
</template>
