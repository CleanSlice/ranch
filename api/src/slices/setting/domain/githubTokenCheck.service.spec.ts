import { GithubTokenCheckService } from './githubTokenCheck.service';
import type { ISettingGateway } from './setting.gateway';
import type { ISettingData } from './setting.types';
import { settingScopeState, withApprovedSettings } from './settingScope';

/**
 * The stored GitHub token, checked by the API (CLEAN-275): the browser no
 * longer has it to check. The answer names the account, never the token,
 * whatever GitHub or the network says back.
 */
const TOKEN = 'ghp_SENTINELtokenSENTINELtoken0002';

const row = (name: string, value: string): ISettingData => ({
  id: `setting-${name}`,
  group: 'integrations',
  name,
  valueType: 'string',
  value,
  updatedAt: new Date('2026-11-30T10:00:00.000Z'),
});

function service(stored: Record<string, string>) {
  const scopes: string[] = [];
  const settings = {
    findByKey: jest.fn((_group: string, name: string) => {
      scopes.push(settingScopeState());
      return Promise.resolve(name in stored ? row(name, stored[name]) : null);
    }),
  };
  return {
    check: new GithubTokenCheckService(settings as unknown as ISettingGateway),
    scopes,
  };
}

let fetchSpy: jest.SpyInstance;
beforeEach(() => {
  fetchSpy = jest.spyOn(global, 'fetch');
});
afterEach(() => fetchSpy.mockRestore());

describe('GithubTokenCheckService', () => {
  it('no token saved, or only spaces: an error, and GitHub is not asked', async () => {
    const nothing: Record<string, string>[] = [{}, { github_pat: '   ' }];
    for (const stored of nothing) {
      expect(await service(stored).check.check()).toEqual({
        ok: false,
        status: 0,
        login: null,
        name: null,
        type: null,
        scopes: [],
        rateLimit: null,
        usernameMatches: null,
        error: 'No GitHub token is saved yet.',
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('401: GitHub’s message, scrubbed of the token it echoed', async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ message: `Bad credentials for ${TOKEN}` }),
        { status: 401 },
      ),
    );
    const result = await service({ github_pat: TOKEN }).check.check();
    expect(result).toMatchObject({ ok: false, status: 401, login: null });
    expect(result.error).toContain('Bad credentials for');
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('a network failure: the message, scrubbed', async () => {
    fetchSpy.mockRejectedValue(new Error(`connect ECONNRESET ${TOKEN}`));
    const result = await service({ github_pat: TOKEN }).check.check();
    expect(result).toMatchObject({ ok: false, status: 0 });
    expect(result.error).toContain('ECONNRESET');
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('reads the token live, even inside work done for the assistant', async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ login: 'octocat' }), { status: 200 }),
    );
    const { check, scopes } = service({ github_pat: TOKEN });
    await withApprovedSettings(() => check.check());
    expect(scopes).toEqual(['live', 'live']);
  });
});
