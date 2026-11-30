import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { GithubTokenTool } from './githubToken.tool';
import { GithubTokenCheckService } from './domain/githubTokenCheck.service';
import type { ISettingData, ISettingGateway } from './domain';
import { UserRoleTypes } from '#/user/user/domain';
import { asPerson, asTrustedAgent } from '#/mcp/testing';

/**
 * The "Check token" button of Settings → GitHub, from the chat (CLEAN-275).
 * The console used to check the token in the browser with the value it had
 * read; a stored secret is write-only now, so the API asks GitHub itself.
 * What matters here: the tool is an operator's, a person below Admin
 * answering through the agent is refused, and the token never comes back,
 * not in the answer and not in an error GitHub or the network echoes.
 */
const TOKEN = 'ghp_SENTINELtokenSENTINELtoken0001';

const row = (name: string, value: string): ISettingData => ({
  id: `setting-${name}`,
  group: 'integrations',
  name,
  valueType: 'string',
  value,
  updatedAt: new Date('2026-11-30T10:00:00.000Z'),
});

const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

const operator = () => asTrustedAgent(request([UserRoleTypes.Owner]));
const plainAgent = () => asTrustedAgent(request([UserRoleTypes.Agent]));
const answeringUser = () =>
  asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.User);
const answeringAdmin = () =>
  asPerson(request([UserRoleTypes.Owner]), UserRoleTypes.Admin);

/** What GitHub answers to GET /user, as fetch hands it over. */
const github = (status: number, body: object, scopes = 'repo, read:packages') =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-oauth-scopes': scopes,
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': '4321',
      'x-ratelimit-reset': '1764500000',
    },
  });

function harness(stored: Record<string, string> = { github_pat: TOKEN }) {
  const settings = {
    findByKey: jest.fn((_group: string, name: string) =>
      Promise.resolve(name in stored ? row(name, stored[name]) : null),
    ),
  };
  const tool = new GithubTokenTool(
    new GithubTokenCheckService(settings as unknown as ISettingGateway),
  );
  return { tool, settings };
}

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  fetchSpy = jest
    .spyOn(global, 'fetch')
    .mockImplementation(() =>
      Promise.resolve(
        github(200, { login: 'octocat', name: 'The Octocat', type: 'User' }),
      ),
    );
});
afterEach(() => fetchSpy.mockRestore());

describe('GithubTokenTool — who may use it', () => {
  it('hides the tool from an agent that is not a Ranch operator', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(plainAgent())).resolves.toBe(false);
  });

  it('lists it for an operator agent', async () => {
    const { tool } = harness();
    await expect(tool.isListedForRequest(operator())).resolves.toBe(true);
  });

  it('refuses a call from a plain agent even by name, and asks GitHub nothing', async () => {
    const { tool, settings } = harness();
    await expect(
      tool.checkGithubToken({}, null, plainAgent()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(settings.findByKey).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a User the operator agent is answering: its token carries Owner, the person does not', async () => {
    const { tool, settings } = harness();
    await expect(
      tool.checkGithubToken({}, null, answeringUser()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(settings.findByKey).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers an Admin the agent is answering', async () => {
    const { tool } = harness();
    const text = textOf(
      await tool.checkGithubToken({}, null, answeringAdmin()),
    );
    expect(text).toContain('"login": "octocat"');
    expect(text).not.toContain(TOKEN);
  });
});

describe('GithubTokenTool — check_github_token', () => {
  it('asks GitHub with the stored token and answers the account, never the token', async () => {
    const { tool, settings } = harness({
      github_pat: TOKEN,
      github_username: 'OctoCat',
    });
    const text = textOf(await tool.checkGithubToken({}, null, operator()));

    expect(settings.findByKey).toHaveBeenCalledWith(
      'integrations',
      'github_pat',
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.github.com/user',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: `Bearer ${TOKEN}`,
        }) as unknown,
      }),
    );
    expect(JSON.parse(text)).toEqual({
      ok: true,
      status: 200,
      login: 'octocat',
      name: 'The Octocat',
      type: 'User',
      scopes: ['repo', 'read:packages'],
      rateLimit: {
        limit: 5000,
        remaining: 4321,
        resetAt: new Date(1764500000 * 1000).toISOString(),
      },
      // Compared without case: GitHub logins are case-insensitive.
      usernameMatches: true,
      error: null,
    });
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('ghp_');
  });

  it('says when the username in Settings names another account', async () => {
    const { tool } = harness({ github_pat: TOKEN, github_username: 'someone' });
    const result = JSON.parse(
      textOf(await tool.checkGithubToken({}, null, operator())),
    ) as { usernameMatches: boolean | null };
    expect(result.usernameMatches).toBe(false);
  });

  it('names the next move when no token is saved, and asks GitHub nothing', async () => {
    const { tool } = harness({});
    const result = JSON.parse(
      textOf(await tool.checkGithubToken({}, null, operator())),
    ) as { ok: boolean; error: string };
    expect(result).toMatchObject({
      ok: false,
      error: 'No GitHub token is saved yet.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a token GitHub refuses: the status and GitHub’s words, without the token they echo', async () => {
    const { tool } = harness();
    fetchSpy.mockImplementationOnce(() =>
      Promise.resolve(
        github(401, { message: `Bad credentials (${TOKEN})` }, ''),
      ),
    );
    const text = textOf(await tool.checkGithubToken({}, null, operator()));
    expect(JSON.parse(text)).toMatchObject({
      ok: false,
      status: 401,
      login: null,
      scopes: [],
    });
    expect(text).toContain('Bad credentials');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('ghp_');
  });
});
