import {
  SAY_KEYS,
  TITLE_KEYS,
  moreUrgent,
  turnEvent,
  type TurnEvents,
} from '#agent/utils/turnEvents';

/**
 * The moments of the open agent's turn, told to whoever is not looking at
 * the page (CLEAN-285): a sentence for a screen reader's status region, and
 * a mark in the tab's title while the tab is in the background.
 *
 * Both are set on the event and never on a timer. A hidden tab's timers are
 * throttled to once a second and then once a minute, so a title driven by a
 * timer would be late exactly when it matters; and a title that changes by
 * itself is the kind of motion this feature avoids.
 *
 * Returns `said`: the key and parameters of the sentence the status region
 * shows, or null. The region itself is the caller's, so it is in the page
 * from the first render.
 */
export function useTurnEvents(
  agentId: MaybeRefOrGetter<string | undefined>,
  agentName: MaybeRefOrGetter<string | undefined>,
) {
  const { indicator } = useAgentIndicator(agentId);
  const { t } = useI18n();
  const { tell } = useTurnNotices();

  const said = shallowRef<{ key: string; params: Record<string, string> } | null>(null);

  /** The title as it was before a mark was put on it. */
  let plainTitle: string | null = null;
  /** The most urgent moment the title carries. */
  let titled: TurnEvents | null = null;

  function mark(event: TurnEvents, name: string) {
    if (typeof document === 'undefined' || !document.hidden) return;
    const next = moreUrgent(titled, event);
    const key = TITLE_KEYS[next];
    if (!key) return;
    if (plainTitle === null) plainTitle = document.title;
    titled = next;
    const words = t(key, { name });
    document.title = plainTitle ? `${words} · ${plainTitle}` : words;
  }

  function unmark() {
    if (plainTitle === null) return;
    document.title = plainTitle;
    plainTitle = null;
    titled = null;
  }

  watch(
    () => indicator.value?.kind ?? null,
    (now, before) => {
      const event = turnEvent(before ?? null, now);
      if (!event) return;
      const name = toValue(agentName) ?? '';
      said.value = { key: SAY_KEYS[event], params: { name } };
      mark(event, name);
      const id = toValue(agentId);
      if (id && event !== 'started') void tell(id, event);
    },
  );

  // Another agent was opened: what was said about the one before is over.
  watch(
    () => toValue(agentId),
    () => {
      said.value = null;
    },
  );

  if (import.meta.client) {
    const onVisible = () => {
      if (!document.hidden) unmark();
    };
    document.addEventListener('visibilitychange', onVisible);
    onBeforeUnmount(() => {
      document.removeEventListener('visibilitychange', onVisible);
      unmark();
    });
  }

  return { said };
}
