<script setup lang="ts">
import type { IAgentAnswers, IAgentChannel } from '#agentChannel/domain';
import type { ConnectionAction, IConnectionView } from '#agentChannel/utils/connectionView';
import { MESSENGER_COPY, answersKey } from '#agentChannel/utils/messengerCopy';
import type { IMessenger } from '#agentChannel/utils/messengers';

/**
 * One messenger of the Connections list (RANCH-126): a plus while it is not
 * connected; the bot, its state and who it answers once it is. The row holds
 * nothing of its own: every action is asked of the window above it.
 *
 * Who the bot answers is shown and not changed here: that choice is an
 * operator's, in the admin console. A disconnect is asked about in the row
 * itself, so the window stays one dialog.
 */
const props = defineProps<{
  messenger: IMessenger;
  /** null: the messenger is not connected. */
  channel: IAgentChannel | null;
  /** null: not connected, and the server names no state for it. */
  view: IConnectionView | null;
  /** null until the state read has answered. */
  answers: IAgentAnswers | null;
  /** What the row offers (`connectionOffers`). */
  offers: ConnectionAction[];
  /** The window is applying a change: nothing else is started meanwhile. */
  busy: boolean;
  /** The disconnect is being asked about. */
  confirming: boolean;
  /** The agent's runtime named `messenger_access`: a person confirms their own chat, and a disconnect forgets who was let in. */
  messengerAccess: boolean;
}>();

const emit = defineEmits<{
  connect: [];
  edit: [];
  restart: [];
  recheck: [];
  disconnect: [];
  confirm: [];
  cancel: [];
}>();

const copy = computed(() => MESSENGER_COPY[props.messenger.type]);
const acts = computed(() => props.offers.some((offer) => offer !== 'connect'));

// The button that asked is gone once the question is drawn: the focus goes
// to the answer that changes nothing.
const cancel = ref<HTMLButtonElement | null>(null);
watch(
  () => props.confirming,
  (asked) => {
    if (asked) void nextTick(() => cancel.value?.focus());
  },
);

const BUTTON =
  'inline-flex h-9 items-center gap-1.5 rounded-[10px] border px-3 text-[13.5px] font-medium transition-colors disabled:opacity-60';
const PLAIN = `${BUTTON} border-white/[0.08] bg-[#221929] hover:bg-[#2a2131]`;
const MAIN = `${BUTTON} border-transparent bg-primary font-semibold text-primary-foreground hover:bg-[#ffb887]`;
const DANGER = `${BUTTON} border-transparent text-[#f58f85] hover:bg-[rgba(232,104,92,0.14)]`;
</script>

<template>
  <div
    class="flex flex-col gap-3 rounded-[14px] border border-white/10 bg-[#17111c] p-3"
    :data-connection="messenger.type"
    :data-connection-state="view?.state"
  >
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span class="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-white/[0.06] text-primary">
        <AgentChannelMark :type="messenger.type" />
      </span>
      <!-- The basis sends the state to a line of its own on a phone, where the
           bot's handle would otherwise break in the middle of a word. -->
      <div class="min-w-0 flex-1 basis-32">
        <p class="m-0 text-sm font-medium">{{ messenger.name }}</p>
        <p v-if="!channel" class="m-0 text-xs text-muted-foreground">{{ $t(copy.summary) }}</p>
        <p v-else-if="view?.handle" class="m-0 break-all text-xs text-muted-foreground" data-connection-handle>
          @{{ view.handle }}
        </p>
      </div>
      <!-- The words say the state; the dot only repeats "Connected". -->
      <p
        v-if="view"
        role="status"
        class="m-0 flex items-center gap-1.5 text-xs"
        :class="view.state === 'refused' ? 'text-rose-400' : 'text-muted-foreground'"
      >
        <span
          v-if="view.state === 'connected'"
          class="h-2 w-2 flex-none rounded-full bg-emerald-500"
          aria-hidden="true"
        />
        {{ $t(view.wordsKey, { name: messenger.name }) }}
      </p>
      <button
        v-if="offers.includes('connect')"
        type="button"
        class="grid h-9 w-9 flex-none place-items-center rounded-full border border-white/[0.12] bg-[#221929] transition-colors hover:bg-[#2a2131] disabled:opacity-60"
        :aria-label="$t('channel.connect_to', { name: messenger.name })"
        :title="$t('channel.connect_to', { name: messenger.name })"
        :disabled="busy"
        data-connection-add
        @click="emit('connect')"
      >
        <Icon name="plus" :size="16" aria-hidden="true" />
      </button>
    </div>

    <p v-if="view?.hintKey" class="m-0 text-xs text-muted-foreground">{{ $t(view.hintKey) }}</p>

    <div
      v-if="channel && answers"
      class="flex flex-col gap-1 border-t border-white/[0.07] pt-3"
      data-connection-answers
    >
      <p class="m-0 text-xs text-muted-foreground">{{ $t('channel.answers_label') }}</p>
      <!-- The rule's name is the runtime's own: shown as received. -->
      <p class="m-0 break-words text-sm font-medium">
        {{ $t(answersKey(answers), { rule: answers.runtimeName ?? $t('channel.unnamed') }) }}
      </p>
      <!-- Only a runtime that named `messenger_access` takes a code from a
           person Ranch signed in; on any other an administrator lets in. -->
      <p v-if="answers.rule === 'let_in'" class="m-0 text-xs text-muted-foreground">
        {{ $t(messengerAccess ? 'channel.let_in_how' : 'channel.let_in_how_admin') }}
      </p>
      <p v-if="answers.chosen" class="m-0 text-xs font-medium" data-connection-answers-waiting>
        {{ $t('channel.answers_changes') }}
      </p>
    </div>

    <!-- The question a disconnect is confirmed under, in the row's own place. -->
    <div
      v-if="confirming"
      class="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-[#120d17] p-3"
      role="group"
      :aria-label="$t('channel.disconnect_title', { name: messenger.name })"
      data-connection-confirm
    >
      <p class="m-0 text-sm font-medium">
        {{ $t('channel.disconnect_title', { name: messenger.name }) }}
      </p>
      <!-- Joined here: a space between two interpolations is condensed away. -->
      <p class="m-0 text-[13px] leading-snug text-[#cfc5d3]">
        {{
          [
            $t('channel.disconnect_stops'),
            $t('channel.disconnect_away'),
            messengerAccess ? $t('channel.disconnect_codes') : '',
          ]
            .filter(Boolean)
            .join(' ')
        }}
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          :class="`${BUTTON} border-transparent bg-[#e8685c] font-semibold text-[#1b0b0a] hover:opacity-90`"
          :disabled="busy"
          data-connection-confirm-yes
          @click="emit('confirm')"
        >
          <Icon v-if="busy" name="loader-2" :size="14" class="animate-spin" />
          {{ $t('channel.disconnect') }}
        </button>
        <button ref="cancel" type="button" :class="PLAIN" :disabled="busy" @click="emit('cancel')">
          {{ $t('channel.cancel') }}
        </button>
      </div>
    </div>

    <div v-else-if="acts" class="flex flex-wrap items-center gap-2">
      <button
        v-if="offers.includes('edit')"
        type="button"
        :class="view?.state === 'refused' ? MAIN : PLAIN"
        :disabled="busy"
        data-connection-edit
        @click="emit('edit')"
      >
        {{ $t('channel.edit') }}
      </button>
      <button
        v-if="offers.includes('restart')"
        type="button"
        :class="PLAIN"
        :disabled="busy"
        data-connection-restart
        @click="emit('restart')"
      >
        {{ $t('chat.restart') }}
      </button>
      <button
        v-if="offers.includes('recheck')"
        type="button"
        :class="PLAIN"
        :disabled="busy"
        data-connection-recheck
        @click="emit('recheck')"
      >
        {{ $t('channel.check_again') }}
      </button>
      <button
        v-if="offers.includes('disconnect')"
        type="button"
        :class="`${DANGER} ml-auto`"
        :disabled="busy"
        data-connection-disconnect
        @click="emit('disconnect')"
      >
        {{ $t('channel.disconnect') }}
      </button>
    </div>
  </div>
</template>
