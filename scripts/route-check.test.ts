import { describe, expect, test } from 'bun:test';

import {
  applyAllowlist,
  checkSource,
  exitCode,
  isChecked,
  render,
  type AllowEntry,
  type Finding,
} from './route-check';

// Fixtures are small sources written here, never the real tree: a rule is
// trusted because it has been seen to fail, not because the tree is clean.

const TS = 'app/slices/agent/composables/useThing.ts';
const VUE = 'app/slices/agent/components/agent/Thing.vue';
const rules = (findings: Finding[]) => findings.map((f) => f.rule);
const vue = (template: string, script = '') =>
  `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

describe('scope', () => {
  test('app sources are checked', () => {
    expect(isChecked('app/slices/agent/pages/agents/index.vue')).toBe(true);
    expect(isChecked('app/slices/agent/composables/useAgentGone.ts')).toBe(true);
    expect(isChecked('app/error.vue')).toBe(true);
  });

  test('admin, tests, the generated SDK and server code are not', () => {
    expect(isChecked('admin/slices/agent/pages/agents/index.vue')).toBe(false);
    expect(isChecked('app/slices/agent/composables/useAgentGone.test.ts')).toBe(false);
    expect(isChecked('app/slices/share/domain/x.spec.ts')).toBe(false);
    expect(isChecked('app/slices/setup/api/data/repositories/api/sdk.gen.ts')).toBe(false);
    expect(isChecked('app/slices/seo/server/routes/sitemap.xml.ts')).toBe(false);
    expect(isChecked('app/slices/agent/i18n/locales/en.json')).toBe(false);
  });
});

describe('R1 navigateTo', () => {
  test('a literal address is a finding', () => {
    expect(rules(checkSource(TS, `navigateTo('/agents');`))).toEqual(['R1']);
    expect(rules(checkSource(TS, 'navigateTo(`/agents/${id}`, { replace: true });'))).toEqual([
      'R1',
    ]);
    expect(rules(checkSource(TS, `navigateTo({ path: '/', hash: '#x' });`))).toEqual(['R1']);
  });

  test('an address through the locale helper is not', () => {
    expect(checkSource(TS, `navigateTo(localePath('/agents'));`)).toEqual([]);
    expect(checkSource(TS, `navigateTo({ path: localePath('/'), hash: '#x' });`)).toEqual([]);
    expect(checkSource(TS, `navigateTo(target);`)).toEqual([]);
    expect(checkSource(TS, `navigateTo('https://example.com', { external: true });`)).toEqual([]);
  });

  test('a commented-out call is not', () => {
    expect(checkSource(TS, `// navigateTo('/agents');`)).toEqual([]);
  });
});

describe('R2 router.push / router.replace', () => {
  test('a literal address is a finding', () => {
    expect(rules(checkSource(TS, `router.push('/chats');`))).toEqual(['R2']);
    expect(rules(checkSource(TS, `router.replace({ path: '/agents', query });`))).toEqual(['R2']);
  });

  test('a computed location is not', () => {
    expect(checkSource(TS, `router.replace({ query: withoutX(route.query) });`)).toEqual([]);
    expect(checkSource(TS, `router.push(localePath('/chats'));`)).toEqual([]);
  });
});

describe('R3 NuxtLink', () => {
  test('a literal `to` is a finding', () => {
    expect(rules(checkSource(VUE, vue('<NuxtLink to="/agents">x</NuxtLink>')))).toEqual(['R3']);
    expect(rules(checkSource(VUE, vue(`<NuxtLink :to="'/agents/' + id">x</NuxtLink>`)))).toEqual([
      'R3',
    ]);
    expect(
      rules(checkSource(VUE, vue(`<NuxtLink :to="{ path: '/', hash: '#a' }">x</NuxtLink>`))),
    ).toEqual(['R3']);
  });

  test('NuxtLinkLocale and computed targets are not', () => {
    expect(checkSource(VUE, vue('<NuxtLinkLocale to="/agents">x</NuxtLinkLocale>'))).toEqual([]);
    expect(checkSource(VUE, vue('<NuxtLink :to="localePath(\'/agents\')">x</NuxtLink>'))).toEqual(
      [],
    );
    expect(checkSource(VUE, vue('<NuxtLink :to="target">x</NuxtLink>'))).toEqual([]);
  });

  test('the finding carries the line in the file', () => {
    const src = vue('<div>\n  <NuxtLink to="/agents">x</NuxtLink>\n</div>');
    const [finding] = checkSource(VUE, src);
    expect(finding!.line).toBe(src.split('\n').findIndex((l) => l.includes('NuxtLink to=')) + 1);
  });
});

describe('R4 a href', () => {
  test('an internal page address is a finding', () => {
    expect(rules(checkSource(VUE, vue('<a href="/install">x</a>')))).toEqual(['R4']);
    expect(rules(checkSource(VUE, vue('<a href="/#platform">x</a>')))).toEqual(['R4']);
  });

  test('files, fragments, other sites and bound values are not', () => {
    expect(checkSource(VUE, vue('<a href="/og-image.jpg">x</a>'))).toEqual([]);
    expect(checkSource(VUE, vue('<a href="#platform">x</a>'))).toEqual([]);
    expect(checkSource(VUE, vue('<a href="https://github.com/x">x</a>'))).toEqual([]);
    expect(checkSource(VUE, vue('<a href="//cdn.example.com/x">x</a>'))).toEqual([]);
    expect(checkSource(VUE, vue('<a :href="repoLink(\'hero\')">x</a>'))).toEqual([]);
  });
});

describe('allowlist', () => {
  const finding: Finding = { rule: 'R1', file: TS, line: 3, found: "navigateTo('/x')", fix: '' };

  test('an entry with a reason excuses its finding', () => {
    const allow: AllowEntry[] = [{ file: TS, rule: 'R1', reason: 'because' }];
    expect(applyAllowlist([finding], allow)).toEqual([]);
  });

  test('an entry that excuses nothing, or has no reason, is a finding itself', () => {
    const stale: AllowEntry[] = [{ file: 'app/slices/x.ts', rule: 'R1', reason: 'old' }];
    expect(rules(applyAllowlist([], stale))).toEqual(['allowlist']);
    const bare: AllowEntry[] = [{ file: TS, rule: 'R1', reason: ' ' }];
    expect(rules(applyAllowlist([finding], bare))).toEqual(['R1', 'allowlist']);
  });
});

describe('report', () => {
  test('a run over no files is a failure, not a pass', () => {
    expect(exitCode({ findings: [], files: 0, missing: [] })).toBe(2);
    expect(exitCode({ findings: [], files: 3, missing: [] })).toBe(0);
    expect(render({ findings: [], files: 3, missing: [] })).toBe(
      'route: 3 files checked, no findings.',
    );
  });
});
