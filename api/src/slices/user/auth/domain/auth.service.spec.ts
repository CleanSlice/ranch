import { Logger, UnauthorizedException } from '@nestjs/common';
import { OPTIONAL_DEPS_METADATA } from '@nestjs/common/constants';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from '@node-rs/argon2';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { ISettingGateway } from '#/setting/domain';
import { SessionService } from '#/user/session/domain/session.service';
import { UserMapper } from '../../user/data/user.mapper';
import { AuthService } from './auth.service';

/**
 * The service is the only console-token minter. What matters here: every
 * sign-in path returns a session cookie next to the token, refresh keeps the
 * session id and never the secret in the DTO half, and a gone/disabled user
 * cannot be refreshed even with a live session row.
 */

interface IUserRow {
  id: string;
  name: string;
  email: string;
  password: string;
  role: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

function makeDeps(
  opts: { users?: IUserRow[]; jwtExpiresIn?: string; access?: unknown } = {},
) {
  const users = new Map((opts.users ?? []).map((u) => [u.id, u]));
  const prisma = {
    user: {
      findUnique: jest.fn(
        async ({ where }: { where: { id?: string; email?: string } }) => {
          if (where.id) return users.get(where.id) ?? null;
          return (
            [...users.values()].find((u) => u.email === where.email) ?? null
          );
        },
      ),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<IUserRow>;
        }) => {
          const next = { ...users.get(where.id)!, ...data };
          users.set(where.id, next);
          return next;
        },
      ),
      // Conditional, as the database does it: a row the `where` no longer
      // describes is left alone and counted as zero.
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; password?: string };
          data: Partial<IUserRow>;
        }) => {
          const row = users.get(where.id);
          if (!row) return { count: 0 };
          if (where.password !== undefined && row.password !== where.password) {
            return { count: 0 };
          }
          users.set(where.id, { ...row, ...data });
          return { count: 1 };
        },
      ),
      create: jest.fn(async ({ data }: { data: Partial<IUserRow> }) => {
        const row = {
          createdAt: new Date(0),
          updatedAt: new Date(0),
          ...data,
        } as IUserRow;
        users.set(row.id, row);
        return row;
      }),
    },
  } as unknown as PrismaService;
  // One transaction for an account and what it reaches (RANCH-85).
  (prisma as unknown as Record<string, unknown>).$transaction = jest.fn(
    (run: (tx: unknown) => Promise<unknown>) => run(prisma),
  );

  const signed: Array<Record<string, unknown>> = [];
  /** The options each token was signed with, in the order of `signed`. */
  const signedWith: Array<{ expiresIn?: string } | undefined> = [];
  const jwt = {
    signAsync: jest.fn(
      async (
        payload: Record<string, unknown>,
        options?: { expiresIn?: string },
      ) => {
        signed.push(payload);
        signedWith.push(options);
        return `jwt-${signed.length}`;
      },
    ),
    decode: jest.fn(() => ({ exp: 0 })),
  } as unknown as JwtService;

  let seq = 0;
  const liveSecrets = new Map<string, { sessionId: string; userId: string }>();
  const sessionsStub = {
    create: jest.fn(async (userId: string) => {
      const secret = `rs_secret-${++seq}`;
      liveSecrets.set(secret, { sessionId: `session-${seq}`, userId });
      return {
        sessionId: `session-${seq}`,
        secret,
        cookieMaxAgeSeconds: 604_800,
      };
    }),
    refresh: jest.fn(async (secret: string) => {
      const found = liveSecrets.get(secret);
      if (!found) {
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: 'x',
        });
      }
      return {
        session: { id: found.sessionId, userId: found.userId },
        cookieMaxAgeSeconds: 604_800,
      };
    }),
    revoke: jest.fn(async (secret: string) => liveSecrets.delete(secret)),
    end: jest.fn(async () => undefined),
    pruneForUser: jest.fn(async () => 0),
  };
  const sessions = sessionsStub as unknown as SessionService;

  const config = {
    get: (key: string) =>
      key === 'JWT_EXPIRES_IN' ? opts.jwtExpiresIn : undefined,
  } as unknown as ConfigService;

  const settings = {
    findByKey: jest.fn(async () => null),
  } as unknown as ISettingGateway;

  const service = new AuthService(
    prisma,
    new UserMapper(),
    jwt,
    settings,
    sessions,
    config,
    (opts.access ?? { seedSignup: async () => false }) as never,
  );
  return {
    service,
    signed,
    signedWith,
    sessions,
    sessionsStub,
    prisma,
    liveSecrets,
    users,
    settings,
  };
}

/** The account table of `makeDeps`, with the calls made on it. */
function userTable(prisma: PrismaService) {
  return (
    prisma as unknown as {
      user: Record<
        'findUnique' | 'update' | 'updateMany' | 'create',
        jest.Mock
      >;
    }
  ).user;
}

async function makeUser(overrides: Partial<IUserRow> = {}): Promise<IUserRow> {
  return {
    id: 'user-1',
    name: 'Ada',
    email: 'ada@example.com',
    password: await bcrypt.hash('correct horse', 4),
    role: 'Owner',
    status: 'active',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    if (err instanceof UnauthorizedException) {
      return (err.getResponse() as { code?: string }).code;
    }
    throw err;
  }
  return undefined;
}

describe('AuthService — login issues a session', () => {
  it('returns token + expiresIn + cookie, signs sid, prunes the user first', async () => {
    const user = await makeUser();
    const { service, signed, sessionsStub } = makeDeps({
      users: [user],
      jwtExpiresIn: '15m',
    });

    const result = await service.login(
      'ADA@example.com',
      'correct horse',
      'admin',
      'UA/1',
    );

    expect(result.accessToken).toBe('jwt-1');
    expect(result.expiresIn).toBe(900);
    expect(result.user.id).toBe('user-1');
    expect(result.cookie).toEqual({
      value: 'rs_secret-1',
      maxAgeSeconds: 604_800,
    });
    expect(signed[0]).toMatchObject({
      sub: 'user-1',
      roles: ['Owner'],
      sid: 'session-1',
    });
    expect(sessionsStub.pruneForUser).toHaveBeenCalledWith('user-1');
    expect(sessionsStub.create).toHaveBeenCalledWith('user-1', 'admin', 'UA/1');
  });

  it('keeps the secret out of the token and the user', async () => {
    const user = await makeUser();
    const { service, signed } = makeDeps({ users: [user] });
    const result = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(
      JSON.stringify({ token: result.accessToken, user: result.user, signed }),
    ).not.toContain(result.cookie.value);
  });

  it('falls back to 15 minutes when JWT_EXPIRES_IN is unset or malformed', async () => {
    expect(makeDeps().service.jwtExpiresInSeconds()).toBe(900);
    expect(
      makeDeps({ jwtExpiresIn: 'soon' }).service.jwtExpiresInSeconds(),
    ).toBe(900);
    expect(makeDeps({ jwtExpiresIn: '2h' }).service.jwtExpiresInSeconds()).toBe(
      7200,
    );
  });
});

describe('AuthService — refresh', () => {
  it('signs a new token bound to the same session and re-issues the same cookie value', async () => {
    const user = await makeUser();
    const { service, signed } = makeDeps({ users: [user] });
    const first = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    const renewed = await service.refresh(first.cookie.value, 'admin');

    expect(renewed.accessToken).not.toBe(first.accessToken);
    expect(signed[1]).toMatchObject({ sub: 'user-1', sid: 'session-1' });
    expect(renewed.cookie.value).toBe(first.cookie.value);
    expect(renewed.expiresIn).toBe(900);
    expect(renewed.user.email).toBe('ada@example.com');
  });

  it('refuses with SESSION_INVALID when the user is gone or disabled', async () => {
    const user = await makeUser();
    const { service, prisma } = makeDeps({ users: [user] });
    const first = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    await (
      prisma as unknown as {
        user: { update: (a: unknown) => Promise<unknown> };
      }
    ).user.update({
      where: { id: 'user-1' },
      data: { status: 'disabled' },
    });
    expect(await codeOf(service.refresh(first.cookie.value, 'admin'))).toBe(
      'SESSION_INVALID',
    );

    const gone = makeDeps({ users: [] });
    (gone.sessions.refresh as jest.Mock).mockResolvedValueOnce({
      session: { id: 'session-x', userId: 'nobody' },
      cookieMaxAgeSeconds: 1,
    });
    expect(await codeOf(gone.service.refresh('rs_whatever', 'admin'))).toBe(
      'SESSION_INVALID',
    );
  });

  it('propagates the session service refusal after logout', async () => {
    const user = await makeUser();
    const { service } = makeDeps({ users: [user] });
    const first = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(await service.logout(first.cookie.value, 'admin')).toBe(true);
    expect(await codeOf(service.refresh(first.cookie.value, 'admin'))).toBe(
      'SESSION_INVALID',
    );
  });
});

describe('AuthService — issueSession for the first-run bootstrap', () => {
  it('produces the same shape as login', async () => {
    const user = await makeUser({ id: 'owner-1', role: 'Owner' });
    const { service, signed } = makeDeps();
    const result = await service.issueSession(
      new UserMapper().toEntity(user as never),
      'admin',
      null,
    );

    expect(result.cookie.value).toMatch(/^rs_/);
    expect(signed[0]).toMatchObject({ sub: 'owner-1', sid: 'session-1' });
    expect(result.expiresIn).toBe(900);
  });
});

describe('AuthService — mintEmbedToken (CLEAN-175)', () => {
  it('stamps the payload with typ embed next to sub, email and roles', async () => {
    const { service, signed } = makeDeps();

    await service.mintEmbedToken({
      sub: 'wslid-A1234567',
      email: 'a@example.com',
      roles: ['User'] as never,
      expiresIn: '1h',
    });

    expect(signed[0]).toEqual({
      sub: 'wslid-A1234567',
      email: 'a@example.com',
      roles: ['User'],
      typ: 'embed',
    });
  });

  it('strips Owner and Admin unless the key may mint admin tokens, and keeps the stamp either way', async () => {
    const { service, signed } = makeDeps();

    await service.mintEmbedToken({
      sub: 'kiosk',
      roles: ['Owner', 'User'] as never,
    });
    await service.mintEmbedToken({
      sub: 'kiosk',
      roles: ['Owner'] as never,
      allowAdminRoles: true,
      expiresIn: '7d',
    });

    expect(signed[0]).toMatchObject({ roles: ['User'], typ: 'embed' });
    expect(signed[1]).toMatchObject({ roles: ['Owner'], typ: 'embed' });
  });
});

/**
 * RANCH-79 (A29, FR-038). An embed token is rendered into a page, so it is
 * read by whoever reads the page: no kind of it outlives 7 days. A plain
 * token that asks for more is given 7 days, and the answer's `expiresAt`
 * says so. The administrator kind keeps the refusal it always had.
 */
describe('AuthService — mintEmbedToken gives no token a longer life than 7 days (RANCH-79)', () => {
  it.each(['365d', '8d', '169h', '700000s'])(
    'signs a plain token for 7d when %p is asked for',
    async (expiresIn) => {
      const { service, signedWith } = makeDeps({ users: [] });

      await service.mintEmbedToken({
        sub: 'wslid-A1234567',
        roles: ['User'] as never,
        expiresIn,
      });

      expect(signedWith).toEqual([{ expiresIn: '7d' }]);
    },
  );

  it.each(['7d', '168h', '1h', '90s'])(
    'signs a plain token for %p as asked, being no longer than the limit',
    async (expiresIn) => {
      const { service, signedWith } = makeDeps({ users: [] });

      await service.mintEmbedToken({ sub: 'wslid-A1234567', expiresIn });

      expect(signedWith).toEqual([{ expiresIn }]);
    },
  );

  it('keeps 15 minutes for a request that names no life', async () => {
    const { service, signedWith } = makeDeps({ users: [] });

    await service.mintEmbedToken({ sub: 'wslid-A1234567' });

    expect(signedWith).toEqual([{ expiresIn: '15m' }]);
  });

  it('gives the limit to a token whose Owner role was stripped: it is a plain one', async () => {
    const { service, signed, signedWith } = makeDeps({ users: [] });

    await service.mintEmbedToken({
      sub: 'kiosk',
      roles: ['Owner', 'User'] as never,
      expiresIn: '30d',
    });

    expect(signed[0]).toMatchObject({ roles: ['User'] });
    expect(signedWith).toEqual([{ expiresIn: '7d' }]);
  });

  it('refuses the administrator kind that asks for more, as before, and signs nothing', async () => {
    const { service, signed } = makeDeps({ users: [] });

    await expect(
      service.mintEmbedToken({
        sub: 'kiosk',
        roles: ['Admin'] as never,
        allowAdminRoles: true,
        expiresIn: '30d',
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'expiresIn exceeds the 7d maximum for admin embed tokens',
    });
    expect(signed).toHaveLength(0);
  });

  it('says the life the token got in expiresAt', async () => {
    const { service } = makeDeps({ users: [] });
    const real = new JwtService({ secret: 'test' });
    (service as unknown as { jwt: JwtService }).jwt = real;
    const before = Date.now();

    const { token, expiresAt } = await service.mintEmbedToken({
      sub: 'wslid-A1234567',
      expiresIn: '365d',
    });

    const sevenDays = 7 * 86_400_000;
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + sevenDays - 1_000,
    );
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + sevenDays);
    expect(real.verify<{ exp: number }>(token).exp * 1000).toBe(
      expiresAt.getTime(),
    );
  });
});

describe('AuthService — mintEmbedToken refuses a sub that names a console user (CLEAN-175)', () => {
  // Console users chat on a channel named by their user id. A minted sub equal
  // to one would make the embed token the owner of that transcript.
  it('throws 400 when the sub is an existing user id', async () => {
    const user = await makeUser({ id: 'user-1' });
    const { service, signed } = makeDeps({ users: [user] });

    await expect(
      service.mintEmbedToken({ sub: 'user-1' }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'sub must not be an existing user id',
    });
    expect(signed).toHaveLength(0);
  });

  it('signs normally when no user has that id', async () => {
    const user = await makeUser({ id: 'user-1' });
    const { service, signed } = makeDeps({ users: [user] });

    await service.mintEmbedToken({ sub: 'wslid-A1234567' });

    expect(signed).toHaveLength(1);
  });
});

describe('AuthService — mintEmbedToken refuses a reserved client id (CLEAN-232)', () => {
  // The DTO refuses these first. The service is asked again, so a caller that
  // skips the DTO cannot mint a visitor the agent runtime reads as itself.
  it.each([
    'cron',
    'heartbeat',
    'admin',
    'Cron',
    'agent:agent-1',
    'peer:agent-b:ctx-1',
  ])('throws 400 for %p and signs nothing', async (sub) => {
    const { service, signed } = makeDeps({ users: [] });

    await expect(service.mintEmbedToken({ sub })).rejects.toMatchObject({
      status: 400,
      message: 'sub must not be a reserved client id',
    });
    expect(signed).toHaveLength(0);
  });
});

/**
 * RANCH-79. A password is stored as argon2id. An account stored the older way
 * (bcrypt, which is what `makeUser` builds) signs in with the same password,
 * and that sign-in is what rewrites its hash. Nothing else rewrites one.
 */
describe('AuthService — the stored form of a password (RANCH-79)', () => {
  const CURRENT_FORM = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;
  const OLDER_FORM = /^\$2b\$/;

  it('signs in an account stored the older way and rewrites its hash in the current form', async () => {
    const user = await makeUser();
    expect(user.password).toMatch(OLDER_FORM);
    const { service, users } = makeDeps({ users: [user] });

    const first = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(first.user.id).toBe('user-1');
    const stored = users.get('user-1')!.password;
    expect(stored).toMatch(CURRENT_FORM);
    expect(stored).not.toContain('correct horse');
  });

  it('signs the same account in again with the same password, and rewrites nothing the second time', async () => {
    const user = await makeUser();
    const { service, users, prisma } = makeDeps({ users: [user] });
    await service.login('ada@example.com', 'correct horse', 'admin');
    const stored = users.get('user-1')!.password;
    userTable(prisma).updateMany.mockClear();

    const again = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(again.user.id).toBe('user-1');
    expect(users.get('user-1')!.password).toBe(stored);
    expect(userTable(prisma).updateMany).not.toHaveBeenCalled();
    await expect(
      service.login('ada@example.com', 'wrong horse', 'admin'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rewrites nothing when the password is wrong', async () => {
    const user = await makeUser();
    const { service, users, prisma } = makeDeps({ users: [user] });

    await expect(
      service.login('ada@example.com', 'wrong horse', 'admin'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(users.get('user-1')!.password).toBe(user.password);
    expect(userTable(prisma).update).not.toHaveBeenCalled();
    expect(userTable(prisma).updateMany).not.toHaveBeenCalled();
  });

  it('rewrites nothing for a disabled account, which is refused as before', async () => {
    const user = await makeUser({ status: 'disabled' });
    const { service, users, prisma } = makeDeps({ users: [user] });

    await expect(
      service.login('ada@example.com', 'correct horse', 'admin'),
    ).rejects.toMatchObject({ message: 'Account disabled' });

    expect(users.get('user-1')!.password).toBe(user.password);
    expect(userTable(prisma).updateMany).not.toHaveBeenCalled();
  });

  it('activates an invited account and rewrites its hash in the same sign-in', async () => {
    const user = await makeUser({ status: 'invited' });
    const { service, users } = makeDeps({ users: [user] });

    const result = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(result.user.status).toBe('active');
    expect(users.get('user-1')!.status).toBe('active');
    expect(users.get('user-1')!.password).toMatch(CURRENT_FORM);
  });

  it('leaves an account already in the current form as it is', async () => {
    const current = await argon2.hash('correct horse', {
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    const user = await makeUser({ password: current });
    const { service, users, prisma } = makeDeps({ users: [user] });

    const result = await service.login(
      'ada@example.com',
      'correct horse',
      'admin',
    );

    expect(result.user.id).toBe('user-1');
    expect(users.get('user-1')!.password).toBe(current);
    expect(userTable(prisma).updateMany).not.toHaveBeenCalled();
  });

  it('rewrites an argon2id hash made with less than the current parameters', async () => {
    const weaker = await argon2.hash('correct horse', {
      memoryCost: 8192,
      timeCost: 1,
      parallelism: 1,
    });
    const user = await makeUser({ password: weaker });
    const { service, users } = makeDeps({ users: [user] });

    await service.login('ada@example.com', 'correct horse', 'admin');

    expect(users.get('user-1')!.password).toMatch(CURRENT_FORM);
  });

  it.each([
    ['another role', { role: 'User' }],
    ['a disabled account', { status: 'disabled' }],
  ])(
    'a sign-in that raced %s is refused, and its session ended',
    async (_what, change) => {
      const user = await makeUser();
      const { service, users, prisma, sessionsStub, signed } = makeDeps({
        users: [user],
      });
      // The change is saved right after this sign-in has read the account.
      userTable(prisma).findUnique.mockImplementationOnce(async () => {
        const read = users.get('user-1')!;
        users.set('user-1', { ...read, ...change } as typeof read);
        return read;
      });

      await expect(
        service.login('ada@example.com', 'correct horse', 'admin'),
      ).rejects.toThrow('Invalid credentials');

      expect(sessionsStub.end).toHaveBeenCalledWith('session-1');
      // No token was signed for the session that was ended.
      expect(signed).toHaveLength(0);
    },
  );

  it('a sign-in nothing raced ends no session', async () => {
    const user = await makeUser();
    const { service, sessionsStub } = makeDeps({ users: [user] });

    await service.login('ada@example.com', 'correct horse', 'admin');

    expect(sessionsStub.end).not.toHaveBeenCalled();
  });

  it('rewrites only the hash it has just checked: a password changed meanwhile stays', async () => {
    const user = await makeUser();
    const { service, users, prisma, sessionsStub } = makeDeps({
      users: [user],
    });
    // Another request changes the password right after this one has read it.
    const changedMeanwhile = 'set-by-another-request';
    userTable(prisma).findUnique.mockImplementationOnce(async () => {
      const read = users.get('user-1')!;
      users.set('user-1', { ...read, password: changedMeanwhile });
      return read;
    });

    // The password this sign-in knew is no longer the account's: the
    // session it has just made is ended and no token is handed out.
    await expect(
      service.login('ada@example.com', 'correct horse', 'admin'),
    ).rejects.toThrow('Invalid credentials');

    expect(sessionsStub.end).toHaveBeenCalledWith('session-1');
    expect(userTable(prisma).updateMany).toHaveBeenCalledTimes(1);
    expect(userTable(prisma).updateMany.mock.calls[0][0].where).toEqual({
      id: 'user-1',
      password: user.password,
    });
    expect(users.get('user-1')!.password).toBe(changedMeanwhile);
  });

  it('signs in even when the rewrite fails, and says so without the hash', async () => {
    const user = await makeUser();
    const { service, users, prisma } = makeDeps({ users: [user] });
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    userTable(prisma).updateMany.mockRejectedValueOnce(
      new Error(`Invalid invocation: password: "${user.password}"`),
    );

    try {
      const result = await service.login(
        'ada@example.com',
        'correct horse',
        'admin',
      );

      expect(result.user.id).toBe('user-1');
      expect(result.cookie.value).toMatch(/^rs_/);
      expect(users.get('user-1')!.password).toBe(user.password);
      expect(warn).toHaveBeenCalledTimes(1);
      const said = JSON.stringify(warn.mock.calls);
      expect(said).toContain('user-1');
      expect(said).not.toContain('$2b$');
      expect(said).not.toContain('$argon2');
    } finally {
      warn.mockRestore();
    }
  });

  it('writes what a sign-up reaches with the account, from the stored setting (RANCH-85)', async () => {
    const seedSignup = jest.fn(async () => true);
    const { service, settings } = makeDeps({ access: { seedSignup } });
    const stored = { mode: 'only', agentIds: ['agent-1'] };
    (settings.findByKey as jest.Mock).mockImplementation(
      async (_group: string, name: string) =>
        name === 'registration_enabled'
          ? { value: true }
          : name === 'signup_agent_access'
            ? { value: stored }
            : null,
    );

    const registered = await service.register(
      'Grace',
      'grace@example.com',
      'correct horse',
      'app',
    );

    expect(seedSignup).toHaveBeenCalledWith(
      expect.anything(),
      registered.user.id,
      stored,
    );
  });

  it('cannot be built without the access service, so a sign-up never skips its access list (RANCH-96)', () => {
    const optional =
      (Reflect.getMetadata(OPTIONAL_DEPS_METADATA, AuthService) as
        | number[]
        | undefined) ?? [];
    const types = Reflect.getMetadata('design:paramtypes', AuthService) as
      | unknown[]
      | undefined;
    const index = (types ?? []).indexOf(AgentAccessService);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(optional).not.toContain(index);
  });

  it('calls an account that gave no name by the start of its email (RANCH-156)', async () => {
    const { service, settings } = makeDeps();
    (settings.findByKey as jest.Mock).mockResolvedValue({ value: true });

    const registered = await service.register(
      undefined,
      'Grace@example.com',
      'correct horse',
      'app',
    );

    expect(registered.user.name).toBe('grace');
  });

  it('stores a registered password in the current form, and signs it in', async () => {
    const { service, users, settings, prisma } = makeDeps();
    (settings.findByKey as jest.Mock).mockResolvedValue({ value: true });

    const registered = await service.register(
      'Grace',
      'Grace@example.com',
      'correct horse',
      'app',
    );

    const stored = users.get(registered.user.id)!.password;
    expect(stored).toMatch(CURRENT_FORM);
    expect(userTable(prisma).create.mock.calls[0][0].data.password).toBe(
      stored,
    );
    // Signed up by themselves, with no creator (RANCH-86).
    expect(userTable(prisma).create.mock.calls[0][0].data.origin).toBe('self');
    expect(
      userTable(prisma).create.mock.calls[0][0].data.createdById,
    ).toBeUndefined();
    const signedIn = await service.login(
      'grace@example.com',
      'correct horse',
      'app',
    );
    expect(signedIn.user.id).toBe(registered.user.id);
  });
});

/**
 * CLEAN-236. The console goes with every call to the session service: which
 * one a sign-in is made in, and which one is renewing or signing out.
 */
describe('AuthService — the console of a sign-in', () => {
  it('creates the session in the console that signed in', async () => {
    const user = await makeUser();
    const { service, sessionsStub } = makeDeps({ users: [user] });

    await service.login('ada@example.com', 'correct horse', 'app', 'UA/2');

    expect(sessionsStub.create).toHaveBeenCalledWith('user-1', 'app', 'UA/2');
  });

  it('renews and signs out for the console that asks', async () => {
    const user = await makeUser();
    const { service, sessionsStub } = makeDeps({ users: [user] });
    const first = await service.login(
      'ada@example.com',
      'correct horse',
      'app',
    );

    await service.refresh(first.cookie.value, 'app');
    await service.logout(first.cookie.value, 'app');

    expect(sessionsStub.refresh).toHaveBeenCalledWith(
      first.cookie.value,
      'app',
    );
    expect(sessionsStub.revoke).toHaveBeenCalledWith(first.cookie.value, 'app');
  });
});

/**
 * RANCH-79. The Ranch assistant's token carried the role Owner for a year,
 * and the tools read it: the agent kept the Owner's standing after it was
 * demoted, replaced or deleted. What an agent may do is read from its row
 * on every call now, so the token says which agent it is and no more.
 */
describe('AuthService — an agent’s token says who it is, not what it may do (RANCH-79)', () => {
  it('carries the role Agent, for the assistant as for any other agent', async () => {
    const { service, signed } = makeDeps();

    await service.issueAgentServiceToken('agent-ranch');

    expect(signed).toEqual([
      {
        sub: 'agent:agent-ranch',
        email: 'agent-agent-ranch@ranch.local',
        roles: ['Agent'],
      },
    ]);
  });

  it('takes nothing that could say otherwise: a second argument changes nothing', async () => {
    const { service, signed } = makeDeps();
    const issue = service.issueAgentServiceToken.bind(service) as (
      agentId: string,
      isAdmin?: boolean,
    ) => Promise<string>;

    await issue('agent-ranch', true);

    expect(signed[0].roles).toEqual(['Agent']);
  });
});

describe('AuthService.rename (RANCH-156)', () => {
  it('changes the name and nothing else of the account', async () => {
    const user = await makeUser({});
    const { service, users } = makeDeps({ users: [user] });
    await expect(service.rename(user.id, 'Alex Morgan')).resolves.toMatchObject(
      { id: user.id, name: 'Alex Morgan', email: user.email },
    );
    expect(users.get(user.id)).toEqual({ ...user, name: 'Alex Morgan' });
  });

  it('refuses a disabled account and one that is gone', async () => {
    const user = await makeUser({ status: 'disabled' });
    const { service, users } = makeDeps({ users: [user] });
    await expect(service.rename(user.id, 'Alex')).rejects.toThrow(
      'Account disabled',
    );
    await expect(service.rename('user-gone', 'Alex')).rejects.toThrow(
      'User not found',
    );
    expect(users.get(user.id)).toEqual(user);
  });
});
