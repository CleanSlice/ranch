import { createServiceGetter } from '#common/composables/createServiceGetter';
import type { AgentService, IAgentOffer } from '#agent/domain';

const getService = createServiceGetter<AgentService>('$agentService');

/**
 * What the signed-in person may create now (RANCH-64, specs/049): the
 * templates they get, their quota and how many agents they own. One record,
 * theirs, keyed by nothing (plan.md, Principle IV). The New agent page reads
 * it before any input, and the New agent buttons of the workspace and the
 * agents page read the same record, so the button and the page cannot
 * disagree about whether the form is open.
 */
export const useAgentOfferStore = defineStore('agentOffer', () => {
  const offer = ref<IAgentOffer | null>(null);
  /** The last request did not get through and nothing was known before it. */
  const failed = ref(false);
  let inFlight: Promise<IAgentOffer | null> | null = null;
  // Bumped when the account changes: an answer for the previous person must
  // not open or close the form for this one.
  let accountGeneration = 0;

  function resetForAccount() {
    accountGeneration += 1;
    offer.value = null;
    failed.value = false;
    inFlight = null;
  }

  /**
   * Asks again. A failure keeps the offer already known (a refresh behind
   * the page is not "nothing offered"); with nothing known it says `failed`.
   * Concurrent callers share one request.
   */
  function refresh(): Promise<IAgentOffer | null> {
    if (inFlight) return inFlight;
    const generation = accountGeneration;
    inFlight = getService()
      .getOffer()
      .then((next) => {
        if (generation !== accountGeneration) return offer.value;
        offer.value = next;
        failed.value = false;
        return next;
      })
      .catch(() => {
        if (generation === accountGeneration && !offer.value) failed.value = true;
        return offer.value;
      })
      .finally(() => {
        if (generation === accountGeneration) inFlight = null;
      });
    return inFlight;
  }

  /** Asked once per account, however many buttons draw from it. */
  function ensure(): Promise<IAgentOffer | null> {
    return offer.value ? Promise.resolve(offer.value) : refresh();
  }

  /**
   * For naming an agent's template (RANCH-117): asked again when the offer
   * held does not have it, because the template may be newer than the offer.
   */
  function ensureFor(agent: { templateId: string; isAdmin: boolean }): Promise<IAgentOffer | null> {
    // The Ranch assistant's own is offered to nobody.
    const known = agent.isAdmin || offer.value?.templates.some((t) => t.id === agent.templateId);
    return known ? ensure() : refresh();
  }

  return { offer, failed, refresh, ensure, ensureFor, resetForAccount };
});
