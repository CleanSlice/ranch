import { describe, expect, test } from 'bun:test';
import {
  DeletionRefused,
  INDEX_DELETE_UNCONFIRMED,
  indexDidNotConfirm,
  throwIfDeletionRefused,
} from './deletionRefusal';

function refusalOf(run: () => void): DeletionRefused {
  try {
    run();
  } catch (err) {
    if (err instanceof DeletionRefused) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('a deletion the API refused', () => {
  const SENTENCE =
    'The source «handbook.pdf» was not deleted: the shared index is busy with other documents and refused the deletion for now. It stays listed, files included, until the index confirms. Try again in a few minutes.';

  test('a deletion that went through is not a refusal', () => {
    expect(throwIfDeletionRefused({ response: { status: 204 } }, 'The source')).toBe(undefined);
    expect(throwIfDeletionRefused({ error: null }, 'The source')).toBe(undefined);
  });

  test('the index did not confirm: the sentence as received, and the code', () => {
    const refusal = refusalOf(() =>
      throwIfDeletionRefused(
        {
          error: { code: INDEX_DELETE_UNCONFIRMED, message: SENTENCE },
          response: { status: 503 },
        },
        'The source',
      ),
    );

    expect(refusal.message).toBe(SENTENCE);
    expect(refusal.code).toBe(INDEX_DELETE_UNCONFIRMED);
    expect(indexDidNotConfirm(refusal)).toBe(true);
  });

  test('any other refusal keeps its sentence and is not one the Owner can override', () => {
    const refusal = refusalOf(() =>
      throwIfDeletionRefused(
        {
          error: {
            code: 'FORCED_DELETE_OWNER_ONLY',
            message: 'Only the Owner can delete knowledge without the index’s confirmation.',
          },
          response: { status: 403 },
        },
        'The source',
      ),
    );

    expect(refusal.message).toBe(
      'Only the Owner can delete knowledge without the index’s confirmation.',
    );
    expect(indexDidNotConfirm(refusal)).toBe(false);
  });

  test('a refusal with no sentence names the item and the status', () => {
    const refusal = refusalOf(() =>
      throwIfDeletionRefused(
        { error: '', response: { status: 502 } },
        'The knowledge base',
      ),
    );

    expect(refusal.message).toBe('The knowledge base was not deleted: HTTP 502');
    expect(refusal.code).toBe(null);
  });

  test('a request that got no answer is said, never read as deleted', () => {
    const refusal = refusalOf(() =>
      throwIfDeletionRefused({ error: {} }, 'The source'),
    );

    expect(refusal.message).toBe('The source was not deleted: the API did not answer.');
  });

  test('an error of another kind is not this refusal', () => {
    expect(indexDidNotConfirm(new Error(SENTENCE))).toBe(false);
    expect(indexDidNotConfirm(null)).toBe(false);
  });
});
