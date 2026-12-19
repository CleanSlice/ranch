import { UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { IUserGateway } from '#/user/user/domain/user.gateway';
import { UserRoleTypes } from '#/user/user/domain/user.types';
import { MemoryAgentAccessGateway } from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { IntegrationExtensionController } from './integration.extension.controller';
import type { IntegrationService } from './domain/integration.service';
import { IntegrationOwnerService } from './domain/integrationOwner.service';

/**
 * The integration token lives up to a year (CLEAN-243). `import-state` asks
 * again on every use, as the browser import does: the minting account must
 * still be there, not disabled, and still allowed to mint the token.
 */
function harness(
  accounts: { id: string; role: UserRoleTypes; status: string }[],
) {
  const users = {
    findById: (id: string) =>
      Promise.resolve(accounts.find((a) => a.id === id) ?? null),
  } as unknown as IUserGateway;
  const access = new AgentAccessService(
    new MemoryAgentAccessGateway([]),
    users,
  );
  const connectAndImport = jest.fn().mockResolvedValue({
    id: 'acc-1',
    service: 'instagram',
    accountKey: 'main',
  });
  const service = { connectAndImport } as unknown as IntegrationService;
  let sub = '';
  // RANCH-8: the token names its job in `typ`; one from before has none.
  let typ: string | undefined;
  const jwt = {
    verify: () => ({
      sub,
      scope: 'integration:cookies',
      ...(typ ? { typ } : {}),
    }),
  } as unknown as JwtService;
  // The one question of the slice, "may rows of this account be written
  // and used today" (RANCH-79), asked through the helper the lookups use.
  const controller = new IntegrationExtensionController(
    service,
    jwt,
    new IntegrationOwnerService(access),
  );
  const importAs = (who: string) => {
    sub = who;
    return controller.importState(
      {
        service: 'instagram',
        accountKey: 'main',
        cookies: [],
        origins: [],
      } as never,
      'Bearer extension-token',
    );
  };
  const importTyped = (who: string, kind: string | undefined) => {
    typ = kind;
    return importAs(who);
  };
  return { importAs, importTyped, connectAndImport };
}

describe('IntegrationExtensionController.importState', () => {
  it('imports for an Admin who still has the account', async () => {
    const { importAs, connectAndImport } = harness([
      { id: 'u-admin', role: UserRoleTypes.Admin, status: 'active' },
    ]);
    await expect(importAs('u-admin')).resolves.toMatchObject({ ok: true });
    expect(connectAndImport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['deleted', []],
    [
      'disabled',
      [{ id: 'u-admin', role: UserRoleTypes.Admin, status: 'disabled' }],
    ],
    [
      'demoted to User',
      [{ id: 'u-admin', role: UserRoleTypes.User, status: 'active' }],
    ],
  ])(
    'refuses an account that was %s since the token was minted',
    async (_, accounts) => {
      const { importAs, connectAndImport } = harness(accounts);
      await expect(importAs('u-admin')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(connectAndImport).not.toHaveBeenCalled();
    },
  );
});

describe('IntegrationExtensionController: the token’s purpose (RANCH-8)', () => {
  const admin = [
    { id: 'u-admin', role: UserRoleTypes.Admin, status: 'active' },
  ];

  it('takes its own typ, and none (a token from before)', async () => {
    const { importTyped } = harness(admin);
    await expect(
      importTyped('u-admin', 'ext-integration'),
    ).resolves.toBeDefined();
    await expect(importTyped('u-admin', undefined)).resolves.toBeDefined();
  });

  it('refuses another purpose’s token that carries the same scope', async () => {
    const { importTyped, connectAndImport } = harness(admin);
    for (const kind of ['ext-browser', 'vnc', 'open-link', 'embed']) {
      await expect(importTyped('u-admin', kind)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }
    expect(connectAndImport).not.toHaveBeenCalled();
  });
});
