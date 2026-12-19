import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import {
  ADMIN,
  OWNER,
  USER,
  accessHarness,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import { UserRoleTypes } from '#/user/user/domain';
import { MemoryApiKeyGateway } from './__fixtures__/apiKeys';
import { ApiKeyController } from './apiKey.controller';
import {
  ApiKeyIssueErrorCodes,
  ApiKeyScopeTypes,
  ApiKeyService,
} from './domain';

/**
 * Who is issued an API key on `POST /api-keys` (RANCH-79).
 *
 * A key is not held to the agents of the account that issued it: it mints
 * embed tokens for any agent and posts events for any agent id. So a key
 * exists only for an issuer no agent is hidden from, and the two scopes
 * whose tokens act as an administrator of every agent are the Owner's.
 * The account is read as the database has it now, never from the token.
 */
type AuthedRequest = Request & { user: IAuthTokenPayload };

const as = (
  person: { id: string; role: UserRoleTypes },
  roles: UserRoleTypes[] = [person.role],
): AuthedRequest =>
  ({ user: { sub: person.id, email: '', roles } }) as unknown as AuthedRequest;

function harness() {
  const access = accessHarness();
  const keys = new MemoryApiKeyGateway();
  const service = new ApiKeyService(keys, access.service);
  const controller = new ApiKeyController(keys, service);
  return { access, keys, service, controller };
}

/** The body of the refusal the route answered with. */
async function refusalOf(
  attempt: Promise<unknown>,
): Promise<{ code?: string; message?: string; statusCode?: number }> {
  const error: unknown = await attempt.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ForbiddenException);
  return (error as ForbiddenException).getResponse() as {
    code?: string;
    message?: string;
    statusCode?: number;
  };
}

describe('POST /api-keys — who is issued a key (RANCH-79)', () => {
  it('issues the Owner a key with any scope, recorded as the Owner’s', async () => {
    const { controller, keys } = harness();
    const created = await controller.create(
      {
        name: 'Back office',
        scopes: [ApiKeyScopeTypes.Admin, ApiKeyScopeTypes.EmbedMintAdmin],
      },
      as(OWNER),
    );
    expect(created.key.startsWith('rk_')).toBe(true);
    expect(created.apiKey.createdBy).toBe(OWNER.id);
    expect(keys.rows).toHaveLength(1);
  });

  it('issues an Admin no agent is hidden from the scopes that are not an administrator’s', async () => {
    const { controller, keys } = harness();
    const created = await controller.create(
      {
        name: 'Docs site embed',
        scopes: [ApiKeyScopeTypes.EmbedMint, ApiKeyScopeTypes.EventsWrite],
      },
      as(ADMIN),
    );
    expect(created.apiKey.createdBy).toBe(ADMIN.id);
    expect(keys.rows).toHaveLength(1);
  });

  it.each([ApiKeyScopeTypes.Admin, ApiKeyScopeTypes.EmbedMintAdmin])(
    'refuses an Admin the scope %s and says the Owner issues it',
    async (scope) => {
      const { controller, keys } = harness();
      const refusal = await refusalOf(
        controller.create(
          { name: 'Wide', scopes: [ApiKeyScopeTypes.EmbedMint, scope] },
          as(ADMIN),
        ),
      );
      expect(refusal.code).toBe(ApiKeyIssueErrorCodes.ScopeOwnerOnly);
      expect(refusal.code).toBe('KEY_SCOPE_OWNER_ONLY');
      expect(refusal.statusCode).toBe(403);
      expect(refusal.message).toContain('Owner');
      expect(keys.rows).toHaveLength(0);
    },
  );

  it('refuses an Admin on an allowed list any key and says who can issue one', async () => {
    const { controller, keys, access } = harness();
    access.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    const refusal = await refusalOf(
      controller.create(
        { name: 'Docs site embed', scopes: [ApiKeyScopeTypes.EmbedMint] },
        as(ADMIN),
      ),
    );
    expect(refusal.code).toBe(ApiKeyIssueErrorCodes.IssuerLimited);
    expect(refusal.code).toBe('KEY_ISSUER_LIMITED');
    expect(refusal.statusCode).toBe(403);
    expect(refusal.message).toContain('Ask the Owner');
    expect(keys.rows).toHaveLength(0);
  });

  it('refuses an Admin one agent is closed to', async () => {
    const { controller, keys, access } = harness();
    access.gateway.seed(ADMIN.id, false, [{ agentId: 'B', list: 'denied' }]);
    const refusal = await refusalOf(
      controller.create(
        { name: 'Events', scopes: [ApiKeyScopeTypes.EventsWrite] },
        as(ADMIN),
      ),
    );
    expect(refusal.code).toBe('KEY_ISSUER_LIMITED');
    expect(keys.rows).toHaveLength(0);
  });

  it('refuses an Admin the assistant is switched off for: a key would reach it', async () => {
    const { controller, keys, access } = harness();
    access.service.attachAssistant({
      assistantId: () => Promise.resolve('assistant'),
      forPerson: () => Promise.resolve({ id: 'assistant', enabled: false }),
    });
    const refusal = await refusalOf(
      controller.create(
        { name: 'Events', scopes: [ApiKeyScopeTypes.EventsWrite] },
        as(ADMIN),
      ),
    );
    expect(refusal.code).toBe('KEY_ISSUER_LIMITED');
    expect(keys.rows).toHaveLength(0);
  });

  it('says the limit first to a limited Admin who asks for an administrator scope', async () => {
    const { controller, access } = harness();
    access.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    const refusal = await refusalOf(
      controller.create(
        { name: 'Wide', scopes: [ApiKeyScopeTypes.Admin] },
        as(ADMIN),
      ),
    );
    expect(refusal.code).toBe('KEY_ISSUER_LIMITED');
  });

  it('reads the role now: a token that still says Admin does not issue for a User', async () => {
    const { controller, keys } = harness();
    const refusal = await refusalOf(
      controller.create(
        { name: 'Stale', scopes: [ApiKeyScopeTypes.EmbedMint] },
        as(USER, [UserRoleTypes.Admin]),
      ),
    );
    expect(refusal.code).toBe(ApiKeyIssueErrorCodes.IssuerNotOperator);
    expect(keys.rows).toHaveLength(0);
  });

  it('reads the role now: a token that still says Owner does not get an administrator scope for an Admin', async () => {
    const { controller, keys } = harness();
    const refusal = await refusalOf(
      controller.create(
        { name: 'Stale', scopes: [ApiKeyScopeTypes.Admin] },
        as(ADMIN, [UserRoleTypes.Owner]),
      ),
    );
    expect(refusal.code).toBe('KEY_SCOPE_OWNER_ONLY');
    expect(keys.rows).toHaveLength(0);
  });

  it('issues nothing for an account that is gone', async () => {
    const { controller, keys } = harness();
    const refusal = await refusalOf(
      controller.create(
        { name: 'Ghost', scopes: [ApiKeyScopeTypes.EmbedMint] },
        as({ id: 'user-gone', role: UserRoleTypes.Admin }),
      ),
    );
    expect(refusal.code).toBe(ApiKeyIssueErrorCodes.IssuerNotOperator);
    expect(keys.rows).toHaveLength(0);
  });
});

describe('API keys issued before the rule (RANCH-79)', () => {
  it('keeps a stored key working whoever issued it: nothing is revoked or narrowed at use', async () => {
    const { controller, service, keys, access } = harness();
    const created = await controller.create(
      {
        name: 'Issued while open',
        scopes: [ApiKeyScopeTypes.EmbedMint],
      },
      as(ADMIN),
    );
    // The same Admin is limited afterwards, and the row is given the scope
    // an earlier version let an Admin ask for.
    access.gateway.seed(ADMIN.id, true, [{ agentId: 'A', list: 'allowed' }]);
    keys.rows[0].scopes = [ApiKeyScopeTypes.EmbedMintAdmin];

    const verified = await service.verify(created.key);
    expect(verified?.id).toBe(created.apiKey.id);
    expect(service.hasScope(verified!, ApiKeyScopeTypes.EmbedMintAdmin)).toBe(
      true,
    );
    expect(keys.rows).toHaveLength(1);
  });
});
