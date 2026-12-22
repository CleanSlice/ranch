import { createServiceGetter } from '#common/composables/createServiceGetter';
import type {
  ISetTemplateAccessInput,
  ITemplateAccessData,
  TemplateAccessService,
} from '#templateAccess/domain';

const getService = createServiceGetter<TemplateAccessService>('$templateAccessService');

/**
 * One account's templates, once, keyed by the account's id (docs/state.md).
 * The card and the editor render `byId(userId)`; a read and a save upsert
 * what the API answered. A save is not guessed ahead of the answer: taking a
 * template away may be refused with the account's agents named, and the
 * person decides before anything moves.
 */
export const useTemplateAccessStore = defineStore('templateAccess', () => {
  const byUser = ref<Record<string, ITemplateAccessData>>({});
  // Bumped by `resetForAccount`: an answer that was on its way when the
  // account changed is about what the previous account could see.
  let accountGeneration = 0;

  function byId(userId: string): ITemplateAccessData | undefined {
    return byUser.value[userId];
  }

  function upsert(access: ITemplateAccessData): ITemplateAccessData {
    byUser.value = { ...byUser.value, [access.userId]: access };
    return access;
  }

  // The ONE way this store is emptied for an account change (docs/state.md).
  function resetForAccount() {
    accountGeneration += 1;
    byUser.value = {};
  }

  async function fetchById(userId: string) {
    const generation = accountGeneration;
    const access = await getService().get(userId);
    if (generation !== accountGeneration) return undefined;
    return upsert(access);
  }

  // A refusal saves nothing and is thrown to the caller as received. Denying
  // the account's agents changed its agent access too: that record is read
  // again, so the Agent access card shows them denied.
  async function save(userId: string, input: ISetTemplateAccessInput) {
    const generation = accountGeneration;
    const saved = await getService().set(userId, input);
    if (generation !== accountGeneration) return undefined;
    if (input.agents === 'deny') {
      void useAgentAccessStore().fetchById(userId).catch(() => undefined);
    }
    return upsert(saved);
  }

  return { byUser, byId, upsert, resetForAccount, fetchById, save };
});
