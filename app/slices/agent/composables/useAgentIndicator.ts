import { indicatorFor, type IFeedActivity } from '#agent/utils/indicator';
import {
  IDLE_TURN,
  turnPhase,
  turnSeconds,
  type ITurnView,
} from '#bridle/utils/turnPhase';
import { useSecondTick } from '#common/composables/useSecondTick';

/**
 * How long a phase stays on screen before the next one may replace it. A
 * step that takes a tenth of a second would otherwise flash a word nobody
 * can read. Long enough to read one or two words, short enough that the line
 * never feels behind the chat. A project choice in the range the research
 * note gives (spin-delay uses 200 to 500 ms).
 */
const PHASE_HOLD_MS = 400;

/** Phases that are never held back: the person has to see them at once. */
const URGENT = new Set(['needs_you', 'unfinished', 'not_delivered', 'no_connection']);

/**
 * What one agent is shown as (CLEAN-285): the single place the header, the
 * agent's row and the map get their indicator from, so they cannot disagree.
 *
 * For the agent whose conversation is open in this browser it reads the
 * bridle store's facts about the turn and folds them with `turnPhase`; for
 * every agent it then asks `indicatorFor`, which decides between that, the
 * server's feed and nothing.
 */
export function useAgentIndicator(
  agentId: MaybeRefOrGetter<string | undefined>,
  options: {
    /** The viewer may answer a request of this agent (they manage it). */
    canDecide?: MaybeRefOrGetter<boolean>;
    /** What the server's feed says about this agent, when there is a feed. */
    feed?: MaybeRefOrGetter<IFeedActivity | null>;
  } = {},
) {
  const bridleStore = useBridleStore();
  const agentStore = useAgentStore();

  const id = computed(() => toValue(agentId));
  const openHere = computed(() =>
    id.value ? bridleStore.isOpenHere(id.value) : false,
  );
  const facts = computed(() => {
    if (!id.value || !openHere.value) return null;
    return {
      ...bridleStore.turnFactsFor(id.value),
      canDecide: toValue(options.canDecide) ?? false,
    };
  });

  // The clock runs only while something is being counted or watched for
  // silence: a turn that is open.
  const counting = computed(() => {
    const f = facts.value;
    if (!f) return false;
    return f.answering || f.delivery === 'sending' || f.delivery === 'slow';
  });
  const now = useSecondTick(counting);

  /** The turn as the store has it this instant. */
  const live = computed<ITurnView>(() =>
    facts.value ? turnPhase(facts.value, now.value) : IDLE_TURN,
  );

  // What is on screen. A new phase waits until the one before it has been
  // readable; the same phase with new details (the next step, a step
  // finished) is shown at once, and so is anything urgent.
  const shown = shallowRef<ITurnView>(live.value);
  let shownAt = 0;
  let waiting: ReturnType<typeof setTimeout> | null = null;

  function show(view: ITurnView) {
    if (waiting) clearTimeout(waiting);
    waiting = null;
    if (view.phase !== shown.value.phase) shownAt = Date.now();
    shown.value = view;
  }

  watch(
    live,
    (view) => {
      if (view.phase === shown.value.phase || URGENT.has(view.phase)) {
        show(view);
        return;
      }
      const left = PHASE_HOLD_MS - (Date.now() - shownAt);
      if (left <= 0) {
        show(view);
        return;
      }
      if (waiting) clearTimeout(waiting);
      waiting = setTimeout(() => show(live.value), left);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    if (waiting) clearTimeout(waiting);
  });

  const indicator = computed(() => {
    const agent = id.value ? agentStore.byId(id.value) : undefined;
    return indicatorFor({
      lifecycle: agent?.status,
      local: openHere.value
        ? { phase: shown.value.phase, since: shown.value.startedAt }
        : null,
      feed: toValue(options.feed) ?? null,
      answering: null,
    });
  });

  /** Whole seconds of the turn, counting or stopped at its end. */
  const seconds = computed(() => turnSeconds(shown.value, now.value));
  /** Whole seconds the agent has said nothing, while it is quiet. */
  const quietSeconds = computed(() => Math.floor(shown.value.quietMs / 1000));

  return { indicator, turn: shown, seconds, quietSeconds, openHere };
}
