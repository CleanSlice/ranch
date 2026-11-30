import { describe, expect, test } from 'bun:test';
import { LlmMapper } from './llm.mapper';

const mapper = new LlmMapper();

describe('LlmMapper (CLEAN-275: the key is write-only)', () => {
  test('a credential says whether a key is stored, and carries no key', () => {
    const entity = mapper.toEntity({ id: 'c1', provider: 'claude', model: 'm', apiKeySet: true, apiKey: 'sk-leaked' });
    expect(entity?.apiKeySet).toBe(true);
    expect(entity && 'apiKey' in entity).toBe(false);
    expect(mapper.toEntity({ id: 'c2' })?.apiKeySet).toBe(false);
  });

  test('an update with an empty key sends none, so the stored key is kept', () => {
    expect(mapper.toUpdateDto({ model: 'm', apiKey: '' }).apiKey).toBe(undefined);
    expect(mapper.toUpdateDto({ model: 'm', apiKey: '   ' }).apiKey).toBe(undefined);
    expect(mapper.toUpdateDto({ model: 'm' }).apiKey).toBe(undefined);
    expect(mapper.toUpdateDto({ apiKey: ' sk-new ' }).apiKey).toBe('sk-new');
  });
});
