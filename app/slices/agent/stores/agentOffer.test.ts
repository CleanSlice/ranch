// When the offer is asked for to name an agent's template (RANCH-117). The
// store itself runs here, as in agent.listed.test.ts: what Nuxt would
// auto-import is put on `globalThis` first.
import { describe, expect, test } from 'bun:test';
import { markRaw, ref } from 'vue';
import { createPinia, defineStore, setActivePinia } from 'pinia';

/** The templates the server offers now, and how often it was asked. */
let offered: string[] = [];
let asked = 0;

Object.assign(globalThis, {
  markRaw,
  ref,
  defineStore,
  useNuxtApp: () => ({
    $agentService: {
      async getOffer() {
        asked += 1;
        return {
          canCreate: true,
          reason: null,
          quota: null,
          hasRoom: true,
          templates: offered.map((id) => ({ id, name: id })),
        };
      },
    },
  }),
});

const { useAgentOfferStore } = await import('./agentOffer');

function freshStore() {
  setActivePinia(createPinia());
  offered = ['docs-helper'];
  asked = 0;
  return useAgentOfferStore();
}

const agent = (templateId: string, isAdmin = false) => ({ templateId, isAdmin });

describe('ensureFor', () => {
  test('one request serves every agent whose template it has', async () => {
    const store = freshStore();
    await store.ensureFor(agent('docs-helper'));
    await store.ensureFor(agent('docs-helper'));
    expect(asked).toBe(1);
  });

  test('a template added after the offer was read is asked for', async () => {
    const store = freshStore();
    await store.ensureFor(agent('docs-helper'));
    offered = ['docs-helper', 'web-research'];
    await store.ensureFor(agent('web-research'));
    expect(asked).toBe(2);
    expect(store.offer?.templates.map((t) => t.id)).toEqual(['docs-helper', 'web-research']);
  });

  test("the assistant's own is in no offer, so the one held will do", async () => {
    const store = freshStore();
    await store.ensureFor(agent('rancher', true));
    await store.ensureFor(agent('rancher', true));
    expect(asked).toBe(1);
  });
});
