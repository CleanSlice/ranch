<script setup lang="ts">
import type { IBridleConversation } from '#bridle/domain';
import { alertFor } from '#bridle/utils/alert';
import { failureHintKey } from '#bridle/utils/delivery';

/**
 * The block above the message box (CLEAN-285): what the conversation is
 * waiting on the person for, with the action in it.
 *
 * Two things stop a conversation until somebody acts. The agent holds a
 * change and asks for it to be confirmed; or the person's message never
 * arrived, or its turn was never finished. Both are in the feed too, but
 * the feed scrolls, and a request that scrolled away costs minutes of
 * waiting for an answer that is not coming. This block does not scroll.
 *
 * It never locks the message box: writing and sending go on beside it. It
 * reads the same conversation record the feed renders and calls the same
 * store actions as the card and the failed-message line there, so the two
 * cannot disagree.
 */
const props = defineProps<{
  conversation: IBridleConversation;
  /** Whether the viewer may answer a request for that agent: they manage it. */
  canDecideFor: (agentId: string) => boolean;
  /** Sending is paused by the agent's limit: the notice that says so. */
  sendPausedBy?: string;
}>();

const bridleStore = useBridleStore();
const key = computed(() => props.conversation.key);

// The length of the silence is said once, as it stood when the console gave
// the turn up: a number that kept growing under the reader would be motion
// for its own sake.
const judgedAt = ref(Date.now());
const errorKey = computed(() => bridleStore.errorFor(key.value)?.key ?? null);
watch(errorKey, () => {
  judgedAt.value = Date.now();
});

const alert = computed(() =>
  alertFor({
    messages: bridleStore.messagesFor(key.value),
    errorKey: errorKey.value,
    canDecide: props.canDecideFor,
    lastFrameAt: bridleStore.turnFactsFor(key.value).lastFrameAt,
    now: judgedAt.value,
  }),
);

const request = computed(() =>
  alert.value?.kind === 'request' ? alert.value : null,
);
const busy = computed(() =>
  request.value ? bridleStore.isAnsweringProposal(request.value.proposal.id) : false,
);
/** The server's own words for a refused answer: shown as received. */
const refusal = computed(() => bridleStore.proposalRefusalFor(key.value));

function answer(choice: 'apply' | 'skip') {
  const asked = request.value;
  if (!asked || !asked.canDecide || busy.value) return;
  void bridleStore.answerProposal(props.conversation, asked.proposal.id, choice);
}

const lostHint = computed(() =>
  alert.value?.kind === 'not_delivered'
    ? failureHintKey(alert.value.failureCode ?? undefined)
    : null,
);

function resend() {
  if (alert.value?.kind !== 'not_delivered' || props.sendPausedBy) return;
  bridleStore.resend(props.conversation, alert.value.messageId);
}
function discard() {
  if (alert.value?.kind !== 'not_delivered') return;
  bridleStore.discard(props.conversation, alert.value.messageId);
}
function retry() {
  if (alert.value?.kind !== 'unfinished' || props.sendPausedBy) return;
  bridleStore.retryTurn(props.conversation);
}
function dismiss() {
  bridleStore.dismissError(props.conversation);
}
</script>

<template>
  <!-- A request is a state the person will be told about by the page's
       status region; a failure interrupts, so it is an alert. -->
  <div
    v-if="alert"
    class="chat-alert mx-auto flex w-full max-w-3xl flex-col gap-2.5 rounded-2xl border px-4 py-3 text-sm"
    :class="alert.kind === 'request' && alert.canDecide ? 'chat-alert--you' : alert.kind === 'request' ? 'chat-alert--wait' : 'chat-alert--bad'"
    :role="alert.kind === 'request' ? 'group' : 'alert'"
    :aria-label="alert.kind === 'request' ? $t('chat.alert_request_label') : undefined"
    :data-chat-alert="alert.kind"
    :data-can-decide="alert.kind === 'request' ? String(alert.canDecide) : undefined"
  >
    <!-- ── The agent holds a change ──────────────────────────────── -->
    <template v-if="alert.kind === 'request'">
      <p class="min-w-0 break-words text-foreground" data-alert-text>
        <template v-if="alert.proposal.kind === 'set'">
          {{ $t('chat.alert_request_import', { name: alert.proposal.agentName }) }}
        </template>
        <template v-else>
          {{ $t('chat.alert_request_change', { path: alert.proposal.path ?? '' }) }}
        </template>
        <span v-if="alert.more > 0" class="ml-1.5 text-xs text-muted-foreground" data-alert-more>
          {{ $t('chat.alert_more', { count: alert.more }) }}
        </span>
      </p>
      <div v-if="alert.canDecide" class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="inline-flex min-h-10 items-center rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-wait disabled:opacity-60"
          :disabled="busy"
          data-alert-confirm
          @click="answer('apply')"
        >
          {{ $t('chat.alert_confirm') }}
        </button>
        <button
          type="button"
          class="inline-flex min-h-10 items-center rounded-full border bg-transparent px-4 text-[13px] font-medium text-foreground transition hover:bg-muted disabled:cursor-wait disabled:opacity-60"
          :disabled="busy"
          data-alert-decline
          @click="answer('skip')"
        >
          {{ $t('chat.alert_decline') }}
        </button>
      </div>
      <p v-else class="text-xs text-muted-foreground" data-alert-wait>
        {{ $t('chat.alert_request_wait') }}
      </p>
      <!-- What the server said when it refused the answer: its words. -->
      <p
        v-if="refusal"
        class="flex items-start gap-1.5 text-xs text-destructive"
        role="alert"
        data-alert-refusal
      >
        <Icon name="alert-circle" :size="12" class="mt-0.5 shrink-0" />
        <span class="min-w-0 break-words">{{ refusal }}</span>
      </p>
    </template>

    <!-- ── The message never arrived ─────────────────────────────── -->
    <template v-else-if="alert.kind === 'not_delivered'">
      <p class="flex min-w-0 items-start gap-2 text-foreground" data-alert-text>
        <Icon name="alert-circle" :size="15" class="mt-0.5 shrink-0 text-destructive" />
        <span class="min-w-0">
          {{ $t('chat.alert_not_delivered') }}
          <span v-if="lostHint" class="mt-0.5 block text-xs text-muted-foreground">
            {{ $t(lostHint) }}
          </span>
        </span>
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="chat-alert__retry inline-flex min-h-9 items-center rounded-full border px-3.5 text-[12.5px] font-medium transition"
          :class="sendPausedBy ? 'cursor-not-allowed opacity-50' : 'hover:bg-destructive/10'"
          :aria-disabled="sendPausedBy ? 'true' : undefined"
          :aria-describedby="sendPausedBy"
          data-alert-retry
          @click="resend"
        >
          {{ $t('chat.alert_retry') }}
        </button>
        <button
          type="button"
          class="inline-flex min-h-9 items-center rounded-full px-3 text-[12.5px] text-muted-foreground underline-offset-2 hover:underline"
          data-alert-discard
          @click="discard"
        >
          {{ $t('chat.discard') }}
        </button>
      </div>
    </template>

    <!-- ── The turn was not finished ─────────────────────────────── -->
    <template v-else>
      <p class="flex min-w-0 items-start gap-2 text-foreground" data-alert-text>
        <Icon name="alert-circle" :size="15" class="mt-0.5 shrink-0 text-destructive" />
        <span class="min-w-0">
          <template v-if="alert.silentSeconds > 0">
            {{ $t('chat.alert_unfinished', { seconds: alert.silentSeconds }) }}
          </template>
          <template v-else>{{ $t('chat.alert_unfinished_plain') }}</template>
        </span>
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          class="chat-alert__retry inline-flex min-h-9 items-center rounded-full border px-3.5 text-[12.5px] font-medium transition"
          :class="sendPausedBy ? 'cursor-not-allowed opacity-50' : 'hover:bg-destructive/10'"
          :aria-disabled="sendPausedBy ? 'true' : undefined"
          :aria-describedby="sendPausedBy"
          data-alert-retry
          @click="retry"
        >
          {{ $t('chat.alert_retry') }}
        </button>
        <button
          type="button"
          class="inline-flex min-h-9 items-center rounded-full px-3 text-[12.5px] text-muted-foreground underline-offset-2 hover:underline"
          data-alert-dismiss
          @click="dismiss"
        >
          {{ $t('chat.dismiss') }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Whose move it is, by the border: copper when it is the viewer's, quiet
   when it is somebody else's, red for what failed. Steady: nothing here
   blinks, a failure least of all. */
.chat-alert--you {
  border-color: color-mix(in oklab, var(--primary) 45%, transparent);
  background: color-mix(in oklab, var(--primary) 6%, transparent);
}
.chat-alert--wait {
  border-color: var(--border);
  background: color-mix(in oklab, var(--foreground) 3%, transparent);
}
.chat-alert--bad {
  border-color: color-mix(in oklab, var(--destructive) 50%, transparent);
  background: color-mix(in oklab, var(--destructive) 8%, transparent);
}
.chat-alert__retry {
  border-color: color-mix(in oklab, var(--destructive) 60%, transparent);
}
</style>
