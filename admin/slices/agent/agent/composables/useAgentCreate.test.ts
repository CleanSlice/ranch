import { describe, expect, test } from 'bun:test';
import { computed, reactive, ref } from 'vue';

// What Nuxt would import for the composable is put in place first; the loads
// answer at once with what the stores hold.
const store = reactive({
  templates: [] as { id: string; assistantOwn: boolean }[],
  fetchAll: async () => store.templates,
});

Object.assign(globalThis, {
  computed,
  ref,
  useAgentStore: () => ({}),
  useTemplateStore: () => store,
  useLlmStore: () => ({
    items: [{ id: 'm1', status: 'active', supportsChat: true, createdAt: '2026-12-01T00:00:00Z' }],
    fetchAll: async () => [],
  }),
  useKnowledgeStore: () => ({ enabled: true, fetchAll: async () => [], fetchStatus: async () => null }),
  useRancherStore: () => ({ status: null, finished: true, ensureStatus: async () => undefined }),
  useAsyncData: (_key: string, load: () => Promise<unknown>) => {
    const data = ref<unknown>();
    const status = ref('pending');
    void load().then((value) => {
      data.value = value;
      status.value = 'success';
    });
    return { data, status };
  },
});

const { useAgentCreate } = await import('./useAgentCreate');

async function createWith(templates: typeof store.templates) {
  store.templates = templates;
  const create = useAgentCreate('test');
  await new Promise((resolve) => setTimeout(resolve, 0));
  return {
    pending: create.pending.value,
    templates: create.templates.value.map((t) => t.id),
    notices: create.notices.value.map((n) => n.id),
  };
}

describe('the templates of a new agent (RANCH-117)', () => {
  test("the assistant's own template is not among them", async () => {
    const own = { id: 'assistant', assistantOwn: true };
    expect(await createWith([own, { id: 'docs-helper', assistantOwn: false }])).toEqual({
      pending: false,
      templates: ['docs-helper'],
      notices: [],
    });
  });

  test('when it is the only one, there is none to create from', async () => {
    expect(await createWith([{ id: 'assistant', assistantOwn: true }])).toEqual({
      pending: false,
      templates: [],
      notices: ['template'],
    });
  });

  test("a record replaced in the store is the one on the form", async () => {
    store.templates = [{ id: 'docs-helper', assistantOwn: false }];
    const create = useAgentCreate('test');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const saved = { id: 'docs-helper', assistantOwn: false, name: 'Docs Helper 2' };
    store.templates.splice(0, 1, saved);
    expect(create.templates.value).toEqual([saved]);
  });
});
