import { createServiceGetter } from '#common/composables/createServiceGetter';
import { buildShareUrl, resolveAppOrigin } from '#share/domain';
import { trackEvent } from '#analytics/composables/useAnalytics';
import type {
  IShareLinkState,
  IShareResolved,
  ShareEnterOutcome,
  ShareResolveOutcome,
  ShareService,
} from '#share/domain';

// Re-export the domain types so components importing them from
// `#share/stores/share` keep working, the way the agent and bridle stores do.
export type {
  IShareContext,
  IShareLinkState,
  IShareResolved,
  ShareResolveOutcome,
} from '#share/domain';

const getService = createServiceGetter<ShareService>('$shareService');

/**
 * A 401 the api plugin could not recover from has already raised the
 * session-ended dialog; the panel must not echo a raw auth string beside it
 * (CLEAN-72). Everything else keeps its message.
 */
function statusOf(err: unknown): number | undefined {
  return (err as { response?: { status?: number } } | null)?.response?.status;
}

function errorText(err: unknown): string | null {
  if (statusOf(err) === 401) return null;
  return (err as Error).message;
}

/**
 * The API refused the agent itself, not the action (CLEAN-269): "Agent not
 * found" is what the share-link routes answer for an agent whose link is not
 * this person's to hold (the Ranch assistant's, for anybody but the Owner)
 * and for one taken out of their reach while the panel was open. It is an
 * answer, not a failure: asking again changes nothing.
 */
function isRefusal(err: unknown): boolean {
  return statusOf(err) === 404;
}

/**
 * The API never learns the console's origin (`runtimeConfig.public.apiUrl` is
 * the *API* host), so the shareable URL is assembled here — the one place that
 * knows both the token and where this console is published.
 *
 * The address bar is the default, not the answer: a deployment can answer on
 * more than one hostname and the link must carry the published one, which is
 * what `appUrl` settles (CLEAN-110).
 */
function withUrl(state: IShareLinkState, appOrigin: string | null) {
  if (!state.active || !state.token || !appOrigin) {
    return { ...state, url: null };
  }
  return { ...state, url: buildShareUrl(appOrigin, state.token) };
}

export const useShareStore = defineStore('share', () => {
  const config = useRuntimeConfig();

  /**
   * Where the link points. Normally this console's own address; `appUrl`
   * overrides it where the published host differs. Same variable and same
   * shape as the admin console's `appOrigin`, so the two cannot drift
   * (CLEAN-111).
   */
  const appOrigin = computed(() =>
    resolveAppOrigin(
      (config.public as { appUrl?: string }).appUrl,
      typeof window === 'undefined' ? null : window.location.origin,
    ),
  );

  /** Owner-side link state, one entry per agent the panel has looked at. */
  const links = ref<Record<string, IShareLinkState>>({});
  /** Agents whose link the API said is not this account's to read or change. */
  const refused = ref<Record<string, true>>({});
  const pending = ref(false);
  const error = ref<string | null>(null);
  /** Visitor side: the agent behind the token in the current page's URL. */
  const resolved = ref<IShareResolved | null>(null);

  // Bumped by `resetForAccount`: a link state that was on its way when the
  // account changed was read for the previous account and is dropped.
  let accountGeneration = 0;

  /**
   * Whoever was signed in is not any more (CLEAN-231): the share links they
   * looked at, tokens included, go with them. The ONE way this store is
   * emptied for an account change (docs/state.md). `resolved` stays: it is
   * the visitor side of a share page, which has no account.
   */
  function resetForAccount() {
    accountGeneration += 1;
    links.value = {};
    refused.value = {};
    pending.value = false;
    error.value = null;
  }

  const linkFor = (agentId: string): IShareLinkState | null =>
    links.value[agentId] ?? null;

  const isRefused = (agentId: string): boolean => refused.value[agentId] === true;

  /**
   * Every owner-side endpoint answers with the agent's current link state, so
   * the four actions differ only in which call they make: run it, store the
   * result under the agent, hand it back.
   */
  async function run(
    agentId: string,
    call: (service: ShareService) => Promise<IShareLinkState>,
  ): Promise<IShareLinkState | null> {
    pending.value = true;
    error.value = null;
    const generation = accountGeneration;
    try {
      const state = withUrl(await call(getService()), appOrigin.value);
      if (generation !== accountGeneration) return null;
      links.value[agentId] = state;
      delete refused.value[agentId];
      return state;
    } catch (err) {
      if (generation !== accountGeneration) return null;
      if (isRefusal(err)) {
        // Whatever was read before is not theirs any more, token included.
        refused.value[agentId] = true;
        delete links.value[agentId];
      } else {
        error.value = errorText(err);
      }
      return null;
    } finally {
      if (generation === accountGeneration) pending.value = false;
    }
  }

  function loadLink(agentId: string) {
    return run(agentId, (service) => service.getLink(agentId));
  }

  /** Idempotent server-side: an agent that is already shared keeps its link. */
  async function share(agentId: string) {
    const state = await run(agentId, (service) => service.share(agentId));
    if (state) trackEvent('agent_shared'); // spec 047; a no-op with analytics off
    return state;
  }

  function regenerate(agentId: string) {
    return run(agentId, (service) => service.regenerate(agentId));
  }

  function revoke(agentId: string) {
    return run(agentId, (service) => service.revoke(agentId));
  }

  /**
   * Visitor side. The page re-resolves every 30 s, so this has to separate
   * "the API says this link is dead" from "we could not ask": clearing
   * `resolved` on any failure would throw a visitor out of a working
   * conversation the moment their wifi blinked.
   *
   * `invalid` covers unknown, revoked and regenerated tokens alike — the API
   * answers all three with the same 404 on purpose (FR-013), so the page has
   * exactly one "this link is invalid or no longer active" state to render.
   * `unavailable` keeps the last good `resolved` untouched, and covers the
   * unreadable-200 case too: the gateway throws rather than answering `null`,
   * precisely so a broken body cannot be mistaken for a dead link.
   */
  async function resolve(token: string): Promise<ShareResolveOutcome> {
    pending.value = true;
    error.value = null;
    try {
      // `null` here is the gateway's word for "the API answered 404".
      const next = await getService().resolve(token);
      resolved.value = next;
      return next ? 'resolved' : 'invalid';
    } catch (err) {
      error.value = errorText(err);
      return 'unavailable';
    } finally {
      pending.value = false;
    }
  }

  /**
   * Visitor side (RANCH-79): which conversation this browser's proof opens.
   * Keeps nothing: the answer is the name of a conversation the bridle store
   * holds, and the proof is the composable's. A failure that says nothing
   * about the link is `unavailable`, as in `resolve`.
   */
  async function enter(
    token: string,
    proof: string,
    legacyId?: string,
  ): Promise<ShareEnterOutcome> {
    try {
      return await getService().enter(token, proof, legacyId);
    } catch {
      return { kind: 'unavailable' };
    }
  }

  return {
    links,
    pending,
    error,
    resolved,
    resetForAccount,
    linkFor,
    isRefused,
    loadLink,
    share,
    regenerate,
    revoke,
    resolve,
    enter,
  };
});
