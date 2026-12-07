import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyAllowlist,
  checkAllowlist,
  checkSource,
  exitCode,
  isChecked,
  run,
  type AllowEntry,
} from './async-data-check';

// Fixtures are small sources written here, never the real tree: a rule is
// trusted because it has been seen to fail, not because the tree is clean.
// The last block runs it over the real tree, which is how CI enforces it.

const FILE = 'admin/slices/user/user/components/user/list/Provider.vue';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const sfc = (script: string) => `<script setup lang="ts">\n${script}\n</script>\n<template><div /></template>\n`;

describe('scope', () => {
  test('components of both consoles', () => {
    expect(isChecked('admin/slices/chat/components/chat/list/Provider.vue')).toBe(true);
    expect(isChecked('app/slices/agent/pages/agents/index.vue')).toBe(true);
  });

  test('not scripts, which cannot hold a page back by themselves, and not the API', () => {
    expect(isChecked('admin/slices/chat/composables/useChatTranscript.ts')).toBe(false);
    expect(isChecked('admin/slices/common/utils/partState.test.ts')).toBe(false);
    expect(isChecked('api/src/slices/agent/agent.service.ts')).toBe(false);
  });
});

describe('a wait that is not a data request', () => {
  test('a promise a composable hands back', () => {
    const found = checkSource(FILE, sfc("const create = useAgentCreate('k');\nawait create.ready;"));
    expect(found.length).toBe(1);
    expect(found[0].line).toBe(3);
  });

  test('a plain function called and awaited', () => {
    expect(checkSource(FILE, sfc('async function load() {}\nawait load();')).length).toBe(1);
  });

  test('a value awaited inside an expression', () => {
    expect(
      checkSource(FILE, sfc('const evaluation = ref(await store.fetchById(props.id));')).length,
    ).toBe(1);
  });

  test('for await', () => {
    expect(checkSource(FILE, sfc('for await (const row of rows()) use(row);')).length).toBe(1);
  });

  test('a redirect is let through', () => {
    expect(checkSource(FILE, sfc("await navigateTo('/agents', { replace: true });")).length).toBe(0);
  });

  test('a component without a script setup', () => {
    expect(checkSource(FILE, '<template><div /></template>\n').length).toBe(0);
  });
});

describe('an awaited data request', () => {
  test('is found, with its line', () => {
    const found = checkSource(
      FILE,
      sfc("const store = useUserStore();\nconst { pending } = await useAsyncData('k', () => store.fetchAll());"),
    );
    expect(found.length).toBe(1);
    expect(found[0].line).toBe(3);
    expect(found[0].file).toBe(FILE);
  });

  test('is found when the call starts on the next line', () => {
    const found = checkSource(
      FILE,
      sfc("const {\n  data,\n} = await useAsyncData(\n  'k',\n  () => load(),\n);"),
    );
    expect(found.length).toBe(1);
    expect(found[0].line).toBe(4);
  });

  test('is found inside Promise.all', () => {
    const found = checkSource(
      FILE,
      sfc("const [{ data }] = await Promise.all([\n  useAsyncData('a', () => a()),\n  useAsyncData('b', () => b()),\n]);"),
    );
    expect(found.length).toBe(1);
    expect(found[0].line).toBe(2);
  });

  test('useLazyAsyncData and useFetch count too', () => {
    expect(checkSource(FILE, sfc("await useLazyAsyncData('k', () => load());")).length).toBe(1);
    expect(checkSource(FILE, sfc("const { data } = await useFetch('/x');")).length).toBe(1);
  });

  test('every one in a file is reported', () => {
    const found = checkSource(
      FILE,
      sfc("await useAsyncData('a', () => a());\nconst x = 1;\nawait useAsyncData('b', () => b());"),
    );
    expect(found.length).toBe(2);
  });
});

describe('what is not one', () => {
  test('a request that is not awaited', () => {
    expect(
      checkSource(FILE, sfc("const { status } = useAsyncData('k', () => load(), { lazy: true });")).length,
    ).toBe(0);
  });

  test('awaiting something else next to a request', () => {
    expect(
      checkSource(
        FILE,
        sfc("const { refresh } = useAsyncData('k', () => load(), { lazy: true });\nasync function again() {\n  await refresh();\n}"),
      ).length,
    ).toBe(0);
  });

  test('an await inside the handler of a request', () => {
    expect(
      checkSource(
        FILE,
        sfc("useAsyncData('k', async () => {\n  await load();\n  return true;\n}, { lazy: true });"),
      ).length,
    ).toBe(0);
  });

  test('the words in a comment', () => {
    expect(
      checkSource(
        FILE,
        sfc("// the request used to be: await useAsyncData('k', load)\n/* await useAsyncData('k', load) */\nconst a = 1;"),
      ).length,
    ).toBe(0);
    expect(
      checkSource(FILE, `<template>\n  <!-- await useAsyncData('k', load) -->\n  <div />\n</template>\n`).length,
    ).toBe(0);
  });

  test('the words in a string', () => {
    expect(checkSource(FILE, sfc("const hint = 'do not await useAsyncData(';")).length).toBe(0);
  });

  test('a string that holds two slashes does not start a comment', () => {
    const found = checkSource(
      FILE,
      sfc("const url = 'http://localhost';\nawait useAsyncData('k', () => load());"),
    );
    expect(found.length).toBe(1);
    expect(found[0].line).toBe(3);
  });
});

describe('the allow list', () => {
  const entry: AllowEntry = { file: FILE, reason: 'A landing page decides a button on it.', task: 'RANCH-42' };
  const findings = checkSource(FILE, sfc("await useAsyncData('k', () => load());"));

  test('excuses a listed file', () => {
    expect(applyAllowlist(findings, [entry]).length).toBe(0);
  });

  test('does not excuse another file', () => {
    expect(applyAllowlist(findings, [{ ...entry, file: 'app/slices/x.vue' }]).length).toBe(1);
  });

  test('an entry without a reason or a task is a fault', () => {
    const faults = checkAllowlist(
      [
        { file: FILE, reason: '', task: 'RANCH-42' },
        { file: FILE, reason: 'Because.', task: '' },
      ],
      findings,
      () => true,
    );
    expect(faults.length).toBe(2);
  });

  test('an entry for a file that awaits nothing any more is a fault', () => {
    const faults = checkAllowlist([entry], [], () => true);
    expect(faults.length).toBe(1);
    expect(faults[0].file).toBe(FILE);
  });

  test('an entry for a file that does not exist is a fault', () => {
    const faults = checkAllowlist([entry], findings, () => false);
    expect(faults.length).toBe(1);
  });

  test('a good entry is no fault', () => {
    expect(checkAllowlist([entry], findings, () => true).length).toBe(0);
  });
});

describe('exit code', () => {
  test('0 when clean, 1 with findings, 2 when nothing was read', () => {
    expect(exitCode({ findings: [], files: 10, missing: [] })).toBe(0);
    expect(
      exitCode({
        findings: [{ file: FILE, line: 1, found: 'x', fix: 'y' }],
        files: 10,
        missing: [],
      }),
    ).toBe(1);
    expect(exitCode({ findings: [], files: 0, missing: [] })).toBe(2);
    expect(exitCode({ findings: [], files: 10, missing: ['app/slices'] })).toBe(2);
  });
});

// Every component of both consoles is parsed here. It takes well under a
// second on an idle machine and failed once at the default 5 s right after a
// build had the disk busy, so it is given room: a timeout here would read as
// a broken rule.
const REAL_TREE_TIMEOUT_MS = 60_000;

describe('the real tree', () => {
  test(
    'no console page waits for its data, beyond the listed debt',
    () => {
      const allow = JSON.parse(
        readFileSync(join(ROOT, 'scripts', 'async-data-check.allow.json'), 'utf8'),
      ) as AllowEntry[];
      const result = run(ROOT, allow);
      expect(result.missing).toEqual([]);
      expect(result.files > 100).toBe(true);
      expect(result.findings.map((f) => `${f.file}:${f.line} ${f.found}`)).toEqual([]);
    },
    REAL_TREE_TIMEOUT_MS,
  );

  test('admin has no entry in the allow list', () => {
    const allow = JSON.parse(
      readFileSync(join(ROOT, 'scripts', 'async-data-check.allow.json'), 'utf8'),
    ) as AllowEntry[];
    expect(allow.filter((e) => e.file.startsWith('admin/')).length).toBe(0);
  });
});
