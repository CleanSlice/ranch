<script setup lang="ts">
import { useFormat } from '#common/composables/useFormat';

/**
 * Owner-side share panel: the Share button in the agent header and the popover
 * behind it.
 *
 * One component covers the whole owner story (US1 + US3) because every action
 * is the same shape — one call on the share store, which answers with the
 * agent's current link state. The panel therefore never keeps a copy of the
 * link; it renders `shareStore.linkFor(agentId)` and lets the store be the
 * single source of truth (FR-017).
 *
 * There are no popover primitives in `app` (only `Badge` and `Icon`), so this
 * is hand-rolled in the same Tailwind idiom as the header's Restart button and
 * the mobile rail overlay: an absolutely positioned card, closed by Escape or a
 * click outside.
 */
const props = defineProps<{ agentId: string }>();

const shareStore = useShareStore();
const format = useFormat();

const root = ref<HTMLElement | null>(null);

const open = ref(false);
const copied = ref(false);
/** Which destructive action is waiting for its inline confirmation, if any. */
const confirming = ref<'revoke' | 'regenerate' | null>(null);
/** Set once after a successful revoke so the empty state isn't silent. */
const revoked = ref(false);

const link = computed(() => shareStore.linkFor(props.agentId));

/**
 * A link the owner cannot copy is not a link: the store only builds `url` for
 * an active link that still carries its token, so this single flag decides
 * between the two states of the panel.
 */
const isShared = computed(() => {
  const state = link.value;
  return Boolean(state?.active && state.url);
});

const shareUrl = computed(() => link.value?.url ?? '');

/**
 * First read for this agent. Without this the panel would flash "not shared"
 * with a Share button under the user's cursor while the real state is still in
 * flight — on an agent that already has a link (spec US1 scenario 2).
 */
const loadingLink = computed(() => shareStore.pending && !link.value);

/**
 * The read failed and there is nothing to render: claiming "this agent is not
 * shared" here would be a guess, and the Share button under it would mint a
 * link on an agent that may already have one. Offer the retry instead.
 */
const linkUnknown = computed(
  () => !loadingLink.value && !link.value && Boolean(shareStore.error),
);

/**
 * The API said this agent's link is not this person's (CLEAN-269): one quiet
 * line, no error colour, and neither Share nor a retry, which would only be
 * refused again. The console does not offer the panel where it knows this
 * beforehand (`canShareAgent`); this is for what it learns from the answer.
 */
const linkRefused = computed(() => shareStore.isRefused(props.agentId));

const sharedSince = computed(() => format.date(link.value?.createdAt));

// Copy computed in script travels as a key, never as text (docs/i18n.md).
const emptyStateKey = computed(() =>
  revoked.value ? 'share.panel.revoked' : 'share.panel.not_shared',
);
const confirmTextKey = computed(() =>
  confirming.value === 'revoke'
    ? 'share.panel.revoke_confirm'
    : 'share.panel.regenerate_confirm',
);
const confirmActionKey = computed(() =>
  confirming.value === 'revoke'
    ? 'share.panel.revoke_yes'
    : 'share.panel.regenerate_yes',
);

// ------------------------------------------------------------------ clipboard

let copiedTimer: ReturnType<typeof setTimeout> | null = null;

function flashCopied() {
  copied.value = true;
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => {
    copied.value = false;
    copiedTimer = null;
  }, 1500);
}

function resetCopied() {
  if (copiedTimer) clearTimeout(copiedTimer);
  copiedTimer = null;
  copied.value = false;
}

async function onCopy() {
  if (!shareUrl.value) return;
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    flashCopied();
  } catch {
    // Clipboard writes are refused in some contexts (insecure origin, denied
    // permission). The URL stays selected-on-focus in the field, which is the
    // fallback the user already has — an error banner would be noise.
  }
}

function selectAll(event: Event) {
  (event.target as HTMLInputElement).select();
}

// --------------------------------------------------------------- open / close

function onDocumentMousedown(event: MouseEvent) {
  // The trigger lives inside `root`, so its own click never closes here — the
  // button's @click toggles instead, which keeps a second click on it closing.
  if (root.value?.contains(event.target as Node)) return;
  close();
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close();
}

function close() {
  if (!open.value) return;
  open.value = false;
  confirming.value = null;
  document.removeEventListener('mousedown', onDocumentMousedown);
  document.removeEventListener('keydown', onDocumentKeydown);
}

function toggle() {
  if (open.value) {
    close();
    return;
  }
  open.value = true;
  confirming.value = null;
  revoked.value = false;
  resetCopied();
  document.addEventListener('mousedown', onDocumentMousedown);
  document.addEventListener('keydown', onDocumentKeydown);
  // Opening only *reads* the state: reopening the panel must show the existing
  // link, never mint a new one (FR-004). Creating is what Share is for.
  void shareStore.loadLink(props.agentId);
}

// ----------------------------------------------------------------- the actions

async function onShare() {
  revoked.value = false;
  await shareStore.share(props.agentId);
}

/** Same read the open does — offered when that read failed. */
async function onRetry() {
  await shareStore.loadLink(props.agentId);
}

function ask(action: 'revoke' | 'regenerate') {
  confirming.value = action;
}

async function onConfirm() {
  const action = confirming.value;
  if (!action || shareStore.pending) return;
  // Whatever happens next, the URL on the clipboard is about to be stale.
  resetCopied();
  // `confirming` is cleared only after the call, so the confirm row is what
  // carries the spinner — the row it would fall back to is not on screen yet.
  const state =
    action === 'revoke'
      ? await shareStore.revoke(props.agentId)
      : await shareStore.regenerate(props.agentId);
  confirming.value = null;
  if (action === 'revoke') revoked.value = Boolean(state);
}

// The header keeps this component mounted while the user switches agents, so
// the popover has to let go of the agent it was opened for.
watch(() => props.agentId, () => close());

onBeforeUnmount(() => {
  close();
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <!-- Deliberately NOT `relative`: the popover anchors to the header strip
       (which carries `relative`), not to this button. Anchored to the button it
       would start ~115px in from the right on a phone — Restart, the flex gap
       and the header padding — and a 20rem card would run off the left edge. -->
  <div ref="root">
    <!-- Same shape as the Restart button next to it — this is a header action,
         not a call to action. -->
    <button
      type="button"
      class="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60 transition"
      aria-haspopup="dialog"
      :aria-expanded="open"
      @click="toggle"
    >
      <Icon name="share" :size="15" />
      {{ $t('share.panel.share') }}
    </button>

    <div
      v-if="open"
      class="absolute right-3.5 top-full z-30 mt-1.5 w-[352px] max-w-[calc(100vw-2rem)] rounded-2xl border border-white/12 bg-[#251c2c] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.5)]"
      role="dialog"
      :aria-label="$t('share.panel.title')"
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="m-0 text-sm font-semibold">{{ $t('share.panel.title') }}</p>
          <p class="m-0 mt-1 text-[13px] leading-snug text-[#cfc5d3]">
            {{ $t('share.panel.hint') }}
          </p>
        </div>
        <button
          type="button"
          class="-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center self-start rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
          :aria-label="$t('share.panel.close')"
          @click="close"
        >
          <Icon name="x" :size="14" />
        </button>
      </div>

      <p
        v-if="linkRefused"
        class="mt-3 text-[11px] leading-snug text-muted-foreground"
        data-share-refused
      >
        {{ $t('share.panel.not_yours') }}
      </p>

      <div v-else-if="loadingLink" class="mt-3 flex justify-center py-3">
        <Icon
          name="loader-2"
          :size="16"
          class="animate-spin text-muted-foreground"
        />
      </div>

      <!-- The read failed: say so and offer it again, rather than guessing. -->
      <div v-else-if="linkUnknown" class="mt-3">
        <p
          class="rounded-md bg-rose-500/10 px-2 py-1.5 text-[11px] leading-snug text-rose-700 dark:text-rose-400"
        >
          {{ $t('share.panel.error') }}
        </p>
        <button
          type="button"
          class="mt-2 inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-[11px] font-medium transition hover:bg-muted disabled:opacity-60"
          :disabled="shareStore.pending"
          @click="onRetry"
        >
          <Icon name="refresh-cw" :size="12" />
          {{ $t('share.panel.retry') }}
        </button>
      </div>

      <!-- Shared: the link, when it started, and what can be done to it. -->
      <template v-else-if="isShared">
        <div class="mt-3 flex items-center gap-1.5 rounded-[11px] border border-white/10 bg-[#17111c] py-1 pl-3 pr-1">
          <input
            :value="shareUrl"
            readonly
            dir="ltr"
            :aria-label="$t('share.panel.title')"
            class="min-w-0 flex-1 text-ellipsis bg-transparent font-mono text-[12.5px] text-[#cfc5d3] outline-none"
            @focus="selectAll"
          >
          <button
            type="button"
            class="h-[34px] shrink-0 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground transition hover:bg-[#ffb887] disabled:opacity-60"
            :disabled="shareStore.pending"
            @click="onCopy"
          >
            {{ $t(copied ? 'share.panel.copied' : 'share.panel.copy') }}
          </button>
        </div>

        <div v-if="!confirming" class="mt-2.5 flex items-center gap-0.5 text-[13px]">
          <span class="min-w-0 flex-1 text-muted-foreground">
            <template v-if="sharedSince">{{ $t('share.panel.shared_since', { date: sharedSince }) }}</template>
          </span>
          <button
            type="button"
            class="h-8 shrink-0 rounded-lg px-[9px] text-[#cfc5d3] transition hover:bg-white/[0.07] disabled:opacity-60"
            :disabled="shareStore.pending"
            @click="ask('regenerate')"
          >
            {{ $t('share.panel.regenerate') }}
          </button>
          <button
            type="button"
            class="h-8 shrink-0 rounded-lg px-[9px] text-[#f58f85] transition hover:bg-[rgba(232,104,92,0.14)] disabled:opacity-60"
            :disabled="shareStore.pending"
            @click="ask('revoke')"
          >
            {{ $t('share.panel.revoke') }}
          </button>
        </div>

        <!-- Two-step confirm, inline: a native confirm() dialog would drop the
             popover's focus and read as a browser error. -->
        <div v-else class="mt-2.5 rounded-xl border border-white/10 bg-[#17111c] p-3">
          <p class="text-[13px] leading-snug">{{ $t(confirmTextKey) }}</p>
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 h-[34px] rounded-[9px] bg-[#e8685c] px-3 text-[13px] font-semibold text-[#1b0b0a] transition hover:opacity-90 disabled:opacity-60"
              :disabled="shareStore.pending"
              @click="onConfirm"
            >
              <Icon
                v-if="shareStore.pending"
                name="loader-2"
                :size="12"
                class="animate-spin"
              />
              {{ $t(confirmActionKey) }}
            </button>
            <button
              type="button"
              class="inline-flex items-center h-[34px] rounded-[9px] px-3 text-[13px] font-medium transition hover:bg-muted disabled:opacity-60"
              :disabled="shareStore.pending"
              @click="confirming = null"
            >
              {{ $t('share.panel.cancel') }}
            </button>
          </div>
        </div>
      </template>

      <!-- Not shared: one action, and one line saying why there is nothing to
           copy. After a revoke that line reports the revoke instead. -->
      <template v-else>
        <p class="mt-3 text-[13px] text-muted-foreground">
          {{ $t(emptyStateKey) }}
        </p>
        <button
          type="button"
          class="mt-2 inline-flex items-center gap-1.5 h-[34px] rounded-[9px] bg-primary px-3 text-primary-foreground text-[13px] font-medium transition hover:opacity-90 disabled:opacity-60"
          :disabled="shareStore.pending"
          @click="onShare"
        >
          <Icon
            :name="shareStore.pending ? 'loader-2' : 'share-2'"
            :size="12"
            :class="shareStore.pending ? 'animate-spin' : undefined"
          />
          {{ $t('share.panel.share') }}
        </button>
      </template>

      <!-- `linkUnknown` renders its own copy of this line above, with a retry. -->
      <p
        v-if="shareStore.error && !linkUnknown && !linkRefused"
        class="mt-3 rounded-md bg-rose-500/10 px-2 py-1.5 text-[13px] leading-snug text-rose-700 dark:text-rose-400"
      >
        {{ $t('share.panel.error') }}
      </p>
    </div>
  </div>
</template>
