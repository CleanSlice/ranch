import { createServiceGetter } from '#common/composables/createServiceGetter';
import { trackEvent } from '#analytics/composables/useAnalytics';
import type {
  AgentService,
  IAgentCreateInput,
  IAgentCreateMineInput,
  IAgentData,
  IAgentLinkData,
  IAgentToolState,
  IAgentUpdateInput,
  IIdentityFile,
  IdentityFileName,
} from '#agent/domain';

// Re-export domain types so consumers importing them from `#agent/stores/agent`
// (landingHero AgentCard/Provider) keep working.
export type {
  IAgentCreateInput,
  IAgentData,
  IAgentUpdateInput,
} from '#agent/domain';

const getService = createServiceGetter<AgentService>('$agentService');

export const useAgentStore = defineStore('agent', () => {
  // Single source of truth (docs/state.md): an agent lives here once. Every
  // fetch upserts into this collection and components render `byId(id)` —
  // never the value a fetch handed back — so the rail row and the open chat's
  // header are the same object and cannot disagree.
  const agents = ref<IAgentData[]>([]);
  // Whether `agents` is the whole list, read for this account (RANCH-117).
  // A collection that is not empty does not say so: a notice about an answer
  // loads a single agent through `fetchById` on any page. Set by `fetchAll`,
  // cleared with the account; a refresh that fails leaves it as it was.
  const listed = ref(false);
  // A separate projection on purpose: the landing page's public cards are a
  // different audience and a different query, not a view of `agents`.
  const publicAgents = ref<IAgentData[]>([]);
  // Agent-to-agent connections for the orbit map. Not part of an agent record:
  // a link belongs to a pair, so it lives beside the agents, once.
  const links = ref<IAgentLinkData[]>([]);
  // Whether an agent has request limits, by agent id (CLEAN-224). Beside the
  // records, not in them: it comes from its own endpoint, and `upsert` replaces
  // a record whole — a status poll would wipe a field it does not carry. An
  // id that is absent has not been answered yet; the sheet then says nothing.
  const limitsEnabled = ref<Record<string, boolean>>({});
  // What an agent's empty chat offers to ask, by agent id (RANCH-108).
  // Beside the records for the same reason as the limits.
  const exampleQuestions = ref<Record<string, string[]>>({});
  // How an agent's tool servers stand, by agent id (CLEAN-245). Beside the
  // records for the same reason as the limits: its own endpoint, asked only
  // for a manager, by the chat's line while the record's `toolState` is set
  // and by the Tool servers block whenever it is on screen (RANCH-126).
  const toolStates = ref<Record<string, IAgentToolState>>({});
  // An agent's SOUL.md, USER.md and HEARTBEAT.md as the person may see them
  // (RANCH-71), by agent id; the Personality editor renders from here.
  const identityFiles = ref<Record<string, IIdentityFile[]>>({});
  const loading = ref(false);
  const error = ref<string | null>(null);
  // Agents whose last refresh did not get through, by agent id (CLEAN-260).
  // The record is still the one the console holds, so the chat stays; the
  // sheet says that what it shows may be behind. Beside the records for the
  // reason `limitsEnabled` is: `upsert` replaces a record whole. Not for a
  // 401 (the session-ended dialog tells that story) and not for a 404 (the
  // hub says "not yours" and the page leaves, CLEAN-231).
  const refreshFailed = ref<Record<string, true>>({});
  // Bumped by `resetForAccount`: the answer to a request that was open when
  // the account changed is about the previous account and is dropped.
  let accountGeneration = 0;

  // Whoever was signed in is not any more (CLEAN-231): everything read for
  // them goes, so the next account's first screen is its own list. The ONE
  // way this store is emptied for an account change (docs/state.md).
  // `publicAgents` stays: the landing page's cards are for everybody.
  function resetForAccount() {
    accountGeneration += 1;
    agents.value = [];
    listed.value = false;
    links.value = [];
    limitsEnabled.value = {};
    exampleQuestions.value = {};
    toolStates.value = {};
    identityFiles.value = {};
    refreshFailed.value = {};
    loading.value = false;
    error.value = null;
  }

  // Plain lookup — reactive when read inside a computed.
  function byId(id: string): IAgentData | undefined {
    return agents.value.find((a) => a.id === id);
  }

  // Full records only (anything the API returned for one agent): replaces the
  // row in place so the list keeps its order, appends when the id is new.
  function upsert(agent: IAgentData): IAgentData {
    agents.value = agents.value.some((a) => a.id === agent.id)
      ? agents.value.map((a) => (a.id === agent.id ? agent : a))
      : [...agents.value, agent];
    return agent;
  }

  // Partial change to a known record — the one road for optimistic flips.
  // Returns a rollback that restores only the fields still holding the patched
  // value: if a fetch wrote something fresher in between, undoing the guess
  // must not undo the truth.
  function patch(id: string, partial: Partial<IAgentData>): () => void {
    const previous = byId(id);
    if (!previous) return () => {};
    agents.value = agents.value.map((a) =>
      a.id === id ? { ...a, ...partial } : a,
    );
    return () => {
      const current = byId(id);
      if (!current) return;
      const restored: Record<string, unknown> = {};
      for (const key of Object.keys(partial) as (keyof IAgentData)[]) {
        // Unwrapped: an array or object field is read back through Vue's
        // reactive wrapper, which is never `===` the value that was patched
        // in, so a refused change to such a field was not rolled back.
        if (toRaw(current[key]) === toRaw(partial[key])) restored[key] = previous[key];
      }
      agents.value = agents.value.map((a) =>
        a.id === id ? { ...a, ...(restored as Partial<IAgentData>) } : a,
      );
    };
  }

  // Silent degradation on purpose: a regular user is refused (403) and
  // simply sees a map without connections. A failed refresh keeps the links
  // already drawn rather than blinking them off.
  async function fetchLinks() {
    const generation = accountGeneration;
    try {
      const next = await getService().getLinks();
      if (generation === accountGeneration) links.value = next;
    } catch {
      // Keep what we have.
    }
    return links.value;
  }

  // Undefined until the API has answered for this agent.
  function limitsEnabledFor(id: string): boolean | undefined {
    return limitsEnabled.value[id];
  }

  // Same silent degradation as links: no answer leaves what we
  // have — a failed refresh must not flip "limits on" to nothing on screen.
  async function fetchLimitsEnabled(id: string) {
    const generation = accountGeneration;
    try {
      const enabled = await getService().getLimitsEnabled(id);
      if (enabled !== null && generation === accountGeneration) {
        limitsEnabled.value[id] = enabled;
      }
    } catch {
      // Keep what we have.
    }
    return limitsEnabled.value[id];
  }

  function exampleQuestionsFor(id: string): string[] | undefined {
    return exampleQuestions.value[id];
  }

  // No answer leaves what we have; the chat works without them.
  async function fetchExampleQuestions(id: string) {
    const generation = accountGeneration;
    try {
      const questions = await getService().getExampleQuestions(id);
      if (questions && generation === accountGeneration) {
        exampleQuestions.value[id] = questions;
      }
    } catch {
      // Keep what we have.
    }
  }

  // Undefined until a manager's request has been answered with a report.
  function toolStateFor(id: string): IAgentToolState | undefined {
    return toolStates.value[id];
  }

  // "No report" is an answer (RANCH-126): what we held goes, so no server
  // is listed after its agent's run. No answer leaves what we have: a failed
  // refresh must not swap a named server for the generic line on screen.
  async function fetchToolState(id: string) {
    const generation = accountGeneration;
    try {
      const state = await getService().getToolState(id);
      if (generation === accountGeneration) {
        if (state) toolStates.value[id] = state;
        else delete toolStates.value[id];
      }
    } catch {
      // Keep what we have.
    }
    return toolStates.value[id];
  }

  // For an agent that left its run: the API may still hold that run's
  // report, so what we held goes without asking.
  function dropToolState(id: string) {
    delete toolStates.value[id];
  }

  function identityFor(id: string): IIdentityFile[] | undefined {
    return identityFiles.value[id];
  }

  // Throws when the API refuses: the editor says so rather than show three
  // empty files the person might save over the real ones.
  async function loadIdentity(id: string): Promise<IIdentityFile[]> {
    const generation = accountGeneration;
    const files = await getService().listIdentity(id);
    if (generation === accountGeneration) identityFiles.value[id] = files;
    return files;
  }

  async function saveIdentity(
    id: string,
    name: IdentityFileName,
    content: string,
    ifUnmodifiedSince: string | null,
  ): Promise<IIdentityFile> {
    const saved = await getService().saveIdentity(id, name, content, ifUnmodifiedSince);
    const files = identityFiles.value[id] ?? [];
    identityFiles.value[id] = files.some((f) => f.name === name)
      ? files.map((f) => (f.name === name ? saved : f))
      : [...files, saved];
    return saved;
  }

  async function fetchAll() {
    loading.value = true;
    error.value = null;
    const generation = accountGeneration;
    try {
      const next = await getService().findAll();
      if (generation === accountGeneration) {
        agents.value = next;
        listed.value = true;
        // Every record was just read again.
        refreshFailed.value = {};
      }
    } catch (err) {
      // Keep the rows we have: this runs on a 30s poll, and the open chat
      // renders from the same collection — one failed poll must not unmount it.
      error.value = (err as Error).message;
    } finally {
      loading.value = false;
    }
    return agents.value;
  }

  async function fetchPublic() {
    loading.value = true;
    error.value = null;
    try {
      publicAgents.value = await getService().findPublic();
    } catch (err) {
      error.value = (err as Error).message;
      publicAgents.value = [];
    } finally {
      loading.value = false;
    }
    return publicAgents.value;
  }

  // Null on failure, and the record (if any) is left alone — this is also the
  // 3s status poll, and a failed poll is not "the agent is gone".
  async function fetchById(id: string) {
    loading.value = true;
    error.value = null;
    const generation = accountGeneration;
    try {
      const agent = await getService().findById(id);
      if (generation !== accountGeneration) return null;
      delete refreshFailed.value[id];
      return agent ? upsert(agent) : null;
    } catch (err) {
      error.value = (err as Error).message;
      const status = (err as { response?: { status?: number } } | null)
        ?.response?.status;
      if (
        generation === accountGeneration &&
        status !== 401 &&
        status !== 404 &&
        byId(id)
      ) {
        refreshFailed.value[id] = true;
      }
      return null;
    } finally {
      loading.value = false;
    }
  }

  // Whether the last request for this agent's record failed while the
  // console holds one. Reactive: the sheet renders from it.
  function refreshFailedFor(id: string): boolean {
    return refreshFailed.value[id] === true;
  }

  async function create(input: IAgentCreateInput) {
    const created = await getService().create(input);
    if (created) {
      upsert(created);
      trackEvent('agent_created'); // spec 047; a no-op with analytics off
    }
    return created;
  }

  // A person's own agent (RANCH-64): the server's answer is stored before it
  // is handed back, like every create. A refusal is thrown as received
  // (`CreateMineRefused`), for the page to tell.
  async function createMine(input: IAgentCreateMineInput) {
    const generation = accountGeneration;
    const created = await getService().createMine(input);
    if (!created || generation !== accountGeneration) return null;
    upsert(created);
    trackEvent('agent_created'); // spec 047; a no-op with analytics off
    return created;
  }

  async function update(id: string, input: IAgentUpdateInput) {
    const updated = await getService().update(id, input);
    if (updated) upsert(updated);
    return updated;
  }

  // Pin / unpin (CLEAN-216), the signed-in account's own since CLEAN-231.
  // The record is patched at once, so every list reorders on the click; the
  // pin routes carry it (the general update refuses the flag), and a refusal
  // rolls it back and rethrows for the caller to show. Nothing to upsert:
  // the routes answer 204, and the patched record already says what they did.
  async function setPinned(id: string, pinned: boolean) {
    // The Ranch assistant is not pinned (`canPinAgent`, CLEAN-269): no
    // control asks for it, and nothing is patched or sent if one did.
    if (byId(id)?.isAdmin) return byId(id) ?? null;
    const rollback = patch(id, { pinned });
    try {
      await getService().setPinned(id, pinned);
      if (pinned) trackEvent('agent_pinned'); // spec 047; unpinning is not counted
      return byId(id) ?? null;
    } catch (err) {
      rollback();
      throw err;
    }
  }

  async function remove(id: string) {
    await getService().remove(id);
    agents.value = agents.value.filter((a) => a.id !== id);
  }

  // The API says this account does not reach the agent any more (the hub's
  // `AGENT_NOT_FOUND` on an open chat, CLEAN-231): the record goes, so no
  // list offers it. Not a delete: nothing is asked of the server.
  function forget(id: string): void {
    if (!byId(id)) return;
    agents.value = agents.value.filter((a) => a.id !== id);
    links.value = links.value.filter(
      (l) => l.agentId !== id && l.peerAgentId !== id,
    );
    delete limitsEnabled.value[id];
    delete exampleQuestions.value[id];
    delete refreshFailed.value[id];
  }

  // Optimistic: flip to 'deploying' so every screen showing this agent reacts
  // before the API resolves (cancel + submit takes seconds). Revert on error.
  async function restart(id: string) {
    const rollback = patch(id, { status: 'deploying' });
    try {
      const updated = await getService().restart(id);
      if (updated) upsert(updated);
      return updated;
    } catch (err) {
      rollback();
      throw err;
    }
  }

  // Same optimistic shape as restart: the rail, the orbit and the open chat
  // all read the one record, so they flip together and roll back together.
  async function stop(id: string) {
    const rollback = patch(id, { status: 'stopped' });
    try {
      const updated = await getService().stop(id);
      if (updated) upsert(updated);
      return updated;
    } catch (err) {
      rollback();
      throw err;
    }
  }

  async function start(id: string) {
    const rollback = patch(id, { status: 'deploying' });
    try {
      const updated = await getService().start(id);
      if (updated) upsert(updated);
      return updated;
    } catch (err) {
      rollback();
      throw err;
    }
  }

  return {
    agents,
    listed,
    publicAgents,
    byId,
    upsert,
    patch,
    forget,
    resetForAccount,
    links,
    loading,
    error,
    fetchAll,
    fetchPublic,
    fetchById,
    refreshFailedFor,
    fetchLinks,
    limitsEnabled,
    limitsEnabledFor,
    fetchLimitsEnabled,
    exampleQuestionsFor,
    fetchExampleQuestions,
    toolStates,
    toolStateFor,
    fetchToolState,
    dropToolState,
    create,
    createMine,
    update,
    setPinned,
    remove,
    restart,
    stop,
    start,
    identityFiles,
    identityFor,
    loadIdentity,
    saveIdentity,
  };
});
