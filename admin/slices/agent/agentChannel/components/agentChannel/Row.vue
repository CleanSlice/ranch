<script setup lang="ts">
import { computed } from 'vue';
import { IconPlus } from '@tabler/icons-vue';
import type {
  AnswerRule,
  IAgentAnswers,
  IAgentChannel,
} from '#agentChannel/stores/agentChannel';
import type { IMessenger } from '#agentChannel/utils/messengers';
import {
  connectionAction,
  type IConnectionView,
} from '#agentChannel/utils/connectionView';
import {
  ANSWER_WORDS,
  MESSENGER_COPY,
  answersWords,
  letInHowWords,
} from '#agentChannel/utils/messengerCopy';
import { Button } from '#theme/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '#theme/components/ui/select';

/**
 * One messenger of the Connections list (RANCH-126): a plus while it is not
 * connected; the bot, its state and who it answers once it is. The row holds
 * nothing of its own: every action is asked of the list above it.
 */
const props = defineProps<{
  messenger: IMessenger;
  /** null: the messenger is not connected. */
  channel: IAgentChannel | null;
  /** null: not connected, and the server names no state for it. */
  view: IConnectionView | null;
  /** null until the state read has answered. */
  answers: IAgentAnswers | null;
  busy: boolean;
  /** False while the page's banner offers the restart, or the agent is already starting: the row then has no button for it. */
  restartOffered: boolean;
  /** The agent's runtime named `messenger_access`: a person who uses the agent in Ranch confirms their own chat. */
  messengerAccess: boolean;
}>();

const emit = defineEmits<{
  connect: [];
  edit: [];
  disconnect: [];
  answers: [rule: AnswerRule];
  restart: [];
  recheck: [];
}>();

const copy = computed(() => MESSENGER_COPY[props.messenger.type]);
const action = computed(() =>
  props.view ? connectionAction(props.view, props.restartOffered) : null,
);

// The rule the select marks: a choice that waits for the restart, else the
// rule in force. Never undefined, which would let the select keep a pick of
// its own after a confirmation was cancelled.
const marked = computed(() => {
  const rule = props.answers?.chosen ?? props.answers?.rule;
  return rule === 'everyone' || rule === 'let_in' ? rule : '';
});

function onRule(rule: unknown) {
  if ((rule === 'everyone' || rule === 'let_in') && rule !== marked.value) {
    emit('answers', rule);
  }
}
</script>

<template>
  <div
    class="flex flex-col gap-3 rounded-md border p-3"
    :data-connection="messenger.type"
    :data-connection-state="view?.state"
  >
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span class="flex size-9 flex-none items-center justify-center rounded-lg bg-muted">
        <component :is="copy.icon" class="size-5 text-primary" aria-hidden="true" />
      </span>
      <!-- The basis sends the state to a line of its own on a phone, where the
           bot's handle would otherwise break in the middle of a word. -->
      <div class="min-w-0 flex-1 basis-40">
        <p class="font-medium">{{ messenger.name }}</p>
        <p v-if="!channel" class="text-xs text-muted-foreground">{{ copy.summary }}</p>
        <p v-else-if="view?.handle" class="break-all text-xs text-muted-foreground">
          @{{ view.handle }}
        </p>
      </div>
      <!-- The words say the state; the dot only repeats "Connected". -->
      <p
        v-if="view"
        role="status"
        class="flex items-center gap-1.5 text-xs"
        :class="view.state === 'refused' ? 'text-destructive' : 'text-muted-foreground'"
      >
        <span
          v-if="view.state === 'connected'"
          class="size-2 flex-none rounded-full bg-emerald-500"
          aria-hidden="true"
        />
        {{ view.words }}
      </p>
      <Button
        v-if="!channel"
        variant="outline"
        size="icon-sm"
        class="flex-none rounded-full"
        :aria-label="`Connect ${messenger.name}`"
        :title="`Connect ${messenger.name}`"
        data-connection-add
        @click="emit('connect')"
      >
        <IconPlus class="size-4" aria-hidden="true" />
      </Button>
    </div>

    <p v-if="view?.hint" class="text-xs text-muted-foreground">{{ view.hint }}</p>

    <template v-if="channel">
      <p class="flex items-center gap-2 text-xs text-muted-foreground">
        {{ copy.fieldLabel }}
        <SecretState :set="channel.config.botTokenSet" />
      </p>

      <div v-if="answers" class="flex flex-col gap-1 border-t pt-3" data-connection-answers>
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div class="min-w-0 flex-1">
            <p class="text-xs text-muted-foreground">Answers</p>
            <p class="text-sm font-medium break-words">{{ answersWords(answers) }}</p>
          </div>
          <Select :model-value="marked" :disabled="busy" @update:model-value="onRule">
            <SelectTrigger size="sm" aria-label="Change who the bot answers">
              Change
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="(words, rule) in ANSWER_WORDS" :key="rule" :value="rule">
                {{ words }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <p v-if="answers.rule === 'let_in'" class="text-xs text-muted-foreground">
          {{ letInHowWords(messengerAccess) }}
        </p>
        <p v-if="answers.chosen" class="text-xs font-medium" data-connection-answers-waiting>
          Changes at the next restart
        </p>
      </div>
    </template>

    <div v-if="channel || action" class="flex flex-wrap items-center gap-2">
      <Button
        v-if="channel"
        :variant="action === 'edit' ? 'default' : 'outline'"
        size="sm"
        :disabled="busy"
        data-connection-edit
        @click="emit('edit')"
      >
        Edit
      </Button>
      <Button
        v-if="action === 'restart'"
        variant="outline"
        size="sm"
        data-connection-restart
        @click="emit('restart')"
      >
        Restart
      </Button>
      <Button
        v-if="action === 'recheck'"
        variant="outline"
        size="sm"
        data-connection-recheck
        @click="emit('recheck')"
      >
        Check again
      </Button>
      <Button
        v-if="channel"
        variant="ghost"
        size="sm"
        class="ml-auto text-destructive hover:text-destructive"
        :disabled="busy"
        data-connection-disconnect
        @click="emit('disconnect')"
      >
        Disconnect
      </Button>
    </div>
  </div>
</template>
