<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  TagsInputInput,
  TagsInputItem,
  TagsInputItemDelete,
  TagsInputItemText,
  TagsInputRoot,
} from 'reka-ui';
import { IconExternalLink, IconX } from '@tabler/icons-vue';
import { Button } from '#theme/components/ui/button';
import { Input } from '#theme/components/ui/input';
import { Label } from '#theme/components/ui/label';
import { Skeleton } from '#theme/components/ui/skeleton';
import {
  CHAT_ID_DELIMITER,
  chatIdsFrom,
  chatIdsOnSubmit,
} from '#agentChannel/utils/chatIds';
import { isChannelTokenShape } from '#agentChannel/utils/channelTokenShape';
import { botHandle } from '#agentChannel/utils/connectionView';
import { messengerOf, type MessengerType } from '#agentChannel/utils/messengers';
import {
  MESSENGER_COPY,
  notChatIdsWords,
  willAnswerWords,
} from '#agentChannel/utils/messengerCopy';

/**
 * A messenger's dialog (RANCH-126): where its token comes from, the token,
 * and under Advanced the admin chat ids as chips. It connects a messenger
 * that is not in the agent's list and edits one that is. A refused save is
 * one line above the buttons, and the dialog stays open.
 */
const props = defineProps<{
  open: boolean;
  agentId: string;
  type: MessengerType;
}>();

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void;
  (event: 'saved'): void;
}>();

const store = useAgentChannelStore();

const isOpen = computed({
  get: () => props.open,
  set: (value: boolean) => emit('update:open', value),
});

const messenger = computed(() => messengerOf(props.type));
const copy = computed(() => MESSENGER_COPY[props.type]);
const channel = computed(
  () =>
    store.channelsByAgent[props.agentId]?.find((c) => c.type === props.type) ??
    null,
);
const state = computed(() => store.stateByAgent[props.agentId]);
const handle = computed(() =>
  botHandle(
    channel.value,
    state.value?.channels.find((c) => c.type === props.type),
  ),
);

// Decided when the dialog opens: a first connect puts the bot into the list,
// and the dialog must not turn into an edit while it closes.
const editing = ref(false);
// The token is this dialog's alone, and only while it is open: the store
// never holds it, and an edit starts empty, which keeps the stored one.
const token = ref('');
const submitting = ref(false);
const submitError = ref<string | null>(null);

const chips = ref<string[]>([]);
// The stored ids the chips were made from; null until the state read has
// answered. Until then the field is not shown and no ids are sent: what a
// save sends is worked out against what is stored (docs/state.md).
const stored = ref<string | null>(null);
const refusedIds = ref<string[]>([]);
const advanced = ref<HTMLDetailsElement | null>(null);
const chipsInput = ref<InstanceType<typeof TagsInputInput> | null>(null);
// What had the focus when the dialog opened, to give it back.
let opener: HTMLElement | null = null;

// The form starts over each time the dialog opens. The chips are made once,
// when the stored ids are known, and never over what was typed since.
watch([() => props.open, state], ([open, known], [wasOpen]) => {
  if (!open) {
    token.value = '';
    return;
  }
  if (!wasOpen) {
    opener = document.activeElement as HTMLElement | null;
    editing.value = channel.value !== null;
    submitting.value = false;
    submitError.value = null;
    chips.value = [];
    stored.value = null;
    refusedIds.value = [];
  }
  if (known && stored.value === null) {
    stored.value = known.adminIds ?? '';
    // Stored text that is not an id is quoted from the start: the first
    // changed list that is saved leaves it out.
    const kept = chatIdsFrom(stored.value);
    chips.value = kept.ids;
    refusedIds.value = kept.refused;
  }
});

// Typed text that is not shaped like a token is not sent: the API would
// refuse it. An empty field is no mistake on an edit, where it keeps the
// stored token.
const tokenMisshaped = computed(() => {
  const typed = token.value.trim();
  return typed !== '' && !isChannelTokenShape(typed);
});
const canSubmit = computed(
  () =>
    !submitting.value &&
    !tokenMisshaped.value &&
    (editing.value || token.value.trim() !== ''),
);

// reka adds whatever was typed; what is not a chat id is taken out again
// here, before it is drawn, and quoted under the field.
function onChips(next: string[]) {
  const kept = chatIdsFrom(next.join(','));
  chips.value = kept.ids;
  refusedIds.value = kept.refused;
}

// One Backspace in the empty field removes the last chip. reka's own first
// Backspace only selects it, so this runs before reka does; a chip chosen
// with the arrow keys stays reka's to remove.
function onChipsKeydown(event: KeyboardEvent) {
  const input = event.target as HTMLInputElement;
  if (event.key !== 'Backspace' || input.tagName !== 'INPUT' || input.value) return;
  const box = event.currentTarget as HTMLElement;
  if (!chips.value.length || box.querySelector('[data-state="active"]')) return;
  event.preventDefault();
  event.stopPropagation();
  chips.value = chips.value.slice(0, -1);
  refusedIds.value = [];
}

async function onSubmit() {
  if (!canSubmit.value) return;
  let adminIds: string | undefined;
  if (stored.value !== null) {
    // An id still typed in the field counts; text that is not one stops the save.
    const typed = (chipsInput.value?.$el as HTMLInputElement | undefined)?.value ?? '';
    const ids = chatIdsOnSubmit(chips.value, typed, stored.value);
    if (ids.refused.length) {
      refusedIds.value = ids.refused;
      if (advanced.value) advanced.value.open = true;
      return;
    }
    adminIds = ids.adminIds;
  }
  const botToken = token.value.trim() || undefined;
  // Nothing typed and nothing changed: there is nothing to save, and nothing
  // for the agent to restart for.
  if (!botToken && adminIds === undefined) {
    isOpen.value = false;
    return;
  }
  submitting.value = true;
  submitError.value = null;
  try {
    await store.save(props.agentId, {
      type: props.type,
      config: { botToken, adminIds },
    });
    emit('saved');
    isOpen.value = false;
  } catch (err) {
    submitError.value = (err as Error).message || 'Save failed';
  } finally {
    submitting.value = false;
  }
}

// A refusal is about the token that was sent, not the one being typed now.
watch(token, () => {
  submitError.value = null;
});

// reka would focus the first thing that takes it, which is the guide's link;
// the one field a person came to fill is the token.
function onOpenAutoFocus(event: Event) {
  event.preventDefault();
  document.getElementById('agent-channel-token')?.focus();
}

// A refusal is said in this dialog, so Escape and a click outside do not
// close it under a save that is on its way.
function keepWhileSaving(event: Event) {
  if (submitting.value) event.preventDefault();
}

// reka gives the focus back to a dialog's trigger, and this dialog has none:
// it is opened from a row. After a first connect the plus that opened it is
// gone, and the row's Edit takes the focus.
function onCloseAutoFocus(event: Event) {
  event.preventDefault();
  const back = opener?.isConnected
    ? opener
    : document.querySelector<HTMLElement>(
        `[data-connection="${props.type}"] [data-connection-edit]`,
      );
  back?.focus();
}
</script>

<template>
  <DialogRoot v-model:open="isOpen">
    <DialogPortal>
      <DialogOverlay
        class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/80"
      />
      <!-- A column with the body scrolling inside it, so that on a phone the
           buttons stay in reach whatever Advanced holds. -->
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-5 shadow-lg duration-200 motion-reduce:animate-none sm:p-6"
        data-connection-dialog
        @open-auto-focus="onOpenAutoFocus"
        @close-auto-focus="onCloseAutoFocus"
        @escape-key-down="keepWhileSaving"
        @interact-outside="keepWhileSaving"
      >
        <div class="flex items-center gap-3">
          <span class="flex size-9 flex-none items-center justify-center rounded-lg bg-muted">
            <component :is="copy.icon" class="size-5 text-primary" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <DialogTitle class="text-foreground text-lg font-semibold">
              Connect {{ messenger.name }}
            </DialogTitle>
            <p
              v-if="editing && handle"
              class="break-all text-sm text-muted-foreground"
              data-connection-handle
            >
              @{{ handle }} · as {{ messenger.name }} reports it
            </p>
          </div>
        </div>

        <!-- The padding keeps a field's focus ring inside what scrolls. -->
        <div class="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-1">
          <div class="rounded-md border bg-muted/40 p-3 text-sm">
            <ol class="list-decimal space-y-1 pl-5">
              <li v-for="step in copy.guide(messenger.guideCommand)" :key="step">
                {{ step }}
              </li>
            </ol>
            <a
              :href="messenger.guideUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="mt-2 inline-flex items-center gap-1 rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <IconExternalLink class="size-4 flex-none" aria-hidden="true" />
              {{ copy.guideLink }}
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2">
              <Label for="agent-channel-token">
                {{ copy.fieldLabel }}
                <span class="text-destructive" aria-hidden="true">*</span>
              </Label>
              <SecretState v-if="editing" :set="channel?.config.botTokenSet ?? false" />
            </div>
            <Input
              id="agent-channel-token"
              v-model="token"
              type="password"
              autocomplete="new-password"
              :data-secret-field="messenger.field"
              :required="!editing"
              :placeholder="editing ? 'Set · paste a new one to replace' : '123456:ABC-DEF...'"
              :disabled="submitting"
              :aria-invalid="tokenMisshaped"
              :aria-describedby="tokenMisshaped ? 'agent-channel-token-error' : undefined"
              class="font-mono text-xs"
              @keydown.enter.prevent="onSubmit"
            />
            <p
              v-if="tokenMisshaped"
              id="agent-channel-token-error"
              class="text-xs text-destructive"
            >
              {{ copy.fieldMisshaped }}
            </p>
            <DialogDescription class="text-xs text-muted-foreground">
              We check it with {{ messenger.name }} before saving.
            </DialogDescription>
          </div>

          <details ref="advanced" class="text-sm" data-connection-advanced>
            <summary
              class="w-fit cursor-pointer select-none rounded-sm font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              Advanced
            </summary>
            <div class="mt-3 flex flex-col gap-1.5">
              <Label for="agent-channel-admin-ids">Admin chat IDs</Label>
              <Skeleton v-if="stored === null" class="h-9 w-full" />
              <div v-else @keydown.capture="onChipsKeydown">
                <TagsInputRoot
                  id="agent-channel-admin-ids"
                  :model-value="chips"
                  :delimiter="CHAT_ID_DELIMITER"
                  add-on-paste
                  :disabled="submitting"
                  class="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5 shadow-xs data-[focused]:border-ring data-[focused]:ring-[3px] data-[focused]:ring-ring/50 dark:bg-input/30"
                  @update:model-value="onChips"
                >
                  <TagsInputItem
                    v-for="id in chips"
                    :key="id"
                    :value="id"
                    class="inline-flex items-center gap-1 rounded-full border bg-muted py-0.5 pr-1 pl-2.5 font-mono text-xs data-[state=active]:ring-2 data-[state=active]:ring-ring"
                  >
                    <TagsInputItemText />
                    <TagsInputItemDelete
                      class="flex size-4 items-center justify-center rounded-full text-muted-foreground hover:bg-border hover:text-foreground"
                    >
                      <IconX class="size-3" aria-hidden="true" />
                    </TagsInputItemDelete>
                  </TagsInputItem>
                  <TagsInputInput
                    ref="chipsInput"
                    placeholder="Type an id, then a comma"
                    aria-describedby="agent-channel-admin-ids-refused agent-channel-admin-ids-help"
                    class="min-w-24 flex-1 bg-transparent font-mono text-xs outline-none placeholder:font-sans placeholder:text-muted-foreground"
                    @input="refusedIds = []"
                  />
                </TagsInputRoot>
              </div>
              <p
                v-if="refusedIds.length"
                id="agent-channel-admin-ids-refused"
                role="alert"
                class="break-all text-xs text-destructive"
                data-chat-ids-refused
              >
                {{ notChatIdsWords(refusedIds) }}
              </p>
              <p id="agent-channel-admin-ids-help" class="text-xs text-muted-foreground">
                {{ copy.adminIdsHelp }}
              </p>
            </div>
          </details>
        </div>

        <p v-if="state" class="text-sm text-muted-foreground" data-connection-will-answer>
          {{ willAnswerWords(state.answers) }}
        </p>

        <p v-if="submitError" role="alert" class="text-sm text-destructive" data-submit-error>
          {{ submitError }}
        </p>

        <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button variant="outline" :disabled="submitting" @click="isOpen = false">
            Back
          </Button>
          <Button :disabled="!canSubmit" data-connection-submit @click="onSubmit">
            {{ submitting ? 'Saving…' : editing ? 'Save' : `Connect ${messenger.name}` }}
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
