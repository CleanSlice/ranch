import { createServiceGetter } from '#common/composables/createServiceGetter';
import { isOwnerRole } from '#agent/utils/agentAccess';
import {
  RancherCreateError,
  type IAssistantSettingDrift,
  type IRancherStatus,
  type RancherService,
} from '#rancher/domain';
import { setupSteps } from '#rancher/utils/setupSteps';

// Re-export the domain type so consumers importing it from
// `#rancher/stores/rancher` keep working.
export type { IRancherStatus } from '#rancher/domain';

const getService = createServiceGetter<RancherService>('$rancherService');

export const useRancherStore = defineStore('rancher', () => {
  // The setup status of the install: the one copy (docs/state.md). The
  // Rancher page, the menu count, the landing after sign-in, the banner on
  // the storage settings and the notice on the agent form all read this.
  const status = ref<IRancherStatus | null>(null);

  // Bumped when the account changes: an answer that was asked for the
  // previous account is dropped when it arrives.
  let generation = 0;

  async function fetchStatus() {
    const asked = generation;
    const next = await getService().status();
    if (asked === generation) status.value = next;
    return asked === generation ? next : null;
  }

  // The menu and a page may both need the status in the same moment: one
  // request serves both, and a known answer asks nothing. `fetchStatus` is
  // the forced re-read after something changed.
  let statusRequest: Promise<IRancherStatus | null> | null = null;
  async function ensureStatus() {
    if (status.value) return status.value;
    if (!statusRequest) {
      const request = fetchStatus().finally(() => {
        if (statusRequest === request) statusRequest = null;
      });
      statusRequest = request;
    }
    return statusRequest;
  }

  // First-run setup (RANCH-31), derived and never stored: a step is done
  // because what it sets up exists.
  const authStore = useAuthStore();
  const progress = computed(() =>
    setupSteps(status.value, isOwnerRole(authStore.user?.role)),
  );
  const steps = computed(() => progress.value.steps);
  const doneCount = computed(() => progress.value.doneCount);
  const stepTotal = computed(() => progress.value.total);
  const finished = computed(() => progress.value.finished);
  const openStepId = computed(() => progress.value.openStepId);

  // Creating the Rancher: one call, and what the stages need to know about
  // it. `createPressedAt` is this visit's only: it is what tells a run the
  // person started and is watching from an agent that is simply starting.
  const creating = ref(false);
  const createError = ref<{ code: string; message: string } | null>(null);
  const createPressedAt = ref<number | null>(null);

  async function createRancher() {
    if (creating.value) return;
    creating.value = true;
    createError.value = null;
    createPressedAt.value = Date.now();
    try {
      const agent = await getService().createAgent();
      // The agent store was told "no admin agent" when the layout asked;
      // it has one now, and the agent itself is read the way every other
      // agent is, so the store holds a whole row.
      const agentStore = useAgentStore();
      agentStore.adminReach = 'reached';
      await agentStore.fetchById(agent.id).catch(() => undefined);
    } catch (err) {
      createError.value = {
        code: err instanceof RancherCreateError ? err.code : 'unknown',
        message: (err as Error)?.message || 'The Rancher could not be created',
      };
    } finally {
      // Whatever happened, the stages follow what the server says is there.
      await fetchStatus().catch(() => undefined);
      creating.value = false;
    }
  }

  /** The stages were watched to the end, or the person left them. */
  function closeCreation() {
    createPressedAt.value = null;
    createError.value = null;
  }

  // Whoever was signed in is not any more: the next account asks for itself.
  function resetForAccount() {
    generation += 1;
    status.value = null;
    statusRequest = null;
    settingsDrift.value = [];
    closeCreation();
  }

  async function ensureTemplate() {
    const template = await getService().ensureTemplate();
    if (status.value) status.value = { ...status.value, template };
    return template;
  }

  // The settings kept back from the assistant, for the Owner (CLEAN-271):
  // a setting somebody else changed, which the assistant is not deployed
  // from until the Owner applies it. Keys and names, never a value.
  const settingsDrift = ref<IAssistantSettingDrift[]>([]);

  async function fetchSettingsDrift() {
    settingsDrift.value = await getService().settingsDrift();
    return settingsDrift.value;
  }

  /**
   * Applies the list as it is on screen. The API refuses when the settings
   * changed since it was read: the list is then read again, so that the
   * Owner confirms what is there now and not what was.
   */
  async function applySettings() {
    try {
      const applied = await getService().applySettings(settingsDrift.value);
      settingsDrift.value = [];
      return applied;
    } catch (err) {
      await fetchSettingsDrift().catch(() => undefined);
      throw err;
    }
  }

  return {
    status,
    fetchStatus,
    ensureStatus,
    steps,
    doneCount,
    stepTotal,
    finished,
    openStepId,
    creating,
    createError,
    createPressedAt,
    createRancher,
    closeCreation,
    resetForAccount,
    ensureTemplate,
    settingsDrift,
    fetchSettingsDrift,
    applySettings,
  };
});
