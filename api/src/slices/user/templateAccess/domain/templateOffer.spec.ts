import { entryNeeded, offeredIds } from './templateOffer';

describe('which templates a User gets (RANCH-62)', () => {
  it('is the role’s, plus added, minus taken away', () => {
    const got = offeredIds(
      ['a', 'b'],
      [
        { templateId: 'c', list: 'added' },
        { templateId: 'b', list: 'removed' },
      ],
    );
    expect([...got].sort()).toEqual(['a', 'c']);
  });

  it('follows the role with no entries', () => {
    expect([...offeredIds(['a'], [])]).toEqual(['a']);
  });

  it('knows when an entry no longer changes anything', () => {
    expect(entryNeeded({ templateId: 'a', list: 'added' }, true)).toBe(false);
    expect(entryNeeded({ templateId: 'a', list: 'added' }, false)).toBe(true);
    expect(entryNeeded({ templateId: 'a', list: 'removed' }, false)).toBe(
      false,
    );
    expect(entryNeeded({ templateId: 'a', list: 'removed' }, true)).toBe(true);
  });
});
