// The composables use Nuxt's auto-imports and the browser's clipboard, so both
// are put on `globalThis` first (the way of `agent.listed.test.ts`).
import { describe, expect, test } from 'bun:test';
import { effectScope } from 'vue';
import { setAnalyticsClient } from '#analytics/composables/useAnalytics';
import { useCopyText } from './useCopyText';
import { useInstallPrompt } from './useInstallPrompt';

/** A clean browser: what was copied, what was counted, and a clock to turn. */
function fresh() {
  const world = {
    copied: [] as string[],
    sent: [] as Array<[string, Record<string, unknown> | undefined]>,
    refuse: false,
    now: 0,
    timers: new Map<number, { at: number; run: () => void }>(),
    pass(ms: number) {
      world.now += ms;
      for (const [id, timer] of world.timers) {
        if (timer.at > world.now) continue;
        world.timers.delete(id);
        timer.run();
      }
    },
  };
  let last = 0;
  Object.assign(globalThis, {
    useI18n: () => ({ t: (key: string, params: { clone: string }) => `${key} ${params.clone}` }),
    setTimeout: (run: () => void, ms: number) => {
      world.timers.set(++last, { at: world.now + ms, run });
      return last;
    },
    clearTimeout: (id: number) => void world.timers.delete(id),
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (text: string) => {
          if (world.refuse) throw new Error('NotAllowedError');
          world.copied.push(text);
        },
      },
    },
  });
  setAnalyticsClient({
    capture: (name, props) => void world.sent.push([name, props]),
    identify: () => undefined,
    reset: () => undefined,
    opt_in_capturing: () => undefined,
    opt_out_capturing: () => undefined,
  });
  return world;
}

/** Runs with the stand-ins and puts the real ones back, whatever happens. */
async function inBrowser(run: (world: ReturnType<typeof fresh>) => Promise<void>) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    await run(fresh());
  } finally {
    Object.assign(globalThis, real);
    if (navigator) Object.defineProperty(globalThis, 'navigator', navigator);
    setAnalyticsClient(null);
  }
}

describe('useInstallPrompt', () => {
  test('a copy says so for two seconds and is counted once, with its place', () =>
    inBrowser(async (world) => {
      const install = effectScope().run(() => useInstallPrompt('closing'))!;
      await install.copy();
      expect(world.copied).toEqual([install.prompt.value]);
      expect(install.prompt.value.startsWith('hero.agent_prompt git clone ')).toBe(true);
      expect(install.copied.value).toBe(true);
      expect(world.sent).toEqual([['install_prompt_copied', { place: 'closing' }]]);
      world.pass(1999);
      expect(install.copied.value).toBe(true);
      world.pass(1);
      expect(install.copied.value).toBe(false);
    }));

  test('a refused clipboard is a failure and is not counted', () =>
    inBrowser(async (world) => {
      world.refuse = true;
      const install = effectScope().run(() => useInstallPrompt('hero'))!;
      await install.copy();
      expect(install.failed.value).toBe(true);
      expect(install.copied.value).toBe(false);
      expect(world.sent).toEqual([]);
    }));
});

describe('useCopyText', () => {
  test('counts nothing by itself', () =>
    inBrowser(async (world) => {
      const text = effectScope().run(() => useCopyText())!;
      expect(await text.copy('bun add -g')).toBe(true);
      expect(world.copied).toEqual(['bun add -g']);
      expect(world.sent).toEqual([]);
    }));

  test('a second copy starts the two seconds again', () =>
    inBrowser(async (world) => {
      const text = effectScope().run(() => useCopyText())!;
      await text.copy('one');
      world.pass(1500);
      await text.copy('two');
      world.pass(1500);
      expect(text.copied.value).toBe(true);
    }));

  test('reset clears both answers', () =>
    inBrowser(async (world) => {
      const text = effectScope().run(() => useCopyText())!;
      await text.copy('one');
      text.reset();
      expect(text.copied.value).toBe(false);
      world.refuse = true;
      expect(await text.copy('two')).toBe(false);
      expect(text.failed.value).toBe(true);
      text.reset();
      expect(text.failed.value).toBe(false);
    }));
});
