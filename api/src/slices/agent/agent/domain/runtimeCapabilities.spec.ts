import {
  HUB_CAPABILITIES,
  RUNTIME_CAPABILITIES,
  knownRuntimeCapabilities,
} from './runtimeCapabilities';

describe('knownRuntimeCapabilities: what Ranch keeps of what a runtime said', () => {
  it('keeps the name it knows', () => {
    expect(knownRuntimeCapabilities(['messenger_access'])).toEqual([
      'messenger_access',
    ]);
  });

  it('drops a name it does not know, and a repeat', () => {
    expect(
      knownRuntimeCapabilities([
        'fly',
        'messenger_access',
        'messenger_message',
        'messenger_access',
        'MESSENGER_ACCESS',
      ]),
    ).toEqual(['messenger_access']);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty list', []],
    ['one string', 'messenger_access'],
    ['an object', { messenger_access: true }],
    ['a list of other things', [1, null, { name: 'messenger_access' }, []]],
    ['a name inside a list inside the list', [['messenger_access']]],
  ])('%s gives no name', (_what, raw) => {
    expect(knownRuntimeCapabilities(raw)).toEqual([]);
  });

  it('answers with a list of its own, not the closed one', () => {
    const names = knownRuntimeCapabilities(['messenger_access']);
    names.push('more');
    expect(RUNTIME_CAPABILITIES).toEqual(['messenger_access']);
  });
});

describe('the two closed lists', () => {
  it('a runtime may say one name, and the hub says one back', () => {
    expect(RUNTIME_CAPABILITIES).toEqual(['messenger_access']);
    expect(HUB_CAPABILITIES).toEqual(['messenger_message']);
  });
});
