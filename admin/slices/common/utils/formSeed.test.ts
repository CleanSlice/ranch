import { describe, expect, test } from 'bun:test';
import { createFormSeed, seedValues } from './formSeed';

describe('createFormSeed', () => {
  test('a record that arrives for the first time fills the form', () => {
    const seed = createFormSeed<string>();
    expect(seed.shouldSeed('user-1')).toBe(true);
  });

  test('the same record does not fill it again', () => {
    const seed = createFormSeed<string>();
    seed.markSeeded('user-1');
    expect(seed.shouldSeed('user-1')).toBe(false);
  });

  test('another record fills it again', () => {
    const seed = createFormSeed<string>();
    seed.markSeeded('user-1');
    expect(seed.shouldSeed('user-2')).toBe(true);
  });

  test('after a save the form takes what the server returned', () => {
    const seed = createFormSeed<string>();
    seed.markSeeded('user-1');
    seed.reset();
    expect(seed.shouldSeed('user-1')).toBe(true);
  });
});

describe('seedValues', () => {
  test('an untouched field takes the incoming value', () => {
    expect(seedValues({ a: '' }, { a: '' }, { a: 'stored' })).toEqual({ a: 'stored' });
  });

  test('a field the operator changed is kept', () => {
    expect(
      seedValues({ a: 'typed', b: '' }, { a: '', b: '' }, { a: 'stored', b: 'other' }),
    ).toEqual({ a: 'typed', b: 'other' });
  });

  test('a field with nothing incoming keeps what it has', () => {
    expect(seedValues({ a: 'x' }, { a: 'x' }, {})).toEqual({ a: 'x' });
  });

  test('the inputs are not changed', () => {
    const current = { a: '' };
    seedValues(current, { a: '' }, { a: 'stored' });
    expect(current.a).toBe('');
  });
});
