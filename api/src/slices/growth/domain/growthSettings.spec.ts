import { connectionsOf } from './growthSettings';

describe('connectionsOf: the repository whose stars are counted', () => {
  it('connects no repository until one is set', () => {
    const c = connectionsOf({}, null);
    expect(c.github).toBeNull();
    expect(c.label.repo).toBeNull();
  });

  it('a blank value is the same as none', () => {
    expect(connectionsOf({ github_repo: '  ' }, null).github).toBeNull();
  });

  it('a repository in the setting is used, with the PAT as its token', () => {
    const c = connectionsOf({ github_repo: 'example-org/example-repo' }, 'pat');
    expect(c.github).toEqual({
      repo: 'example-org/example-repo',
      token: 'pat',
    });
  });

  it('a value that is not owner/name connects nothing', () => {
    expect(
      connectionsOf({ github_repo: 'not a repo' }, null).github,
    ).toBeNull();
  });
});
