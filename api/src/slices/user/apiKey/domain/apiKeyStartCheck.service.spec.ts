import {
  ADMIN,
  ADMIN2,
  OWNER,
  USER,
  accessHarness,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import { MemoryApiKeyGateway } from '../__fixtures__/apiKeys';
import { ApiKeyService } from './apiKey.service';
import { ApiKeyScopeTypes } from './apiKey.types';
import { ApiKeyStartCheckService } from './apiKeyStartCheck.service';

/**
 * What a start says about the keys an earlier version issued (RANCH-79).
 *
 * The rule of `ApiKeyService.issue` is asked when a key is made and never
 * when one is used, so an installation that upgrades keeps every key it
 * had. The ones the rule would not issue today are named to the Owner
 * instead: by name and id, never by a character of the key.
 */
function harness() {
  const access = accessHarness();
  const keys = new MemoryApiKeyGateway();
  const service = new ApiKeyService(keys, access.service);
  const report = new StartReportService();
  const check = new ApiKeyStartCheckService(service, report);
  const lines = async () => {
    await check.onApplicationBootstrap();
    return report.read().lines.map((l) => `${l.kind} | ${l.name}`);
  };
  return { access, keys, report, check, lines };
}

const SCOPE_LINE = 'api_key_admin_scope_not_owner';
const ISSUER_LINE = 'api_key_issuer_refused_today';

describe('ApiKeyStartCheckService (RANCH-79)', () => {
  it('reports nothing for the keys the rule would issue today', async () => {
    const { keys, lines } = harness();
    keys.seed({
      id: 'apikey-owner',
      name: 'Back office',
      createdBy: OWNER.id,
      scopes: [ApiKeyScopeTypes.Admin, ApiKeyScopeTypes.EmbedMintAdmin],
    });
    keys.seed({
      id: 'apikey-admin',
      name: 'Docs site embed',
      createdBy: ADMIN.id,
      scopes: [ApiKeyScopeTypes.EmbedMint, ApiKeyScopeTypes.EventsWrite],
    });
    await expect(lines()).resolves.toEqual([]);
  });

  it.each([ApiKeyScopeTypes.Admin, ApiKeyScopeTypes.EmbedMintAdmin])(
    'names a key with the scope %s that an Admin issued',
    async (scope) => {
      const { keys, lines } = harness();
      keys.seed({
        id: 'apikey-wide',
        name: 'Help widget',
        createdBy: ADMIN.id,
        scopes: [scope],
      });
      await expect(lines()).resolves.toEqual([
        `${SCOPE_LINE} | Help widget (id apikey-wide)`,
      ]);
    },
  );

  it('counts a key recorded under an agent as the Owner’s', async () => {
    const { keys, lines } = harness();
    keys.seed({
      id: 'apikey-agent',
      name: 'Made in the chat',
      createdBy: 'agent:agent-ops',
      scopes: [ApiKeyScopeTypes.Admin],
    });
    await expect(lines()).resolves.toEqual([]);
  });

  it('names a key whose issuer does not reach every agent today', async () => {
    const { keys, lines, access } = harness();
    access.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    access.gateway.seed(ADMIN2.id, false, [{ agentId: 'B', list: 'denied' }]);
    keys.seed({
      id: 'apikey-1',
      name: 'Docs site embed',
      createdBy: ADMIN.id,
      scopes: [ApiKeyScopeTypes.EmbedMint],
    });
    keys.seed({
      id: 'apikey-2',
      name: 'Build events',
      createdBy: ADMIN2.id,
      scopes: [ApiKeyScopeTypes.EventsWrite],
    });
    await expect(lines()).resolves.toEqual([
      `${ISSUER_LINE} | Docs site embed (id apikey-1)`,
      `${ISSUER_LINE} | Build events (id apikey-2)`,
    ]);
  });

  it('names a key whose issuer is gone or below Admin today', async () => {
    const { keys, lines } = harness();
    keys.seed({
      id: 'apikey-gone',
      name: 'Old embed',
      createdBy: 'user-gone',
      scopes: [ApiKeyScopeTypes.EmbedMint],
    });
    keys.seed({
      id: 'apikey-demoted',
      name: 'Demoted embed',
      createdBy: USER.id,
      scopes: [ApiKeyScopeTypes.EmbedMint],
    });
    await expect(lines()).resolves.toEqual([
      `${ISSUER_LINE} | Old embed (id apikey-gone)`,
      `${ISSUER_LINE} | Demoted embed (id apikey-demoted)`,
    ]);
  });

  it('says an administrator scope once, under the scope, for a limited issuer', async () => {
    const { keys, lines, access } = harness();
    access.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    keys.seed({
      id: 'apikey-wide',
      name: 'Help widget',
      createdBy: ADMIN.id,
      scopes: [ApiKeyScopeTypes.EmbedMint, ApiKeyScopeTypes.EmbedMintAdmin],
    });
    await expect(lines()).resolves.toEqual([
      `${SCOPE_LINE} | Help widget (id apikey-wide)`,
    ]);
  });

  it('leaves out a key that has expired: it opens nothing any more', async () => {
    const { keys, lines } = harness();
    keys.seed({
      id: 'apikey-old',
      name: 'Expired',
      createdBy: ADMIN.id,
      scopes: [ApiKeyScopeTypes.Admin],
      expiresAt: new Date('2020-01-01T00:00:00.000Z'),
    });
    await expect(lines()).resolves.toEqual([]);
  });

  it('carries no character of a key and changes no row', async () => {
    const { keys, report, check } = harness();
    keys.seed({
      id: 'apikey-wide',
      name: 'Help widget',
      prefix: 'Zq9X',
      createdBy: ADMIN.id,
      scopes: [ApiKeyScopeTypes.Admin],
    });
    const before = JSON.stringify(keys.rows);
    await check.onApplicationBootstrap();
    const said = JSON.stringify(report.read());
    expect(said).not.toContain('Zq9X');
    expect(said).not.toContain('hash-of-apikey-wide');
    expect(JSON.stringify(keys.rows)).toBe(before);
  });

  it('never stops a start: a read that fails is logged and nothing is reported', async () => {
    const { keys, report, check } = harness();
    keys.findAll = () => Promise.reject(new Error('database is away'));
    await expect(check.onApplicationBootstrap()).resolves.toBeUndefined();
    expect(report.read().lines).toEqual([]);
  });
});
