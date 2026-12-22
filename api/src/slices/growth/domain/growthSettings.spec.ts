import {
  analyticsOriginOf,
  connectionsOf,
  projectIdOf,
  siteHostOf,
} from './growthSettings';

describe('the analytics server out of any of its addresses (RANCH-100)', () => {
  it('keeps the scheme and host of a pasted dashboard link', () => {
    expect(
      analyticsOriginOf('https://analytics.example.com/project/1/dashboard/9'),
    ).toBe('https://analytics.example.com');
    expect(analyticsOriginOf('https://analytics.example.com/')).toBe(
      'https://analytics.example.com',
    );
  });

  it('connects nothing to an address that is not http(s)', () => {
    expect(analyticsOriginOf('analytics.example.com')).toBeNull();
    expect(analyticsOriginOf('ftp://analytics.example.com')).toBeNull();
  });
});

describe('the analytics settings as people paste them (RANCH-99)', () => {
  it('reads the project out of any address of it, not the dashboard', () => {
    expect(
      projectIdOf('https://analytics.example.com/project/1/dashboard/9'),
    ).toBe('1');
    expect(projectIdOf('https://analytics.example.com/project/12')).toBe('12');
    expect(projectIdOf('7')).toBe('7');
    expect(projectIdOf('dashboard 9')).toBeNull();
    expect(projectIdOf(null)).toBeNull();
  });

  it('keeps only the host of a site address', () => {
    expect(siteHostOf('https://Example.com/')).toBe('example.com');
    expect(siteHostOf('example.com')).toBe('example.com');
    expect(siteHostOf('http://example.com:8080/a?b#c')).toBe(
      'example.com:8080',
    );
    expect(siteHostOf('https://')).toBeNull();
  });

  it('connects the site with the cleaned values', () => {
    const c = connectionsOf(
      {
        posthog_host: 'https://analytics.example.com/',
        posthog_project_id:
          'https://analytics.example.com/project/1/dashboard/9',
        posthog_api_key: 'phx_key',
        site_host: 'https://example.com/',
      },
      null,
    );
    expect(c.site).toEqual({
      host: 'https://analytics.example.com',
      projectId: '1',
      apiKey: 'phx_key',
      siteHost: 'example.com',
    });
    expect(c.label.siteHost).toBe('example.com');
  });
});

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
