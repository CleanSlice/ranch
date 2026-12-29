import type { ICreateAgentData } from '#agent/stores/agent';
import { createNotices } from '#agent/utils/createNotices';
import { defaultLlm } from '#agent/utils/defaultLlm';

/**
 * Creating an agent, for the two pages that do it: the full form at
 * `/agents/create` and the short first-agent form an empty Agents page shows
 * (RANCH-31). What they share lives here so that it cannot drift between
 * them:
 *
 *  - what the form needs loaded (templates, models, knowledge);
 *  - the model a new agent starts with, by rule, in place of "None";
 *  - the notices about what is missing on the install;
 *  - the submit, which always lets go of the button. It used to have no
 *    `catch`: a refused create left the button saying "Saving…" for good.
 *
 * Call it synchronously in `setup`. Nothing is waited for (RANCH-40): the
 * page is on screen at once, `pending` is true until all four loads have
 * answered, and the form is mounted then.
 */
export function useAgentCreate(keyPrefix: string) {
  const agentStore = useAgentStore();
  const templateStore = useTemplateStore();
  const llmStore = useLlmStore();
  const knowledgeStore = useKnowledgeStore();
  const rancherStore = useRancherStore();

  const lazy = { lazy: true } as const;
  const loads = [
    useAsyncData(`${keyPrefix}-templates`, () => templateStore.fetchAll(), lazy),
    useAsyncData(`${keyPrefix}-llms`, () => llmStore.fetchAll(), lazy),
    useAsyncData(`${keyPrefix}-knowledges`, () => knowledgeStore.fetchAll(), lazy),
    useAsyncData(`${keyPrefix}-knowledge-status`, () => knowledgeStore.fetchStatus(), lazy),
  ] as const;
  // The assistant's own template is no choice for another agent (RANCH-117).
  const templates = computed(() => templateStore.templates.filter((t) => !t.assistantOwn));
  const knowledges = loads[2].data;
  // `idle` as well as `pending`: a load that does not block starts just before
  // the first render, and the form must not be mounted on nothing meanwhile.
  const pending = computed(() =>
    loads.some((load) => load.status.value === 'idle' || load.status.value === 'pending'),
  );

  // The setup status says whether storage is there and which model the
  // Rancher uses. It never holds the form back: until it answers, and when
  // it cannot be read, nothing is said about storage.
  if (import.meta.client) {
    void rancherStore.ensureStatus().catch(() => undefined);
  }

  const defaultLlmId = computed(() =>
    defaultLlm(llmStore.items, rancherStore.status?.rancherLlm?.id ?? null),
  );

  const notices = computed(() =>
    createNotices({
      hasStorage: rancherStore.status ? rancherStore.status.hasS3 : null,
      usableModels: llmStore.items.filter((c) => c.status === 'active' && c.supportsChat)
        .length,
      templates: templates.value.length,
      setupUnfinished: rancherStore.status !== null && !rancherStore.finished,
    }),
  );

  const submitting = ref(false);
  const errorMessage = ref<string | null>(null);

  async function submit(values: ICreateAgentData) {
    if (submitting.value) return;
    submitting.value = true;
    errorMessage.value = null;
    try {
      const created = await agentStore.create(values);
      await navigateTo(`/agents/${created.id}`);
    } catch (err: unknown) {
      // The server's own words, as received.
      const e = err as { response?: { data?: { message?: string } }; message?: string };
      errorMessage.value =
        e?.response?.data?.message ?? e?.message ?? 'The agent was not created';
    } finally {
      submitting.value = false;
    }
  }

  return {
    pending,
    templates,
    knowledges,
    llms: computed(() => llmStore.items),
    knowledgeServiceEnabled: computed(() => knowledgeStore.enabled),
    defaultLlmId,
    notices,
    submitting,
    errorMessage,
    submit,
  };
}
