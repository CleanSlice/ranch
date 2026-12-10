import type { IAgentData } from '#agent/stores/agent';
import { originAllowed } from '#agent/utils/origin';

/**
 * The agent the public pages show: the landing's demo panel and the bubble on
 * the install page are the same one (RANCH-47).
 *
 * The agent an operator chose as the landing's demo agent (RANCH-53), not
 * the newest public one: that rule let any new public agent take the landing
 * over. With none chosen the page says so rather than picking one.
 *
 * Only if the hub would actually let an anonymous visitor talk to it from
 * this page: public, and this origin on its allowed list. Previewing
 * any other agent ends in ORIGIN_NOT_ALLOWED in the middle of the page, and a
 * made-up demo card is not an honest substitute (CLEAN-179).
 *
 * `ready` is the fetch: a page that must not render before the answer awaits
 * it in its own setup (an `await` in here would lose the component for
 * everything after it).
 */
export function useFeaturedAgent() {
  const agentStore = useAgentStore();

  /** The page's own origin, the same on the server and in the browser. */
  const origin = useRequestURL().origin;

  // In the browser only (RANCH-46): the server renders the page's text and
  // asks the API nothing, so a public page does not depend on the app server
  // reaching the API under this install's address.
  const ready = useAsyncData('landing-agents', () => agentStore.fetchPublic(), { server: false });

  const available = computed<IAgentData[]>(() =>
    agentStore.publicAgents.filter((a) => originAllowed(a.allowedOrigins, origin)),
  );
  const featured = computed<IAgentData | null>(
    () => available.value.find((a) => a.isFeatured) ?? null,
  );

  // Whether the browser's request has answered (RANCH-57). False on the
  // server and until then, so "no demo agent" is said only when it is known:
  // the server would otherwise send that note to every crawler, and a visitor
  // would see it flash before the agent arrives.
  const settled = computed(
    () => ready.status.value === 'success' || ready.status.value === 'error',
  );

  return { featured, origin, ready, settled };
}
