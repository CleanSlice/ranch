import { canManageAgent } from '#agent/utils/agentAccess';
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
    /** What the server's feed says about this agent, when there is a feed. */
    feed?: MaybeRefOrGetter<IFeedActivity | null>;
  } = {},
) {
  const bridleStore = useBridleStore();
  const agentStore = useAgentStore();
  const authStore = useAuthStore();
  // The server's word on every agent, open or not. A caller may hand in
  // its own; otherwise it is read from the one store that holds it.
  const activityStore = useActivityStore();

  const id = computed(() => toValue(agentId));
  const openHere = computed(() =>
    id.value ? bridleStore.isOpenHere(id.value) : false,
  );
  const facts = computed(() => {
    if (!id.value || !openHere.value) return null;
    const known = bridleStore.turnFactsFor(id.value);
    // A request is about an agent, and not always the one being talked to:
    // the assistant proposes changes to other agents. Whether the viewer may
    // answer is whether they manage THAT agent. Decided here, for every
    // surface at once, so the header and the row cannot differ on whose
    // move it is. The API has the last word either way.
    const about = known.requestAgentId
      ? agentStore.byId(known.requestAgentId)
      : undefined;
    return {
      ...known,
      canDecide: about ? canManageAgent(authStore.role, about) : false,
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

  // Another agent, as far as this viewer may know it: the server sends an id
  // only for an agent the viewer reaches, and the name is the one the agent
  // list already has. No id, or an agent that is not in the list: no name.
  const peerOf = (agentId: string | null) => ({
    agentId,
    name: agentId ? (agentStore.byId(agentId)?.name ?? null) : null,
  });

  const indicator = computed(() => {
    const agent = id.value ? agentStore.byId(id.value) : undefined;
    // Questions between agents (RANCH-3): the one this agent has open in the
    // person's own conversation, and the agent whose question it answers.
    const asked = id.value ? activityStore.askedBy(id.value) : null;
    const asker = id.value ? activityStore.askerOf(id.value) : null;
    return indicatorFor({
      asking: asked?.look === 'open' ? peerOf(asked.exchange.to) : null,
      askFailed: asked?.look === 'failed' ? peerOf(asked.exchange.to) : null,
      lifecycle: agent?.status,
      local: openHere.value
        ? { phase: shown.value.phase, since: shown.value.startedAt }
        : null,
      feed: toValue(options.feed) ?? (id.value ? activityStore.forAgent(id.value) : null),
      answering: asker ? peerOf(asker) : null,
    });
  });

  /** Whole seconds of the turn, counting or stopped at its end. */
  const seconds = computed(() => turnSeconds(shown.value, now.value));
  /** Whole seconds the agent has said nothing, while it is quiet. */
  const quietSeconds = computed(() => Math.floor(shown.value.quietMs / 1000));

  return { indicator, turn: shown, seconds, quietSeconds, openHere };
}
