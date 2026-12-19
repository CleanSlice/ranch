import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { SecretController } from './secret.controller';
import type { IAgentGateway } from '#/agent/agent/domain';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import { UserRoleTypes } from '#/user/user/domain';
import {
  mcpOauthSecretKey,
  SUBJECT_NOT_YOURS,
} from '#/mcpServer/oauth/domain/mcpOauth.types';
import { MemorySecretGateway } from './domain/__fixtures__/memorySecret.gateway';

/**
 * RANCH-79 (A23), the console's side of it. `@ManagesAgent` has already said
 * the caller manages the agent by the time a method runs; what is left to the
 * controller is the name. A connection a person signed in to
 * (`mcpOauth:<server>:<person>`) is written by that person and by the Owner,
 * on the three writing routes alike. `secret.tool.spec.ts` holds the same
 * cases for the three tools.
 */
const BUNDLE = 'THEIR-BUNDLE-42';

type Authed = Request & { user?: IAuthTokenPayload };

const session = (sub: string, role: UserRoleTypes): Authed =>
  ({ user: { sub, email: '', roles: [role] } }) as unknown as Authed;

const admin = () => session('admin-1', UserRoleTypes.Admin);
const owner = () => session('owner-1', UserRoleTypes.Owner);
/** The person the connection belongs to; a User who manages the agent. */
const themselves = () => session('user-b', UserRoleTypes.User);

const THEIRS = mcpOauthSecretKey('srv-1', 'user-b');
const MINE = mcpOauthSecretKey('srv-1', 'admin-1');
const AGENT_WIDE = mcpOauthSecretKey('srv-1');
const AGENTS_OWN = mcpOauthSecretKey('srv-1', 'agent-a');

describe.each(['aws', 'file'] as const)(
  "SecretController — a person's connection is theirs (%s store)",
  (provider) => {
    /** The name as this provider lists it. */
    const listed = (key: string) =>
      provider === 'file' ? `agent-a/${key}` : key;

    const world = () => {
      const agents = {
        findById: jest
          .fn()
          .mockResolvedValue({ id: 'agent-a', name: 'Bakery' }),
      };
      const store = new MemorySecretGateway(provider, 'agent-a', {
        [listed('plain:key')]: 'plain-value',
        [listed(AGENT_WIDE)]: 'agent-wide-bundle',
        [listed(AGENTS_OWN)]: 'agents-own-bundle',
        [listed(THEIRS)]: BUNDLE,
        [listed(MINE)]: 'admin-bundle',
      });
      const controller = new SecretController(
        agents as unknown as IAgentGateway,
        store,
      );
      return { controller, store };
    };

    const refused = async (call: Promise<unknown>) => {
      const error = await call.then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toEqual({
        code: 'SUBJECT_NOT_YOURS',
        message: expect.stringContaining(SUBJECT_NOT_YOURS) as unknown,
      });
    };

    it.each([
      ['the key as stored', THEIRS],
      ['the name as listed', listed(THEIRS)],
    ])(
      'PUT by an Admin who manages the agent is refused (%s)',
      async (_n, key) => {
        const { controller, store } = world();
        const before = store.snapshot();
        await refused(
          controller.set('agent-a', { key, value: 'attacker-bundle' }, admin()),
        );
        expect(store.snapshot()).toEqual(before);
      },
    );

    it.each([
      ['the key as stored', THEIRS],
      ['the name as listed', listed(THEIRS)],
    ])('DELETE by an Admin is refused (%s)', async (_n, key) => {
      const { controller, store } = world();
      const before = store.snapshot();
      await refused(controller.delete('agent-a', { key }, admin()));
      expect(store.snapshot()).toEqual(before);
    });

    it('POST replace by an Admin that names it is refused', async () => {
      const { controller, store } = world();
      const before = store.snapshot();
      await refused(
        controller.replace(
          'agent-a',
          { store: { 'plain:key': 'new', [THEIRS]: 'attacker-bundle' } },
          admin(),
        ),
      );
      expect(store.snapshot()).toEqual(before);
    });

    it('POST replace by an Admin that leaves it out keeps it, and removes the rest', async () => {
      const { controller, store } = world();
      const answer = await controller.replace(
        'agent-a',
        { store: { 'plain:key': 'new' } },
        admin(),
      );
      expect(store.snapshot()).toEqual({
        [listed('plain:key')]: 'new',
        [listed(THEIRS)]: BUNDLE,
      });
      // The page is answered with what is there now, the kept name included.
      expect(answer.secrets.map((s) => s.name).sort()).toEqual(
        [listed('plain:key'), listed(THEIRS)].sort(),
      );
      expect(JSON.stringify(answer)).not.toContain(BUNDLE);
    });

    it('a replace that clears the store leaves other people’s connections', async () => {
      const { controller, store } = world();
      await controller.replace('agent-a', { store: {} }, admin());
      expect(store.snapshot()).toEqual({ [listed(THEIRS)]: BUNDLE });
    });

    it('the person themselves writes and deletes their own, not a colleague’s', async () => {
      const { controller, store } = world();
      await controller.set(
        'agent-a',
        { key: THEIRS, value: 'fresh-bundle' },
        themselves(),
      );
      expect(store.snapshot()[listed(THEIRS)]).toBe('fresh-bundle');
      await controller.delete('agent-a', { key: listed(THEIRS) }, themselves());
      expect(store.snapshot()).not.toHaveProperty([listed(THEIRS)]);
      await refused(controller.delete('agent-a', { key: MINE }, themselves()));
    });

    it('the Owner writes, deletes and replaces any of them', async () => {
      const { controller, store } = world();
      await controller.set(
        'agent-a',
        { key: THEIRS, value: 'owner-bundle' },
        owner(),
      );
      expect(store.snapshot()[listed(THEIRS)]).toBe('owner-bundle');
      await controller.delete('agent-a', { key: listed(MINE) }, owner());
      expect(store.snapshot()).not.toHaveProperty([listed(MINE)]);
      await controller.replace('agent-a', { store: { only: 'this' } }, owner());
      expect(store.snapshot()).toEqual({ [listed('only')]: 'this' });
    });

    it('a plain key, the agent-wide connection and the agent’s own stay a manager’s to write', async () => {
      const { controller, store } = world();
      for (const key of ['plain:key', AGENT_WIDE, AGENTS_OWN, MINE]) {
        await controller.set('agent-a', { key, value: 'changed' }, admin());
        expect(store.snapshot()[listed(key)]).toBe('changed');
        await controller.delete('agent-a', { key: listed(key) }, admin());
        expect(store.snapshot()).not.toHaveProperty([listed(key)]);
      }
      expect(store.snapshot()).toEqual({ [listed(THEIRS)]: BUNDLE });
    });

    it('a token that is no person writes no person’s connection', async () => {
      // An agent runtime's token never passes `@ManagesAgent`; should a route
      // ever be opened to one, the name is still nobody's to hand out.
      const { controller, store } = world();
      const before = store.snapshot();
      await refused(
        controller.set(
          'agent-a',
          { key: THEIRS, value: 'x' },
          session('agent:agent-a', UserRoleTypes.Agent),
        ),
      );
      expect(store.snapshot()).toEqual(before);
    });
  },
);
