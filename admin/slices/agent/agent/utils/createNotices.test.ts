import { describe, expect, test } from 'bun:test';
import { createNotices, type ICreateNoticeFacts } from './createNotices';

const facts = (over: Partial<ICreateNoticeFacts> = {}): ICreateNoticeFacts => ({
  hasStorage: true,
  usableModels: 1,
  templates: 1,
  setupUnfinished: false,
  ...over,
});

const ids = (f: ICreateNoticeFacts) => createNotices(f).map((n) => n.id);

describe('createNotices', () => {
  test('an install that has everything says nothing', () => {
    expect(createNotices(facts())).toEqual([]);
  });

  test('storage that is not set up is said, and leads to where it is set up', () => {
    const during = createNotices(facts({ hasStorage: false, setupUnfinished: true }));
    expect(during.map((n) => [n.id, n.to])).toEqual([['storage', '/rancher']]);
    const after = createNotices(facts({ hasStorage: false }));
    expect(after.map((n) => [n.id, n.to])).toEqual([['storage', '/settings/storage']]);
  });

  test('nothing is said about storage while the status is not known', () => {
    expect(ids(facts({ hasStorage: null }))).toEqual([]);
  });

  test('no usable model is said, and leads to connecting one', () => {
    const during = createNotices(facts({ usableModels: 0, setupUnfinished: true }));
    expect(during.map((n) => [n.id, n.to])).toEqual([['model', '/rancher']]);
    const after = createNotices(facts({ usableModels: 0 }));
    expect(after.map((n) => [n.id, n.to])).toEqual([['model', '/llms/create']]);
  });

  test('no template is said', () => {
    expect(createNotices(facts({ templates: 0 })).map((n) => [n.id, n.to])).toEqual([
      ['template', '/templates'],
    ]);
  });

  test('everything missing: three notices, storage first', () => {
    expect(
      ids(facts({ hasStorage: false, usableModels: 0, templates: 0, setupUnfinished: true })),
    ).toEqual(['storage', 'model', 'template']);
  });
});
