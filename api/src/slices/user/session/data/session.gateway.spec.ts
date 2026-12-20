import { PrismaService } from '#/setup/prisma/prisma.service';
import { SessionGateway } from './session.gateway';
import { SessionMapper } from './session.mapper';

const DAY_MS = 86_400_000;

// In-memory Prisma stub — mirrors chat.gateway.spec's pattern.
function makePrismaStub() {
  const rows: Record<string, Record<string, any>> = {};

  const session = {
    create: jest.fn(async ({ data }: { data: Record<string, any> }) => {
      const now = new Date();
      rows[data.id] = {
        lastSeenAt: now,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
        ...data,
      };
      return rows[data.id];
    }),
    findUnique: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      if (where.id) return rows[where.id] ?? null;
      if (where.secretHash) {
        return (
          Object.values(rows).find((r) => r.secretHash === where.secretHash) ??
          null
        );
      }
      return null;
    }),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: any }) => {
        rows[where.id] = { ...rows[where.id], ...data, updatedAt: new Date() };
        return rows[where.id];
      },
    ),
    updateMany: jest.fn(
      async ({ where, data }: { where: Record<string, any>; data: any }) => {
        let count = 0;
        for (const r of Object.values(rows)) {
          if (r.id !== where.id) continue;
          if (where.revokedAt === null && r.revokedAt !== null) continue;
          Object.assign(r, data);
          count++;
        }
        return { count };
      },
    ),
    // What PostgreSQL does for `UPDATE … RETURNING`: the rows it changed.
    updateManyAndReturn: jest.fn(
      async ({ where, data }: { where: Record<string, any>; data: any }) => {
        const changed: Array<{ id: string }> = [];
        for (const r of Object.values(rows)) {
          if (r.userId !== where.userId) continue;
          if (where.revokedAt === null && r.revokedAt !== null) continue;
          if (where.id?.not !== undefined && r.id === where.id.not) continue;
          Object.assign(r, data);
          changed.push({ id: r.id });
        }
        return changed;
      },
    ),
    findMany: jest.fn(async ({ where }: { where: Record<string, any> }) =>
      Object.values(rows)
        .filter((r) => r.revokedAt && r.revokedAt >= where.revokedAt.gte)
        .map((r) => ({ id: r.id, revokedAt: r.revokedAt })),
    ),
    deleteMany: jest.fn(async ({ where }: { where: Record<string, any> }) => {
      let count = 0;
      for (const [id, r] of Object.entries(rows)) {
        if (r.userId !== where.userId) continue;
        const [abs, rev] = where.OR as Array<Record<string, any>>;
        const pastAbsolute =
          r.absoluteExpiresAt < abs.absoluteExpiresAt.lt &&
          (abs.revokedAt !== null || !r.revokedAt);
        const longRevoked = r.revokedAt && r.revokedAt < rev.revokedAt.lt;
        if (pastAbsolute || longRevoked) {
          delete rows[id];
          count++;
        }
      }
      return { count };
    }),
  };

  return { prisma: { session } as unknown as PrismaService, rows, session };
}

function makeGateway() {
  const { prisma, rows, session } = makePrismaStub();
  return {
    gateway: new SessionGateway(prisma, new SessionMapper()),
    rows,
    session,
  };
}

const baseInput = (userId = 'user-1', secretHash = 'hash-1') => ({
  userId,
  secretHash,
  expiresAt: new Date(Date.now() + DAY_MS),
  absoluteExpiresAt: new Date(Date.now() + 30 * DAY_MS),
  userAgent: 'ua',
  surface: 'admin' as const,
});

describe('SessionGateway', () => {
  it('creates a row with a session- id and finds it by hash', async () => {
    const { gateway } = makeGateway();
    const created = await gateway.create(baseInput());

    expect(created.id).toMatch(/^session-/);
    expect(created.revokedAt).toBeNull();
    expect(await gateway.findByHash('hash-1')).toEqual(created);
    expect(await gateway.findByHash('hash-x')).toBeNull();
  });

  it('touch slides expiresAt and stamps lastSeenAt', async () => {
    const { gateway, rows } = makeGateway();
    const created = await gateway.create(baseInput());
    rows[created.id].lastSeenAt = new Date(0);
    const next = new Date(Date.now() + 3 * DAY_MS);

    const touched = await gateway.touch(created.id, next);

    expect(touched.expiresAt).toEqual(next);
    expect(touched.lastSeenAt.getTime()).toBeGreaterThan(0);
  });

  it('revoke is idempotent and keeps the first revokedAt', async () => {
    const { gateway, rows } = makeGateway();
    const created = await gateway.create(baseInput());

    await gateway.revoke(created.id);
    const first = rows[created.id].revokedAt;
    expect(first).toBeInstanceOf(Date);

    await gateway.revoke(created.id);
    expect(rows[created.id].revokedAt).toBe(first);
  });

  it("pruneForUser removes only that user's stale rows", async () => {
    const { gateway, rows } = makeGateway();
    const live = await gateway.create(baseInput('user-1', 'h-live'));
    const stale = await gateway.create(baseInput('user-1', 'h-stale'));
    const revoked = await gateway.create(baseInput('user-1', 'h-rev'));
    const foreign = await gateway.create(baseInput('user-2', 'h-foreign'));
    // Ended a moment ago and past its own end: the row is what remembers.
    const justEnded = await gateway.create(baseInput('user-1', 'h-ended'));
    rows[justEnded.id].absoluteExpiresAt = new Date(Date.now() - 1);
    rows[justEnded.id].revokedAt = new Date(Date.now() - 1000);
    rows[stale.id].absoluteExpiresAt = new Date(Date.now() - 1);
    rows[revoked.id].revokedAt = new Date(Date.now() - 40 * DAY_MS);
    rows[foreign.id].absoluteExpiresAt = new Date(Date.now() - 1);

    const count = await gateway.pruneForUser('user-1', {
      absoluteBefore: new Date(),
      revokedBefore: new Date(Date.now() - 30 * DAY_MS),
    });

    expect(count).toBe(2);
    expect(rows[live.id]).toBeDefined();
    expect(rows[foreign.id]).toBeDefined();
    expect(rows[justEnded.id]).toBeDefined();
    expect(rows[stale.id]).toBeUndefined();
    expect(rows[revoked.id]).toBeUndefined();
  });
});

/**
 * RANCH-79 (A7, FR-036). Nothing could end every session of an account: a
 * password change, a disabling and a deletion left them all live.
 */
describe('SessionGateway — ending every session of an account (RANCH-79)', () => {
  it('ends every live session of that account and says which', async () => {
    const { gateway, rows } = makeGateway();
    const first = await gateway.create(baseInput('user-1', 'h-1'));
    const second = await gateway.create(baseInput('user-1', 'h-2'));

    const ended = await gateway.revokeAllForUser('user-1');

    expect([...ended].sort()).toEqual([first.id, second.id].sort());
    expect(rows[first.id].revokedAt).toBeInstanceOf(Date);
    expect(rows[second.id].revokedAt).toBeInstanceOf(Date);
  });

  it('keeps the named session', async () => {
    const { gateway, rows } = makeGateway();
    const kept = await gateway.create(baseInput('user-1', 'h-1'));
    const other = await gateway.create(baseInput('user-1', 'h-2'));

    const ended = await gateway.revokeAllForUser('user-1', kept.id);

    expect(ended).toEqual([other.id]);
    expect(rows[kept.id].revokedAt).toBeNull();
    expect(rows[other.id].revokedAt).toBeInstanceOf(Date);
  });

  it("leaves another account's sessions alone", async () => {
    const { gateway, rows } = makeGateway();
    await gateway.create(baseInput('user-1', 'h-1'));
    const foreign = await gateway.create(baseInput('user-2', 'h-2'));

    await gateway.revokeAllForUser('user-1');

    expect(rows[foreign.id].revokedAt).toBeNull();
  });

  it('does not end a session twice: one already ended keeps its time and is not named', async () => {
    const { gateway, rows } = makeGateway();
    const old = await gateway.create(baseInput('user-1', 'h-1'));
    const live = await gateway.create(baseInput('user-1', 'h-2'));
    const longAgo = new Date(Date.now() - DAY_MS);
    rows[old.id].revokedAt = longAgo;

    const ended = await gateway.revokeAllForUser('user-1');

    expect(ended).toEqual([live.id]);
    expect(rows[old.id].revokedAt).toBe(longAgo);
  });

  it('asks the database in one statement that answers with the rows it changed', async () => {
    const { gateway, session } = makeGateway();
    await gateway.create(baseInput('user-1', 'h-1'));

    await gateway.revokeAllForUser('user-1', 'session-kept');

    expect(session.updateManyAndReturn).toHaveBeenCalledTimes(1);
    expect(session.updateManyAndReturn.mock.calls[0][0]).toMatchObject({
      where: { userId: 'user-1', revokedAt: null, id: { not: 'session-kept' } },
      select: { id: true },
    });
  });

  it('reads back what was ended since a moment, for the start after a restart', async () => {
    const { gateway, rows } = makeGateway();
    const recent = await gateway.create(baseInput('user-1', 'h-1'));
    const old = await gateway.create(baseInput('user-1', 'h-2'));
    await gateway.create(baseInput('user-1', 'h-3'));
    const hourAgo = new Date(Date.now() - 3_600_000);
    rows[recent.id].revokedAt = hourAgo;
    rows[old.id].revokedAt = new Date(Date.now() - 10 * DAY_MS);

    const found = await gateway.findRevokedSince(
      new Date(Date.now() - 7 * DAY_MS),
    );

    expect(found).toEqual([{ id: recent.id, endedAt: hourAgo }]);
  });
});
