import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PROVIDERS } from '../admin/slices/llm/data/providers';
import { LLM_PROVIDERS } from '../api/src/slices/llm/domain/providers';
import { MODEL_PROVIDERS } from '../app/slices/common/utils/modelProviders';

/**
 * The landing names the model providers an operator can choose (RANCH-117).
 * The operator's form and the api keep the real lists, in projects the app
 * cannot import from, so a provider added there would leave the public page
 * and the README saying less than the product does.
 */
const said =
  'the landing names the model providers: change app/slices/common/utils/modelProviders.ts and README.md together with the lists in admin and api';
const sorted = (labels: readonly string[]) => [...labels].sort();

describe('model providers', () => {
  test('the landing names the ones the operator can choose', () => {
    expect(sorted(MODEL_PROVIDERS), said).toEqual(
      sorted(PROVIDERS.map((p) => p.label)),
    );
  });

  test('the api knows the same ones', () => {
    expect(sorted(MODEL_PROVIDERS), said).toEqual(
      sorted(LLM_PROVIDERS.map((p) => p.label)),
    );
  });

  test('the README names each of them', () => {
    const readme = readFileSync(join(resolve(import.meta.dir, '..'), 'README.md'), 'utf8');
    expect(MODEL_PROVIDERS.filter((label) => !readme.includes(label)), said).toEqual([]);
  });
});
