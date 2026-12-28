import { replacesEntry } from '#agent/utils/agentLanding';

/**
 * `/agents` opens the person's agent before anything of it is painted
 * (RANCH-117). A redirect here ends the navigation before `/agents` is ever
 * the current page, so the page being left stays on screen until the agent's
 * page takes its place; the page itself is shown only when there is nothing
 * to open.
 *
 * It never chooses from a store that merely has something in it (`listed`): a
 * notice about an answer loads a single agent on any page. With nothing to
 * open it asks, also when the list was read and empty: an agent may have been
 * given to the person since.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  if (!import.meta.client || !useAuthStore().isAuthenticated) return;

  const agentStore = useAgentStore();
  const { resolveLanding } = useLastAgent();
  const localePath = useLocalePath();
  const choose = () =>
    agentStore.listed ? resolveLanding(agentStore.agents) : null;

  let agent = choose();
  if (!agent) {
    // The person may go elsewhere while the list is on its way. The router
    // follows a redirect without looking for a newer navigation, so it would
    // pull them back.
    let gone = false;
    const stop = useRouter().beforeEach(() => {
      gone = true;
    });
    await agentStore.fetchAll();
    stop();
    if (gone) return;
    agent = choose();
  }
  if (!agent) return;

  return navigateTo(localePath(`/agents/${agent.id}`), {
    replace: replacesEntry(window.location.pathname, to.path),
  });
});
