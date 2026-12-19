import { Logger, NotFoundException } from '@nestjs/common';
import { StartReportService } from '#/setup/startChecks/startReport.service';
import type { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { MemoryAgentAccessGateway } from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IUserSecretGateway } from '#/user/secret/domain';
import type { IUserBrowserStateGateway } from '#/user/browserState/domain';
import type { IIntegrationGateway } from './integration.gateway';
import { IntegrationService } from './integration.service';
import { IntegrationOwnerService } from './integrationOwner.service';
import { IntegrationStartCheckService } from './integrationStartCheck.service';
import type { IIntegrationAccountData } from './integration.types';

/**
 * A connected integration account stops being used when the account that
 * connected it is gone, disabled or below Admin (RANCH-79). To the runtime
 * that looks like a service nobody connected, so it is said: in the start
 * report and once in the log. And the row, with the credential stored under
 * its owner, is no longer out of everybody's reach: the Owner removes it.
 */

const ACCOUNTS = [
  { id: 'owner-1', role: UserRoleTypes.Owner, status: 'active' },
  { id: 'admin-1', role: UserRoleTypes.Admin, status: 'active' },
  { id: 'admin-off', role: UserRoleTypes.Admin, status: 'disabled' },
];

const row = (
  id: string,
  userId: string,
  over: Partial<IIntegrationAccountData> = {},
): IIntegrationAccountData => ({
  id,
  userId,
  service: 'openai',
  accountKey: 'main',
  mechanism: 'secret',
  label: null,
  status: 'connected',
  createdAt: new Date('2026-09-01T10:00:00.000Z'),
  updatedAt: new Date('2026-09-01T10:00:00.000Z'),
  ...over,
});

function harness(rows: IIntegrationAccountData[]) {
  const table = [...rows];
  const gateway = {
    findGlobal: () => Promise.resolve([...table]),
    findById: (userId: string, id: string) =>
      Promise.resolve(
        table.find((a) => a.id === id && a.userId === userId) ?? null,
      ),
    delete: jest.fn((userId: string, id: string) => {
      const at = table.findIndex((a) => a.id === id && a.userId === userId);
      if (at === -1) throw new NotFoundException();
      table.splice(at, 1);
      return Promise.resolve();
    }),
  } as unknown as IIntegrationGateway;
  const secretDeletes: string[] = [];
  const secrets = {
    delete: (userId: string, key: string) => {
      secretDeletes.push(`${userId}/${key}`);
      return Promise.resolve();
    },
  } as unknown as IUserSecretGateway;
  const users = {
    findById: (id: string) =>
      Promise.resolve(ACCOUNTS.find((a) => a.id === id) ?? null),
  } as unknown as IUserGateway;
  const owners = new IntegrationOwnerService(
    new AgentAccessService(new MemoryAgentAccessGateway([]), users),
  );
  const service = new IntegrationService(
    gateway,
    secrets,
    {} as IUserBrowserStateGateway,
    owners,
  );
  const report = new StartReportService();
  const check = new IntegrationStartCheckService(gateway, owners, report);
  return { service, owners, report, check, table, secretDeletes };
}

describe('a connected integration account nobody uses any more', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => warn.mockRestore());

  it('is named in the start report, and a used one is not', async () => {
    const { check, report } = harness([
      row('acc-live', 'admin-1'),
      row('acc-off', 'admin-off', { service: 'github', accountKey: 'work' }),
      row('acc-gone', 'admin-gone', { accountKey: 'old' }),
      row('acc-pending', 'admin-gone', { status: 'pending', accountKey: 'p' }),
    ]);

    await check.onApplicationBootstrap();

    const lines = report.read().lines;
    expect(lines.map((line) => line.kind)).toEqual([
      'integration_owner_not_operator',
      'integration_owner_not_operator',
    ]);
    expect(lines.map((line) => line.name)).toEqual([
      'github:work (id acc-off)',
      'openai:old (id acc-gone)',
    ]);
  });

  it('is said in the log once, however often it is passed over', async () => {
    const { owners, table } = harness([row('acc-off', 'admin-off')]);

    await owners.usableRows(table);
    await owners.usableRows(table);

    const said = warn.mock.calls.filter((call) =>
      String(call[0]).includes('openai:main (id acc-off)'),
    );
    expect(said.length).toBe(1);
  });

  it('a start that cannot read the rows still starts', async () => {
    const { report } = harness([]);
    const broken = {
      findGlobal: () => Promise.reject(new Error('no database')),
    } as unknown as IIntegrationGateway;
    const check = new IntegrationStartCheckService(
      broken,
      {} as IntegrationOwnerService,
      report,
    );

    await check.onApplicationBootstrap();

    expect(report.read().lines).toEqual([]);
  });

  it('is removed by the Owner, with the credential stored under its owner', async () => {
    const { service, table, secretDeletes } = harness([
      row('acc-gone', 'admin-gone'),
    ]);

    await service.disconnect('owner-1', 'acc-gone');

    expect(table).toEqual([]);
    expect(secretDeletes).toEqual(['admin-gone/OPENAI__MAIN']);
  });

  it('is not within an Admin’s reach: only their own rows are', async () => {
    const { service, table, secretDeletes } = harness([
      row('acc-gone', 'admin-gone'),
      row('acc-mine', 'admin-1', { accountKey: 'mine' }),
    ]);

    let refused = false;
    try {
      await service.disconnect('admin-1', 'acc-gone');
    } catch (e) {
      refused = e instanceof NotFoundException;
    }
    await service.disconnect('admin-1', 'acc-mine');

    expect(refused).toBe(true);
    expect(table.map((a) => a.id)).toEqual(['acc-gone']);
    expect(secretDeletes).toEqual(['admin-1/OPENAI__MINE']);
  });
});
