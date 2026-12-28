<script setup lang="ts">
import {
  FILE_PICKER_ACCEPT,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from '#bridle/domain';
import type {
  IBridleConversation,
  QueueSubmitResults,
} from '#bridle/stores/bridle';
import { QUEUE_MAX } from '#bridle/utils/queue';
import type { ILimitCountdown } from '#bridle/composables/useLimitCountdown';
import { restoredDraft as mergeRestoredDraft } from '#bridle/utils/limit';
import { noticeParams } from '#bridle/utils/noticeParams';
import {
  sharedSessionFromQuery,
  withLinkDraft,
  withoutSharedSession,
} from '#bridle/utils/draftLink';
import { useFormat } from '#common/composables/useFormat';

const props = defineProps<{
  /** The console's look (RANCH-137): the composer floats on the chat, no
   *  rule above it; `classic` keeps the strip the landing's demo agent has. */
  look?: 'console' | 'classic';
  disabled?: boolean;
  conversation: IBridleConversation;
  /**
   * The agent's request limit, counted down by the chat that owns this
   * composer (CLEAN-224); null when there is none. While it is `waiting` the
   * field stays editable and nothing can be sent.
   */
  limit?: ILimitCountdown | null;
  /** The notice's id — what the controls the limit turns off are described by. */
  limitNoticeId?: string;
  /**
   * What Send does with the text (CLEAN-245): the chat sends it, queues it,
   * or — with three already waiting — refuses it, and says which. A prop and
   * not an event, because the field is only emptied by a message that went
   * somewhere.
   */
  submit: (text: string) => QueueSubmitResults;
  /**
   * The agent waits for this person's decision (CLEAN-285): the box is
   * outlined and a line above it says whose move it is. Nothing is disabled.
   */
  yourMove?: boolean;
}>();

const bridleStore = useBridleStore();
const format = useFormat();

// What was typed here and not sent is the conversation's, not this
// component's (CLEAN-285): the composer is taken off the screen when another
// agent is opened or a file is dragged over it, and the text must still be
// there when it comes back. The store keeps it, and the browser under it.
const draft = ref(bridleStore.loadComposing(props.conversation.key));
watch(draft, (text) => bridleStore.setComposing(props.conversation.key, text));
onBeforeUnmount(() => bridleStore.flushComposing(props.conversation.key));
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const staged = computed(() => bridleStore.stagedFor(props.conversation.key));
const attachmentError = computed(() =>
  bridleStore.attachmentErrorFor(props.conversation.key),
);

// A message the store could not send because the session ended comes back
// here as a draft (CLEAN-72): put it in the box and consume it, so it is
// offered exactly once and a later remount does not resurrect it. A message
// the agent's limit refused comes back the same way (CLEAN-224) — and by then
// the person may have started the next one, so what is in the field stays,
// below the text that returned.
const restoredDraft = computed(() =>
  bridleStore.draftFor(props.conversation.key),
);
watch(
  restoredDraft,
  (text) => {
    if (!text) return;
    draft.value = mergeRestoredDraft(text, draft.value);
    bridleStore.clearDraft(props.conversation.key);
  },
  { immediate: true },
);

// A link may say a session was just shared with this agent (CLEAN-243): the
// Ranch Cookies extension opens the chat that way after handing it a site's
// cookies. The message is this console's own, in the person's language, from
// the checked profile and site; it goes in the box, caret at the end, and
// never sends itself. The address loses the two so a reload does not put it
// back.
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
onMounted(() => {
  const shared = sharedSessionFromQuery(route.query);
  if (shared === null) return;
  draft.value = withLinkDraft(draft.value, t('chat.shared_session_draft', { ...shared }));
  void router.replace({ query: withoutSharedSession(route.query) });
  void nextTick(() => {
    const el = textareaRef.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
});

// ── Request limit (CLEAN-224) ──────────────────────────────────
// The limit turns sending off and nothing else: the field is never disabled,
// because the wait is a good moment to finish the thought.

const limitWaiting = computed(() => props.limit?.state === 'waiting');
/** Set on the controls the limit turns off, so they say why. */
const limitDescribedBy = computed(() =>
  limitWaiting.value ? props.limitNoticeId : undefined,
);

/** A little longer than the animation it covers (LimitNotice, 360 ms). */
const NUDGE_MS = 400;
const nudging = ref(false);
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Enter, or a press on the Send button, while the limit is full: nothing
 * leaves, and the notice answers so the person sees why. Dropped and set
 * again a frame later, so a second press restarts the animation.
 */
function nudgeLimit() {
  if (nudgeTimer) clearTimeout(nudgeTimer);
  nudging.value = false;
  requestAnimationFrame(() => {
    nudging.value = true;
    nudgeTimer = setTimeout(() => {
      nudging.value = false;
      nudgeTimer = undefined;
    }, NUDGE_MS);
  });
}

onBeforeUnmount(() => {
  if (nudgeTimer) clearTimeout(nudgeTimer);
});

const atLimit = computed(
  () => staged.value.length >= MAX_ATTACHMENTS_PER_MESSAGE,
);
const canAttach = computed(() => !props.disabled && !atLimit.value);
const canSend = computed(() =>
  bridleStore.canSend(props.conversation.key, draft.value),
);

/** Why the attach control is off, so the tooltip says something useful. */
const attachTitle = computed(() => {
  if (atLimit.value) {
    return { key: 'chat.attach_limit', count: MAX_ATTACHMENTS_PER_MESSAGE };
  }
  return { key: 'chat.attach', count: 0 };
});

function autoResize() {
  const el = textareaRef.value;
  if (!el) return;
  el.style.height = 'auto';
  // Cap at ~6 rows (~144px) so very long drafts get an internal scrollbar
  // instead of pushing the message list off-screen.
  el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
}

// ── Queue (CLEAN-245) ──────────────────────────────────────────
// The field is never locked on the agent's account: what cannot go out now
// waits in the queue above. Only a fourth message has nowhere to go — it
// stays here and a line says why.

const queued = computed(() => bridleStore.queueFor(props.conversation.key));
const refusedAsFull = ref(false);
const queueFull = computed(
  () => refusedAsFull.value && queued.value.length >= QUEUE_MAX,
);
watch(
  () => queued.value.length,
  (length) => {
    if (length < QUEUE_MAX) refusedAsFull.value = false;
  },
);

function onSubmit() {
  // Before anything is let go of: the text stays in the field.
  if (limitWaiting.value) {
    nudgeLimit();
    return;
  }
  if (!canSend.value) return;
  const result = props.submit(draft.value.trim());
  refusedAsFull.value = result === 'full';
  if (result !== 'sent' && result !== 'queued') return;
  // At once, not when the typing pause runs out: a tab closed right after
  // Send must not bring the sent text back as a draft.
  bridleStore.clearComposing(props.conversation.key);
  draft.value = '';
  nextTick(() => autoResize());
}

/** The queued message asked back while the field holds something else. */
const pendingEdit = ref<string | null>(null);

/** Put a queued message back in the field: its text here, its files staged. */
function takeBack(id: string) {
  pendingEdit.value = null;
  const text = bridleStore.editQueued(props.conversation, id);
  if (text === null) return;
  draft.value = text;
  void nextTick(() => {
    const el = textareaRef.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

/**
 * "Edit" on a queued row. What is being written is never overwritten without
 * asking: with text or files here the person chooses, replace or cancel.
 */
function requestEdit(id: string) {
  if (draft.value.trim() || staged.value.length) pendingEdit.value = id;
  else takeBack(id);
}

// The row went away meanwhile (sent, or removed in another tab).
watch(queued, (list) => {
  if (pendingEdit.value && !list.some((e) => e.id === pendingEdit.value)) {
    pendingEdit.value = null;
  }
});

/**
 * An example question picked in the empty chat (RANCH-108). Not sent: the
 * person reads it and sends it. Another pick replaces it; what they typed
 * themselves stays.
 */
let filled = '';
function fill(text: string) {
  draft.value = draft.value === filled ? text : withLinkDraft(draft.value, text);
  filled = draft.value;
  void nextTick(() => {
    const el = textareaRef.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

defineExpose({ requestEdit, fill });

function openPicker() {
  if (!canAttach.value) return;
  fileInputRef.value?.click();
}

function onFilesPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files?.length) {
    bridleStore.stageFiles(props.conversation, input.files);
  }
  // Reset so picking the same file twice in a row still fires `change`.
  input.value = '';
}

/**
 * Pasting a screenshot should behave like any other attachment. Only files are
 * intercepted — pasting text stays plain text, which is what people expect.
 */
function onPaste(event: ClipboardEvent) {
  if (!canAttach.value) return;
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  bridleStore.stageFiles(props.conversation, files);
}

watch(draft, () => nextTick(autoResize));

// A draft that came back with the composer: the box takes its height, and
// the caret waits at the end of it. Focus is left where the person put it.
onMounted(() => {
  if (!draft.value) return;
  void nextTick(() => {
    autoResize();
    const el = textareaRef.value;
    if (el) el.setSelectionRange(el.value.length, el.value.length);
  });
});
</script>

<template>
  <form
    class="shrink-0"
    :class="look === 'classic' ? 'border-t bg-background' : 'bg-transparent'"
    @submit.prevent="onSubmit"
  >
    <div class="mx-auto w-full px-4" :class="look === 'classic' ? 'max-w-3xl py-3' : 'max-w-[784px] pb-4 pt-1.5'">
      <!-- On the top edge of the field, the same width: where the hand
           already is. It cannot be dismissed — it leaves when the limit does. -->
      <BridleChatLimitNotice
        v-if="limit && limitNoticeId"
        :id="limitNoticeId"
        :countdown="limit"
        :nudge="nudging"
      />
      <!-- A queued message asked back while something is being written. -->
      <div
        v-if="pendingEdit"
        class="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border bg-muted/50 px-3 py-1.5 text-xs"
        role="alert"
        data-queue-replace
      >
        <span class="flex-1">{{ $t('chat.queue_replace') }}</span>
        <button
          type="button"
          class="cursor-pointer font-medium underline underline-offset-2 hover:no-underline"
          data-queue-replace-confirm
          @click="takeBack(pendingEdit)"
        >
          {{ $t('chat.queue_replace_yes') }}
        </button>
        <button
          type="button"
          class="cursor-pointer font-medium underline underline-offset-2 hover:no-underline"
          data-queue-replace-cancel
          @click="pendingEdit = null"
        >
          {{ $t('chat.queue_replace_cancel') }}
        </button>
      </div>
      <p
        v-if="yourMove"
        class="mb-1.5 px-1 font-mono text-[11.5px] text-primary"
        data-your-move
      >
        {{ $t('chat.your_move') }}
      </p>
      <div
        class="group flex flex-col gap-2 border transition focus-within:border-primary/50"
        :class="[
          look === 'classic'
            ? 'rounded-2xl bg-card px-2 py-1.5 shadow-sm focus-within:ring-2 focus-within:ring-primary/20'
            : 'rounded-[20px] border-white/[0.13] bg-[#221929] p-2',
          disabled && 'opacity-60',
          limit && limitNoticeId && 'rounded-t-none',
          yourMove && 'border-primary',
        ]"
      >
        <!-- Staged files sit inside the compose box so it reads as one block -->
        <div
          v-if="staged.length"
          class="flex flex-wrap gap-1.5 px-1 pt-1"
        >
          <BridleChatAttachmentChip
            v-for="attachment in staged"
            :key="attachment.localId"
            :attachment="attachment"
            @remove="bridleStore.removeStaged(conversation, $event)"
            @retry="bridleStore.retryStaged(conversation, $event)"
          />
        </div>

        <div class="flex items-end gap-1">
          <button
            type="button"
            :disabled="!canAttach"
            class="inline-flex shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            :class="look === 'classic' ? 'h-9 w-9' : 'h-10 w-10'"
            :aria-label="$t('chat.attach')"
            :title="$t(attachTitle.key, { count: attachTitle.count })"
            @click="openPicker"
          >
            <Icon
              name="paperclip"
              :size="16"
            />
          </button>

          <input
            ref="fileInputRef"
            type="file"
            multiple
            class="hidden"
            :accept="FILE_PICKER_ACCEPT"
            @change="onFilesPicked"
          >

          <textarea
            ref="textareaRef"
            v-model="draft"
            :placeholder="$t('chat.placeholder')"
            rows="1"
            :class="look === 'classic' ? 'text-sm leading-relaxed placeholder:text-muted-foreground/60' : 'px-1 text-[15px] leading-6 placeholder:text-muted-foreground'"
            class="flex-1 resize-none bg-transparent py-2 focus:outline-none disabled:cursor-not-allowed"
            :disabled="disabled"
            @keydown.enter.exact.prevent="onSubmit"
            @paste="onPaste"
          />

          <!-- While the limit is full the button is off for assistive
               technology and to the eye, but not `disabled`: it stays in the
               tab order and says why it is off (CLEAN-224). A press goes to
               `onSubmit`, which sends nothing and nudges the notice. -->
          <button
            type="submit"
            :disabled="!limitWaiting && !canSend"
            class="inline-flex shrink-0 items-center justify-center transition disabled:cursor-not-allowed"
            :class="[
              look === 'classic'
                ? 'h-9 w-9 rounded-full disabled:bg-muted disabled:text-muted-foreground'
                : 'h-10 w-10 rounded-xl disabled:opacity-50',
              limitWaiting
                ? 'cursor-not-allowed bg-muted text-muted-foreground'
                : 'bg-primary text-primary-foreground hover:opacity-90',
            ]"
            :aria-label="$t('chat.send')"
            :aria-disabled="limitWaiting ? 'true' : undefined"
            :aria-describedby="limitDescribedBy"
            :title="limitWaiting ? $t('bridle.limit.sendDisabled') : undefined"
          >
            <Icon
              v-if="disabled"
              name="loader-2"
              :size="16"
              class="animate-spin"
            />
            <Icon
              v-else
              :name="look === 'classic' ? 'send' : 'arrow-up'"
              :size="look === 'classic' ? 16 : 18"
            />
          </button>
        </div>
      </div>

      <!-- Rejections are announced, not just coloured: a screen reader user
           gets no signal from a red chip. -->
      <p
        v-if="attachmentError"
        class="mt-1.5 flex items-start gap-1.5 px-1 text-[11px] text-destructive"
        role="status"
        aria-live="polite"
      >
        <Icon
          name="alert-circle"
          :size="12"
          class="mt-px shrink-0"
        />
        <span>{{ $t(attachmentError.key, noticeParams(attachmentError, format.size)) }}</span>
        <button
          type="button"
          class="ml-1 underline underline-offset-2 hover:opacity-80"
          @click="bridleStore.dismissAttachmentError(conversation)"
        >
          {{ $t('chat.dismiss') }}
        </button>
      </p>

      <!-- A fourth message: nothing was queued and the text is still here. -->
      <p
        v-else-if="queueFull"
        class="mt-1.5 px-1 text-[11px] text-muted-foreground"
        role="status"
        aria-live="polite"
        data-queue-full
      >
        {{ $t('chat.queue_full') }}
      </p>

      <!-- i18n-t keeps the sentence one translatable string with the two key
           caps as slots — translators reorder words, and splitting this into
           fragments around the <kbd> tags would make that impossible. -->
      <i18n-t
        v-else
        keypath="chat.input_hint"
        tag="p"
        :class="look === 'classic' ? 'mt-1.5 px-1 text-[11px] text-muted-foreground/60' : 'm-0 pt-[7px] text-center text-xs text-muted-foreground max-lg:hidden'"
      >
        <template #enter>
          <kbd :class="look === 'classic' ? 'rounded border bg-muted px-1 font-mono text-[10px]' : 'font-sans'">Enter</kbd>
        </template>
        <template #shiftEnter>
          <kbd :class="look === 'classic' ? 'rounded border bg-muted px-1 font-mono text-[10px]' : 'font-sans'">Shift+Enter</kbd>
        </template>
      </i18n-t>
    </div>
  </form>
</template>
