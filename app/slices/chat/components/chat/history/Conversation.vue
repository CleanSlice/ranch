<script setup lang="ts">
import type { ChatExportFormat, IChatMessage } from '#chat/stores/chat';
import type { BridleService } from '#bridle/domain';
import { openDocument } from '#bridle/stores/bridle';
import { foldThinking, snippet, type INavMapItem } from '#chat/utils/transcript';

/**
 * One closed conversation, read in the place of the agent's chat
 * (CLEAN-248). The record is the chat store's, by id. The messages, the
 * person's ratings and the optimistic source rating are held here, as they
 * were on the conversation page this was moved from: one reader, so no second
 * copy to disagree with (the waiver in specs/036-agent-history-switch/plan.md).
 */
const props = defineProps<{
  chatId: string;
  /** Where the overview is drawn: the workspace's right column, or its panel
   *  on a phone (RANCH-137). None while that is folded. */
  overviewTo?: HTMLElement | null;
}>();
const emit = defineEmits<{
  back: [];
  'to-chat': [];
  /** A message was picked in the overview: a panel over the feed closes. */
  jumped: [];
}>();

const chatStore = useChatStore();

const session = computed(() => chatStore.byId[props.chatId] ?? null);

// ── The record ───────────────────────────────────────────────────────────
// 'missing': it does not exist, or it is not this person's — the server
// answers both the same way. 'failed': the request itself did not get through.
const problem = ref<'missing' | 'failed' | null>(null);
// True from the first paint: the record is usually in the store already (the
// list put it there), so the view is drawn at once, and the messages are
// still a request or two away (CLEAN-253).
const opening = ref(true);

async function open() {
  opening.value = true;
  problem.value = null;
  try {
    const found = await chatStore.getMine(props.chatId);
    if (!found) {
      problem.value = 'missing';
      return;
    }
    // The conversation going on now is not read here: it is the chat.
    if (!found.archived) {
      emit('to-chat');
      return;
    }
    void loadLatest();
    void loadFeedback();
  } catch (err) {
    const status = (err as { response?: { status?: number } } | null)?.response?.status;
    problem.value = status === 404 ? 'missing' : 'failed';
  } finally {
    opening.value = false;
  }
}

// ── Messages ─────────────────────────────────────────────────────────────
const PAGE = 50;
const messages = ref<IChatMessage[]>([]);
const cursor = ref<string | null>(null);
const hasMore = ref(false);
const loading = ref(false);
const scroller = ref<HTMLElement | null>(null);

async function loadLatest() {
  loading.value = true;
  try {
    const r = await chatStore.messages(props.chatId, { limit: PAGE });
    messages.value = r.messages;
    cursor.value = r.nextCursor;
    hasMore.value = r.hasMore;
    await nextTick();
    if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight;
  } catch {
    problem.value = 'failed';
  } finally {
    loading.value = false;
  }
}

async function loadOlder() {
  if (!cursor.value || loading.value) return;
  loading.value = true;
  const prevHeight = scroller.value?.scrollHeight ?? 0;
  try {
    const r = await chatStore.messages(props.chatId, {
      limit: PAGE,
      cursor: cursor.value,
    });
    messages.value = [...r.messages, ...messages.value];
    cursor.value = r.nextCursor;
    hasMore.value = r.hasMore;
    // Keep the viewport anchored after prepending older messages.
    await nextTick();
    if (scroller.value) {
      scroller.value.scrollTop = scroller.value.scrollHeight - prevHeight;
    }
  } finally {
    loading.value = false;
  }
}

// The transcript is read from storage and takes seconds for a long
// conversation. Until its first page is here the feed and the Overview's
// Navigation show placeholders in their own places, so the screen is never
// blank and nothing jumps when the messages land (CLEAN-253). Loading older
// messages is not this: the feed is full then, and its button says so.
const loadingFirst = computed(
  () => (opening.value || loading.value) && !messages.value.length,
);

// Current user's 👍/👎 per messageId.
const feedbackByMsg = ref<Record<string, { rating: number; comment: string | null }>>({});
async function loadFeedback() {
  try {
    const fb = await chatStore.feedback(props.chatId);
    feedbackByMsg.value = Object.fromEntries(fb.map((f) => [f.messageId, f]));
  } catch {
    // The conversation reads the same without the marks.
  }
}
async function onRate(messageId: string, rating: 1 | -1) {
  const current = feedbackByMsg.value[messageId]?.rating;
  if (current === rating) {
    await chatStore.unrate(props.chatId, messageId); // toggle off
    delete feedbackByMsg.value[messageId];
  } else {
    try {
      await chatStore.rate(props.chatId, messageId, rating);
    } catch {
      return; // Not saved, so not marked.
    }
    feedbackByMsg.value[messageId] = { rating, comment: null };
  }
}
async function onComment(messageId: string, comment: string) {
  await chatStore.rate(props.chatId, messageId, -1, comment);
  feedbackByMsg.value[messageId] = { rating: -1, comment };
}

// ── Cited sources (CLEAN-138) ──────────────────────────────────
// The history draws the live chat's list, so opening and rating go through
// the same bridle service; this view's own message list is what gets patched.
const bridle = useNuxtApp().$bridleService as BridleService;
const sourceNotice = ref<string | null>(null);

async function onOpenSource(messageId: string, n: number) {
  const agentId = session.value?.agentId;
  if (!agentId) return;
  try {
    openDocument(await bridle.openCitedSource(agentId, messageId, n));
  } catch (err) {
    const status = (err as { response?: { status?: number } } | null)?.response?.status;
    sourceNotice.value =
      status === 403
        ? 'message.source_locked'
        : status === 410
          ? 'message.source_gone'
          : 'message.source_open_failed';
  }
}

async function onRateSource(messageId: string, n: number, rating: 1 | -1 | null) {
  const agentId = session.value?.agentId;
  const index = messages.value.findIndex((m) => m.id === messageId);
  const message = messages.value[index];
  if (!agentId || !message?.sources) return;
  const before = message.sources;
  const patch = (value: 1 | -1 | undefined) =>
    before.map((s) => (s.n === n ? { ...s, myRating: value } : s));
  messages.value[index] = { ...message, sources: patch(rating ?? undefined) };
  try {
    await bridle.rateCitedSource(agentId, messageId, n, rating);
  } catch {
    // Put the list back exactly as it was and say so.
    const current = messages.value[index];
    if (current) messages.value[index] = { ...current, sources: before };
    sourceNotice.value = 'message.source_rating_failed';
  }
}

function onExport(format: ChatExportFormat) {
  void chatStore.exportChat(props.chatId, format);
}

// Narration goes into a thinking block above its reply, as it did live (CLEAN-242).
const items = computed(() => foldThinking(messages.value));

const navItems = computed<INavMapItem[]>(() =>
  messages.value
    .filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.interim))
    .map((m) => ({ id: m.id, isUser: m.role === 'user' && !m.scheduled, snippet: snippet(m.text) }))
    .filter((mi) => mi.snippet.length > 0),
);

function onJump(id: string) {
  emit('jumped');
  void nextTick(() => {
    scroller.value
      ?.querySelector(`[data-msg-id="${id}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
}

onMounted(() => void open());
</script>

<template>
  <div class="flex h-full min-h-0 flex-col" data-history-conversation>
    <!-- Not found / not owned, or the request failed -->
    <div
      v-if="problem"
      class="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center"
      :data-conversation-state="problem === 'missing' ? 'not-found' : 'error'"
      role="status"
    >
      <template v-if="problem === 'missing'">
        <h2 class="text-base font-semibold">{{ $t('session.not_found_title') }}</h2>
        <p class="text-sm text-muted-foreground">{{ $t('session.not_found_hint') }}</p>
      </template>
      <template v-else>
        <h2 class="text-base font-semibold">{{ $t('history.load_failed') }}</h2>
        <button
          type="button"
          class="mt-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition hover:bg-muted"
          @click="open"
        >
          {{ $t('history.retry') }}
        </button>
      </template>
      <button
        type="button"
        class="mt-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        @click="emit('back')"
      >
        <Icon name="arrow-left" :size="15" /> {{ $t('session.to_current') }}
      </button>
    </div>

    <!-- Not loaded yet, or the running conversation on its way to the chat. -->
    <div
      v-else-if="!session || !session.archived"
      class="flex flex-1 items-center justify-center"
      aria-busy="true"
    >
      <Icon name="loader-2" :size="20" class="animate-spin text-muted-foreground" />
    </div>

    <template v-else>
      <Teleport v-if="overviewTo" :to="overviewTo">
        <ChatHistoryOverview
          :session="session"
          :nav-items="navItems"
          :nav-pending="loadingFirst"
          @jump="onJump"
          @export="onExport"
        />
      </Teleport>

      <div class="relative flex min-h-0 flex-1">
        <!-- Messages -->
        <div ref="scroller" class="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pb-3 pt-6">
          <div class="mx-auto flex w-full max-w-[720px] flex-col gap-5">
            <div v-if="hasMore" class="flex justify-center">
              <button
                type="button"
                class="rounded-md border px-3 py-1.5 text-sm text-muted-foreground transition hover:text-foreground disabled:opacity-50"
                :disabled="loading"
                @click="loadOlder"
              >
                {{ $t(loading ? 'session.loading' : 'session.load_older') }}
              </button>
            </div>

            <!-- The first page is on its way. -->
            <BridleChatPlaceholder
              v-if="loadingFirst"
              data-conversation-state="loading"
            />

            <div
              v-else-if="!messages.length"
              class="py-16 text-center text-sm text-muted-foreground"
            >
              {{ $t('session.no_messages') }}
            </div>

            <!-- A cited source could not be opened or rated (CLEAN-138). -->
            <div
              v-if="sourceNotice"
              class="mx-auto flex max-w-[85%] items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive"
              role="status"
              aria-live="polite"
            >
              <span class="flex-1">{{ $t(sourceNotice) }}</span>
              <button
                type="button"
                class="underline underline-offset-2"
                @click="sourceNotice = null"
              >
                {{ $t('message.notice_dismiss') }}
              </button>
            </div>

            <template v-for="item in items" :key="item.key">
              <!-- Narration with no reply after it -->
              <div v-if="item.message === null">
                <BridleChatThinking :block="item.thinking!" :agent-name="$t('chat.agent')" />
              </div>
              <div v-else :data-msg-id="item.message.id" class="scroll-mt-2">
                <ChatMessageBubble
                  :message="item.message"
                  :thinking="item.thinking"
                  :rating="feedbackByMsg[item.message.id]?.rating ?? null"
                  :comment="feedbackByMsg[item.message.id]?.comment"
                  :save-comment="(text: string) => onComment(item.message!.id, text)"
                  @rate="(r: 1 | -1) => onRate(item.message!.id, r)"
                  @open-source="(n: number) => onOpenSource(item.message!.id, n)"
                  @rate-source="(n: number, r: 1 | -1 | null) => onRateSource(item.message!.id, n, r)"
                />
              </div>
            </template>
          </div>
        </div>

      </div>

      <!-- Where the composer was: this one is only read. -->
      <div class="shrink-0 px-4 pb-4 pt-1.5" data-read-only>
        <div
          class="mx-auto flex w-full max-w-[752px] flex-wrap items-center gap-2.5 rounded-[18px] border border-white/10 bg-[#1f1726] py-2.5 pl-[18px] pr-2.5 text-sm text-[#cfc5d3]"
        >
          <span class="min-w-[180px] flex-1">{{ $t('session.read_only') }}</span>
          <button
            type="button"
            class="h-10 shrink-0 rounded-[11px] bg-primary px-4 font-semibold text-primary-foreground transition hover:bg-[#ffb887]"
            @click="emit('to-chat')"
          >
            {{ $t('session.to_current') }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>
