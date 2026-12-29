// A duplicate is whole or it is not there (RANCH-117). The store itself runs
// here: what Nuxt would auto-import is put on `globalThis` first.
import { describe, expect, test } from 'bun:test';
import { markRaw, ref } from 'vue';
import { createPinia, defineStore, setActivePinia } from 'pinia';
import { TemplateMapper } from '../data/template.mapper';

const original = new TemplateMapper().toEntity({
  id: 'docs-helper',
  name: 'Docs Helper',
  description: 'Answers from your documents.',
  image: 'runtime:latest',
  needs: ['A knowledge base with the manuals'],
  toolAllowlist: ['query_knowledge'],
  skillIds: ['summary'],
  mcpServerIds: ['crm'],
})!;
const copy = { ...original, id: 'copy-1', name: 'Docs Helper copy' };

let calls: string[] = [];
/** The calls that do not get through. */
let failing: string[] = [];

async function answer(call: string) {
  calls.push(call);
  if (failing.includes(call)) throw new Error(`${call} failed`);
  return copy;
}

Object.assign(globalThis, {
  markRaw,
  ref,
  defineStore,
  useNuxtApp: () => ({
    $templateService: {
      create: (input: { name: string }) => answer(`create ${input.name}`),
      setTools: () => answer('setTools'),
      setSkills: () => answer('setSkills'),
      setMcps: () => answer('setMcps'),
      remove: (id: string) => answer(`remove ${id}`),
    },
  }),
});

const { useTemplateStore } = await import('./template');

async function duplicate(source = original, fail: string[] = []) {
  setActivePinia(createPinia());
  calls = [];
  failing = fail;
  const store = useTemplateStore();
  const error = await store.duplicate(source).then(
    () => null,
    (err: Error) => err.message,
  );
  return { calls, error, held: store.templates.map((t) => t.id) };
}

describe('duplicate', () => {
  test('the tool limit goes first', async () => {
    expect(await duplicate()).toEqual({
      calls: ['create Docs Helper copy', 'setTools', 'setSkills', 'setMcps'],
      error: null,
      held: ['copy-1'],
    });
  });

  test('only what the original has', async () => {
    const bare = { ...original, toolAllowlist: null, skillIds: [], mcpServerIds: [] };
    expect((await duplicate(bare)).calls).toEqual(['create Docs Helper copy']);
  });

  test('a copy that could not be finished is removed, so the name is free for the next try', async () => {
    for (const step of ['setTools', 'setSkills', 'setMcps']) {
      const result = await duplicate(original, [step]);
      expect(result.calls.at(-1)).toBe('remove copy-1');
      expect(result.error).toBe(`${step} failed`);
      expect(result.held).toEqual([]);
    }
  });

  test('when it cannot be removed either, the person is told', async () => {
    expect((await duplicate(original, ['setTools', 'remove copy-1'])).error).toBe(
      '“Docs Helper copy” is unfinished and could not be removed. Delete it: it may have more tools than the original. setTools failed',
    );
  });
});
