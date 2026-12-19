import { ConflictException } from '@nestjs/common';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { AuthService } from '#/user/auth/domain';
import { UserMapper } from '#/user/user/data/user.mapper';
import { InitService } from './init.service';

/**
 * The first Owner's password is stored as argon2id (RANCH-79), like every
 * other password, and an installation that already has an Owner is not given
 * a second one this way.
 */

function makeService(owners: number) {
  const written: Array<{ data: Record<string, unknown> }> = [];
  const prisma = {
    user: {
      count: jest.fn(async () => owners),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        written.push(args);
        return {
          id: 'user-owner',
          createdAt: new Date(0),
          updatedAt: new Date(0),
          ...args.data,
        };
      }),
    },
  } as unknown as PrismaService;
  const auth = {
    issueSession: jest.fn(async (user: { id: string }) => ({
      accessToken: 'jwt-1',
      expiresIn: 900,
      user,
      cookie: { value: 'rs_secret-1', maxAgeSeconds: 604_800 },
    })),
  } as unknown as AuthService;
  return {
    service: new InitService(prisma, new UserMapper(), auth),
    written,
  };
}

describe('InitService — the stored form of the first Owner’s password (RANCH-79)', () => {
  it('stores it as argon2id, never as given', async () => {
    const { service, written } = makeService(0);

    const result = await service.createOwner(
      'Ada',
      'Ada@example.com',
      'correct horse',
      'admin',
    );

    expect(result.user.id).toBe('user-owner');
    expect(written).toHaveLength(1);
    expect(written[0].data.password).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/,
    );
    expect(JSON.stringify(written[0].data)).not.toContain('correct horse');
    expect(written[0].data).toMatchObject({
      email: 'ada@example.com',
      role: 'Owner',
      status: 'active',
    });
  });

  it('writes nothing once an Owner exists', async () => {
    const { service, written } = makeService(1);

    await expect(
      service.createOwner('Eve', 'eve@example.com', 'correct horse', 'admin'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(written).toHaveLength(0);
  });
});
