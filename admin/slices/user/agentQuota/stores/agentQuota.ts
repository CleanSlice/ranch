import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  AgentQuotaService,
  IAgentQuotaData,
  IRoleOffer,
} from '#agentQuota/domain';

const getService = createServiceGetter<AgentQuotaService>('$agentQuotaService');

/**
 * How many agents Users may own (docs/state.md): one account's quota by its
 * id, and the User role's offer, once each. Reads and saves upsert what the
 * API answered; nothing is guessed ahead of it, since the answer carries
 * what the person needs to see next (how far over the quota the account is).
 */
export const useAgentQuotaStore = defineStore('agentQuota', () => {
  const byUser = ref<Record<string, IAgentQuotaData>>({});
  const roleOffer = ref<IRoleOffer | null>(null);
  // Bumped by `resetForAccount`: an answer that was on its way when the
  // account changed is about what the previous account could see.
  let accountGeneration = 0;

  function byId(userId: string): IAgentQuotaData | undefined {
    return byUser.value[userId];
  }

  function upsert(quota: IAgentQuotaData): IAgentQuotaData {
    byUser.value = { ...byUser.value, [quota.userId]: quota };
    return quota;
  }

  // The ONE way this store is emptied for an account change (docs/state.md).
  function resetForAccount() {
    accountGeneration += 1;
    byUser.value = {};
    roleOffer.value = null;
  }

  async function fetchById(userId: string) {
    const generation = accountGeneration;
    const quota = await getService().get(userId);
    if (generation !== accountGeneration) return undefined;
    return upsert(quota);
  }

  async function save(userId: string, quota: number) {
    const generation = accountGeneration;
    const saved = await getService().set(userId, {
      quota,
      version: byId(userId)?.version ?? null,
    });
    if (generation !== accountGeneration) return undefined;
    return upsert(saved);
  }

  /** Back to the role's number. */
  async function reset(userId: string) {
    const generation = accountGeneration;
    const saved = await getService().reset(userId);
    if (generation !== accountGeneration) return undefined;
    return upsert(saved);
  }

  async function fetchRoleOffer() {
    const generation = accountGeneration;
    const offer = await getService().roleOffer();
    if (generation !== accountGeneration) return undefined;
    roleOffer.value = offer;
    return offer;
  }

  // Every account that follows the role follows the new number. The quota
  // card reads its account again whenever it is shown, so the records kept
  // here are corrected there rather than guessed from this answer.
  async function saveRoleQuota(quota: number) {
    const generation = accountGeneration;
    const offer = await getService().setRoleQuota({
      quota,
      version: roleOffer.value?.version ?? null,
    });
    if (generation !== accountGeneration) return undefined;
    roleOffer.value = offer;
    return offer;
  }

  return {
    byUser,
    roleOffer,
    byId,
    upsert,
    resetForAccount,
    fetchById,
    save,
    reset,
    fetchRoleOffer,
    saveRoleQuota,
  };
});
