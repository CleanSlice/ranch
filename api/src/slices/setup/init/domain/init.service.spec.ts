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
  const client = {
    $queryRaw: jest.fn(async () => [{ locked: '' }]),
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
  };
  const prisma = {
    ...client,
    $transaction: jest.fn(
      async (run: (tx: typeof client) => Promise<unknown>) => run(client),
    ),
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
      // The Owner is the one account first-run setup makes (RANCH-86).
      origin: 'setup',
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

/**
 * A database as far as first setup is concerned: Owner rows, and the one
 * advisory lock. A transaction that asked for the lock holds it until it
 * ends, and the next one to ask waits; a transaction that never asks runs
 * beside the others, as it would. So the double proves that the count and
 * the create sit behind the lock in one transaction. That PostgreSQL keeps
 * the lock is PostgreSQL's to prove.
 */
function makeWorld() {
  const owners: Array<Record<string, unknown>> = [];
  const statements: string[] = [];
  let held: Promise<void> = Promise.resolve();
  const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

  const clientFor = (name: string, onLock: (release: () => void) => void) => ({
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      if (strings.join('?').includes('pg_advisory_xact_lock')) {
        const before = held;
        let release: () => void = () => undefined;
        held = new Promise<void>((resolve) => (release = resolve));
        await before;
        onLock(release);
        statements.push(`${name}:lock`);
      }
      return [{ locked: '' }];
    }),
    user: {
      count: jest.fn(async () => {
        statements.push(`${name}:count`);
        const seen = owners.length;
        await pause();
        return seen;
      }),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        statements.push(`${name}:create`);
        await pause();
        owners.push(args.data);
        return {
          id: `user-owner-${owners.length}`,
          createdAt: new Date(0),
          updatedAt: new Date(0),
          ...args.data,
        };
      }),
    },
  });

  let transactions = 0;
  const outside = clientFor('outside', (release) => release());
  const prisma = {
    ...outside,
    $transaction: jest.fn(
      async (run: (tx: ReturnType<typeof clientFor>) => Promise<unknown>) => {
        transactions += 1;
        let release: () => void = () => undefined;
        const tx = clientFor(`tx${transactions}`, (r) => (release = r));
        try {
          return await run(tx);
        } finally {
          release();
        }
      },
    ),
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
    owners,
    statements,
  };
}

describe('InitService — two first-setup requests at once (RANCH-79, A27)', () => {
  it('creates one Owner, and tells the other request setup is finished', async () => {
    const { service, owners } = makeWorld();

    const results = await Promise.allSettled([
      service.createOwner('Ada', 'ada@example.com', 'correct horse', 'admin'),
      service.createOwner('Eve', 'eve@example.com', 'battery staple', 'admin'),
    ]);

    expect(owners).toHaveLength(1);
    const refused = results.filter((r) => r.status === 'rejected');
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeInstanceOf(ConflictException);
    expect((refused[0].reason as ConflictException).message).toBe(
      'System already initialized',
    );
  });

  it('asks for the lock before it counts Owners, and creates in the same transaction', async () => {
    const { service, statements } = makeWorld();

    await service.createOwner(
      'Ada',
      'ada@example.com',
      'correct horse',
      'admin',
    );

    const inTransaction = statements.filter((s) => s.startsWith('tx1:'));
    expect(inTransaction).toEqual(['tx1:lock', 'tx1:count', 'tx1:create']);
  });

  it('still answers at once, without a transaction, when an Owner is already there', async () => {
    const { service, owners, statements } = makeWorld();
    owners.push({ email: 'first@example.com' });

    await expect(
      service.createOwner('Eve', 'eve@example.com', 'correct horse', 'admin'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(statements).toEqual(['outside:count']);
    expect(owners).toHaveLength(1);
  });
});
