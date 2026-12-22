import { PrismaService } from '#/setup/prisma/prisma.service';
import { UserGateway } from './user.gateway';
import { UserMapper } from './user.mapper';

/**
 * The password an admin sets for an account is stored as argon2id (RANCH-79),
 * on create and on edit, and an edit that names no password leaves the stored
 * one alone.
 */

const CURRENT_FORM = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/;

interface IWritten {
  where?: { id: string };
  data: Record<string, unknown>;
}

function makeGateway() {
  const row = (data: Record<string, unknown>) => ({
    id: 'user-1',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'User',
    status: 'invited',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...data,
  });
  const created: IWritten[] = [];
  const updated: IWritten[] = [];
  const user = {
    create: jest.fn(async (args: IWritten) => {
      created.push(args);
      return row(args.data);
    }),
    update: jest.fn(async (args: IWritten) => {
      updated.push(args);
      return row(args.data);
    }),
  };
  const prisma = {
    user,
    $transaction: jest.fn(async (run: (tx: unknown) => Promise<unknown>) =>
      run({ user }),
    ),
  } as unknown as PrismaService;
  return {
    gateway: new UserGateway(prisma, new UserMapper()),
    created,
    updated,
  };
}

describe('UserGateway — how an account came to be (RANCH-86)', () => {
  it('stores a new account as created by an admin, with its creator', async () => {
    const { gateway, created } = makeGateway();

    await gateway.create(
      { name: 'Ada', email: 'ada@example.com', password: 'correct horse' },
      { createdById: 'user-owner' },
    );

    expect(created[0].data.origin).toBe('admin');
    expect(created[0].data.createdById).toBe('user-owner');
  });

  it('stores no creator when none is given', async () => {
    const { gateway, created } = makeGateway();

    await gateway.create({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'correct horse',
    });

    expect(created[0].data.createdById).toBeNull();
  });
});

describe('UserGateway — the stored form of a password (RANCH-79)', () => {
  it('stores the password of a new account as argon2id, never as given', async () => {
    const { gateway, created } = makeGateway();

    await gateway.create({
      name: 'Ada',
      email: 'Ada@example.com',
      password: 'correct horse',
    });

    expect(created).toHaveLength(1);
    expect(created[0].data.password).toMatch(CURRENT_FORM);
    expect(JSON.stringify(created[0].data)).not.toContain('correct horse');
  });

  it('stores a changed password as argon2id', async () => {
    const { gateway, updated } = makeGateway();

    await gateway.update('user-1', { password: 'another horse' });

    expect(updated).toHaveLength(1);
    expect(updated[0].data.password).toMatch(CURRENT_FORM);
    expect(JSON.stringify(updated[0].data)).not.toContain('another horse');
  });

  it('leaves the stored password alone when an edit names none', async () => {
    const { gateway, updated } = makeGateway();

    await gateway.update('user-1', { name: 'Ada L.' });

    expect(updated[0].data).toEqual({ name: 'Ada L.' });
  });
});
