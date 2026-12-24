import type { IChatFeedback } from '#chat/domain';
import type { IChatReading } from './useChatTranscript';

/**
 * Current user's 👍/👎 per messageId for one chat session. Rating the same
 * value again toggles it off. Loads on mount, when there is a chat to load
 * for (`source.readable`), by the reading it was opened with (CLEAN-269).
 * `othersByMsg` is what other people said of the same answers (RANCH-110).
 */
export function useChatFeedback(chatId: string, source: IChatReading) {
  const store = useChatStore();

  const feedbackByMsg = ref<Record<string, { rating: number; comment: string | null }>>({});
  const othersByMsg = ref<Record<string, IChatFeedback[]>>({});

  async function load() {
    if (!source.readable()) return;
    const [mine, others] = await Promise.all([
      store.feedback(chatId, source.scope()),
      // Nobody else rates the viewer's own conversation in front of them.
      source.scope() === 'own' ? [] : store.othersFeedback(chatId),
    ]);
    feedbackByMsg.value = Object.fromEntries(mine.map((f) => [f.messageId, f]));
    const map: Record<string, IChatFeedback[]> = {};
    for (const f of others) (map[f.messageId] ??= []).push(f);
    othersByMsg.value = map;
  }

  async function rate(messageId: string, rating: 1 | -1) {
    const current = feedbackByMsg.value[messageId]?.rating;
    if (current === rating) {
      await store.unrate(chatId, messageId, source.scope()); // toggle off
      delete feedbackByMsg.value[messageId];
    } else {
      try {
        await store.rate(chatId, messageId, rating, source.scope());
      } catch {
        return; // Not saved, so not marked.
      }
      feedbackByMsg.value[messageId] = { rating, comment: null };
    }
  }

  async function comment(messageId: string, text: string) {
    await store.rate(chatId, messageId, -1, source.scope(), text);
    feedbackByMsg.value[messageId] = { rating: -1, comment: text };
  }

  onMounted(() => void load());

  return { feedbackByMsg, othersByMsg, rate, comment, load };
}
