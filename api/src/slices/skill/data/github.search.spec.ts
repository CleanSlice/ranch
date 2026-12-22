import { BadRequestException } from '@nestjs/common';
import type { ISettingGateway } from '#/setting/domain/setting.gateway';
import { GithubSearch, parseGithubUrl } from './github.search';

/**
 * RANCH-79, K7. A skill is fetched from two hosts fixed in the code, with
 * the installation's GitHub token beside the request. What a person gives
 * is the repository, and it goes into the path of that request: so it must
 * be `owner/name` and nothing else, or the token is spent on whatever path
 * the person spells. A pasted address must be https.
 *
 * Nothing here reaches a network: the global fetch is a mock that fails.
 */
let fetchMock: jest.SpyInstance;

beforeEach(() => {
  fetchMock = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('the network was asked'));
});
afterEach(() => {
  fetchMock.mockRestore();
});

function search(): GithubSearch {
  return new GithubSearch({
    findByKey: () => Promise.resolve(null),
  } as unknown as ISettingGateway);
}

describe('GithubSearch: the repository a person names', () => {
  it.each([
    ['a path that climbs', '../../user'],
    ['a climb after a real repository', 'owner/repo/../../../user'],
    ['three parts', 'owner/repo/extra'],
    ['one part', 'owner'],
    ['a dot-dot as the name', 'owner/..'],
    ['a dot as the owner', './repo'],
    ['a space', 'own er/repo'],
    ['a query', 'owner/repo?ref=x'],
    ['a fragment', 'owner/repo#x'],
    ['an encoded slash', 'owner%2Fother/repo'],
    ['an address', 'https://github.com/owner/repo'],
    ['nothing', ''],
  ])('does not ask GitHub for %s', async (_what, repo) => {
    const error = await search()
      .fetchBundle(repo, 'SKILL.md')
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toMatch(/owner\/name/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks GitHub for an ordinary repository', async () => {
    await expect(
      search().fetchBundle('some-owner/agent_skills.v2', 'pdf/SKILL.md'),
    ).rejects.toThrow('the network was asked');

    const [asked] = fetchMock.mock.calls[0] as [string];
    expect(asked).toBe(
      'https://api.github.com/repos/some-owner/agent_skills.v2/commits/HEAD',
    );
  });
});

describe('parseGithubUrl: a pasted address', () => {
  it('reads an https address of a folder', () => {
    expect(
      parseGithubUrl('https://github.com/some-owner/skills/tree/main/pdf'),
    ).toEqual({ repo: 'some-owner/skills', path: 'pdf', kind: 'tree' });
  });

  it.each([
    ['plain http', 'http://github.com/some-owner/skills/tree/main/pdf'],
    ['another scheme', 'ftp://github.com/some-owner/skills/tree/main/pdf'],
    [
      'an address with a password',
      'https://bot:hunter2@github.com/some-owner/skills/tree/main/pdf',
    ],
    ['another host', 'https://github.example.com/some-owner/skills'],
    ['a port of its own', 'https://github.com:8443/some-owner/skills'],
    [
      'a dot-dot as the name',
      'https://github.com/some-owner/%2e%2e/tree/main/x',
    ],
  ])('does not read %s', (_what, url) => {
    expect(parseGithubUrl(url)).toBeNull();
  });
});
