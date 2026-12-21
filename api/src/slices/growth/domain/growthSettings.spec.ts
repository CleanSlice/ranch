import { DEFAULT_GITHUB_REPO, connectionsOf } from './growthSettings';

describe('connectionsOf: the repository whose stars are counted (RANCH-97)', () => {
  it('counts the project’s own repository when none is set', () => {
    const c = connectionsOf({}, null);
    expect(c.github).toEqual({ repo: DEFAULT_GITHUB_REPO, token: null });
    expect(c.label.repo).toBe(DEFAULT_GITHUB_REPO);
  });

  it('a blank value is the same as none', () => {
    expect(connectionsOf({ github_repo: '  ' }, null).github?.repo).toBe(
      DEFAULT_GITHUB_REPO,
    );
  });

  it('a repository in the setting wins', () => {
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
