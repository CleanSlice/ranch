import { chosenRule, ruleOfStore, storeWithRule } from './answerRule';
import { storeWithCreatorActive } from './creatorAccess';

const NOW = 1_800_000_000_000;

/** A store as the runtime keeps it: its people, and what it holds besides. */
const store = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    users: {
      'user-1': { userId: 'user-1', status: 'active', activatedAt: 5 },
      '555': { userId: '555', status: 'pending', accessCode: 'A1B2C3' },
    },
    admins: { '42': { since: 7 } },
    ...extra,
  });

const read = (text: string | null) =>
  JSON.parse(text ?? 'null') as Record<string, unknown>;

describe('ruleOfStore: what a store says the agent answers', () => {
  it.each([['public'], ['open']])('%s reads as everyone', (name) => {
    expect(ruleOfStore(store({ strategyOverride: { name } }))).toEqual({
      rule: 'everyone',
    });
  });

  it('approval reads as only people let in', () => {
    expect(
      ruleOfStore(store({ strategyOverride: { name: 'approval' } })),
    ).toEqual({ rule: 'let_in' });
  });

  it.each([
    ['a store with no override', store()],
    ['an override with no name', store({ strategyOverride: {} })],
    ['no store yet', null],
    ['an empty store', ''],
  ])('%s reads as only people let in', (_what, text) => {
    expect(ruleOfStore(text)).toEqual({ rule: 'let_in' });
  });

  it('anything else reads as other, with the name the runtime has', () => {
    expect(
      ruleOfStore(
        store({ strategyOverride: { name: 'allowlist', ids: ['7'] } }),
      ),
    ).toEqual({ rule: 'other', runtimeName: 'allowlist' });
  });

  it.each([['not json'], ['[]'], ['"public"']])(
    'a store that is not a JSON object names no rule: %s',
    (text) => {
      expect(ruleOfStore(text)).toEqual({ rule: 'let_in' });
    },
  );
});

describe('storeWithRule: the rule written into a store', () => {
  it.each([
    ['everyone', 'public'],
    ['let_in', 'approval'],
  ] as const)('%s is written as %s', (rule, name) => {
    expect(read(storeWithRule(store(), rule)).strategyOverride).toEqual({
      name,
    });
  });

  it('keeps users and everything else as it found them', () => {
    const before = read(store());
    const after = read(storeWithRule(store(), 'everyone'));

    expect(after.users).toEqual(before.users);
    expect(after.admins).toEqual(before.admins);
    expect(Object.keys(after).sort()).toEqual([
      'admins',
      'strategyOverride',
      'users',
    ]);
  });

  it('replaces the override whole: nothing of the old one stays', () => {
    const next = storeWithRule(
      store({ strategyOverride: { name: 'allowlist', ids: ['7'] } }),
      'let_in',
    );

    expect(read(next).strategyOverride).toEqual({ name: 'approval' });
  });

  it.each([[null], [''], ['  \n']])(
    'no store yet (%p): one is made, with no people in it',
    (current) => {
      expect(read(storeWithRule(current, 'everyone'))).toEqual({
        users: {},
        strategyOverride: { name: 'public' },
      });
    },
  );

  it.each([['not json'], ['{"users":'], ['[]'], ['"public"'], ['null']])(
    'a store that is not a JSON object is left alone: %s',
    (current) => {
      expect(storeWithRule(current, 'everyone')).toBeNull();
    },
  );

  it('reads back as the rule it wrote', () => {
    expect(ruleOfStore(storeWithRule(store(), 'everyone'))).toEqual({
      rule: 'everyone',
    });
    expect(ruleOfStore(storeWithRule(null, 'let_in'))).toEqual({
      rule: 'let_in',
    });
  });

  it('goes over the creator’s write: one text holds both', () => {
    const withCreator = storeWithCreatorActive(store(), 'user-creator', NOW);
    const after = read(storeWithRule(withCreator, 'everyone'));

    expect(after.strategyOverride).toEqual({ name: 'public' });
    expect(Object.keys(after.users as object).sort()).toEqual([
      '555',
      'user-1',
      'user-creator',
    ]);
  });
});

describe('chosenRule: the choice a record holds', () => {
  it.each([['everyone'], ['let_in']] as const)('%s', (rule) => {
    expect(
      chosenRule(
        JSON.stringify({ rule, chosenAt: '2026-12-29T10:00:00.000Z' }),
      ),
    ).toBe(rule);
  });

  it.each([
    ['no record', null],
    ['an empty one', ''],
    ['text that is not JSON', 'everyone'],
    ['a rule nobody can choose', JSON.stringify({ rule: 'other' })],
    ['a runtime name', JSON.stringify({ rule: 'public' })],
    ['no rule', JSON.stringify({ chosenAt: '2026-12-29T10:00:00.000Z' })],
  ])('%s holds none', (_what, record) => {
    expect(chosenRule(record)).toBeNull();
  });
});
